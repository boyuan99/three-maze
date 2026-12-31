// The port of the serial monitor: opening and closing it, what is sent, and what comes. It belongs to the window and not to its page: it
// stays open when one goes to the experiments, and a session closes it, because only one of them can have it.
//
//   const port = useSerialPort()
//   port.name, baud, line   what it is opened with, and what is sent; ports: those that Windows has, null if nobody can tell
//   port.state, isOpen      how it stands; trouble: why it did not open or is no longer open, or what could not be sent
//   port.read()             what has come: the page asks for it each time it draws
//
// The backend has a port for each connection (backend/src/monitor_port.py), but takes no such request from the window that watches the
// session. So the port has a connection of its own as long as it is open: whatever becomes of this page, the port closes with it.
//
// A device can write thousands of lines a second. Only the last ones are kept, and Vue is told of none of them.
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { Port } from '../../console/words.ts'
import { MinimalBackendClient } from '../../services/MinimalBackendClient.js'

/** With what an experiment opens the Teensy, and the line after which that sends (backend/src/hallway_base.py) */
export const USUAL = { port: 'COM3', baud: 115200, line: '10000,50,10,1' }

/** So many lines are kept, and so many letters of each: at a wrong baud rate none may end */
const LINES_KEPT = 100, LETTERS_KEPT = 1000
/** Over so long their number a second is counted, ms: long enough that it stands at 20 on a busy PC, too. Below a second it says nothing */
const COUNTED_MS = 5000, LEAST_MS = 1000
/** A driver can take long to open its port. One that is open the backend closes in some 20 ms */
const OPENS_WITHIN_MS = 30_000, CLOSES_WITHIN_MS = 5000

export interface Line {
  id: number
  /** When it came, or was sent */
  at: number
  text: string
  /** It is none of the device: what was sent to it, or what became of the port. 'no answer': nobody knows whether it was sent */
  own?: 'sent' | 'not sent' | 'no answer' | 'port'
}
/** What has come and gone since the port was opened */
export interface Heard {
  /** Lines of the device */
  count: number
  /** When the first line came, and the last; null before */
  from: number | null
  lastAt: number | null
  /** Lines a second, up to the last one; null as long as they have come for less than a second */
  rate: number | null
  /** When something was sent to it last */
  sentAt: number | null
  /** The last lines, the newest first, with those of the monitor itself */
  lines: Line[]
}
export interface Trouble {
  error: string
  at: number
  /** The port had opened: it closed then, or is still open, and a line could not be sent */
  wasOpen: boolean
}

const nothing = () => ({
  count: 0, from: null as number | null, lastAt: null as number | null, sentAt: null as number | null, lines: [] as Line[], batches: [] as Array<{ at: number, count: number }>,
})

export const NO_ANSWER = 'The backend does not answer'
/** Of MinimalBackendClient.js */
type RequestError = Error & { code?: string }
/** The request had gone out, and nobody has answered it: it can have been done all the same */
const isUnknown = ({ code = '' }: RequestError): boolean => ['CLOSED', 'TIMEOUT'].includes(code)
/** Why a request came to nothing: in the words of the port, or that nobody has answered */
const wordsOf = (error: RequestError): string =>
  isUnknown(error) || error.code === 'NOT_SENT' || error.message.startsWith('Failed to connect') ? NO_ANSWER : error.message

export const useSerialPort = defineStore('serial port', () => {
  const name = ref(USUAL.port), baud = ref(USUAL.baud), line = ref(USUAL.line)
  const ports = shallowRef<readonly Port[] | null>([])
  const state = ref<'closed' | 'opening' | 'open' | 'closing'>('closed')
  const openedAt = ref<number | null>(null)
  const trouble = shallowRef<Trouble | null>(null)
  let connection: MinimalBackendClient | null = null
  let opening: Promise<boolean> = Promise.resolve(false), closing: Promise<boolean> | null = null
  let heard = nothing(), lastId = 0
  /** Somebody has chosen the port here */
  let isChosen = false
  /** Called once it is closed */
  let whenClosed = () => {}

  function keep(at: number, text: string, own?: Line['own']): Line {
    const one: Line = { id: ++lastId, at, text: text.length > LETTERS_KEPT ? `${text.slice(0, LETTERS_KEPT)}\u2026` : text, ...own && { own } }
    heard.lines.push(one)
    if (heard.lines.length > LINES_KEPT) heard.lines.shift()
    return one
  }
  function take({ timestamp: at, lines }: { timestamp: number, lines: string[] }): void {
    heard.from ??= at
    heard.lastAt = at
    heard.count += lines.length
    heard.batches = [...heard.batches.filter(batch => batch.at > at - COUNTED_MS && batch.at <= at), { at, count: lines.length }]
    for (const text of lines.slice(-LINES_KEPT)) keep(at, text)
  }

  /** It is closed, whoever has done it; `words` for the list, `error` if nobody wanted it */
  function end(words: string, error?: string): void {
    const at = Date.now(), wasOpen = openedAt.value !== null
    void connection?.disconnect()
    connection = null
    state.value = 'closed'
    openedAt.value = null
    trouble.value = error === undefined ? null : { error, at, wasOpen }
    if (wasOpen) keep(at, words, 'port')
    whenClosed()
  }

  async function begin(own: MinimalBackendClient): Promise<boolean> {
    let late: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([own.connect(), new Promise((_, reject) => { late = setTimeout(reject, OPENS_WITHIN_MS, new Error(NO_ANSWER)) })])
      await own.request('serial_init', { port: name.value, baudRate: baud.value }, OPENS_WITHIN_MS)
      openedAt.value = Date.now()
      state.value = 'open'
      keep(openedAt.value, `${name.value} opened at ${baud.value} baud`, 'port')
      return true
    } catch (error) {
      // A backend that does not answer at all is told of by the link to it
      end('', (error as RequestError).code === 'TIMEOUT' ? `Windows has not opened it within ${OPENS_WITHIN_MS / 1000} s` : wordsOf(error as Error))
      return false
    } finally {
      clearTimeout(late)
    }
  }

  async function finish(own: MinimalBackendClient, why: string): Promise<boolean> {
    if (!await opening) return false
    state.value = 'closing'
    const answered = own.request('serial_close', {}, CLOSES_WITHIN_MS).then(() => null, (thrown: RequestError) => thrown)
    // Its device can go meanwhile. Then the backend has closed it, and with the connection the answer is lost
    const error = await Promise.race([answered, new Promise<null>((resolve) => { whenClosed = () => resolve(null) })])
    if (own === connection) end(`${name.value} closed${why && ` ${why}`}`)
    // It closes with its connection in any case. But when, of a backend that hangs, nobody knows
    if (error?.code === 'TIMEOUT') throw new Error(`The serial monitor cannot give ${name.value} back: the backend does not answer`)
    return true
  }

  return {
    name, baud, line, ports, state, openedAt, trouble,
    /** The monitor has it, and no other program can open it */
    isOpen: computed(() => openedAt.value !== null),

    choose(its: string): void {
      isChosen = true
      // As Windows has it in its list, and as it stands on the page of an experiment
      name.value = its.trim().replace(/^(?:\\\\\.\\)?(com\d+)$/i, (_, com: string) => com.toUpperCase())
      trouble.value = null
    },
    /** Somebody has just chosen the port of the ball for the experiments: what was chosen here before holds no longer */
    follow(): void { isChosen = false },
    /** That of the experiment which is chosen: it stands there as long as nobody has chosen another one here */
    suggest(its: string): void {
      if (isChosen || state.value !== 'closed' || its === name.value) return
      name.value = its
      trouble.value = null
    },

    /** Resolves to whether it is open; if not, `trouble` says why */
    async open(): Promise<boolean> {
      if (state.value !== 'closed') return false
      const own = connection = new MinimalBackendClient(null, { keepAlive: true })
      own.on('serial_lines', take)
      own.on('serial_closed', ({ error }: { error: string }) => { if (own === connection) end(`${name.value} is gone`, error) })
      own.on('connection_lost', () => { if (own === connection) end(`${name.value} closed: the backend has stopped`, NO_ANSWER) })
      heard = nothing()
      trouble.value = null
      state.value = 'opening'
      opening = begin(own)
      return opening
    },

    /**
     * Resolves when another program can open the port, to whether the monitor had it. `why`: 'for the session', if nobody has closed it
     * by hand. The backend does one thing after the other: a port that is still being opened is closed when it is open
     */
    close(why = ''): Promise<boolean> {
      if (!connection) return Promise.resolve(false)
      closing ??= finish(connection, why).finally(() => { closing = null })
      return closing
    },

    /** Sends the line to the device, with a line end */
    async send(): Promise<void> {
      const own = connection, text = line.value
      if (!own || state.value !== 'open' || !text.trim()) return
      const sent = keep(Date.now(), text, 'sent')
      try {
        await own.request('serial_write', { line: text })
        heard.sentAt = sent.at
        trouble.value = null
      } catch (error) {
        sent.own = isUnknown(error as Error) ? 'no answer' : 'not sent'
        if (own === connection) trouble.value = { error: wordsOf(error as Error), at: sent.at, wasOpen: true }
      }
    },

    read(): Heard {
      const { count, from, lastAt, sentAt, lines, batches } = heard, first = batches[0], lasted = first ? lastAt! - first.at : 0
      // Those of the first batch came before the time that is counted
      const rate = lasted >= LEAST_MS ? 1000 * (batches.reduce((sum, batch) => sum + batch.count, 0) - first!.count) / lasted : null
      return { count, from, lastAt, rate, sentAt, lines: [...lines].reverse() }
    },
    /** Takes away the lines that are there. They stay counted */
    clear(): void { heard.lines = [] },
  }
})
