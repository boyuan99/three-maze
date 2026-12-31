// What the motion worker tells the walker of a rehearsal after every sample (./port.ts, Sight). It looks on: it wraps the motion core that
// runs the session, hears the events of the core and the records of its task as the link does, and changes nothing. So the poses of a
// rehearsal are made by the very code of a session.
import type { SessionCore, TaskOutput } from '../motion/link.ts'
import type { MotionEvent, PoseRecord } from '../motion/core.ts'
import type { CoreTask } from '../task/coreTask.ts'
import type { TaskView } from '../designer/walk/prospects.ts'
import type { Turned } from './mouseLook.ts'
import type { Sight } from './port.ts'

type CreateCore = (epoch: number, onEvent: (event: MotionEvent) => void, task: TaskOutput) => SessionCore

/** Whatever the engine has, as a message can carry it. */
const viewOf = ({ state, world, transition, variables, counts, trial, trials, timers, ended }: TaskView): TaskView =>
  ({ state, world, transition, variables, counts, trial, trials: trials.slice(-1), timers, ended })

/**
 * The same core, which tells `see` of every sample once all that comes of it is done, also what the ball and the animal have turned by then.
 * `world`: the one that it begins in.
 */
export function witnessed(createCore: CreateCore, world: string, see: (sight: Sight, turned: Turned) => void): CreateCore {
  return (epoch, onEvent, task) => {
    const zones = new Set<string>()
    let news = 0, told = -1, steps = 0, turned = 0, rolled = 0
    /** Where the sample in progress has put the animal after its pose; it is at rest there. */
    let put: Pick<Sight, 'epoch' | 'x' | 'z' | 'feetY' | 'yaw'> | null = null
    /** The last change of world has kept its place. */
    let isKept = false

    const core = createCore(epoch, (event) => {
      onEvent(event)
      if (event.type === 'teleport') {
        put = { epoch: event.epoch, x: event.x, z: event.z, feetY: event.feetY, yaw: event.yaw }
        if (!isKept) steps = -1
        isKept = false
      } else if (event.type === 'zone') {
        news++
        if (event.edge === 'enter') zones.add(event.zone)
        else zones.delete(event.zone)
      }
    }, {
      ...task,
      log(record) {
        task.log(record)
        news++
        isKept = record.type === 'world' && record.edge === 'switch' && record.spawn === undefined
      },
    })
    const { engine = null } = core as Partial<CoreTask>

    function look(pose: PoseRecord): void {
      steps++
      see({
        seconds: pose.t_dev_us / 1e6, epoch: pose.epoch, x: pose.x, z: pose.z, feetY: pose.feetY, yaw: pose.yaw, airborne: put ? false : pose.airborne, ...put,
        world: (core as Partial<CoreTask>).world ?? world, frozen: core.freeze.fwd, steps, zones: [...zones], news, ...news !== told && { task: engine && viewOf(engine) },
      }, { seq: pose.seq, turned, rolled, gain: core.freeze.yaw ? 0 : core.gain.yaw })
      told = news
    }

    // All that it is asked for the core does itself; its state is in its own closure, not in `this`
    return Object.create(core, {
      apply: {
        value(sample: Parameters<SessionCore['apply']>[0]) {
          put = null
          const { yaw } = core, pose = core.apply(sample)
          if (!pose) return pose
          turned += pose.yaw - yaw
          rolled += sample.d[2]
          look(pose)
          return pose
        },
      },
    }) as SessionCore
  }
}
