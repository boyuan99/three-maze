// The control window's end of the link to the rig runtime of v1 (protocol/v1/SPEC.md): a monitor with the operator's token. It has the
// interface of createSessionLink() (sessionLink.js), whose header has the fields and the words, and tells a session in the same way,
// so that a page need not know which version runs.
//
//   const link = createRuntimeLink({ url, token, folder, experiment, animal, design, onLink, onStatus, onEvents, onPositions, onLicks, onStep })
//   link.connect()
//   const { outcome, words, result } = await link.step('reward')
//   link.leave()      // its runtime has gone for good: a session that was going on is over, and nobody knows whether its valve is closed
//
// `url`, `token` and what follows them come from the main process, which has started the runtime: the folder of the session's data, the
// name of the experiment's file, and the animal, null if nobody has said which one it is. The token goes into the first message and
// nowhere else. `design()` gets the text of the experiment that runs, or null; it is asked for once, for what the experiment offers
// (offers.ts).
//
// What it takes care of, as the link of v0.3 does:
// - Old news is not taken for new. A session that starts or runs is 'lost' when nothing has been heard of it for 2.5 s, whether the
//   connection broke or the runtime hangs, until something comes.
// - A lost connection is made again every second, as long as the session is not over. The events that happened meanwhile are given on
//   then, each once: they are numbered. A window that comes in the middle of a session gets those from before: all that became of the
//   trials and their water, all that operators did and all alarms, and of the rest the last 4,000.
// - A step is sent once and never again by itself. Without an answer its outcome is 'unknown', which is not 'refused', until the
//   answer comes after all, or the event of the step, which has the name of this monitor and of the request, also on the next
//   connection. A step is 'done' once the status and the events have what came of it.
// - The runtime tells ten times a second how things stand. A status is given on within 0.1 s of whatever a person would notice, and
//   once a second otherwise.
//
// What v1 knows besides stands in fields of the status of its own (sessionLink.js, from isV1 on). Its events have the kinds of v0.3,
// and these:
//
//   trial_start { world, block, params, factors }    between two trials none runs, and an event then has the number of the last one
//   trial_end        besides: outcome, a name from the experiment or null; world, block, values. `rewarded`: whether water had been
//                    given for it by then; a pulse that ends later has its event later
//   trial_void { why }   the trial does not count, however it ends, and gets no water: `why` in words, such as 'the stimulus stood still'
//   reward           several can belong to one trial. `ms` is how long the valve was open, as measured, or, with `isAsked`, only how
//                    long it was to be; `ul` with a calibration of the valve; `isCut`: it was closed early, and `why`. `n` is the number
//                    of the request in the record
//   world_switch { from, to, spawn, transition }     as the link has it. `isAtStart`: its trial has just begun, and takes place in `to`
//   warning          the alarms of the runtime in the words of alarmWords.ts, with a `code` for those that need a hand; NO_WATER is a
//                    reward of the task or of a button that was refused, `isAtEnd` if only the end of the session kept it back
//   end { endedBy, endReason, error }
//
// and `byHand` where an operator has caused it. The number of a trial is 0 before the first, in a position whenever none runs.
//
// A rehearsal has the fields of one of v0.3, `rehearsal` and `driver`, and walk() and drive() do what they do there. That its walker cannot get
// on is told by an event of the kind `walker` { text }, or by a warning if it has given up.
//
// The steps are those of v0.3, with these differences:
//
//   reward { ms } or { ul }    without either as much as the setting for it says, if there is one, or as the task has given last or, before
//                    its first reward, as its file says, if all of its rewards are of one size (status.reward). Its result has the ms, ul,
//                    isAsked, isCut and why of its event
//   teleport         to the place in this world where the task has put the animal last; that of the start, if it never did
//   set { name, value }        a variable of the task: at once or, if its setting says so (`applies`), from the next trial on
//   run { name }     presses a button of the experiment, by its name in the file (status.actions)
//   run { action }   any action of the protocol, such as { trial: { end: 'by_hand' } } or { switchWorld: 'contextB' }
//   note { text }    up to 500 characters
import { version } from '../../package.json'
import type { AckData, OperatorAction, SessionStateData } from '../protocol/linkTypes.ts'
import { inWords } from './alarmWords.ts'
import { offersIn } from './offers.ts'
import type { Offers } from './offers.ts'
import type { PositionRow } from './plan.ts'
import { createReader, NO_SIZE } from './runtimeNews.ts'
import { failed, wordsOf } from './sessionLink.js'
import type { ExperimentDescription, SessionEvent, SessionStatus, Step } from './sessionLink.js'
import { wakeIn } from './wake.ts'

/** What the main process says of a rig runtime that it has started */
export interface RuntimeAccess { url: string, token: string, folder?: string, experiment?: string, animal?: string | null }
export interface RuntimeLinkOptions extends RuntimeAccess {
  design?(): Promise<string | null | undefined>
  onLink?(state: 'off' | 'connecting' | 'observing' | 'refused' | 'down', words: string): void
  /** `cameAt`: when, as this can wait for its second */
  onStatus?(status: SessionStatus, state: SessionStatus['state'] | 'lost', cameAt: number): void
  onEvents?(events: SessionEvent[]): void
  onPositions?(rows: PositionRow[], world: string): void
  /** So many contacts with the spout have begun in the tenth of a second before `t` */
  onLicks?(count: number, t: number): void
  onStep?(step: Step): void
}

const HELLO = 'hello'
const AGAIN_MS = 1000
const OLD_AFTER_MS = 2500
/** A status that waits for its second is given on as soon as nothing comes any more */
const QUIET_MS = 300
/** The runtime itself waits a second for the stimulus. For the valve it waits as long as the pulse lasts, and so does this */
const ANSWER_WITHIN_MS = 5000
const END_WITHIN_MS = 20_000
/** What came of a step stands in the next message, a tenth of a second later */
const SHOWN_WITHIN_MS = 1000
/** What a runtime said before it went is read in this time, also by a window that hung */
const LEFT_WITHIN_MS = 2000
const NOTE_CHARACTERS = 500

type Outcome = [outcome: Step['outcome'], words: string, answer?: unknown]
/** A step that was sent and of which it is not known yet whether it was done, or whose outcome is not shown yet */
interface Open {
  step: Step
  /** The name of this monitor when it was sent, and that of its request */
  client: string
  id: string
  /** What the answer said, once it is here */
  answer: Outcome | null
  /** It is done only when the session is over */
  isEnd: boolean
  /** How long the valve is to be open for it */
  ms: number | undefined
  timer: ReturnType<typeof setTimeout> | undefined
  finish(outcome: Step['outcome'], words: string, result?: object): void
}
type Asked = { action: OperatorAction, trial?: number } | { why: string }

const isGoingOn = (status: SessionStatus | null): boolean => status?.state === 'starting' || status?.state === 'running'
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** What a person notices, for a status that does not wait for its second */
const signOf = ({ state, isArmed, driver, scene, world, block, taskState, heldBy, blackBy, trials, rewards, manualRewards, waterRefused, valve, steps, window, variables, settings, reward, offers }: SessionStatus): string =>
  JSON.stringify([state, isArmed, driver, scene, world, block, taskState, heldBy, blackBy, trials, rewards, manualRewards, waterRefused, valve, steps, window.warnings, variables, settings, reward, !offers])

/** What an error of the runtime makes of a step (section 12 of the protocol) */
function refusedBy({ code, message }: { code: string, message: string }): Outcome {
  if (code === 'no_answer') return ['unknown', `${inWords(message)}. Look at the events before you repeat it`]
  if (code === 'internal') return failed({ code: 'INTERNAL_ERROR', message }) as Outcome
  return ['refused', inWords(message)]
}

export function createRuntimeLink({ url, token, folder, experiment, animal, design, onLink, onStatus, onEvents, onPositions, onLicks, onStep }: RuntimeLinkOptions) {
  let socket: WebSocket | null = null
  let isOn = false
  /** The runtime has closed the last connection with words */
  let isRefused = false
  /** Its last words may still be on their way */
  let isLeaving = false
  /** By the welcome: the name of this monitor, '' without a connection */
  let client = ''
  let again: ReturnType<typeof setTimeout> | undefined, gone: ReturnType<typeof setTimeout> | undefined, quiet: ReturnType<typeof setTimeout> | undefined
  /** Takes back the timer after which a session of which nothing is heard is lost. It comes in time also while nobody sees the window */
  let old = () => {}
  let newest: SessionStateData | null = null
  let status: SessionStatus | null = null // the newest, and the one that was given on last
  let given: SessionStatus | null = null
  let cameAt = 0, givenAt = 0, sign = ''
  let steps = 0
  const open = new Set<Open>()
  /** What came of the water that operators have asked for, by the number that the answer to it has as well */
  const byHand = new Map<number, SessionEvent>()
  /** The questions whether the walker may roll the ball, by their ids. They are no steps: what comes of one the status has */
  const walking = new Map<string, (outcome: Outcome) => void>()
  let drives = 0
  let offers: Offers | undefined, hasAsked = false
  const reader = createReader({ folder, experiment, animal, sentAt: (by, id) => [...open].find(one => one.client === by && one.id === id)?.step.sentAt, offers: () => offers })

  // ---- what comes ----

  function give(state: SessionStatus['state'] | 'lost' = status!.state): void {
    clearTimeout(quiet)
    if (state !== 'lost') {
      given = status
      givenAt = Date.now()
      sign = signOf(status!)
    }
    onStatus?.(given!, state, cameAt)
  }

  function takeState(data: SessionStateData): void {
    const now = Date.now(), { status: next, isNew, events, positions, requests, licks } = reader.read(data)
    if (!next) return
    newest = data
    status = next
    cameAt = now
    if (data.state === 'running') void lookIntoFile()
    if (isNew) give()
    for (const event of events) if (event.kind === 'reward' && event.manual) byHand.set(event.n, event)
    if (events.length) onEvents?.(events)
    if (!isNew && (events.length > 0 || Math.abs(now - givenAt) > 950 || signOf(next) !== sign)) give()
    for (const { world, rows } of positions) onPositions?.(rows, world)
    if (licks) onLicks?.(licks, now)
    for (const { client: by, id, outcome, reason = '' } of requests) {
      const its = [...open].find(one => one.client === by && one.id === id && !one.answer)
      if (its && outcome === 'done') its.answer = ['done', '']
      else if (its && outcome === 'refused') its.answer = ['refused', inWords(reason)]
    }
    for (const one of open) if (one.answer && (!one.isEnd || !isGoingOn(next))) settle(one)
    waitForNews()
  }

  async function lookIntoFile(): Promise<void> {
    if (hasAsked) return
    hasAsked = true
    try {
      const text = await design?.()
      if (text) offers = offersIn(text)
    } catch (error) {
      console.error('What the experiment offers cannot be read from its file:', error)
    }
  }

  function waitForNews(): void {
    clearTimeout(quiet)
    old()
    if (status !== given) quiet = setTimeout(give, QUIET_MS)
    if (isGoingOn(status)) old = wakeIn(OLD_AFTER_MS, () => give('lost'))
  }

  /** The step is over as its answer says, with what the runtime told since */
  function settle(one: Open): void {
    const [outcome, words, answer] = one.answer!
    one.answer = null
    if (outcome !== 'done') return one.finish(outcome, words)
    if (one.step.action !== 'reward') return one.finish(outcome, words, {})
    const { cmd_id: number = 0, width_us: width, outcome: came } = (answer ?? {}) as AckData, isMeasured = typeof width === 'number'
    // The event may not have come. Where nobody has measured the pulse, it is the length that was asked for
    const { ms, ul, isAsked, isCut, why }: Partial<SessionEvent> = byHand.get(number) ?? { ms: isMeasured ? Math.round(width / 100) / 10 : one.ms, isAsked: !isMeasured, isCut: came === 'truncated' }
    one.finish(outcome, words, { ms, ...(ul !== undefined && { ul }), ...(isAsked && { isAsked }), ...(isCut && { isCut }), ...(why && { why }), n: status?.manualRewards })
  }

  function answered(id: string, answer: Outcome): void {
    walking.get(id)?.(answer)
    const one = [...open].find(its => its.client === client && its.id === id)
    if (!one || one.answer) return
    one.answer = answer
    if (answer[0] !== 'done') return settle(one)
    if (one.isEnd) return
    clearTimeout(one.timer)
    one.timer = setTimeout(() => settle(one), SHOWN_WITHIN_MS)
  }

  function take({ type, t, re, data }: { type: string, t: number, re?: string, data: Record<string, any> }): void {
    reader.hears(t)
    if (type === 'session.state') takeState(data as SessionStateData)
    else if (type === 'welcome') {
      client = data.client_id
      if (data.operator) onLink?.('observing', '')
      else onLink?.('refused', 'This window may only look on: the backend does not take its token')
    } else if (type === 'ack' && re) answered(re, ['done', '', data])
    else if (type === 'error') {
      if (re === HELLO || !client) {
        isRefused = true
        onLink?.('refused', inWords(data.message))
      }
      else if (re) answered(re, refusedBy(data as { code: string, message: string }))
    }
  }

  // ---- the connection ----

  const send = (its: WebSocket, type: string, id: string, data: object) => its.send(JSON.stringify({ type, t: Math.round(performance.now() * 1000), id, data }))

  function connectNow(): void {
    const own = socket = new WebSocket(url)
    isRefused = false
    own.onopen = () => send(own, 'hello', HELLO, {
      protocol: 'three-maze/link', version: '1.0', role: 'monitor', client: { impl: 'three-maze-control-window', version }, operator_token: token
    })
    own.onmessage = ({ data }) => {
      if (own !== socket) return
      try {
        take(JSON.parse(String(data)))
      } catch (error) {
        console.error('A message of the rig runtime cannot be understood:', error)
      }
    }
    own.onclose = () => { if (own === socket) lose() }
  }

  const giveUp = (one: Open): void => one.finish(...failed({ code: 'CLOSED' }))

  /** The connection is gone, and with it every answer that has not come. That the session is ending was an answer: the next connection tells when it is over */
  function lose(): void {
    socket = null
    client = ''
    for (const one of open) {
      if (one.answer && !one.isEnd) settle(one)
      else if (one.step.outcome === 'sent' && !one.answer) giveUp(one)
    }
    for (const end of walking.values()) end(failed({ code: 'CLOSED' }) as Outcome)
    if (isLeaving) return left()
    if (!isOn) return
    if (status && !isGoingOn(status)) {
      // Nothing more comes of a session that is over
      isOn = false
      onLink?.('off', '')
      return
    }
    if (!isRefused) onLink?.('down', 'The backend does not answer')
    again = setTimeout(connectNow, AGAIN_MS)
  }

  /** Nothing more comes of its runtime. What was going on is over, and nobody knows how it ended */
  function left(): void {
    const wasGoingOn = isGoingOn(status)
    isLeaving = false
    clearTimeout(gone)
    void disconnect()
    clearTimeout(quiet)
    old()
    if (!wasGoingOn) return
    for (const one of open) if (one.step.outcome === 'sent') giveUp(one) // an end that had begun
    const { state, valve, simulated = [], rehearsal } = status!
    status = {
      ...status!, state: 'failed', endedAt: cameAt, error: 'The rig runtime has stopped during this session. Its folder has what was written until then.',
      // It closes the valve before it says that the session is over. A valve can stay open when its program is killed (docs/rig-file-v1.md, A valve that may be open)
      ...state === 'running' && valve.available && !rehearsal && !simulated.includes('reward') && { valve: { ...valve, mayBeOpen: true } }
    }
    give()
  }

  async function disconnect(): Promise<void> {
    const own = socket
    isOn = false
    clearTimeout(again)
    if (own) lose()
    onLink?.('off', '')
    if (!own || own.readyState === 3) return
    await new Promise((resolve) => {
      own.onclose = resolve
      own.close()
    })
  }

  // ---- the steps ----

  const rewardOf = ({ ms, ul }: { ms?: number, ul?: number }): { ms?: number, ul?: number } => ms !== undefined || ul !== undefined ? { ms, ul } : status?.reward ?? {}

  function commandOf(action: string, args: Record<string, any>): Asked {
    const { task } = newest?.telemetry ?? {}, trial = args.trial ?? task?.trial ?? 0
    switch (action) {
      case 'reward': {
        const { ms, ul } = rewardOf(args)
        if (ms !== undefined) return { action: { reward: { durationMs: ms } } }
        return ul !== undefined ? { action: { reward: { volumeUl: ul } } } : { why: NO_SIZE }
      }
      // For the trial that the page shows: another one may have begun since
      case 'teleport': return { action: { teleport: args.to && args.to !== 'start' ? args.to : task?.spawn ?? 'start' }, trial }
      case 'freeze': return { action: { freeze: args.on === true } }
      case 'display': return { action: { display: args.blank === true ? 'blank' : 'on' } }
      case 'set': return { action: { set: { [args.name]: args.value } } }
      case 'note': {
        const text = String(args.text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim()
        if (!text) return { why: 'A note needs a text' }
        return text.length > NOTE_CHARACTERS ? { why: `A note can have ${NOTE_CHARACTERS} characters, and this one has ${text.length}` } : { action: { note: { text } } }
      }
      case 'mark': return { action: { mark: args.label ? { label: args.label } : {} } }
      case 'endSession': return { action: { endSession: {} } }
      case 'run':
        if (!isObject(args.action)) {
          const button = offers?.buttons.find(({ name }) => name === args.name)
          return button ? { action: { press: button.name }, ...button.isOfTrial && { trial } } : { why: `The experiment offers no action ${args.name ?? ''}`.trim() }
        }
        return { action: args.action as OperatorAction, ...('trial' in args.action || args.trial !== undefined) && { trial } }
      default: return { why: `There is no step ${action}` }
    }
  }

  return {
    /** Connects and stays connected until disconnect(), or until the session is over */
    connect(): void {
      if (isOn) return
      isOn = true
      onLink?.('connecting', '')
      connectNow()
    },

    /** Leaves the session as it is. What is known of it becomes old */
    disconnect,

    /** Its runtime has gone for good. A session that was going on is over once all is read that it still said */
    leave(): void {
      if (isLeaving) return
      if (!socket || socket.readyState !== 1) return left()
      isLeaving = true
      gone = setTimeout(left, LEFT_WITHIN_MS)
    },

    /**
     * Sends a step and waits for its outcome. It never throws
     */
    step(action: string, args: Record<string, any> = {}): Promise<Step> {
      const id = `s${++steps}`, first: Step = { id: steps, action, args, sentAt: Date.now(), outcome: 'sent', words: '', result: null }
      const asked = commandOf(action, args)
      const refused = (words: string): Step => {
        const step: Step = { ...first, outcome: 'refused', words }
        onStep?.(step)
        return step
      }
      if (!socket || !client || socket.readyState !== 1) return Promise.resolve(refused(wordsOf({ code: 'NOT_SENT' })))
      if ('why' in asked) return Promise.resolve(refused(asked.why))
      // Of a reward, or a flush of the line, which has its answer once the valve has closed
      const ms = Object.values(asked.action).map(value => isObject(value) ? value.durationMs : undefined).find(value => typeof value === 'number') as number | undefined
      return new Promise((resolve) => {
        const one: Open = {
          step: first, client, id, answer: null, isEnd: action === 'endSession', ms, timer: undefined,
          finish(outcome, words, result) {
            clearTimeout(one.timer)
            if (outcome !== 'unknown') open.delete(one)
            one.step = { ...one.step, outcome, words, result: result ?? null }
            onStep?.(one.step)
            resolve(one.step)
          }
        }
        open.add(one)
        onStep?.(first)
        one.timer = setTimeout(() => one.finish(...failed({ code: 'TIMEOUT' })), one.isEnd ? END_WITHIN_MS : ANSWER_WITHIN_MS + (ms ?? 0))
        send(socket!, 'command', id, asked)
      })
    },

    /** What a start would give the backend of v0.3 tells. This runtime has one session, and that comes first */
    describe: async (_file?: string): Promise<{ description: ExperimentDescription | null, words: string }> =>
      ({ description: null, words: 'A session is running, and it comes first. Ask again when it is over' }),
    /** In a rehearsal: lets the walker move the animal, or stops it. The status says as `driver` what moves it. It never throws */
    walk: (on: boolean) => new Promise<{ outcome: Outcome[0], words: string }>((resolve) => {
      if (!socket || !client || socket.readyState !== 1) return resolve({ outcome: 'refused', words: wordsOf({ code: 'NOT_SENT' }) })
      const id = `w${++steps}`, late = setTimeout(() => end(failed({ code: 'TIMEOUT' }) as Outcome), ANSWER_WITHIN_MS)
      function end([outcome, words]: Outcome): void {
        clearTimeout(late)
        walking.delete(id)
        resolve({ outcome, words })
      }
      walking.set(id, end)
      send(socket, 'command', id, { action: { walker: { on } } })
    }),
    /** In a rehearsal: how the ball rolls for the next half second, for attachDrive() of drive.js. What is not taken is lost */
    drive({ forward = 0, left = 0, turn = 0 }: { forward?: number, left?: number, turn?: number }): void {
      if (socket && client && socket.readyState === 1) send(socket, 'command', `d${++drives}`, { action: { drive: { forward, left, turn } } })
    }
  }
}
export type RuntimeLink = ReturnType<typeof createRuntimeLink>
