// A pretended session or rehearsal as the backend has it (docs/operator-console.md): ball, valve, data file and
// stimulus window with all that can go wrong with them. It goes sample by sample to the time that is asked for, always the
// same way, and tells what happened on the way. backend.ts makes messages of it.
import type { V0SceneConfig } from '../../../src/compat/v0/config.ts'
import type { PositionRow, SessionEvent, SessionStatus } from '../../../src/console/sessionLink.js'
import { createKeyRoller, createMouse, createWalker, wrap } from './animal.ts'
import type { Place, Pose, Roller } from './animal.ts'
import type { Experiment } from './experiments.ts'
import { RIG } from './rig.ts'

export type Status = SessionStatus

/** What goes wrong, s after the start was asked for */
export interface Faults {
  /** No samples come */
  gaps: Array<{ from: number, to: number }>
  /** The stimulus draws `fps` frames a second, and `clock` is what it says of that */
  slowFrom: number
  fps: number
  clock: string
  /** Its window does not answer; somebody closes it */
  frozenFrom: number
  closedAt: number
  /** It has lost its picture: the animal sees black */
  black: { from: number, to: number } | null
  /** Nothing is heard of the backend */
  goneFrom: number
  /** The data file does not grow */
  stuckFrom: number
  /** The valve cannot be closed */
  openFrom: number
  /** Frames that come late */
  late: number[]
  valve: boolean
  /** The stimulus window says nothing, so the start gets no further */
  hold: boolean
  /** `isUnread`: its file could not be loaded, so nothing is known of it but its name */
  fails: { after: number, error: string, isUnread?: boolean } | null
  /** Steps that nobody answers, and those that the backend does not do, with its words */
  silent: string[]
  refused: Record<string, string>
}
export interface SessionOptions {
  experiment: Experiment
  maze: V0SceneConfig
  askedAt: number
  seed?: number
  faults?: Partial<Faults>
  /** What an operator has done to it before the page was opened, s after the start */
  script?: ReadonlyArray<readonly [t: number, action: string, args?: Record<string, unknown>]>
  rehearsal?: 'walker' | 'keys' | null
  /** Until then somebody else is at the keys, s */
  keysFrom?: number
  /** Settings that begin otherwise than in the experiment's file */
  startWith?: Record<string, number>
  /** Its port and its folder, if others are chosen for this PC than the file has */
  rig?: { port: string, folder: string }
  /** Which one somebody has said it is */
  animal?: string | null
  /** The operator has ended it then, s after the start */
  endsAt?: number
}
export interface Answer { outcome: 'done' | 'refused', words: string, result: unknown }

/** After the start was asked for, ms: the stimulus window opens, the Teensy wakes up (2 s) and sends, then valve and data file */
export const OPENS = { window: 300, sample: 2320, valve: 2440, file: 2500 }
const START_MS = 2540
/** The stimulus window counts 360 frames before it says how many there are a second */
const COUNTED_MS = OPENS.window + 6000
const DT = 1 / RIG.samples, SAMPLE_MS = 1000 * DT
/** Nearer than this no wall lets the animal, cm */
const RADIUS = 1.6
/** A row of the data file, bytes, and how much of the file is written at once */
const ROW = 49, BLOCK = 8192
const NO_PICTURE = 'The stimulus has lost its picture: it is black, while trials and water go on'
const NO_VALVE = 'Device identifier is invalid. Device Specified: Dev1. Status Code: -200220'
const STEPS = ['reward', 'teleport', 'freeze', 'display', 'set', 'run', 'note', 'mark', 'endSession']
/** Those that need nothing of the experiment; and those that are done however late they come, the others up to LATE_MS after they were sent */
const ITS_OWN = ['display', 'note', 'mark', 'endSession'], DONE_LATE = ['note', 'mark', 'endSession'], LATE_MS = 3000
const WELL: Faults = {
  gaps: [], slowFrom: Infinity, fps: 56.5, clock: '', frozenFrom: Infinity, closedAt: Infinity, goneFrom: Infinity, stuckFrom: Infinity, openFrom: Infinity,
  late: [], valve: true, hold: false, fails: null, silent: [], refused: {}, black: null,
}

const two = (n: number) => String(n).padStart(2, '0')
/** 20261224-213015, as the data files are named */
export function stamp(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
}

// ---- what the experiments do, as far as it is pretended: the way of the animal, where a trial ends, how much water that gives ----
type Values = Record<string, number>
type Box = readonly [x: number, z: number, width: number, depth: number]
interface Task {
  ways: Place[][]
  spread: number
  ended(pose: Pose, values: Values): boolean
  water(values: Values, pose: Pose, trial: number): number
  /** Shut until an action opens it */
  gate?: Box
}
const always = ({ WATER_DURATION_MS: ms = 0 }: Values) => ms
const hallway = (spread: number): Task => ({ ways: [[[0, 0], [0, -97]], [[0, 0], [0, 97]]], spread, ended: ({ z }, { TRIAL_END_Y: end = 70 }) => Math.abs(z) >= end, water: always })
const TASKS: Record<string, Task> = {
  hallway01: hallway(2.6), hallway02: hallway(6.5), hallway04: hallway(6.5),
  two_rewards: { ...hallway(6.5), water: (values, { z }, trial) => trial % 5 === 0 ? 0 : z > 0 ? values.WATER_BEHIND_MS! : always(values) },
  l_corridor: { ways: [[[0, 0], [-4, -30], [0, -69], [68, -70]]], spread: 1.6, ended: ({ x }, { TRIAL_END_X: end = 55 }) => x >= end, water: always, gate: [16, -70, 1, 20] },
  zigzag: { ways: [[[0, 0], [10, -22], [10, -36], [-10, -50], [-10, -64], [10, -78], [10, -92], [-10, -106], [-10, -120], [0, -146]]], spread: 1.5, ended: ({ z }) => z <= -132, water: always },
}
const taskOf = (name: string): Task => TASKS[name] ?? { ...hallway(2.6), ended: ({ x, z }) => Math.hypot(x, z) >= 48 }

/** What stands in the way in a maze, as a session has it: turned objects as if they were not turned */
function solidsOf({ objects = [] }: V0SceneConfig) {
  const walls: Box[] = [], posts: Array<readonly [x: number, z: number, r: number]> = [], floors: Box[] = []
  for (const { geometry: g, position: p, physics } of objects) {
    if (!physics?.enabled || !g) continue
    const x = p?.x ?? 0, y = p?.y ?? 0, z = p?.z ?? 0, { width = 1, height = 1, depth = 1 } = g
    if (g.type !== 'box') posts.push([x, z, g.radiusTop ?? g.radius ?? 1])
    else (y + height / 2 > 0.5 ? walls : floors).push([x, z, width, depth])
  }
  return { walls, posts, floors }
}
const isIn = ([cx, cz, w, d]: Box, x: number, z: number, more: number) => Math.abs(x - cx) < w / 2 + more && Math.abs(z - cz) < d / 2 + more

interface Setting { name: string, label: string, unit: string, min: number, max: number, value: number, waiting?: number }

export function createSession({ experiment, maze, askedAt, seed = 4, faults, script = [], rehearsal = null, keysFrom = 0, startWith = {}, rig = RIG, animal = null, endsAt = Infinity }: SessionOptions) {
  const task = taskOf(experiment.name), solids = solidsOf(maze), wrong: Faults = { ...WELL, ...faults }, isSparse = !!experiment.isSparse
  const todo = [...script].sort((a, b) => a[0] - b[0]), keys = createKeyRoller(), walker = createWalker(seed), mouse = createMouse(seed, task)
  const id = experiment.file.replace('.py', ''), path = `${rig.folder}\\${rehearsal ? 'rehearsals\\rehearsal_' : ''}${id}-${stamp(askedAt + START_MS)}`
  /** The time of the day at a second of the session, ms */
  const at = (t: number) => askedAt + 1000 * t
  /** Where the trials begin */
  const start: Pose = { x: 0, z: 0, heading: 0, ...experiment.start, y: 0 }

  let state: Status['state'] = 'starting', k = Math.ceil(START_MS / SAMPLE_MS), driver: 'walker' | 'keys' | null = rehearsal, pose = { ...start }
  let trial = 0, trialFrom = 0, trials = 0, lastTrialAt: number | undefined, lastRewardAt: number | undefined, endedAt: number | undefined, endedBy: Status['endedBy'], error = ''
  let sampledAt: number | null = null, placedAt: number | null = null, fallenAt: number | null = null, frozen = false, blank = false, isGateOpen = !task.gate || !experiment.actions.length
  let lastManualAt = -Infinity, recent: number[] = [], speed = 0, hasToldClock = false, hasToldValve = false, hasToldBlack = false, hasLeft = false
  const counts = { samples: 0, rewards: 0, manual: 0, waterMs: 0, falls: 0, marks: 0, written: 0, unwritten: 96, dry: 0, steps: 0 }
  const settings = new Map(experiment.settings.map((one): [string, Setting] => [one.name, { ...one, value: startWith[one.name] ?? one.value }]))
  let events: SessionEvent[] = [], rows: PositionRow[] = []

  const values = (): Values => Object.fromEntries([...settings.values()].map(({ name: key, value }) => [key, value]))
  const say = (kind: string, t: number, what: object = {}) => { events.push({ t: at(t), kind, trial: Math.max(1, trial), ...what }) }
  /** Without a key nothing moves the ball of a rehearsal, and the backend says so */
  const isHeld = () => keys.held.forward !== 0 || keys.held.turn !== 0
  const roller = (): Roller => driver === 'walker' ? walker : driver === 'keys' && k * DT >= keysFrom ? keys : mouse

  function begin(t: number, drinks: boolean): void {
    for (const one of settings.values()) if (one.waiting !== undefined) { one.value = one.waiting; delete one.waiting }
    pose = { ...start }
    trial = isSparse ? 1 : trial + 1 // the backend numbers no trial that nobody counts
    trialFrom = t
    roller().begin(t, task.ways, { drinks })
  }
  function write(t: number): void {
    if (t >= wrong.stuckFrom) return
    counts.written += counts.unwritten
    counts.unwritten = 0
  }
  function arrive(t: number): void {
    if (isSparse) {
      say('reset', t, { cause: 'abort' })
      return begin(t, true)
    }
    const ms = counts.dry > 0 ? 0 : task.water(values(), pose, trial), rewarded = wrong.valve && ms > 0
    if (counts.dry > 0) counts.dry--
    trials++
    lastTrialAt = at(t)
    if (rewarded) {
      counts.rewards++
      counts.waterMs += ms
      lastRewardAt = at(t)
      say('reward', t, { n: counts.rewards, ms, manual: false })
    }
    say('trial_end', t, { durationS: t - trialFrom, rewarded })
    say('reset', t, { cause: 'trial' })
    write(t)
    begin(t, rewarded)
  }

  function move(ahead: number, turn: number): void {
    pose.heading = wrap(pose.heading + turn * DT)
    const x = pose.x - Math.sin(pose.heading) * ahead * DT, z = pose.z - Math.cos(pose.heading) * ahead * DT
    const isShut = (px: number, pz: number) => solids.walls.some(wall => isIn(wall, px, pz, RADIUS)) ||
      solids.posts.some(([cx, cz, r]) => Math.hypot(px - cx, pz - cz) < r + RADIUS) || (!isGateOpen && isIn(task.gate!, px, pz, RADIUS + 1))
    if (!isShut(x, z)) return void Object.assign(pose, { x, z })
    // Along the wall, if it can
    roller().bump()
    if (!isShut(pose.x, z)) pose.z = z
    else if (!isShut(x, pose.z)) pose.x = x
  }
  /** Four a second, each the mean of the quarter of a second before it */
  function keepSpeed(now: number): void {
    recent.push(now)
    if (recent.length < 5) return
    speed = recent.reduce((sum, one) => sum + one, 0) / recent.length
    recent = []
  }

  /** One sample of the ball */
  function sample(): void {
    const t = ++k * DT
    while (todo[0] && todo[0][0] <= t) {
      const [when, action, args] = todo.shift()!
      act(action, args, when)
    }
    if (wrong.gaps.some(({ from, to }) => t >= from && t < to)) return
    counts.samples++
    sampledAt = at(t)
    if (t >= wrong.frozenFrom) return keepSpeed(0)
    const roll = frozen ? { speed: 0, turn: 0 } : roller().step(t, DT, pose)
    keepSpeed(Math.abs(roll.speed))
    counts.unwritten += ROW
    if (counts.unwritten >= BLOCK) write(t)
    let hasArrived = false
    if (fallenAt !== null) {
      pose.y -= 60 * DT
      if (t - fallenAt > 5) {
        fallenAt = null
        pose = { ...start }
        say('reset', t, { cause: 'fall' })
      }
    } else {
      if (!frozen) move(roll.speed, roll.turn)
      if (!solids.floors.some(floor => isIn(floor, pose.x, pose.z, 0))) {
        fallenAt = t
        counts.falls++
        say('fall', t)
      } else hasArrived = task.ended(pose, values())
    }
    // Where a trial has ended still belongs to it
    rows.push([at(t), pose.x, pose.z, pose.y, pose.heading, trial])
    if (hasArrived) arrive(t)
    placedAt = at(t)
  }

  // ---- the steps ----
  /** Why a step that has come from a page is not done, in the words of the backend (operator_console.py); '' if it is */
  function whyNot(action: string, args: Record<string, unknown>, sentAt: number): string {
    const late = Date.now() - sentAt
    if (!STEPS.includes(action)) return `There is no step '${action}'`
    if (late > LATE_MS && !DONE_LATE.includes(action)) return `This was sent ${(late / 1000).toFixed(1)} s ago. After ${LATE_MS / 1000} s a step is not done any more`
    if (state !== 'running' && !ITS_OWN.includes(action)) return 'The session is still starting'
    if (isSparse && !ITS_OWN.includes(action)) return `${experiment.file} cannot do this: it does not build on backend/src/hallway_base.py`
    if (action === 'teleport' && args.trial !== undefined && args.trial !== trial) return `This was meant for trial ${args.trial}, but now trial ${trial} runs`
    if (action === 'run' && !experiment.actions.some(({ name }) => name === args.name)) return `The experiment offers no action '${args.name}'`
    if (action === 'note' && !(String(args.text).trim() && String(args.text).length <= 1000)) return 'A note is a text of 1 to 1000 characters'
    return wrong.refused[action] ?? ''
  }
  /** `sentAt`: of a step that has come from a page, ms */
  function act(action: string, args: Record<string, unknown> = {}, t = k * DT, sentAt = at(t)): Answer {
    const refused = (words: string): Answer => ({ outcome: 'refused', words, result: null })
    const done = (result: unknown = {}): Answer => {
      counts.steps++
      return { outcome: 'done', words: '', result }
    }
    switch (action) {
      case 'reward': {
        if (!wrong.valve) return refused(`There is no valve: ${NO_VALVE}`)
        if (t >= wrong.openFrom) return refused('The valve is open already')
        if (t - lastManualAt < 0.5) return refused('At most two rewards a second')
        const ms = settings.get('WATER_DURATION_MS')!.value
        lastManualAt = t
        counts.manual++
        counts.waterMs += ms
        say('reward', t, { n: counts.manual, ms, manual: true })
        say('operator', t, { action, result: { ms, n: counts.manual }, sentAt })
        return done({ ms, n: counts.manual })
      }
      case 'teleport':
        pose = { ...start }
        say('reset', t, { cause: 'operator' })
        say('operator', t, { action, to: 'start', result: {}, sentAt })
        roller().begin(t, task.ways, { drinks: false })
        return done()
      case 'freeze':
        frozen = args.on === true
        say('operator', t, { action, on: frozen, result: {}, sentAt })
        return done()
      case 'display':
        blank = args.blank === true
        say('operator', t, { action, blank, result: {}, sentAt })
        return done()
      case 'set': {
        const one = settings.get(String(args.name)), value = Number(args.value)
        if (!one) return refused(`The experiment offers no setting '${args.name}'`)
        if (!(value >= one.min && value <= one.max)) return refused(`${one.label}: from ${one.min} to ${one.max} ${one.unit}, not ${value}`)
        const result = { fromTrial: trial + 1 }
        if (value === one.value) delete one.waiting
        else one.waiting = value
        say('operator', t, { action, name: one.name, value, result, sentAt })
        return done(result)
      }
      case 'run':
        if (args.name === 'start_probes') counts.dry = 5
        if (args.name === 'open_gate') isGateOpen = true
        say('operator', t, { action, name: args.name, result: { returned: null }, sentAt })
        return done({ returned: null })
      // Two of the states only: the gate of the next trial, and a warning of the experiment's own
      case 'shut_gate':
        isGateOpen = false
        return done()
      case 'warn':
        say('warning', t, { text: args.text })
        return done()
      case 'note':
        say('note', t, { text: args.text })
        return done()
      case 'mark':
        counts.marks++
        say('mark', t)
        return done()
      case 'endSession':
        say('operator', (Date.now() - askedAt) / 1000, { action, result: {} })
        end((Date.now() - askedAt) / 1000, 'operator')
        return done({ summary: {} })
    }
    return refused(`There is no step '${action}'`)
  }
  function end(t: number, by: Status['endedBy']): void {
    write(k * DT)
    // What was to count from the next trial on never did
    for (const one of settings.values()) delete one.waiting
    state = 'ended'
    endedAt = at(t)
    endedBy = by
    hasLeft ||= by === 'window'
    say('end', t, { summary: {}, endedBy })
  }

  return {
    faults: wrong,
    held: keys.held,
    get state() { return state },
    get driver() { return driver },
    /** When there is a news besides those of every second */
    moments: [...Object.values(OPENS), START_MS, 1000 * wrong.goneFrom, 1000 * wrong.closedAt, 1000 * endsAt].filter(Number.isFinite).map(ms => askedAt + ms),
    /** Goes on to a time, and gives what happened on the way */
    advanceTo(now: number): { events: SessionEvent[], rows: PositionRow[] } {
      if (state === 'starting' && wrong.fails && now >= at(wrong.fails.after)) {
        state = 'failed'
        error = wrong.fails.error
        endedAt = at(wrong.fails.after)
        say('failed', wrong.fails.after, { error })
      }
      if (state === 'starting' && now >= at(START_MS / 1000) && !wrong.hold) {
        state = 'running'
        begin(START_MS / 1000, false)
        say('start', START_MS / 1000)
        if (!wrong.valve) say('warning', START_MS / 1000, { text: `DAQ not available: ${NO_VALVE}` })
        placedAt = at(START_MS / 1000)
      }
      if (state === 'running') {
        const until = Math.floor(Math.min((now - askedAt) / 1000, wrong.goneFrom, wrong.closedAt, endsAt) / DT + 1e-6)
        while (k < until) {
          sample()
          if (wrong.clock && k * DT >= wrong.slowFrom && !hasToldClock) {
            hasToldClock = true
            say('warning', wrong.slowFrom, { text: wrong.clock })
          }
          if (k * DT >= wrong.openFrom && !hasToldValve) {
            hasToldValve = true
            say('warning', wrong.openFrom, { text: 'The valve could not be closed: it may still be open!', code: 'VALVE_MAY_BE_OPEN' })
          }
          if (wrong.black && k * DT >= wrong.black.from && !hasToldBlack) {
            hasToldBlack = true
            say('warning', wrong.black.from, { text: NO_PICTURE, code: 'PICTURE_LOST' })
          }
        }
        if (now >= at(wrong.closedAt)) end(wrong.closedAt, 'window')
        else if (now >= at(endsAt)) {
          say('operator', endsAt, { action: 'endSession', result: {} })
          end(endsAt, 'operator')
        }
      }
      const news = { events, rows }
      events = []
      rows = []
      return news
    },
    statusAt(now: number): Status {
      const ms = Math.min(now, endedAt ?? Infinity) - askedAt, t = ms / 1000, isRunning = state === 'running', hasBegun = trial > 0, isWaiting = wrong.hold || state === 'failed'
      const isConnected = ms >= OPENS.window && !wrong.hold && !hasLeft, isLoaded = state !== 'failed' || !wrong.fails?.isUnread, gap = wrong.gaps.find(({ from, to }) => t >= from && t < to)
      const early = !hasBegun && ms >= OPENS.sample && !isWaiting ? Math.floor((ms - OPENS.sample) / SAMPLE_MS) + 1 : 0
      const hasValve = hasBegun || (ms >= OPENS.valve && !isWaiting), hasFile = hasBegun || (ms >= OPENS.file && !isWaiting), counted = (value: number) => isSparse ? null : value
      return {
        state, sessionId: `${id}-${askedAt}`, experiment: experiment.file, ...animal && { animal }, maze: isLoaded ? experiment.maze : null, startedAt: askedAt, ...endedAt && { endedAt }, ...endedBy && { endedBy }, ...error && { error },
        trials: counted(trials), rewards: counted(counts.rewards), manualRewards: counts.manual, waterMs: counted(counts.waterMs), ...lastTrialAt && { lastTrialAt }, ...lastRewardAt && { lastRewardAt },
        ...experiment.canFall && { falls: counts.falls },
        start: isSparse || !isLoaded ? null : { x: start.x, z: start.z, heading: start.heading },
        samples: early ? { count: early, perSecond: 0, ageMs: 20 } : {
          count: counts.samples, ageMs: sampledAt === null ? null : now - sampledAt + 20,
          perSecond: gap ? Math.max(0, Math.round(10 * RIG.samples * Math.max(0, 2 - (t - gap.from)) / 2) / 10) : hasBegun ? RIG.samples : 0,
        },
        port: !isLoaded ? null : rehearsal ? `stand-in for ${rig.port}` : rig.port,
        valve: !hasValve ? { available: false } : wrong.valve ? { available: true, ...t >= wrong.openFrom && { mayBeOpen: true } } : { available: false, reason: NO_VALVE },
        ...hasFile && { dataFile: `${path}.txt`, dataBytes: counts.written }, ...(counts.steps || (animal && hasBegun)) && { operatorFile: `${path}.operator.jsonl` },
        window: {
          picture: wrong.black && t >= wrong.black.from && t < wrong.black.to ? 'lost' : 'shown',
          connected: isConnected, ageMs: placedAt === null ? null : now - placedAt, ...ms >= COUNTED_MS && { fps: t >= wrong.slowFrom ? wrong.fps : RIG.frames },
          lateFrames: wrong.late.filter(one => one <= t).length, warnings: t >= wrong.slowFrom && wrong.clock ? [wrong.clock] : [],
        },
        position: { ...pose, speed }, frozen, blank,
        steps: state !== 'starting' && !isRunning ? [] : isSparse || !isRunning ? ['display', 'note', 'mark', 'endSession'] : STEPS.filter(one => one === 'reward' ? wrong.valve : one !== 'run' || experiment.actions.length > 0),
        settings: isLoaded ? [...settings.values()].map(one => ({ ...one })) : [], actions: isSparse || !isLoaded ? [] : experiment.actions.map(one => ({ ...one })),
        ...rehearsal && isLoaded && { rehearsal: true as const, driver: driver === 'keys' && !isHeld() ? null : driver },
      }
    },
    step(action: string, args: Record<string, unknown>, sentAt: number): Answer {
      const words = whyNot(action, args, sentAt)
      return words ? { outcome: 'refused', words, result: null } : act(action, args, k * DT, sentAt)
    },
    drive(by: 'walker' | 'keys' | null): void {
      if (driver === by) return
      driver = by
      roller().begin(k * DT, task.ways, { drinks: false })
    },
    /** Its stimulus window has gone: it ends at once, also while it is still starting */
    close(): void {
      hasLeft = true
      if (state === 'running' || state === 'starting') end((Date.now() - askedAt) / 1000, 'window')
    },
  }
}
export type Session = ReturnType<typeof createSession>
