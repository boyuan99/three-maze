// What is seen of a change of worlds (ADR-0005, Amendment 2026-12-24): which world a frame shows, from
// which pose, and how much of a colour lies over it. The presentation (./presentation.ts) asks for every
// frame; the changes are the task's (src/task/coreTask.ts, TaskRenderChange).
//
// A change is made at a sample. The pose of that sample is the last one in the old world, and a new epoch
// begins with the next one. So the epoch of a pose says which world it is in, and no frame shows one
// world with the pose of the other.
//
// - Cut: the new world from the first frame on that shows a pose of the new epoch.
// - Blank: the same, under one colour. The colour begins with the first frame that shows the change's
//   sample and ends with the first that shows the sample at which its time is over: the task goes on at
//   that sample (event world:switched).
// - Fade: in the first half of its time the old world stands as it was seen last and goes under the
//   colour; in the second half the new one, where the agent is already, comes out of it. If a sample is
//   late, so that there is no pose of the new epoch at half time, the colour stays until there is one.
//
// If the agent has kept its place, the two worlds have the same coordinates. The new epoch then begins with
// the change's own sample (src/motion/poseHistory.ts, goesOn()): the way of the next one was walked in the new
// world, and is seen there. And the first half of a fade shows the old world from where the agent is, so that
// the picture goes on with a running animal until the colour has covered it. If it is put somewhere
// meanwhile, the old world stands as it was seen last, as in any other fade.
//
// Another change may come while a transition still runs, or at the sample at which it ends. The colour of
// the old one then stays as it is until the first frame that shows a pose of the new epoch; only a fade
// begins before that, and covers the old colour with its own. Otherwise the world in between, which the
// task has left again, would light up for a sample. Of several changes at one sample the last one counts.
//
// The display may be black when a change is made, or go black while a fade still covers the old world. From
// there on nothing of that world is seen any more: the fade begins in black, or goes on in it. Otherwise the
// world that the agent has left would light up once more when the display goes on.
//
// All of this is a function of the device time and of the records alone, not of when frames are drawn, so
// a replay shows the same. Pure: no clock, no DOM.
import type { HistoryPose, ShownPose } from '../motion/poseHistory.ts'
import type { RenderStateChange } from './presentation.ts'

export interface Seen {
  /**
   * The pose the world is drawn from. While a fade covers the old world this is its last pose there, unless
   * the agent has kept its place. A frame of a fade has the device time that gives the share, also where its
   * pose is held
   */
  pose: ShownPose
  /** The pose is held: it is not where the agent is by now */
  isHeld?: boolean
  world: string
  /** The colour over the world, '#rrggbb', a display value; and its share of the picture, 0 to 1 */
  color: string
  share: number
}

export interface WorldChanges {
  /** Forgets every change: the poses are in this world until the next one */
  startIn(world: string): void
  /** A pose record, given to the pose history as well */
  push(pose: HistoryPose): void
  /** A checked change that has a world, a transition or both (checkRenderStateChange) */
  add(change: RenderStateChange): void
  /**
   * A checked change that blanks the display or shows the world again. waiting: the changes that no frame
   * has come to yet
   */
  darken(change: RenderStateChange, waiting: readonly RenderStateChange[]): void
  /** What a frame shows that stands at this pose of the pose history and at this device time, µs */
  see(pose: ShownPose, us: number): Seen
}

interface WorldChange {
  /** The first epoch in the new world */
  epoch: number
  world: string
  /** The sample it was made at; null if it was made before the first one, and then it begins with its epoch */
  seq: number | null
  /** What hides it, from when until when on the device clock; null: nothing, it is a cut */
  veil: { fades: boolean, color: string, fromUs: number, untilUs: number } | null
  /** The agent has kept its place: a pose in the new world is one in the old world, too */
  kept: boolean
  /** The last record before the agent was put somewhere in the new world, once there is one after it */
  strays: HistoryPose | null
  /** The last record in the old world, once there is one in the new */
  last: HistoryPose | null
  /** The sample from which on the new world is seen without the colour, once it is known */
  over: number | null
  /** What was seen when it began; null if there was no pose yet */
  before: Seen | null
  /** The first change that has blanked the display since, or before if it was still blank then */
  dark: RenderStateChange | null
}

const cut = (
  world: string, epoch: number, seq: number | null, dark: RenderStateChange | null = null
): WorldChange => ({ epoch, world, seq, veil: null, kept: false, strays: null, last: null, over: null, before: null, dark })

/** Whether a frame showing (epoch, seq) shows the stamped sample or a later one */
export const reaches = (epoch: number, seq: number, change: RenderStateChange) =>
  epoch > change.epoch! || (epoch === change.epoch && seq >= change.seq!)

/** A record as the pose history shows it on its own */
const alone = ({ seq, epoch, t_dev_us, x, feetY, z, yaw }: HistoryPose): ShownPose =>
  ({ x, feetY, z, yaw, epoch, t_dev_us, seq_shown: seq, seq_before: seq, seq_after: null, alpha: 0 })

const channels = (color: string) => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16))

/** A picture with a colour laid over it. Two colours, one over the other, are the same as one between them */
function covered(under: Seen, color: string, share: number): Seen {
  const all = 1 - (1 - under.share) * (1 - share)
  if (under.share === 0 || under.color === color) return { ...under, color, share: all }
  const below = channels(under.color)
  const mixed = channels(color).map((value, i) => Math.round(below[i]! + (value - below[i]!) * (share / all)))
  return { ...under, color: `#${mixed.map(value => value.toString(16).padStart(2, '0')).join('')}`, share: all }
}

export function createWorldChanges(): WorldChanges {
  /** The change that the picture is in, or that brought it where it is; behind it those it has not come to */
  const changes: WorldChange[] = []
  // The newest record, and the last one of the epoch before
  let newest: HistoryPose | null = null
  let old: HistoryPose | null = null
  /** What has blanked the display first, as long as it is blank */
  let dark: RenderStateChange | null = null

  /** What a record says about a change; before: a record of an epoch before it */
  function settle(change: WorldChange, before: HistoryPose | null, record: HistoryPose): void {
    if (before && before.epoch < change.epoch && change.epoch <= record.epoch) change.last ??= before
    if (before && before.epoch <= change.epoch && change.epoch < record.epoch) change.strays ??= before
    if (change.veil && record.t_dev_us >= change.veil.untilUs) change.over ??= record.seq
  }

  /** What is still seen of the time before a change; null if there was nothing */
  function under({ epoch, before, kept, strays, dark }: WorldChange, pose: ShownPose): Seen | null {
    if (!before) return null
    // What was held already when the change began stays so: it is a place in a world farther back. And where the
    // agent has been put since says nothing about the old world: there it is held where it was before that
    const goesOn = kept && !before.isHeld, put = goesOn && pose.epoch > epoch ? strays : null
    const seen = goesOn && !put ? { ...before, pose } : { ...before, ...put && { pose: alone(put) }, isHeld: true }
    const isDark = dark && (dark.seq === undefined || reaches(pose.epoch, pose.seq_shown, dark))
    return isDark ? { ...seen, color: '#000000', share: 1 } : seen
  }

  /** What is seen once a change has begun; goesOn: another one comes at this very sample */
  function look(change: WorldChange, pose: ShownPose, us: number, goesOn = false): Seen {
    const { epoch, world, veil, over } = change, isThere = pose.epoch >= epoch
    if (!veil) return (!isThere && under(change, pose)) || { pose, world, color: '', share: 0 }
    const { fades, color, fromUs, untilUs } = veil
    const isOver = over !== null && (goesOn ? pose.seq_shown > over : pose.seq_shown >= over)
    const half = (untilUs - fromUs) / 2
    const at = (held: ShownPose) => ({ ...held, t_dev_us: us })
    if (isThere && (isOver || !fades)) return { pose, world, color, share: isOver ? 0 : 1 }
    const rising = Math.max(0, (us - fromUs) / half) // 1 at half time, and falling again from there on
    if (isThere && rising >= 1) return { pose: at(pose), world, color, share: Math.max(0, 2 - rising) }
    const before = under(change, pose)
    if (!before) return { pose, world, color, share: 1 }
    if (!fades) return before.share > 0 ? before : { ...before, color, share: 1 }
    return { ...covered(before, color, Math.min(1, rising)), pose: at(before.pose) }
  }

  return {
    startIn(world) {
      changes.length = 0
      changes.push(cut(world, 0, null))
    },
    push(pose) {
      const { seq, epoch, t_dev_us, x, feetY, z, yaw } = pose
      const record = { seq, epoch, t_dev_us, x, feetY, z, yaw } // the caller may use its object again
      for (const change of changes) settle(change, newest, record)
      if (newest && epoch > newest.epoch) old = newest
      newest = record
    },
    add({ seq = null, epoch, t_dev_us, world, transition, kept = false }) {
      const running = changes.at(-1)!
      if (transition === null && (world === undefined || world === running.world)) {
        running.over = Math.min(running.over ?? Infinity, seq ?? 0)
        return
      }
      // One that is replaced at its own sample has never been seen, and no pose has its epoch
      if (changes.length > 1 && seq !== null && running.seq === seq) changes.pop()
      const change = { ...cut(world!, epoch!, seq, dark), kept }
      if (transition && transition.type !== 'cut') {
        const { type, color, duration } = transition, fromUs = t_dev_us!
        change.veil = { fades: type === 'fade', color, fromUs, untilUs: fromUs + Math.round(duration * 1e6) }
      }
      if (newest) settle(change, old, newest)
      changes.push(change)
    },
    darken(change, waiting) {
      const running = changes.at(-1) // none before startIn()
      if (change.display === 'blank') {
        dark ??= change
        if (running) running.dark ??= dark
        return
      }
      // A blank that is taken back at its own sample, before any frame has come to it, is never seen
      const isUnseen = dark && dark.seq === change.seq && dark.epoch === change.epoch && waiting.includes(dark)
      if (isUnseen && running?.dark === dark) running.dark = null
      dark = null
    },
    see(pose, us) {
      for (;;) {
        const [now, next] = changes as [WorldChange, WorldChange?]
        const begins = next && (pose.epoch >= next.epoch || (next.seq !== null && pose.seq_shown >= next.seq))
        if (!begins) return look(now, pose, us)
        // Frames may have missed its sample: what was seen then is worked out all the same
        const last = pose.epoch < next.epoch ? pose : next.last && alone(next.last)
        next.before = last && look(now, last, next.veil?.fromUs ?? last.t_dev_us, true)
        changes.shift()
      }
    }
  }
}
