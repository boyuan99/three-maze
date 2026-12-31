// The motion core (src/motion/core.ts), its zones and the task engine (./engine.ts) as one thing that
// takes device samples (ADR-0002 Decision, Motion worker; plan items TS-13, TS-14). The motion worker
// puts it in the place of its motion core (src/motion/experiment.ts), since it is one; the scene
// designer's walk mode uses it with keyboard samples.
//
// apply(sample) does what ADR-0002 asks for each sample: the core moves the agent, then the engine
// runs the sample's zone changes and due timers, and what the task does to the agent takes effect
// between this sample and the next:
//
// - `teleport` puts the agent on the spawn, facing the spawn's heading, and starts a new epoch. The
//   pose apply() returns is still the sample's own, from before the teleport; the next one is
//   the first at the new place (src/motion/README.md, The render port).
// - `switchWorld` does the same into another world (./worlds.ts): the agent goes on with that world's
//   mover and zones. The pose apply() returns is the last of the old world, whatever the transition.
//   For the motion core, which knows no worlds, this is a teleport: its events say so, with the cause
//   'switchWorld', and the task's log says which worlds. One that keeps the place puts the agent where it is,
//   on the floor that is there, if it has room there; the mover of that world is asked at that sample.
// - `freeze` discards all three axes of the locomotion, the turning too, from the next sample on. An
//   agent in the air goes on falling.
//
// An operator has the same done with perform(), between two samples (./engine.ts, An operator).
//
// Where the side of a zone follows a setting, it moves in every world as the variable changes: at once, or as a trial
// starts (./engine.ts, valuesChanged()). The agent is asked about at the next sample, so that a line which has come over
// it is crossed there by an ordinary `enter`.
//
// All of them, and `display`, are stamped with the triggering sample (ADR-0002 Validation 6: applied
// seq = triggering seq). What leaves the motion side goes to callbacks: render-state changes, in the
// form the render host takes them, and rewards.
//
// The light never goes on where the agent is no longer. So `display: on` is told last of all that happens
// at a sample, with the epoch the agent is in by then: if the task moves the agent at that sample too,
// before or after it, the screen stays black until the first pose at the new place. And since the screen
// is black before the first pose, it stays so if the task moves the agent at the first sample.
//
// Before the first sample the caller may teleport the agent to its start itself. The zones it starts
// in then count as entered by teleport, as after every later teleport to the start, and the task is
// not told; without that the core reports them at the first sample as entered by moving (decision
// log, default 47).
import type { CompiledSpawn, CompiledTask } from '../compiler/ir.ts'
import type { Id, Scalar } from '../experiment/types.ts'
import { createMotionCore } from '../motion/core.ts'
import type {
  DeviceSample, MotionCore, MotionCoreOptions, Mover, Stamp, TeleportCommand, TeleportEvent, ZoneChange,
  ZoneSensor,
} from '../motion/core.ts'
import type { RenderStateChange } from '../motion/port.ts'
import type { Place } from '../motion/standing.ts'
import { actionsOf } from './actions.ts'
import { createTaskEngine, TaskFault } from './engine.ts'
import type {
  DisplayState, EndReason, RewardAmount, TaskEngine, TaskHost, TaskRecord, TaskSnapshot,
} from './engine.ts'
import { createWorldChanger } from './worlds.ts'

/** What the agent moves in, in one world. */
export interface TaskWorld {
  mover: Mover
  zones?: ZoneSensor
  /** The world's spawns, by the ids the task names. */
  spawns: Readonly<Record<Id, CompiledSpawn>>
  /**
   * Those of them on which the agent cannot stand, each with the reason in a sentence. The task must not use
   * them (usedSpawns()); an operator who asks for one gets the sentence.
   */
  blocked?: Readonly<Record<Id, string>>
  /**
   * How high the agent's feet are if it stays at a place while the world becomes this one, or null if it cannot
   * stay there (src/motion/standing.ts). Asked right before it is put into this world, there or on a spawn, since
   * the mover may be moved by it. Without it every place will do, at the height it has.
   */
  feetAt?(place: Place): number | null
}

/** A render-state change of a task: the render port's form, which says what `world` and `transition` mean. */
export type TaskRenderChange = RenderStateChange

interface CommonOptions extends Omit<MotionCoreOptions, 'mover' | 'zones'> {
  /** A task that compiled without errors. A world without a task needs createMotionCore() only. */
  task: CompiledTask
  /** The task's log. The motion core's events go to onEvent, those of a sample before its records. */
  log(record: TaskRecord): void
  /** `display`, `freeze` and switches for the render host, stamped with their sample (src/motion/port.ts). */
  renderState?(change: TaskRenderChange): void
  /** One reward to give; trial: the trial it belongs to (engine.ts TaskHost). */
  reward?(amount: RewardAmount, stamp: Stamp, trial: number | null): void
  /** The task has ended; the core still moves the agent, for a caller that goes on with it. */
  endSession?(reason: EndReason, stamp: Stamp): void
  /** Goes on from a snapshot of an earlier engine of the same session, in the snapshot's world. */
  resume?: TaskSnapshot
}

/** One world, or several by their ids and the one that the agent is in at the start. */
export type CoreTaskOptions = CommonOptions
  & (TaskWorld | { worlds: Readonly<Record<Id, TaskWorld>>, initialWorld: Id })

/** Moves the agent; `world`: into another world, by that world's coordinates. */
export type WorldTeleportCommand = TeleportCommand & { world?: Id }

/**
 * A motion core with a task. teleport() moves the agent between two samples for the caller's own
 * reasons; the task's log then has the zone changes with cause 'teleport', or 'world_switch' if it is
 * put into another world (engine.ts teleported()). renderState() is not called for it: the caller knows
 * which world the poses are from then on.
 */
export interface CoreTask extends Omit<MotionCore, 'teleport'> {
  readonly engine: TaskEngine
  /** The world the agent is in: that of the next pose. The pose that apply() returns is of the world before. */
  readonly world: Id
  teleport(command: WorldTeleportCommand): TeleportEvent
  /**
   * Does an action of the experiment file for an operator who steps in, or presses a button of the experiment
   * for them: at once, after the last sample applied, or once the sample `applySeq` has been applied. The
   * answer says after which sample it took effect, or why nothing has happened (TaskEngine.perform()). What it
   * changes in the picture comes to renderState() at once, and so before the pose of the next sample. Not to be
   * called from inside a callback of the core.
   */
  perform: TaskEngine['perform']
}

/** Throws where the task names a world or a spawn that is not there. */
function checkPlaces(task: CompiledTask, worlds: Readonly<Record<Id, TaskWorld>>): void {
  const withSpawn = (spawn: Id) => Object.values(worlds).some(({ spawns }) => Object.hasOwn(spawns, spawn))
  const lacks = (what: string) => { throw new TypeError(`${what}, which the task needs`) }
  for (const action of actionsOf(task)) {
    if ('teleport' in action && !withSpawn(action.teleport)) {
      throw new TypeError(`no world has a spawn '${action.teleport}', which the task teleports to`)
    }
    if (!('switchWorld' in action)) continue
    const { world, spawn } = action.switchWorld
    if (typeof world !== 'string') continue // known only when it is read
    if (!Object.hasOwn(worlds, world)) lacks(`there is no world '${world}'`)
    if (!Object.hasOwn(worlds[world].spawns, spawn)) lacks(`the world '${world}' has no spawn '${spawn}'`)
  }
}

/**
 * The spawns that a task can put the agent on. One that a teleport names counts in every world that has
 * it, since the name means the current world's; so does that of a switch whose world is known only when
 * it is read. That of a switch that keeps the agent's place counts too: it may have no room there.
 */
export function usedSpawns(
  task: CompiledTask, worlds: Readonly<Record<Id, Pick<TaskWorld, 'spawns'>>>,
): Array<{ world: Id, spawn: Id }> {
  const actions = actionsOf(task)
  const isUsed = (world: Id, spawn: Id) => actions.some((action) => {
    if ('teleport' in action) return action.teleport === spawn
    if (!('switchWorld' in action)) return false
    const { switchWorld: to } = action
    return to.spawn === spawn && (typeof to.world !== 'string' || to.world === world)
  })
  return Object.entries(worlds).flatMap(([world, { spawns }]) =>
    Object.keys(spawns).filter((spawn) => isUsed(world, spawn)).map((spawn) => ({ world, spawn })))
}

/** Creates a motion core around the worlds' movers and zones and runs options.task on it. */
export function createCoreTask(options: CoreTaskOptions): CoreTask {
  const { task } = options
  const { worlds, initialWorld } = 'worlds' in options ? options
    : { worlds: { [task.initialWorld]: options }, initialWorld: task.initialWorld }
  checkPlaces(task, worlds)
  const place = createWorldChanger(worlds, options.resume?.world ?? initialWorld)

  /** The zone changes of the core's current call. */
  const crossed: ZoneChange[] = []
  const core = createMotionCore({
    mover: place.mover, zones: place.zones, yaw: options.yaw, gain: options.gain, epoch: options.epoch,
    onEvent(event) {
      if (event.type === 'zone') crossed.push({ zone: event.zone, edge: event.edge })
      options.onEvent?.(event)
    },
  })
  let commands = 0
  let isApplying = false
  let isFirstSample = false
  /** The agent is where the pose of the last sample has it, whichever world that is by now. */
  let isInPlace = true
  /** What is new about the worlds at the sample in progress: the last switch, or the end of a transition. */
  let shown: TaskRenderChange | null = null
  let display: DisplayState = 'on'
  /** The stamp of the sample in progress, if the light is to go on at it. */
  let lit: Stamp | null = null

  /** The sides of zones that follow a variable, in every world: the agent may come to it later. */
  function moveZones(variables: Readonly<Record<Id, Scalar>>): void {
    for (const { zones } of Object.values(worlds)) zones?.follow?.(variables)
  }

  /** Tells the render host, which is not to show a world or a place that the task has left at the same sample. */
  function tellHost(): void {
    if (shown) options.renderState?.(shown)
    if (lit) options.renderState?.({ ...lit, epoch: core.epoch, display: 'on' })
    shown = lit = null
  }

  /** How high the agent's feet are if it stays where it is and the world becomes another; null if it cannot. */
  function feetIn(world: Id): number | null {
    const { x, feetY, z } = place.mover, { feetAt } = worlds[world]
    return world === place.world || !feetAt ? feetY : feetAt({ x, feetY, z })
  }

  /** Where the agent goes in a world: to a spawn or, with null, nowhere else, and looks where it looked. */
  function wayTo(world: Id, spawn: Id | null): TeleportCommand {
    if (spawn === null) return { x: place.mover.x, z: place.mover.z, feetY: feetIn(world) ?? place.mover.feetY }
    if (Object.hasOwn(worlds, world) && !Object.hasOwn(worlds[world].spawns, spawn)) {
      throw new TaskFault(`The task goes to the spawn "${spawn}", which the world "${world}" does not have.`)
    }
    const { position: [x, feetY, z], yaw } = worlds[world].spawns[spawn]
    isInPlace = false
    return { x, z, feetY, yaw }
  }

  /** Puts the agent into a world: the one it is in or, for a switch, any; its zones come with it. */
  function goTo(world: Id, spawn: Id | null, cause: 'task' | 'switchWorld', stamp: Stamp) {
    const way = wayTo(world, spawn)
    // Nothing has been seen yet, so the place that the agent leaves at once is not to be seen either
    if (isFirstSample) {
      options.renderState?.({ ...stamp, display: 'blank' })
      if (display === 'on') lit = stamp
    }
    if (cause === 'switchWorld') place.enter(world)
    crossed.length = 0
    const { epoch } = core.teleport({ ...way, cause })
    return { epoch, changes: crossed.splice(0) }
  }

  const host: TaskHost = {
    log: (record) => options.log(record),
    teleport: (spawn, stamp) => goTo(place.world, spawn, 'task', stamp),
    switchWorld(world, spawn, transition, stamp) {
      const result = goTo(world, spawn, 'switchWorld', stamp)
      shown = { ...stamp, epoch: result.epoch, world, transition, ...(isInPlace ? { kept: true } : {}) }
      return result
    },
    hasRoomIn: (world) => feetIn(world) !== null,
    cannotGoTo(world, spawn) {
      const { spawns, blocked = {} } = worlds[world]
      if (!Object.hasOwn(spawns, spawn)) return `The world "${world}" has no spawn "${spawn}".`
      return Object.hasOwn(blocked, spawn) ? blocked[spawn] : null
    },
    switched(world, stamp) { shown = { ...stamp, world, transition: null } },
    freeze(frozen, stamp) {
      const freeze = { fwd: frozen, left: frozen, yaw: frozen }
      core.setParams({ cmd_id: ++commands, apply_seq: stamp.seq, freeze })
      options.renderState?.({ ...stamp, freeze: frozen })
    },
    display(mode, stamp) {
      display = mode
      lit = mode === 'on' ? stamp : null
      if (mode === 'blank') options.renderState?.({ ...stamp, display: mode })
    },
    reward: (amount, stamp, trial) => options.reward?.(amount, stamp, trial),
    valuesChanged: moveZones,
    endSession(reason, stamp) {
      tellHost()
      options.endSession?.(reason, stamp)
    },
  }
  const engine = createTaskEngine(task, host, options.resume, place.world)
  // The worlds are built with what the session began with
  if (options.resume) moveZones(engine.variables)

  return {
    engine,
    get world() { return place.world },
    apply(sample: DeviceSample) {
      crossed.length = 0
      isApplying = true
      isFirstSample = core.lastSeq === null
      try {
        const record = core.apply(sample)
        if (record) {
          const { seq, epoch, t_dev_us } = record
          isInPlace = true
          engine.sample({ seq, epoch, t_dev_us }, crossed.splice(0))
          tellHost()
        }
        return record
      } finally {
        isApplying = isFirstSample = false
      }
    },
    teleport({ world, ...command }) {
      crossed.length = 0
      isInPlace = false
      if (world !== undefined && world !== place.world) place.enter(world)
      const event = core.teleport(command)
      engine.teleported({ epoch: event.epoch, changes: crossed.splice(0) }, place.world)
      return event
    },
    perform(action, options) {
      if (isApplying) throw new Error('perform() was called while the core was applying a sample')
      const answer = engine.perform(action, options)
      tellHost()
      return answer
    },
    setParams: core.setParams,
    get yaw() { return core.yaw },
    get epoch() { return core.epoch },
    get lastSeq() { return core.lastSeq },
    get gain() { return core.gain },
    get freeze() { return core.freeze },
    get pending() { return core.pending },
    get stats() { return core.stats },
  }
}
