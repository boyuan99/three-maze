// A stand-in for the rig runtime of v1 as the control window meets it (protocol/v1/SPEC.md): a monitor's connection for each session, over which
// it tells ten times a second how a pretended session (sessionV1.ts) stands, with the events that this monitor has not had, and takes the
// commands of an operator. Electron's main process starts one for each session, and tells the page of it: world.ts.
import type { SessionStateData, ToldEvent } from '../../../src/protocol/linkTypes.ts'
import { clock } from './clock.ts'
import { createSessionV1, prepare, STARTS } from './sessionV1.ts'
import type { OptionsV1, SessionV1 } from './sessionV1.ts'

export const RUNTIME_URL = 'ws://127.0.0.1:51234', RUNTIME_TOKEN = '5ec4e7000000000000000000ba5eba11'
/** How often it tells; and how often while hours are played in a moment, but for the last minute */
const TELLS_MS = 100, COARSE_MS = 1000, FINE_MS = 65_000

/** What the main process hears of, each once and in this order: it listens, the window of the stimulus is to open, the session runs, it is over, it has gone */
export type Heard = 'listens' | 'opens' | 'runs' | 'over' | 'gone'

export function createRuntime(onChange: (what: Heard) => void) {
  let session: SessionV1 | null = null, askedAt = 0, hasGone = false
  const heard = new Set<Heard>()
  const hear = (what: Heard, is = true): void => {
    if (!is || heard.has(what)) return
    heard.add(what)
    onChange(what)
  }
  const sockets = new Set<Socket>(), at = () => (Date.now() - askedAt) / 1000
  const isMute = () => !session || at() >= session.faults.goneFrom || hasGone

  class Socket {
    static OPEN = 1
    readyState = 0
    client = ''
    isOperator = false
    /** The number of the last event that it has had */
    told = 0
    onopen = (): void => {}
    onerror = (_: unknown): void => {}
    onmessage = (_: { data: string }): void => {}
    onclose = (): void => {}
    url: string
    constructor(url: string) {
      this.url = url
      setTimeout(() => {
        if (hasGone || !session) return this.end()
        this.readyState = 1
        sockets.add(this)
        this.onopen()
      }, 1)
    }
    send(text: string): void {
      const message = JSON.parse(text)
      setTimeout(() => { if (this.readyState === 1 && !isMute()) receive(this, message) }, 1)
    }
    close(): void { setTimeout(() => this.end(), 1) }
    end(): void {
      if (this.readyState === 3) return
      this.readyState = 3
      sockets.delete(this)
      this.onclose()
    }
    push(type: string, data: object, re?: string): void {
      if (this.readyState === 1) this.onmessage({ data: JSON.stringify({ type, t: Math.round(7e9 + 1e6 * at()), ...re !== undefined && { re }, data }) })
    }
  }
  let monitors = 0
  function receive(socket: Socket, { type, id, data }: { type: string, id: string, data: any }): void {
    if (type === 'hello') {
      socket.isOperator = data.operator_token === RUNTIME_TOKEN
      socket.client = `monitor-${++monitors}`
      socket.push('welcome', {
        protocol: 'three-maze/link', version: '1.0', role: 'monitor', client_id: socket.client, runtime: { impl: 'threemaze', version: '0.3.0' }, heartbeat_ms: 20, watchdog_ms: 100, epoch: 0,
        session: session!.session, operator: socket.isOperator,
      }, id)
      return tell()
    }
    if (type !== 'command') return
    if (!socket.isOperator) return socket.push('error', { code: 'refused', message: 'This monitor may only look on: its hello did not bring the operator\'s token.' }, id)
    session!.advanceTo(at())
    // The answer comes before the news of what it has done
    session!.command(socket.client, id, data.action, data.trial, (kind, what) => socket.push(kind, what, id))
  }
  /** The events after the n-th; of a long session the least of them are gone (threemaze/link/feed.py) */
  const after = (n: number): ToldEvent[] => session!.events.slice(n)
  function tell(): void {
    if (!session || hasGone) return
    const t = at()
    if (t >= session.faults.crashes) return stop()
    if (isMute()) return
    session.advanceTo(t)
    hear('listens', session.state !== 'idle')
    const said: SessionStateData = session.said(t)
    for (const socket of sockets) {
      if (!socket.client) continue
      const events = after(socket.told)
      socket.told = session.events.length
      socket.push('session.state', { ...said, ...events.length && { events } })
    }
    hear('opens', said.scene === 'loading' || said.scene === 'ready')
    hear('runs', session.states.some(({ state }) => state === 'running'))
    hear('over', session.isOver)
  }
  /** It is gone, and every connection with it */
  function stop(): void {
    if (hasGone) return
    hasGone = true
    for (const socket of [...sockets]) socket.end()
    hear('gone')
  }
  function goOn(): void {
    setTimeout(goOn, TELLS_MS)
    tell()
  }

  return {
    Socket,
    get session() { return session },
    /** Nothing more comes of the one before */
    async begin(options: OptionsV1): Promise<void> {
      const result = await prepare(options.content, options.settings)
      session?.free()
      session = createSessionV1(result, options)
      ;({ askedAt } = options)
      hasGone = false
      heard.clear()
    },
    /** The launcher ends its session, or the start of it: closing the window, or the program */
    end(why: string, how: 'complete' | 'aborted'): void {
      if (!session || session.isOver || hasGone) return
      session.advanceTo(at())
      session.end(at(), how, why, 'launcher')
      tell()
    },
    tell,
    stop,
    /** Plays its session to a time, as if every page had been open all along. `isLate`: the page waits for something that comes in real time */
    async playTo(until: number, pause: () => Promise<unknown> = async () => {}, isLate = () => false): Promise<void> {
      // The page draws what it hears only in between: in the last second it is as it would be if all had gone by itself
      const moments = [...session!.moments.map(t => askedAt + 1000 * t), until - 1000].filter(time => time > Date.now() && time <= until), times = new Set([...moments, until])
      for (let time = Math.ceil(Date.now() / TELLS_MS) * TELLS_MS; time < until; time += until - time > FINE_MS && time - askedAt > 1000 * STARTS.running + 6000 ? COARSE_MS : TELLS_MS) times.add(time)
      for (const time of [...times].sort((a, b) => a - b)) {
        const { size } = heard
        clock.advanceTo(time)
        tell()
        // The page connects to a runtime that has begun to listen, and asks the main process things, in real time
        if (heard.size !== size || moments.includes(time) || isLate()) await pause()
      }
    },
    /** From here on it tells by itself */
    goOn,
  }
}
export type Runtime = ReturnType<typeof createRuntime>
