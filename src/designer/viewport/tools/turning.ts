// Turning things about the vertical through their middle, and the heading of a spawn. The angle is
// where the pointer is on the floor, seen from that middle; it is counted on past half a turn. By
// default things stop at whole steps of the snap angle, Alt lets them go anywhere.
import type { Vec3 } from '../../../experiment/types.ts'
import { rotate } from '../../core/commands.ts'
import { boundsCenter, wrapDegrees } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { snapTo } from '../../core/snapping.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import type { Plan } from './drag.ts'
import type { Handle } from './handles.ts'
import { angleWords } from './readout.ts'
import { settingsFor } from './snaps.ts'
import type { SpawnSubject, Subject } from './subject.ts'
import { distance, onPlane, turnOf, UP } from './vectors.ts'

const DEGREES = 180 / Math.PI
const TURN_KEYS = [
  { key: '0-9', does: 'exact angle' },
  { key: 'Alt', does: 'any angle' },
  { key: 'Esc', does: 'puts it back' },
]

/** Which way the pointer is from a point on the floor (turnOf); null on the point itself or off the floor. */
function turnToward(stage: Stage, pivot: Readonly<Vec3>, pointer: ToolPointer): number | null {
  const at = onPlane(stage, pointer, pivot, UP)
  if (!at) return null
  const [x, z] = [at[0] - pivot[0], at[2] - pivot[2]]
  return Math.hypot(x, z) > 1e-6 ? turnOf(x, z) : null
}

/** Turning the selection: one thing to whole steps of its own angle, several by whole steps. */
export function turnPlan(stage: Stage, subject: Subject, handle: Handle, start: ToolPointer): Plan | null {
  const { at } = handle
  const center: Vec3 =
    subject.kind === 'several'
      ? boundsCenter(subject.bounds)
      : 'box' in subject
        ? subject.box.center
        : subject.at
  const pivot: Vec3 = [center[0], at[1], center[2]]
  let before = turnToward(stage, pivot, start)
  if (before === null) return null
  /** How far the pointer has gone round since, degrees. */
  let gone = 0
  const upright = 'box' in subject && subject.box.matrix[4] > 0.999
  const own = upright ? turnOf(subject.box.matrix[0], subject.box.matrix[6]) : 0
  const first = Math.atan2(at[2] - pivot[2], at[0] - pivot[0])
  // The dial goes through the knob where it was taken, but is never larger than the view can show
  const radius = Math.min(Math.hypot(at[0] - pivot[0], at[2] - pivot[2]), 260 * stage.pixelSize(pivot))
  return {
    label: 'Turn',
    cursor: 'grabbing',
    numbers: 'angle',
    hint: { text: 'Drag around the middle to turn', keys: TURN_KEYS },
    step(pointer, typed) {
      const now = turnToward(stage, pivot, pointer)
      if (now === null && typed === null) return null
      if (now !== null) {
        gone += wrapDegrees(now - before!)
        before = now
      }
      const { enabled, angle } = settingsFor(stage, pointer)
      let by: number
      if (typed !== null) by = gone < 0 ? -typed : typed
      else by = enabled ? tidy(snapTo(own + gone, angle) - own) : tidy(gone, 1)
      return {
        key: `${by}`,
        change: draft => {
          if (by % 360 !== 0) rotate(draft, subject.refs, by, pivot)
        },
        value: angleWords(by),
        dial: { center: pivot, radius, from: first, to: first - by / DEGREES },
      }
    },
  }
}

/** The heading of a spawn: toward the pointer. */
export function headingPlan(stage: Stage, subject: SpawnSubject, handle: Handle): Plan {
  const { at, heading, tip } = subject
  const radius = Math.hypot(handle.at[0] - at[0], handle.at[2] - at[2])
  // Heading 0 looks along -z, a quarter turn to the left of x
  const toward = (degrees: number) => -(degrees + 90) / DEGREES
  return {
    label: 'Change the heading',
    cursor: 'grabbing',
    numbers: 'angle',
    hint: { text: 'Drag to where the animal looks', keys: TURN_KEYS },
    step(pointer, typed) {
      const now = turnToward(stage, at, pointer)
      if (now === null && typed === null) return null
      const { enabled, angle } = settingsFor(stage, pointer)
      const free = now! - 90
      const next = wrapDegrees(typed ?? (enabled ? snapTo(free, angle) : tidy(free, 1)))
      return {
        key: `${next}`,
        change: draft => {
          rotate(draft, subject.refs, next - heading, at)
        },
        name: 'Heading',
        value: angleWords(next),
        dial: {
          center: at,
          radius,
          from: toward(heading),
          to: toward(next),
          clear: Math.min(distance(at, tip), radius),
        },
      }
    },
  }
}
