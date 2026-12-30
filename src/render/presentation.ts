// Pose presentation and render-state application in the render host (plan item REN-10; ADR-0003 1a,
// 1d). The motion worker sends one pose record per device sample and render-state changes stamped
// with the sample they belong to; the host draws at its own frame rate. Each frame the host asks
// the presentation what to draw:
//
// - the pose, from MOT-13's pose history (src/motion/poseHistory.ts; reconciliation R2: the ring
//   and the interpolation live there): the newest record ('latest') or the records interpolated at
//   the frame time minus a delay D ('smooth'). The mode is explicit configuration with no default:
//   the mode for paper data is the owner's decision D17, still open. The history never interpolates
//   across an epoch, never extrapolates, and never shows an earlier device time than the frame
//   before;
// - the display (world or black), the freeze flag and the cue visibility, from the render-state
//   changes. A stamped change applies at the first frame that shows its sample or a later one, so a
//   blank or a cue appears with the pose of the sample whose event caused it, in either mode, when
//   the change arrives before a frame shows that sample (otherwise at the next frame, counted as
//   late). An unstamped change applies at the next frame. Changes apply in the order they arrived:
//   one whose sample is not shown yet holds the ones behind it. A change of worlds holds only cues,
//   which are that world's: a blank that comes behind it does not wait for the first pose there;
// - of several worlds, the one of that pose and what a transition lays over it (./worldChanges.ts).
//
// While the display is blanked the presentation keeps advancing, so the frames stay continuous and
// later changes still apply at their sample. Pure: no clock, no DOM; times come in as arguments
// (local times in ms on the host's performance.now() clock, device times in µs).
import type { CompiledWorldTransition } from '../compiler/ir.ts'
import { createPoseHistory } from '../motion/poseHistory.ts'
import type { DisplayMode, HistoryPose, ShownPose } from '../motion/poseHistory.ts'
import { checkWorldId } from './frameLog.ts'
import { createWorldChanges, reaches } from './worldChanges.ts'

export type { DisplayMode, HistoryPose, ShownPose }

const UINT32_MAX = 4294967295
/** Cue ids: the scene-file id grammar of the link protocol (common.schema.json, Id), without the .py rule */
const CUE_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/
const COLOR = /^#[0-9a-f]{6}$/i

export interface PresentationOptions {
  /** 'latest' or 'smooth'. Required: the mode for paper data is the owner's decision D17. */
  mode: DisplayMode
  /** The motion device's sample period T, µs (its hello's period; the rig file's motion device). */
  samplePeriodUs: number
  /** D of the smooth mode, µs; default T + 1,000 (the rig file's motion.displayDelayUs). */
  delayUs?: number
  /** Pose records kept (the pose history's capacity; default 2,048). */
  capacity?: number
}

/** What a session records about its presentation (the rig file's names, in the protocol's case). */
export interface PresentationSettings {
  mode: DisplayMode
  sample_period_us: number
  /** D of the smooth mode, µs; the latest mode does not use it. */
  delay_us: number
}

/**
 * A render-state change (ADR-0003 1a), stamped with the sample it belongs to: seq, with the epoch
 * in force. A change without seq (made before the first sample) applies at the next frame; its
 * epoch, if given, is not used. display 'blank' shows black and 'on' the world (experiment-file
 * action `display`); freeze only marks the frames, since the motion core stops the agent (action
 * `freeze`); cues shows (true) or hides (false) cue objects of the content by id (the gate schedule's cue
 * toggles, TS-30; the experiment file's setCue is phase 2), those of the world that the changes before it
 * have led to.
 *
 * world and transition are the action `switchWorld`, in the form of the task side (src/task/coreTask.ts,
 * TaskRenderChange). What is seen of them: ./worldChanges.ts.
 */
export interface RenderStateChange {
  seq?: number
  epoch?: number
  /** Device time of sample seq, µs: a transition that lasts runs from it */
  t_dev_us?: number
  display?: 'blank' | 'on'
  freeze?: boolean
  cues?: Readonly<Record<string, boolean>>
  /** The world of every pose from `epoch` on, which is needed here also without a seq */
  world?: string
  /** The agent has kept its place in it: the two worlds have the same coordinates (src/motion/port.ts) */
  kept?: true
  /** What hides the change of worlds; absent: nothing, it is a cut. Null: it is over */
  transition?: CompiledWorldTransition | null
}

/** What a frame shows. The same object is updated every frame: copy what must be kept. */
export interface PresentedFrame {
  /**
   * The pose to draw (MOT-13's ShownPose), or null before the first pose record. While a fade covers the
   * old world this is the last pose there, unless the agent has kept its place; its device time goes on with
   * the fade
   */
  pose: ShownPose | null
  /** The epoch of that pose; 0 before the first pose record (the epoch a session starts with) */
  epoch: number
  /** The world of that pose; null if there is only one (startIn) */
  world: string | null
  /** What a transition between worlds lays over it: a display value '#rrggbb' or null, and its share, 0 to 1 */
  color: string | null
  colorShare: number
  display: 'blank' | 'on'
  frozen: boolean
  /** The changes applied at this frame, in arrival order (the same array every frame) */
  applied: RenderStateChange[]
}

export interface Presentation {
  readonly settings: Readonly<PresentationSettings>
  /** Changes received and not applied yet */
  readonly pending: number
  /**
   * Stamped changes that arrived after a frame had already shown their sample (they apply at the
   * next frame instead). What a task does at a sample is posted before its pose, so there are none of
   * those. What an operator does between two samples is stamped with the last one, which frames may have
   * shown already, and counts here: that is no fault.
   */
  readonly late: number
  /**
   * The poses are in this world until a change says otherwise, whatever was said of worlds before; null:
   * there is only one, as at the beginning
   */
  startIn(world: string | null): void
  /** Adds a pose record, arrived at local time tLocalMs (records in seq order; MOT-13's rules). */
  push(pose: HistoryPose, tLocalMs: number): void
  /** Queues a checked copy of a render-state change (checkRenderStateChange). */
  change(change: RenderStateChange): void
  /** What the frame at local time tLocalMs shows; applies the changes its pose reaches. */
  frame(tLocalMs: number): Readonly<PresentedFrame>
}

const isCount = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= max

const fail = (problem: string): never => { throw new TypeError(`render state: ${problem}`) }

/** A checked copy of a transition between worlds. Its `motion` is the motion core's, not the host's */
function checkTransition(transition: CompiledWorldTransition): CompiledWorldTransition {
  if (typeof transition !== 'object') fail('transition must be an object, or null')
  const { type } = transition
  if (type === 'cut') return { type }
  const { duration, color, motion } = transition
  const wrong = (what: string, value: unknown) => fail(`transition ${what} (got ${String(value)})`)
  if (type !== 'blank' && type !== 'fade') wrong("type must be 'cut', 'blank' or 'fade'", type)
  if (!(Number.isFinite(duration) && duration > 0)) wrong('duration must be a number of seconds above 0', duration)
  if (typeof color !== 'string' || !COLOR.test(color)) wrong("color must be '#rrggbb'", color)
  return { type, duration, color: color.toLowerCase(), motion }
}

/** A checked copy of a render-state change; throws a TypeError naming the first problem. */
export function checkRenderStateChange(change: RenderStateChange): RenderStateChange {
  if (change === null || typeof change !== 'object') fail('a change must be an object')
  const { seq, epoch, t_dev_us, display, freeze, cues, world } = change
  if (seq !== undefined && epoch === undefined) fail('a change stamped with a seq carries its epoch too')
  if (seq !== undefined && !isCount(seq, UINT32_MAX)) fail(`seq must be an integer from 0 to ${UINT32_MAX} (got ${String(seq)})`)
  if (epoch !== undefined && !isCount(epoch)) fail(`epoch must be an integer >= 0 (got ${String(epoch)})`)
  if (t_dev_us !== undefined && !isCount(t_dev_us)) fail(`t_dev_us must be an integer >= 0 (got ${String(t_dev_us)})`)
  if (display !== undefined && display !== 'blank' && display !== 'on') fail(`display must be 'blank' or 'on' (got ${String(display)})`)
  if (freeze !== undefined && typeof freeze !== 'boolean') fail(`freeze must be true or false (got ${String(freeze)})`)
  let cuesCopy: Record<string, boolean> | undefined
  if (cues !== undefined) {
    if (cues === null || typeof cues !== 'object' || Array.isArray(cues)) fail('cues must be an object of id: true or false')
    cuesCopy = {}
    for (const [id, visible] of Object.entries(cues)) {
      if (!CUE_ID.test(id)) fail(`cue id ${JSON.stringify(id)} is not an id`)
      if (typeof visible !== 'boolean') fail(`cue ${id} must be true or false (got ${String(visible)})`)
      cuesCopy[id] = visible
    }
  }
  if (world !== undefined) {
    checkWorldId(world)
    if (epoch === undefined) fail('a change of worlds carries the epoch that begins in the new one')
  }
  if (change.kept !== undefined && (change.kept !== true || world === undefined)) {
    fail('kept is true, or not there, and comes with the world in which the place was kept')
  }
  const transition = change.transition == null ? change.transition : checkTransition(change.transition)
  if (transition) {
    if (world === undefined) fail('a transition comes with the world it leads to')
    if (transition.type !== 'cut' && (seq === undefined || t_dev_us === undefined)) {
      fail('a transition that lasts carries the seq and t_dev_us of its sample')
    }
  }
  const isEmpty = [display, freeze, world, transition].every(value => value === undefined)
  if (isEmpty && !Object.keys(cuesCopy ?? {}).length) fail('a change sets display, freeze or cues, or the world')
  const copy: RenderStateChange = {}
  if (seq !== undefined) copy.seq = seq
  if (epoch !== undefined) copy.epoch = epoch
  if (t_dev_us !== undefined) copy.t_dev_us = t_dev_us
  if (display !== undefined) copy.display = display
  if (freeze !== undefined) copy.freeze = freeze
  if (cuesCopy !== undefined) copy.cues = cuesCopy
  if (world !== undefined) copy.world = world
  if (change.kept) copy.kept = true
  if (transition !== undefined) copy.transition = transition
  return copy
}

export function createPresentation(options: PresentationOptions): Presentation {
  const poses = createPoseHistory({
    mode: options.mode, samplePeriodUs: options.samplePeriodUs, delayUs: options.delayUs, capacity: options.capacity
  })
  const settings: PresentationSettings = Object.freeze({
    mode: poses.mode, sample_period_us: poses.samplePeriodUs, delay_us: poses.delayUs
  })
  const queue: RenderStateChange[] = []
  let late = 0
  // the stamp the last frame stood at, for counting late changes
  let shownEpoch = -1
  let shownSeq = -1
  const worlds = createWorldChanges()
  /** The world at the beginning (startIn) */
  let first: string | null = null
  // The device time of the newest record, and the latest that a frame was due to show, µs
  let newestUs = -Infinity
  let dueUs = -Infinity
  const presented: PresentedFrame = {
    pose: null, epoch: 0, world: null, color: null, colorShare: 0, display: 'on', frozen: false, applied: []
  }

  function startIn(world: string | null): void {
    first = world
    if (world !== null) worlds.startIn(world)
    for (const change of queue) {
      delete change.world
      delete change.kept
      delete change.transition
    }
  }

  function push(pose: HistoryPose, tLocalMs: number): void {
    poses.push(pose, tLocalMs)
    worlds.push(pose)
    newestUs = pose.t_dev_us
  }

  function change(next: RenderStateChange): void {
    const checked = checkRenderStateChange(next)
    const { seq, world, transition, display } = checked
    if (seq !== undefined && shownEpoch >= 0) {
      // The colour of a transition begins with the change's sample, in the epoch before its own
      const begins = transition && transition.type !== 'cut'
      if (reaches(shownEpoch, shownSeq, checked) || (begins && shownSeq >= seq)) late++
    }
    if (first !== null && (world !== undefined || transition !== undefined)) worlds.add(checked)
    if (checked.kept) poses.goesOn(checked.epoch!)
    if (display !== undefined) worlds.darken(checked, queue)
    queue.push(checked)
  }

  /**
   * The device time a frame stands at, µs. It is the pose's; but between two epochs, where the history
   * holds the last pose of one until the first of the next, it goes on, and a transition with it
   */
  function deviceTime(tLocalMs: number, pose: ShownPose): number {
    if (poses.mode === 'latest') return pose.t_dev_us
    dueUs = Math.max(dueUs, (tLocalMs - poses.devToLocalMs!) * 1000 - poses.delayUs)
    return Math.max(pose.t_dev_us, Math.min(dueUs, newestUs))
  }

  function frame(tLocalMs: number): Readonly<PresentedFrame> {
    const pose = poses.at(tLocalMs)
    const seen = pose && first !== null ? worlds.see(pose, deviceTime(tLocalMs, pose)) : null
    presented.pose = seen ? seen.pose : pose
    presented.epoch = presented.pose ? presented.pose.epoch : 0
    presented.world = seen ? seen.world : first
    presented.color = seen && seen.share > 0 ? seen.color : null
    presented.colorShare = seen ? seen.share : 0
    presented.applied.length = 0
    let waiting = 0 // changes of worlds, in front, that no pose has come to yet
    while (waiting < queue.length) {
      const next = queue[waiting]!
      const { seq, display, freeze, cues } = next
      if (seq !== undefined && !(pose && reaches(pose.epoch, pose.seq_shown, next))) {
        if (display !== undefined || freeze !== undefined || cues) break
        waiting++
        continue
      }
      if (waiting && cues) break
      if (display !== undefined) presented.display = display
      if (freeze !== undefined) presented.frozen = freeze
      presented.applied.push(next)
      queue.splice(waiting, 1)
    }
    if (pose) {
      shownEpoch = pose.epoch
      shownSeq = pose.seq_shown
    }
    return presented
  }

  return {
    settings,
    get pending() { return queue.length },
    get late() { return late },
    startIn,
    push,
    change,
    frame
  }
}
