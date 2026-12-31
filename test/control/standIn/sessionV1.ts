// A pretended session of v1 as its rig runtime has it (protocol/v1/SPEC.md). A simulated animal runs the task of a real experiment in the
// experiment's own worlds, by the code of the motion worker (src/task, src/motion) and the walker of the scene designer: so its trials, blocks,
// outcomes, worlds and values are those that a session would have. Ball, valve, files and stimulus are pretended, with all that can go wrong
// with them. It goes sample by sample to the time that is asked for, always the same way for one seed. runtime.ts makes messages of it.
//
// In a rehearsal the walker of the real one rolls the ball, or a person with the keys (src/rehearsal, threemaze/runtime/rehearsal.py).
//
// Its times are s after Run was pressed.
import RAPIER from '@dimforge/rapier3d-compat'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import type { CompileResult } from '../../../src/compiler/ir.ts'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import { rigFacts, walkableMap } from '../../../src/designer/analysis/index.ts'
import { createBody } from '../../../src/designer/walk/body.ts'
import type { WalkSession } from '../../../src/designer/walk/session.ts'
import { createWalker } from '../../../src/designer/walk/walker.ts'
import { createWays } from '../../../src/designer/walk/ways.ts'
import type { Ways } from '../../../src/designer/walk/ways.ts'
import type { Action } from '../../../src/experiment/types.ts'
import { createMotionCore } from '../../../src/motion/core.ts'
import type { MotionEvent } from '../../../src/motion/core.ts'
import { experimentId, linkEvent, linkTaskEvent } from '../../../src/motion/link.ts'
import type { Arrival } from '../../../src/motion/link.ts'
import type { EventData, OperatorAction, Position, SessionStateData, TaskValues, Telemetry, ToldEvent, ToldRequest } from '../../../src/protocol/linkTypes.ts'
import { createAtTheBall } from '../../../src/rehearsal/atTheBall.ts'
import { FULL_SPEED, FULL_TURN } from '../../../src/rehearsal/port.ts'
import type { Parts, ToWalker } from '../../../src/rehearsal/port.ts'
import { createWalkerSide } from '../../../src/rehearsal/walkerSide.ts'
import { createCoreTask } from '../../../src/task/coreTask.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'

/** What goes wrong, s after Run was pressed */
export interface FaultsV1 {
  /** No sample comes; its stream breaks for good; so many samples are lost then */
  gaps: Array<{ from: number, to: number }>
  streamFails: number
  lost: Array<readonly [t: number, count: number]>
  /** Frames that come late; the clock of the frames fails; the stimulus falls behind for a moment */
  late: number[]
  clockFails: number
  worker: number
  /** The valve may be open; there is none, or none that answers; somebody has measured how much water it gives */
  openFrom: number
  valve: boolean
  isCalibrated: boolean
  /** How long it may be open in the whole session, and for one reward, ms */
  mostMs: number
  longestMs: number
  /** A trial that is open then does not count; the first pulse that begins after it is cut short */
  voids: number[]
  cuts: number[]
  /** The disk is full */
  full: number
  /** Nothing is heard of the runtime; it has crashed */
  goneFrom: number
  crashes: number
  /** The start gets no further; it fails */
  hold: 'configured' | 'armed' | 'loading' | 'ready' | ''
  fails: { after: number, reason: string } | null
  /** The session ends by itself, for a reason in the words of the runtime or the launcher */
  breaks: { at: number, reason: string, by: SessionStateData['ended_by'] } | null
  /** A mistake in the experiment stops its task */
  taskFails: { at: number, message: string } | null
  /** The data of a rehearsal cannot go where the rig file says */
  noPlace: boolean
  /** Steps that nobody answers, and those that are refused, with the words of the runtime */
  silent: string[]
  refused: Record<string, string>
}
export interface OptionsV1 {
  /** The name of the experiment's file without its ending, and its text */
  name: string
  content: string
  askedAt: number
  /** With what it starts, by the names of its settings */
  settings?: Readonly<Record<string, number>>
  seed?: number
  faults?: Partial<FaultsV1>
  /** Without the rig: whoever takes it moves the animal */
  rehearsal?: boolean
  /** What of the rig is only simulated */
  simulated?: NonNullable<SessionStateData['simulated']>
  /** cm/s, and the share of its choices that are wrong */
  pace?: number
  mistakes?: number
  /** What an operator has done before the page was opened */
  script?: ReadonlyArray<readonly [t: number, action: OperatorAction]>
  /** The operator has ended it then */
  endsAt?: number
}

/** The course of a start: the runtime listens, the ball has answered, the window of the stimulus loads, its pictures are there, and the clock of its frames has been checked */
export const STARTS = { configured: 1.2, armed: 2.9, loading: 3.3, ready: 4.7, running: 9.8 } as const
/** Between two samples that move the animal, s. The ball says that it sends more */
const PERIOD = 0.05, SAMPLES = 250
const GAP_MS = 250
const ML = [[20, 1.2], [70, 5.575], [150, 12.6], [300, 26.1]] as const
const WELL: FaultsV1 = {
  gaps: [], streamFails: Infinity, lost: [], late: [], clockFails: Infinity, worker: Infinity, openFrom: Infinity, valve: true, isCalibrated: false, mostMs: 60_000, longestMs: 300, voids: [], cuts: [],
  full: Infinity, goneFrom: Infinity, crashes: Infinity, hold: '', fails: null, breaks: null, taskFails: null, noPlace: false, silent: [], refused: {},
}
const DISK = "can no longer be written, its lines from now on are lost: OSError: [Errno 28] No space left on device"
/** How long it drinks, grooms itself, and stops on its way, s; and how often it does that, in a second */
const DRINKS = [1.2, 2.8] as const, GROOMS = [4, 14] as const, STOPS = [0.3, 2.6] as const, OFTEN = 0.13
/** So long a word on how the ball is to roll counts, s */
const HOLDS = 0.5

const volumeOf = (ms: number): number => {
  const i = Math.max(1, ML.findIndex(([at]) => at >= ms)), [a, b] = [ML[i - 1]!, ML[i] ?? ML.at(-1)!]
  return Math.round(1000 * (a[1] + (b[1] - a[1]) * (ms - a[0]) / (b[0] - a[0] || 1))) / 1000
}
const widthOf = (ul: number): number => {
  const i = Math.max(1, ML.findIndex(([, at]) => at >= ul)), [a, b] = [ML[i - 1]!, ML[i] ?? ML.at(-1)!]
  return Math.round(1000 * (a[0] + (b[0] - a[0]) * (ul - a[1]) / (b[1] - a[1] || 1))) / 1000
}
/** What the runtime writes for a time: '900 ms', '321.4 ms' */
const msWords = (ms: number): string => `${Math.round(10 * ms) / 10} ms`

const known = new Map<string, Promise<CompileResult>>()
/** Compiles it once for all sessions of a page */
export function prepare(content: string, settings?: OptionsV1['settings']): Promise<CompileResult> {
  const key = content + JSON.stringify(settings ?? {})
  if (!known.has(key)) {
    known.set(key, RAPIER.init().then(() => {
      const result = compileExperiment(JSON.parse(content), { rapierVersion: RAPIER.version(), variables: settings })
      if (!result.ok) throw new Error(result.diagnostics.map(({ message }) => message).join(' '))
      return result
    }))
  }
  return known.get(key)!
}

interface Pulse { n: number, source: 'task' | 'operator', button?: string, from: number, to: number, ms: number, ul: number | undefined, trial: number | undefined, over(outcome: 'done' | 'truncated'): void }

/** `result`: of prepare() */
export function createSessionV1(result: CompileResult, { name, askedAt, seed = 5, faults, rehearsal = false, simulated = rehearsal ? ['motion', 'reward'] : undefined, pace = 26, mistakes = 0.2, script = [], endsAt = Infinity }: OptionsV1) {
  const wrong: FaultsV1 = { ...WELL, ...faults }, ir = result.ir!, rig = rigFacts({ samplePeriodS: PERIOD }), { fraction: random } = createSplitMix64(seed), todo = [...script].sort((a, b) => a[0] - b[0])
  const session = `ses-${new Date(askedAt).toISOString().replace(/\D/g, '').slice(0, 14).replace(/^(\d{8})/, '$1T')}_${simulated ? 'rig-sim' : 'rig-2'}`
  /** Of the runtime, whose clock counts from no particular moment */
  const usAt = (t: number) => Math.round(7e9 + 1e6 * t)

  // ---- where the animal is, and what its task does ----
  const bodies = Object.fromEntries(Object.entries(result.worlds).map(([id, scene]) => [id, createBody(RAPIER, scene, rig.eyeHeight)]))
  const pending: EventData[] = [], task: Partial<NonNullable<Telemetry['task']>> = {}
  let k = 0, said = 0, arrival: (Arrival & { world: string }) | null = null, began: Arrival = { cause: 'teleport' }, ended: { reason: string } | null = null
  const onEvent = (event: MotionEvent): void => {
    if (event.type === 'teleport') [began, arrival] = [arrival ?? { cause: 'teleport' }, null]
    const data = linkEvent(event, core.world, began)
    if (data && data !== 'unstamped') pending.push(data)
  }
  /** The button whose actions are being done */
  let button: string | undefined
  const by = ({ source, button }: TaskRecord) => ({ ...source && { source }, ...button !== undefined && { button } })
  function log(record: TaskRecord): void {
    button = record.button
    said++
    if (record.type === 'world' && record.edge === 'switch') arrival = { world: record.to, cause: 'world_switch', spawn: record.spawn, ...by(record) }
    else if (record.type === 'action' && 'teleport' in record.action) arrival = { world: core.world, cause: 'teleport', spawn: record.action.teleport, ...by(record) }
    const data = linkTaskEvent(record, record.type === 'world' && record.edge === 'switch' ? record.from : core.world)
    if (data) pending.push(data)
    if (record.type === 'end') ended = { reason: record.reason }
  }
  const { initialWorld } = ir, startYaw = ir.worlds[initialWorld]!.spawns.start!.yaw, first = bodies[initialWorld]!
  const createCore = (_: number, onEvent: (event: MotionEvent) => void, { log }: { log(record: TaskRecord): void }) => ir.task ? createCoreTask({
    task: ir.task, worlds: bodies, initialWorld, yaw: startYaw, epoch: 0, onEvent, log,
    reward: (amount, _, trial) => ask(button === undefined ? 'task' : 'operator', 'durationMs' in amount ? { ms: amount.durationMs } : { ul: amount.volumeUl }, trial ?? undefined, undefined, button),
  }) : { ...createMotionCore({ mover: first.mover, zones: first.zones, yaw: startYaw, epoch: 0, onEvent }), engine: null, world: initialWorld, perform: undefined }

  // ---- who rolls the ball of a rehearsal ----
  const port: Pick<MessagePort, 'postMessage' | 'onmessage'> = { postMessage: (message: ToWalker) => toWalker(structuredClone(message)), onmessage: null }
  const toWalker = rehearsal ? createWalkerSide({ experiment: ir, eyeHeight: rig.eyeHeight, seed }, data => port.onmessage!.call(port as MessagePort, { data } as MessageEvent)) : () => {}
  const ball = createAtTheBall(port, () => ({ tellTrouble(what) { pending.push({ kind: 'walker', seq: k, epoch: plain.epoch, t_dev_us: Math.round(1e6 * PERIOD * k), world: plain.world, ...what }) } }), () => 1000 * sampleT)
  let walks = false, rolls: { parts: Parts, until: number } | null = null
  const driver = (t: number) => walks ? 'walker' as const : rolls && rolls.until > t ? 'keys' as const : undefined
  function roll(parts: Parts, t: number): void { rolls = parts.forward || parts.left || parts.turn ? { parts, until: t + HOLDS } : null }
  /** What it has rolled since the last sample */
  function rolled(t: number): [forward: number, left: number, turn: number] {
    ball.rehearsal.driver(driver(t))
    const wanted = walks && ball.rehearsal.drive()
    if (wanted) roll(wanted, t)
    if (!driver(t) || !rolls) return [0, 0, 0]
    const { forward, left, turn } = rolls.parts, way = PERIOD * FULL_SPEED / Math.max(1, Math.hypot(forward, left))
    return [way * forward, way * left, PERIOD * FULL_TURN * turn]
  }

  const core = (rehearsal ? ball.witnessed(createCore, initialWorld) as typeof createCore : createCore)(0, onEvent, { log })
  const plain = core as Pick<typeof core, 'apply'> & { readonly world: string, readonly yaw: number, readonly epoch: number, readonly freeze: { fwd: boolean } }
  const body = () => bodies[plain.world]!

  // ---- the animal ----
  /** What the walker looks at of a walk (src/designer/walk/session.ts) */
  const walk = {
    task: ir.task, engine: core.engine, bodies, zonesIn: (world: string) => Object.keys(bodies[world]!.world.zones),
    get world() { return plain.world },
    get place() { const { x, z, feetY } = body().mover; return { world: plain.world, x, z, feetY, yaw: plain.yaw } },
    get airborne() { return body().mover.airborne },
    get frozen() { return plain.freeze.fwd },
    get samples() { return k },
    get seconds() { return Math.max(0, k - 1) * PERIOD },
    get epoch() { return plain.epoch },
    get zones() { return body().zones.inside },
    get events() { return [{ n: said }] },
  } as unknown as WalkSession
  const ways = new Map<string, Ways>(), waysOf = (id: string): Ways => {
    if (!ways.has(id)) {
      const scene = result.worlds[id]!.ir!
      ways.set(id, createWays(scene.world, walkableMap(scene, rig, { from: Object.keys(scene.world.spawns) }), rig))
    }
    return ways.get(id)!
  }
  const walker = createWalker(walk, waysOf, PERIOD, { pace, mistakes, seed })
  walker.send({ kind: 'task' })
  ball.heard({ state: 'running', device: { period_us: 1e6 * PERIOD } } as Parameters<typeof ball.heard>[0])
  /** It stands until then: it drinks, or grooms itself */
  let standsUntil = 0, groomsAt = 40 + 60 * random()
  const between = ([from, to]: readonly [number, number]) => from + (to - from) * random()

  // ---- what is told of it ----
  const events: ToldEvent[] = [], states: NonNullable<SessionStateData['states']> = [], unwritten: string[] = []
  let positions: Position[] = [], state: SessionStateData['state'] = 'idle', reason = '', endedBy: SessionStateData['ended_by'], openTrial: number | undefined, trialFrom = 0, last: { epoch: number, x: number, z: number } | null = null
  const counts = { samples: 0, lost: 0, gaps: 0, trials: 0, falls: 0, distance: 0, asked: 0, given: 0, licks: 0, bytes: 0, late: 0, frames: 0 }
  /** The event of a fall, as long as the animal has not sunk by 0.3 cm, and from where */
  let overEdge: EventData | null = null, stoodAt = Infinity
  let sampledAt: number | null = null, posedAt: number | null = null, hasFailed = false
  const tell = (t: number, what: Omit<ToldEvent, 'n' | 't_us' | 'trial'>, trial = task.trial) => { events.push({ n: events.length + 1, t_us: usAt(t), ...trial !== undefined && { trial }, ...what }) }
  const alarm = (t: number, source: string, code: string, words: string, about?: string) => tell(t, { alarm: { source, code, reason: words, ...about && { about } } })
  function enter(next: NonNullable<SessionStateData['states']>[number]['state'], t: number, why = ''): void {
    state = next
    reason = why
    states.push({ state: next, t_us: usAt(t), ...why && { reason: why } })
  }
  const asks = (what: 'held_by' | 'black_by', who: 'operator' | 'task' | 'transition', on: boolean) => {
    const others = ((task[what] ?? []) as string[]).filter(one => one !== who), all = on ? [...others, who].sort() : others
    if (all.length) Object.assign(task, { [what]: all })
    else delete task[what]
  }
  /** As the runtime follows the task (threemaze/link/telemetry.py), and tells of it (feed.py) */
  function takeEvent(data: EventData, t: number): void {
    // What a button does is the task's own
    const { button } = data, source = button === undefined ? (data as { source?: 'operator' }).source : undefined, by = source ?? 'task'
    if (data.kind === 'world_switch') Object.assign(task, { world: data.to, spawn: data.spawn })
    else if (!['task_event', 'trial_end', 'zone', 'land', 'guard'].includes(data.kind)) task.world = data.world!
    if (data.kind === 'teleport_applied' && data.spawn !== undefined && !source) task.spawn = data.spawn
    else if (data.kind === 'freeze') asks('held_by', by, data.freeze)
    else if (data.kind === 'display') asks('black_by', by, data.display === 'blank')
    else if (data.kind === 'world_switch') asks('held_by', 'transition', 'motion' in data.transition && data.transition.motion === 'freeze')
    else if (data.kind === 'task_end' || (data.kind === 'task_event' && data.event === 'world:switched')) asks('held_by', 'transition', false)
    else if (data.kind === 'task_state') task.state = data.state
    else if (data.kind === 'variables' && 'waits' in data) {
      const waits = Object.entries({ ...task.waits, ...data.values }).filter(([name, value]) => value !== task.variables?.[name])
      delete task.waits
      if (waits.length) task.waits = Object.fromEntries(waits)
    } else if (data.kind === 'variables') task.variables = { ...task.variables, ...data.values }
    else if (data.kind === 'reward' && !data.source) task.reward = 'duration_ms' in data ? { duration_ms: data.duration_ms! } : { volume_ul: data.volume_ul! }
    else if (data.kind === 'fall') {
      overEdge = data
      return
    }
    if (data.kind === 'trial_start' || data.kind === 'trial_end') {
      const { block } = data
      task.trial = data.trial
      delete task.block
      delete task.trial_since_us
      if (block !== null) task.block = block
      if (data.kind === 'trial_start') {
        Object.assign(task, { trial_since_us: usAt(t), variables: { ...data.variables as TaskValues } })
        delete task.waits
        openTrial = data.trial
        trialFrom = k
      } else {
        openTrial = undefined
        counts.trials++
      }
    }
    if (!['trial_start', 'trial_end', 'reward', 'task_state', 'world_switch', 'teleport_applied', 'display', 'freeze', 'walker', 'task_fault', 'task_end'].includes(data.kind)) return
    tell(t, { event: data, ...data.kind === 'trial_end' && { lasted_us: Math.round(1e6 * PERIOD * (k - trialFrom)) } })
  }

  // ---- the valve ----
  const water = { openMs: 0, rewards: 0, manual: 0, refused: 0, ul: 0 }, pulses: Pulse[] = []
  /** The trials that do not count, and so get no water */
  const voided = new Set<number>(), cuts = [...wrong.cuts]
  let freeAt = 0, asked = 0, sampleT = 0, given = 0
  const promised = () => pulses.reduce((sum, { ms }) => sum + ms, 0)
  /** The words of threemaze/runtime/water.py */
  function hindrance(meansNow: boolean, ms: number, ul: number | undefined, t: number, trial?: number): string {
    if (!wrong.valve) return 'This rig has no valve: its rig file binds no device to the role reward.'
    if (state === 'stopping') return 'The session is ending.'
    if (trial !== undefined && voided.has(trial)) return `Trial ${trial} does not count: nothing was heard of the motion worker for 0.2 s.`
    if (ul !== undefined && !wrong.isCalibrated) return `The rig file has no calibration of the valve, so nobody knows how long ${ul} \u00b5l take. Write what you have measured into it, "calibration": {"valve": {"points": [[ms, ul], ...]}}, or give the reward in milliseconds (durationMs).`
    if (t >= wrong.openFrom) return 'The valve may still be open from the pulse before: look at it first.'
    if (ms > wrong.longestMs) return `A pulse of ${msWords(ms)} is too long for this rig, whose valve may be open for ${msWords(wrong.longestMs)} at a time (safety.reward.maxPulseMs).`
    const left = Math.max(0, wrong.mostMs - water.openMs - promised())
    if (ms > left) return `The valve may be open for ${msWords(wrong.mostMs)} in a session, of which ${msWords(left)} are left (safety.reward.maxTotalMsPerSession).`
    if (meansNow && t < freeAt) return pulses.length ? 'The valve is busy with another pulse.' : `The last pulse has just ended: this rig keeps ${GAP_MS} ms between two (safety.reward.minIntervalMs).`
    return ''
  }
  /** Of the task or an operator; '' if the valve opens for it, or why not */
  function ask(source: Pulse['source'], size: { ms?: number, ul?: number }, trial?: number, over: Pulse['over'] = () => {}, button?: string): string {
    const t = sampleT, { ul } = size, ms = size.ms ?? (wrong.isCalibrated ? widthOf(ul!) : 0), why = hindrance(source === 'operator' && button === undefined, ms, ul, t, trial), n = ++asked
    if (source === 'task') counts.asked++
    if (why) {
      if (source === 'task') water.refused++
      outcome(t, { n, source, button, trial }, { outcome: 'refused', width_us: null, commanded_us: ul === undefined || wrong.isCalibrated ? Math.round(1000 * ms) : null, reason: why })
      if (source === 'task' && wrong.valve) alarm(t, 'reward', 'reward_not_given', `A reward of the task was not given: ${why}`)
      return why
    }
    const from = Math.max(t, freeAt)
    pulses.push({ n, source, button, from, to: from + ms / 1000, ms, ul, trial, over })
    freeAt = from + (ms + GAP_MS) / 1000
    return ''
  }
  function outcome(t: number, { n, source, button, trial }: Pick<Pulse, 'n' | 'source' | 'button' | 'trial'>, more: object): void {
    tell(t, { event: { kind: 'output', seq: k, epoch: plain.epoch, t_dev_us: Math.round(1e6 * PERIOD * k), world: plain.world, cmd_id: n, action: 'reward', source, ...button !== undefined && { button }, ...trial !== undefined && { trial }, ...more } as EventData })
  }
  function finish(pulse: Pulse, t: number, isCut = false): void {
    const ms = isCut ? Math.max(0, Math.round(1000 * (t - pulse.from))) : pulse.ms, ul = wrong.isCalibrated ? volumeOf(ms) : undefined, own = pulse.source === 'operator'
    pulses.splice(pulses.indexOf(pulse), 1)
    water.openMs += ms
    water.ul += ul ?? 0
    // One that was cut short is among neither
    if (!isCut && own) water.manual++
    else if (!isCut) [water.rewards, counts.given] = [water.rewards + 1, counts.given + 1]
    const reason = state === 'stopping' ? 'The session ended during the pulse.' : 'Its device has closed the valve too early.'
    outcome(t, pulse, { outcome: isCut ? 'truncated' : 'done', width_us: Math.round(1000 * ms), commanded_us: Math.round(1000 * pulse.ms), ...ul !== undefined && { volume_ul: ul }, ...isCut && { reason } })
    given = ms
    pulse.over(isCut ? 'truncated' : 'done')
    if (rehearsal) return
    // The animal comes to drink, and licks
    standsUntil = t + between(DRINKS)
    licks.push(...Array.from({ length: 5 + Math.floor(6 * random()) }, (_, i) => t + 0.12 + 0.13 * i))
  }
  let licks: number[] = []

  // ---- one sample ----
  /** Once each, what goes wrong at a time */
  const happens = [
    { at: wrong.streamFails, run: (t: number) => { hasFailed = true; alarm(t, 'device', 'stream_failed', "the motion device's stream failed: reading the port failed: SerialException: ClearCommError failed (PermissionError(13, 'Access is denied.', None, 5))") } },
    { at: wrong.clockFails, run: (t: number) => alarm(t, 'render', 'frame_clock', 'the frame clock did not pass its check: 47.2 frames per second on a display of 60 Hz') },
    { at: wrong.worker, run: (t: number) => alarm(t, 'link', 'worker_late', 'nothing was heard of the motion worker for 214 ms: one of the two programs got no processor, or had too much to do. What the ball did meanwhile was applied late, and the picture lagged behind it. link.jsonl has the longest such gap') },
    { at: wrong.openFrom, run: (t: number) => alarm(t, 'valve', 'valve_may_be_open', 'The valve may still be open: its device has not said that it has closed it. Look at it, and shut off the water by hand if it runs') },
    { at: wrong.full, run: (t: number) => { for (const file of ['samples.tsv', 'pose.tsv', 'frames.tsv']) { unwritten.push(file); alarm(t, 'recorder', 'file_lost', `${file} ${DISK}`, file) } } },
    ...wrong.gaps.map(({ from }) => ({ at: from + 1, run: (t: number) => alarm(t, 'link', 'samples_silent', 'the motion device has sent no sample for 1 s: the agent stands still, and the task\'s timers wait', 'ball') })),
    ...wrong.lost.map(([at, count]) => ({ at, run: () => { counts.lost += count; counts.gaps++ } })),
    ...wrong.voids.map(at => ({
      at, run: (t: number) => {
        if (openTrial === undefined || voided.has(openTrial)) return
        voided.add(openTrial)
        tell(t, { event: { kind: 'trial_void', seq: k, epoch: plain.epoch, t_dev_us: Math.round(1e6 * PERIOD * k), world: plain.world, trial: openTrial, reason: 'worker_silent', silent_us: 212_000 } })
      },
    })),
    ...wrong.late.map(at => ({ at, run: () => { counts.late++ } })),
  ].filter(({ at }) => at < Infinity).sort((a, b) => a.at - b.at)

  function sample(t: number): void {
    sampleT = t
    while (happens[0] && happens[0].at <= t) happens.shift()!.run(t)
    for (const pulse of pulses.filter(({ to }) => to <= t)) {
      const isCut = cuts[0] !== undefined && cuts[0] <= pulse.from
      if (isCut) cuts.shift()
      finish(pulse, isCut ? pulse.from + 0.4 * pulse.ms / 1000 : pulse.to, isCut)
    }
    licks = licks.filter((at) => { if (at <= t) counts.licks++; return at > t })
    counts.frames += 60 * PERIOD
    if (t < wrong.full) counts.bytes += 1900 * PERIOD * 25
    if (hasFailed || wrong.gaps.some(({ from, to }) => t >= from && t < to)) return
    if (!rehearsal && t >= groomsAt) {
      standsUntil = t + between(GROOMS)
      groomsAt = standsUntil + 60 + 120 * random()
    } else if (!rehearsal && t > standsUntil && random() < OFTEN * PERIOD) standsUntil = t + between(STOPS)
    const world = plain.world, move = k === 0 || t < standsUntil || ended ? [0, 0, 0] as const : rehearsal ? rolled(t) : walker.sample()
    const pose = plain.apply({ seq: k, seq_source: 'device', t_dev_us: Math.round(1e6 * PERIOD * k), dt_us: Math.round(1e6 * PERIOD), d: [...move] })!, trial = openTrial
    k++
    counts.samples += SAMPLES * PERIOD
    ;[sampledAt, posedAt] = [t, t]
    if (last?.epoch === pose.epoch) counts.distance += Math.hypot(pose.x - last.x, pose.z - last.z)
    last = { epoch: pose.epoch, x: pose.x, z: pose.z }
    positions.push({ t_us: usAt(t), world, ...trial !== undefined && { trial }, x: pose.x, feet_y: pose.feetY, z: pose.z, yaw: pose.yaw })
    for (const data of pending.splice(0)) takeEvent(data, t)
    if (overEdge && pose.airborne && stoodAt - pose.feetY >= 0.3) {
      counts.falls++
      tell(t, { event: overEdge })
      overEdge = null
    }
    if (!pose.airborne) [stoodAt, overEdge] = [pose.feetY, null]
  }

  // ---- what an operator asks for ----
  const did = (client: string, id: string, action: OperatorAction, outcome: ToldRequest['outcome'], why = '') =>
    tell(nowT, { request: { client, id, action, outcome, ...outcome === 'done' && state === 'running' && { seq: Math.max(0, k - 1) }, ...why && { reason: why } } as ToldRequest })
  let nowT = 0

  function end(t: number, how: 'complete' | 'aborted', why: string, by: SessionStateData['ended_by']): void {
    endedBy = by
    enter('stopping', t, why)
    for (const pulse of [...pulses]) finish(pulse, t, true)
    enter(how, t + 0.01, how === 'aborted' ? why : '')
  }

  const its = {
    faults: wrong, session, states, events,
    get state() { return state },
    get isOver() { return state === 'complete' || state === 'aborted' },
    /** When there is a news besides those of every tenth of a second */
    moments: [...Object.values(STARTS), ...script.map(([at]) => at + PERIOD), wrong.goneFrom, wrong.crashes, endsAt, wrong.breaks?.at ?? Infinity].filter(Number.isFinite),
    /** Goes on to a time */
    advanceTo(t: number): void {
      const { hold, fails, breaks, taskFails } = wrong, order = ['configured', 'armed', 'loading', 'ready'] as const, isHeld = (step: (typeof order)[number] | 'running') => hold !== '' && (step === 'running' || order.indexOf(step) > order.indexOf(hold))
      nowT = Math.max(nowT, t)
      if (its.isOver) return
      if (state === 'idle' && t >= STARTS.configured) enter('configured', STARTS.configured)
      if (state === 'configured' && t >= STARTS.armed && !isHeld('armed')) enter('armed', STARTS.armed)
      if (fails && t >= fails.after && state !== 'running') {
        if (state === 'idle') return // no runtime has come so far
        endedBy = 'launcher'
        return enter('aborted', fails.after, fails.reason)
      }
      if (state === 'armed' && t >= STARTS.running && !isHeld('running')) {
        enter('running', STARTS.running)
        if (wrong.noPlace) tell(STARTS.running, { warning: { code: 'data_elsewhere', message: 'This computer has no place for E: data rehearsals, so no session could start on it. The data of this rehearsal go to C: three-maze data rehearsals' } })
        nowT = STARTS.running
        sample(STARTS.running)
      }
      const until = Math.min(t, endsAt, breaks?.at ?? Infinity, wrong.crashes, taskFails?.at ?? Infinity)
      while (state === 'running' && !(ended && !pulses.length) && STARTS.running + (tick + 1) * PERIOD <= until + 1e-6) {
        const at = STARTS.running + ++tick * PERIOD
        nowT = at
        while (todo[0] && todo[0][0] <= at) act(todo.shift()![1])
        sample(at)
      }
      nowT = t
      if (state !== 'running') return
      if (taskFails && t >= taskFails.at) {
        alarm(taskFails.at, 'task', 'task_fault', `the task stopped: ${taskFails.message}`)
        end(taskFails.at, 'aborted', `the task stopped: ${taskFails.message}`, 'task')
      } else if (breaks && t >= breaks.at) end(breaks.at, 'aborted', breaks.reason, breaks.by)
      else if (t >= endsAt) end(endsAt, 'complete', 'an operator ended the session (monitor-1)', 'operator')
      // One that its task has ended still gives the water that it owes
      else if (ended && !pulses.length) end(STARTS.running + tick * PERIOD, 'complete', `the task has ended (${ended.reason})`, 'task')
    },
    /** The runtime is told to end the session, by whom and why */
    end,
    /** What a message has besides the events; the positions once */
    said(t: number): SessionStateData {
      if (state === 'idle') return { state }
      const isArmed = state !== 'configured', runs = states.some(one => one.state === 'running'), gap = wrong.gaps.find(({ from, to }) => t >= from && t < to), silentFor = hasFailed ? t - wrong.streamFails : gap ? t - gap.from : 0
      const { mover } = body(), scene = its.isOver && wrong.breaks?.by === 'scene' ? 'gone' : t < STARTS.loading || !isArmed || wrong.hold === 'armed' ? 'absent' : t < STARTS.ready || wrong.hold === 'loading' ? 'loading' : 'ready'
      const news = positions
      positions = []
      const told: SessionStateData = {
        state, session, experiment: experimentId(name), ...rehearsal && { rehearsal, ...state === 'running' && driver(t) && { driver: driver(t) } }, scene, states: [...states], ...reason && ['stopping', 'aborted'].includes(state) && { reason }, ...!simulated?.includes('motion') && { port: 'COM3' },
        ...simulated && { simulated }, ...endedBy && its.isOver && { ended_by: endedBy }, ...news.length && { positions: news },
        ...isArmed && { device: { profile: 'v1', completeness: 'counted', integrity: 'crc8', seq_source: 'device', time_source: 'device', period_us: 4000, n_axes: 3 } as NonNullable<SessionStateData['device']> },
      }
      if (!isArmed) return told as SessionStateData
      const telemetry: Telemetry = {
        samples: Math.floor(counts.samples), sample_rate_hz: runs ? Math.max(0, Math.round(SAMPLES * (1 - Math.min(1, silentFor)))) : 0, seq_gaps: counts.gaps, samples_lost: counts.lost, crc_errors: 0, parse_errors: 0,
        ...sampledAt !== null && { sample_age_us: Math.max(0, Math.round(1e6 * (t - sampledAt)) % 1e6 * (silentFor ? 1 : 0.02) + (silentFor ? Math.floor(t - sampledAt) * 1e6 : 0)) || 1870 },
        ...posedAt !== null && { pose_age_us: silentFor ? Math.round(1e6 * (t - posedAt)) : 9000 },
        device_state: hasFailed ? 'fault' : runs ? 'streaming' : 'idle', trials: counts.trials, rewards_commanded: counts.asked, rewards_acknowledged: counts.given, bytes_on_disk: Math.floor(counts.bytes),
        frames: Math.floor(counts.frames), late_frames: counts.late, clock_check: t >= wrong.clockFails ? 'fail' : t >= STARTS.running ? 'pass' : 'pending', ...t >= STARTS.ready + 2 && { frame_rate_hz: t >= wrong.clockFails ? 47.2 : 60 },
        falls: counts.falls, distance_cm: Math.round(10 * counts.distance) / 10,
        ...runs && !rehearsal && { licks: { count: counts.licks, level: licks.some(at => at - t < 0.1) ? 1 as const : 0 as const } }, ...runs && { pose: { seq: Math.max(0, k - 1), world: plain.world, x: mover.x, feet_y: mover.feetY, z: mover.z, yaw: plain.yaw } },
        ...task.world !== undefined && { task: { ...task, world: task.world } },
        valve: wrong.valve ? { available: true, open: pulses.some(({ from }) => from <= t), ...t >= wrong.openFrom && { may_be_open: true } } : { available: false, reason: 'This rig has no valve: its rig file binds no device to the role reward.' },
      }
      if (wrong.valve) {
        telemetry.water = { open_us: Math.round(1000 * water.openMs), rewards: water.rewards, manual: water.manual, ...wrong.isCalibrated && { volume_ul: Math.round(1000 * water.ul) / 1000 }, ...water.refused && { refused: water.refused } }
        telemetry.water_limits = {
          longest_us: 1000 * wrong.longestMs, gap_us: 1000 * GAP_MS, most_us: 1000 * wrong.mostMs, left_us: Math.round(1000 * Math.max(0, wrong.mostMs - water.openMs - promised())),
          ...wrong.isCalibrated && { volumes_ul: [ML[0][1], volumeOf(Math.min(wrong.longestMs, 300))] },
        }
      }
      return { ...told, telemetry } as SessionStateData
    },
    /** Does what an operator asks for, now, and answers with ack or error once it is known what came of it; not at all if that is one of its faults */
    command(client: string, id: string, action: OperatorAction, trial: number | undefined, answer: (type: 'ack' | 'error', data: object) => void): void {
      const [what] = Object.keys(action) as [string], refuse = (why: string) => { did(client, id, action, 'refused', why); answer('error', { code: 'refused', message: why }) }
      if (wrong.silent.includes(what)) return
      if (state !== 'running') return refuse(its.isOver ? 'The session has ended.' : 'The session has not started yet.')
      if (!rehearsal && ('drive' in action || 'walker' in action)) return refuse('No rehearsal is running, and in a session only the animal rolls the ball.')
      if (wrong.refused[what]) return refuse(wrong.refused[what])
      act(action, { client, id, trial, refuse, done: (more = {}) => { did(client, id, action, 'done'); answer('ack', { applied_seq: Math.max(0, k - 1), ...more }) } })
    },
    free: () => { for (const one of Object.values(bodies)) one.free() },
  }
  let tick = 0

  interface Asker { client: string, id: string, trial: number | undefined, refuse(why: string): void, done(more?: object): void }
  let steps = 0
  function act(action: OperatorAction, asker?: Asker): void {
    const id = `s${++steps}`, { trial, refuse, done } = asker ?? { trial: undefined, refuse: (why: string) => did('monitor-1', id, action, 'refused', why), done: () => did('monitor-1', id, action, 'done') }
    if ('note' in action || 'mark' in action) return done()
    if (action.drive) {
      // It gives way to whoever wants to move, and is in no record
      if (walks && !action.drive.forward && !action.drive.left && !action.drive.turn) return
      walks = false
      return roll(action.drive, nowT)
    }
    if (action.walker) {
      walks = action.walker.on
      rolls = null
      return done()
    }
    if (action.reward) {
      sampleT = nowT
      const n = asked + 1, size = action.reward as { durationMs?: number, volumeUl?: number }
      const why = ask('operator', size.durationMs !== undefined ? { ms: size.durationMs } : { ul: size.volumeUl! }, undefined, result => done({ cmd_id: n, outcome: result, width_us: Math.round(1000 * given) }))
      if (why) refuse(why)
      return
    }
    if ('endSession' in action) {
      done()
      return end(nowT, 'complete', `an operator ended the session (${asker?.client ?? 'monitor-1'})`, 'operator')
    }
    if (!core.perform) return refuse('The experiment has no task, and nothing to do this with.')
    void core.perform(action as Action, { source: 'operator', ...trial !== undefined && { trial } }).then((answer) => {
      for (const data of pending.splice(0)) takeEvent(data, nowT)
      if ('refused' in answer) refuse(answer.refused)
      else done()
    })
  }
  return its
}
export type SessionV1 = ReturnType<typeof createSessionV1>
