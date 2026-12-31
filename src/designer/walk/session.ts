// One walk through an experiment: the animal's body in every world (./body.ts), the task on the motion
// core (src/task/coreTask.ts), which also takes the animal from world to world, and what an author wants
// to know while walking: the state, the trials and their outcomes, the rewards, the zones, the speed,
// the way, the log in plain words. It is given one displacement per sample, by the author's hands
// (./hands.ts), by the walker (./walker.ts) or by a recording, and cannot tell which.
//
// Its time is the samples': sample n belongs to the moment n x the rig's sample period, however fast or
// slowly they are given. Nothing here is random and nothing reads a clock, so the same experiment, seed
// and samples give the same walk, position for position and record for record: a recording is the
// samples and the few things the author did in between, and stepAgain() walks them again.
import type { CompileResult, CompiledTask } from '../../compiler/ir.ts'
import type { Action, Id } from '../../experiment/types.ts'
import { createMotionCore } from '../../motion/core.ts'
import type { MotionEvent, PoseRecord } from '../../motion/core.ts'
import type { Rapier } from '../../motion/instantiate.ts'
import type { Press } from '../../task/actions.ts'
import { createCoreTask } from '../../task/coreTask.ts'
import type { CoreTask, TaskRenderChange } from '../../task/coreTask.ts'
import type { EndReason, FinishedTrial, RewardAmount, TaskEngine, TaskRecord, TaskSnapshot } from '../../task/engine.ts'
import { createWorldChanger } from '../../task/worlds.ts'
import type { RigFacts } from '../analysis/rig.ts'
import { createBody } from './body.ts'
import type { Body } from './body.ts'
import { createEventList, outcomeTone } from './events.ts'
import type { Tone, WalkEvent } from './events.ts'

/** What the ball measured in one sample: cm forward, cm to the left, rad turned counter-clockwise. */
export type Locomotion = readonly [forward: number, left: number, turn: number]

/** Where an animal stands and which way it looks; lengths in cm, heading in rad (0 looks down -Z). */
export interface Standpoint {
  world: Id
  x: number
  z: number
  feetY: number
  yaw: number
}

/** What an author does to the walk between two samples; `at`: the samples walked before it. */
export type Intervention =
  /** Takes the trial back to its start. */
  | { at: number, do: 'again' }
  | { at: number, do: 'put', place: Standpoint }
  /** Steps in as an operator. One that was refused does nothing when it is walked again either. */
  | { at: number, do: 'perform', action: Action | Press }

/** Everything a walk was made of, besides the experiment itself. */
export interface Recording {
  from: Standpoint
  /** Forward, left and turn of every sample, one after another. */
  samples: number[]
  interventions: Intervention[]
}

/** What one sample led to, as the stage takes it (./stage.ts). */
export interface Step {
  pose: PoseRecord
  /** What the task changed in the picture with this sample, and before that what the author did since the last one. */
  changes: readonly TaskRenderChange[]
}

export interface GivenReward {
  /** The trial it belongs to: the one in progress or, between two, the last one; null before the first. */
  trial: number | null
  amount: RewardAmount
}

/** A finished trial, as short as a mark in a row. */
export interface TrialMark {
  trial: number
  outcome: Id | null
  rewards: number
  seconds: number
  tone: Tone
  /** The world it took place in, as a session records it (src/task/engine.ts OpenTrial.world). */
  world: Id
  /** What else a session records of it (`record.perTrial` in the file). */
  values: FinishedTrial['values']
}

/** A way that is over, and the world it was walked in. */
export interface TrailOf {
  world: Id
  points: readonly number[]
}

export interface WalkSession {
  readonly task: CompiledTask | null
  readonly engine: TaskEngine | null
  /** What the animal is in each world, and the world it is in. */
  readonly bodies: Readonly<Record<Id, Body>>
  readonly world: Id
  /** Where the animal stands now: after a teleport already at the new place. */
  readonly place: Standpoint
  readonly airborne: boolean
  /** The task holds the animal still. */
  readonly frozen: boolean
  /** Samples walked; the time since the first one, s. */
  readonly samples: number
  readonly seconds: number
  /** Goes up with every teleport, reset and change of world. */
  readonly epoch: number
  /** Samples since the animal was last put somewhere: a change of the world around it does not count. */
  readonly steps: number
  /** The zones the animal is in. */
  readonly zones: readonly Id[]
  /** All zones of a world. */
  zonesIn(world: Id): readonly Id[]
  /** Since when the task is in its state, s. */
  readonly stateSince: number
  /** The trials the plan or the end of the task allows; null: no limit. */
  readonly planned: number | null
  readonly trials: readonly TrialMark[]
  readonly rewards: readonly GivenReward[]
  readonly events: readonly WalkEvent[]
  /** Times the task took the animal into another world, and not to the start of the same one again. */
  readonly switches: number
  readonly ended: EndReason | null
  /** What went wrong in the task, if something did. */
  readonly fault: string | null
  /** Speeds over the ground of the last samples, newest last, cm/s. */
  readonly speeds: readonly number[]
  /** Speed of the last quarter of a second, cm/s, but not from before the animal was put where it goes on. */
  readonly speed: number
  /**
   * The way in this trial, or since the last teleport: x and z of every sample one after another. Of a long
   * one the last minute at most.
   */
  readonly trail: readonly number[]
  /** The ways before, oldest first: of the last trials, or of the minutes before in a long one. */
  readonly trails: readonly TrailOf[]
  step(motion: Locomotion): Step
  /** Whether there is a trial to take back. */
  readonly canRepeat: boolean
  /** Starts the trial again that is open or was the last one, with its own block and factors. */
  again(): void
  /** Puts the animal somewhere, as a teleport of the operator's. */
  put(place: Standpoint): void
  /**
   * Does at once what an operator can do while a session runs: sets a setting, presses a button. The answer is
   * the sentence that says why nothing has happened, or null.
   */
  perform(action: Action | Press): Promise<string | null>
  recording(): Recording
  /** Frees the physics; the session cannot be used after it. */
  free(): void
}

export interface SessionOptions {
  /** Rapier, initialised. */
  R: Rapier
  /** A compiled experiment without errors. */
  result: CompileResult
  rig: RigFacts
  /** Default: the spawn `start` of the world a session starts in. */
  from?: Standpoint
  /**
   * False: only a trial that is still open can be taken back, not the last one after its end. For that
   * every start of a trial copies all the trials before it, which is much in a run of thousands.
   */
  keepsLast?: boolean
}

/** Speeds kept: the last 10 s at 20 samples/s; and samples over which the present speed is taken. */
const SPEEDS = 200
const RECENT = 5
/** Points of a way: a minute at 20 samples/s. It is drawn again and again, so a longer one goes on as a new one. */
const TRAIL = 1200
/** Ways kept of those before. */
const TRAILS = 12

/** The spawn `start` of a world, by default of the one a session starts in. */
export function startOf(result: CompileResult, world: Id = result.ir!.initialWorld): Standpoint {
  const { position: [x, feetY, z], yaw } = result.ir!.worlds[world]!.spawns.start!
  return { world, x, z, feetY, yaw }
}

/** Starts a walk. The first sample starts the task, as in a session; nothing has happened before it. */
export function createWalkSession(options: SessionOptions): WalkSession {
  const { R, result, rig, keepsLast = true } = options
  const { ir } = result
  if (!result.ok || !ir) throw new Error('the experiment has errors: they must be repaired before one can walk through it')
  const { task } = ir
  const periodUs = Math.round(rig.samplePeriodS * 1e6)
  const from = options.from ?? startOf(result)

  const bodies: Record<Id, Body> = {}
  for (const [id, scene] of Object.entries(result.worlds)) bodies[id] = createBody(R, scene, rig.eyeHeight)
  bodies[from.world]!.mover.place(from.x, from.z, from.feetY)

  const walked: number[] = []
  const interventions: Intervention[] = []
  const rewards: GivenReward[] = []
  const trials: TrialMark[] = []
  const list = createEventList(periodUs / 1e6, task, trials)
  const speeds: number[] = []
  let steps = 0
  let trail: number[] = []
  const trails: TrailOf[] = []
  let changes: TaskRenderChange[] = []
  let samples = 0
  let stateSince = 0
  let switches = 0
  let fault: string | null = null
  /** The sample in progress has started a trial. */
  let began = false
  /**
   * Where the last trial began: the animal, and the task. Of that nothing is kept without `keepsLast`: the engine
   * knows it itself as long as the trial is open.
   */
  let beginning: { snapshot: TaskSnapshot | null, atUs: number, place: Standpoint } | null = null
  /** What the author did last as an operator was to set something, not to press a button. */
  let chooses = false

  const secondsAt = (seq: number) => (seq * periodUs) / 1e6
  const lastSeq = () => Math.max(0, samples - 1)

  function log(record: TaskRecord): void {
    if (record.type === 'state') stateSince = secondsAt(record.seq)
    else if (record.type === 'fault') fault = record.message
    else if (record.type === 'world' && record.edge === 'switch' && record.from !== record.to) switches++
    else if (record.type === 'trial' && record.edge === 'start') began = true
    else if (record.type === 'trial' && record.edge === 'end') {
      const { trial, outcome, world, values } = record, { start } = core.engine!.trials.at(-1)!
      const given = rewards.filter(reward => reward.trial === trial).length
      trials.push({
        trial, outcome, rewards: given, seconds: secondsAt(record.seq) - secondsAt(start.seq),
        tone: outcomeTone(outcome, given > 0), world, values,
      })
    } else if (chooses && record.type === 'action' && record.source && 'set' in record.action) {
      // What an operator has chosen is not lost with a trial (src/task/engine.ts), nor taken back with it
      const snapshot = beginning?.snapshot
      for (const [id, value] of snapshot ? Object.entries(record.action.set) : []) {
        if (record.waits) snapshot!.waits = { ...snapshot!.waits, [id]: value }
        else if (task!.variables[id]!.setting) snapshot!.variables[id] = value
      }
    }
    list.task(record)
  }
  const onEvent = (event: MotionEvent) => list.motion(event)

  /** What a walk needs of the task on its motion core. */
  type Core = Pick<CoreTask, 'apply' | 'teleport' | 'perform' | 'world' | 'yaw' | 'epoch' | 'freeze'>
    & { readonly engine: TaskEngine | null }
  function createCore(epoch: number, yaw: number, resume?: TaskSnapshot): Core {
    if (!task) return createPlainCore(yaw)
    return createCoreTask({
      task, worlds: bodies, initialWorld: from.world, yaw, epoch, onEvent, log, resume,
      renderState: change => changes.push(change),
      reward(amount, _, trial) {
        rewards.push({ trial, amount })
        // A task may end the trial first and give its reward then: it counts for the trial, as in the data of a session
        const last = trials.at(-1)
        if (last?.trial !== trial) return
        last.rewards++
        last.tone = 'good'
      },
    })
  }
  /** The same without a task: then nobody but the author changes the world. */
  function createPlainCore(yaw: number): Core {
    const place = createWorldChanger(bodies, from.world)
    const core = createMotionCore({ mover: place.mover, zones: place.zones, yaw, onEvent })
    return {
      engine: null,
      apply: core.apply,
      get world() { return place.world },
      get yaw() { return core.yaw },
      get epoch() { return core.epoch },
      freeze: core.freeze,
      teleport({ world = place.world, ...command }) {
        if (world !== place.world) place.enter(world)
        return core.teleport(command)
      },
      perform: async () => ({ refused: 'This experiment has no task.' }),
    }
  }
  let core = createCore(0, from.yaw)
  const bodyNow = () => bodies[core.world]!

  const placeNow = (): Standpoint => {
    const { x, z, feetY } = bodyNow().mover
    return { world: core.world, x, z, feetY, yaw: core.yaw }
  }

  // Two things that the task does not say and the picture has to be told. When the author has put the animal somewhere:
  // in which world it is now; a passage between two worlds that is still running is over then. And when the engine is a
  // new one: that the screen is on and the animal free. The engine takes that for granted, but before it the screen may
  // have been black
  const tellPlace = () => { changes.push({ epoch: core.epoch, world: core.world }) }
  const tellNew = () => { changes.push({ seq: samples, epoch: core.epoch, display: 'on', freeze: false }) }
  tellPlace()
  tellNew()

  function step(motion: Locomotion): Step {
    const { x, z, world } = placeNow()
    const pose = core.apply({ seq: samples, seq_source: 'device', t_dev_us: samples * periodUs, dt_us: periodUs, d: [...motion] })!
    samples++
    walked.push(...motion)
    speeds.push(Math.hypot(pose.x - x, pose.z - z) / (periodUs / 1e6))
    if (speeds.length > SPEEDS) speeds.shift()
    steps++
    trail.push(pose.x, pose.z)
    follow(world, pose.epoch)
    const made: Step = { pose, changes }
    changes = []
    return made
  }

  /**
   * The task may have moved the animal, which was in `world` until then, or changed the world around it, or started a
   * trial: from here on goes a new way, and to here the trial can be taken back.
   */
  function follow(world: Id, epoch: number): void {
    if (core.epoch !== epoch && !changes.some(({ epoch: begun, kept }) => kept && begun === core.epoch)) steps = 0
    if (core.epoch !== epoch || began || trail.length >= 2 * TRAIL) newTrail(world)
    if (!began) return
    began = false
    const { engine } = core
    if (engine?.trial && !engine.ended) {
      beginning = { snapshot: keepsLast ? engine.snapshot() : null, atUs: lastSeq() * periodUs, place: placeNow() }
    }
  }

  /** The way so far was walked in `world`; the next one begins where the animal stands now. */
  function newTrail(world: Id): void {
    if (trail.length > 8) trails.push({ world, points: trail })
    if (trails.length > TRAILS) trails.shift()
    trail = [bodyNow().mover.x, bodyNow().mover.z]
  }

  const canRepeat = () => beginning !== null && (beginning.snapshot !== null || !!core.engine?.trial)

  function put(place: Standpoint): void {
    const before = core.world
    core.teleport(place)
    steps = 0
    newTrail(before)
    tellPlace()
  }

  return {
    task,
    get engine() { return core.engine },
    bodies,
    get world() { return core.world },
    get place() { return placeNow() },
    get airborne() { return bodyNow().mover.airborne },
    get frozen() { return core.freeze.fwd },
    get samples() { return samples },
    get seconds() { return secondsAt(lastSeq()) },
    get epoch() { return core.epoch },
    get steps() { return steps },
    get zones() { return bodyNow().zones.inside },
    zonesIn: world => Object.keys(bodies[world]!.world.zones),
    get stateSince() { return stateSince },
    planned: task ? limitOf(task) : null,
    trials, rewards,
    events: list.events,
    get switches() { return switches },
    get ended() { return core.engine?.ended ?? null },
    get fault() { return fault },
    speeds,
    get speed() {
      const recent = speeds.slice(speeds.length - Math.min(RECENT, steps))
      return recent.length ? recent.reduce((sum, v) => sum + v, 0) / recent.length : 0
    },
    get trail() { return trail },
    trails,
    step,
    get canRepeat() { return canRepeat() },
    again() {
      if (!beginning || !canRepeat()) return
      const { place } = beginning, snapshot = beginning.snapshot ?? core.engine!.snapshot(), { trial } = snapshot
      const later = lastSeq() * periodUs - beginning.atUs
      interventions.push({ at: samples, do: 'again' })
      // The same trial once more: the plan is read again at its number, and its timers run from now
      core = createCore(core.epoch, place.yaw, {
        ...snapshot, trial: trial - 1,
        timers: snapshot.timers.map(timer => ({ ...timer, due_us: timer.due_us + later })),
        transition: snapshot.transition && { ...snapshot.transition, due_us: snapshot.transition.due_us + later },
      })
      fault = null
      // What came of it is taken back, too
      if (trials.at(-1)?.trial === trial) trials.pop()
      while (rewards.at(-1)?.trial === trial) rewards.pop()
      put(place)
      tellNew()
      list.note(secondsAt(lastSeq()), { before: 'Trial', name: String(trial), after: 'from its start again' })
    },
    put(place) {
      interventions.push({ at: samples, do: 'put', place: { ...place } })
      put(place)
      list.note(secondsAt(lastSeq()), { before: 'Put somewhere else', minor: true })
    },
    async perform(action) {
      interventions.push({ at: samples, do: 'perform', action })
      const { world, epoch } = core
      chooses = 'set' in action
      const answer = core.perform(action, { source: 'operator' })
      follow(world, epoch)
      const done = await answer
      return 'refused' in done ? done.refused : null
    },
    recording: () => ({ from: { ...from }, samples: [...walked], interventions: [...interventions] }),
    free() { for (const body of Object.values(bodies)) body.free() },
  }
}

/** How many trials a session of this task can have at most. */
function limitOf({ end, trials }: CompiledTask): number | null {
  const limits = [end.maxTrials, end.whenBlocksDone && trials ? trials.trials.length : null].filter(n => n !== null)
  return limits.length ? Math.min(...limits) : null
}

/**
 * Walks the next sample of a recording again, after what the author did before it; null once it is over. A session
 * that began where the recorded one did is the same walk in the end.
 */
export function stepAgain(session: WalkSession, { samples, interventions }: Recording): Step | null {
  const i = session.samples
  for (const what of interventions) {
    if (what.at !== i) continue
    if (what.do === 'again') session.again()
    else if (what.do === 'put') session.put(what.place)
    else void session.perform(what.action) // done at once; only its answer takes a moment
  }
  return 3 * i < samples.length ? session.step([samples[3 * i]!, samples[3 * i + 1]!, samples[3 * i + 2]!]) : null
}
