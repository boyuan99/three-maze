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
//   one whose sample is not shown yet holds the ones behind it.
//
// While the display is blanked the presentation keeps advancing, so the frames stay continuous and
// later changes still apply at their sample. Pure: no clock, no DOM; times come in as arguments
// (local times in ms on the host's performance.now() clock, device times in µs).
import { createPoseHistory } from '../motion/poseHistory.ts'
import type { DisplayMode, HistoryPose, ShownPose } from '../motion/poseHistory.ts'

export type { DisplayMode, HistoryPose, ShownPose }

const UINT32_MAX = 4294967295
/** Cue ids: the scene-file id grammar of the link protocol (common.schema.json, Id), without the .py rule */
const CUE_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/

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
 * `freeze`); cues shows
 * (true) or hides (false) cue objects of the content by id (the gate schedule's cue toggles, TS-30;
 * the experiment file's setCue is phase 2).
 */
export interface RenderStateChange {
  seq?: number
  epoch?: number
  display?: 'blank' | 'on'
  freeze?: boolean
  cues?: Readonly<Record<string, boolean>>
}

/** What a frame shows. The same object is updated every frame: copy what must be kept. */
export interface PresentedFrame {
  /** The pose to draw (MOT-13's ShownPose), or null before the first pose record */
  pose: ShownPose | null
  /** The epoch of that pose; 0 before the first pose record (the epoch a session starts with) */
  epoch: number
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
   * next frame instead). A worker that posts a change before, or with, its sample's pose has none.
   */
  readonly late: number
  /** Adds a pose record, arrived at local time tLocalMs (records in seq order; MOT-13's rules). */
  push(pose: HistoryPose, tLocalMs: number): void
  /** Queues a checked copy of a render-state change (checkRenderStateChange). */
  change(change: RenderStateChange): void
  /** What the frame at local time tLocalMs shows; applies the changes its pose reaches. */
  frame(tLocalMs: number): Readonly<PresentedFrame>
}

const isCount = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= max

/** A checked copy of a render-state change; throws a TypeError naming the first problem. */
export function checkRenderStateChange(change: RenderStateChange): RenderStateChange {
  const fail = (problem: string): never => { throw new TypeError(`render state: ${problem}`) }
  if (change === null || typeof change !== 'object') fail('a change must be an object')
  const { seq, epoch, display, freeze, cues } = change
  if (seq !== undefined && epoch === undefined) fail('a change stamped with a seq carries its epoch too')
  if (seq !== undefined && !isCount(seq, UINT32_MAX)) fail(`seq must be an integer from 0 to ${UINT32_MAX} (got ${String(seq)})`)
  if (epoch !== undefined && !isCount(epoch)) fail(`epoch must be an integer >= 0 (got ${String(epoch)})`)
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
  if (display === undefined && freeze === undefined && Object.keys(cuesCopy ?? {}).length === 0) {
    fail('a change sets display, freeze or cues')
  }
  const copy: RenderStateChange = {}
  if (seq !== undefined) copy.seq = seq
  if (epoch !== undefined) copy.epoch = epoch
  if (display !== undefined) copy.display = display
  if (freeze !== undefined) copy.freeze = freeze
  if (cuesCopy !== undefined) copy.cues = cuesCopy
  return copy
}

/** Whether a frame showing (epoch, seq) shows the stamped sample or a later one */
const reaches = (epoch: number, seq: number, change: RenderStateChange) =>
  epoch > change.epoch! || (epoch === change.epoch && seq >= change.seq!)

export function createPresentation(options: PresentationOptions): Presentation {
  const poses = createPoseHistory({
    mode: options.mode, samplePeriodUs: options.samplePeriodUs, delayUs: options.delayUs, capacity: options.capacity
  })
  const settings: PresentationSettings = Object.freeze({
    mode: poses.mode, sample_period_us: poses.samplePeriodUs, delay_us: poses.delayUs
  })
  const queue: RenderStateChange[] = []
  let late = 0
  // the stamp the last frame showed, for counting late changes
  let shownEpoch = -1
  let shownSeq = -1
  const presented: PresentedFrame = { pose: null, epoch: 0, display: 'on', frozen: false, applied: [] }

  function change(next: RenderStateChange): void {
    const checked = checkRenderStateChange(next)
    if (checked.seq !== undefined && shownEpoch >= 0 && reaches(shownEpoch, shownSeq, checked)) late++
    queue.push(checked)
  }

  function frame(tLocalMs: number): Readonly<PresentedFrame> {
    const pose = poses.at(tLocalMs)
    presented.pose = pose
    presented.epoch = pose ? pose.epoch : 0
    presented.applied.length = 0
    let n = 0
    for (; n < queue.length; n++) {
      const next = queue[n]!
      if (next.seq !== undefined && !(pose && reaches(pose.epoch, pose.seq_shown, next))) break
      if (next.display !== undefined) presented.display = next.display
      if (next.freeze !== undefined) presented.frozen = next.freeze
      presented.applied.push(next)
    }
    if (n > 0) queue.splice(0, n)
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
    push: (pose, tLocalMs) => poses.push(pose, tLocalMs),
    change,
    frame
  }
}
