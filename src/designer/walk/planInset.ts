// The small plan of a world beside the events of a walk: the drawing of src/designer/analysis/plan.ts
// laid into a box of a few dozen pixels, as path data that stays while the animal moves over it. A long
// track is turned by a quarter, so that -Z points to the right, if that shows it clearly larger: the
// strip is wide and low.
import type { Vec2 } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import { formatNumber } from '../../ui/numbers.ts'
import { cornersOf } from '../analysis/outline.ts'
import type { Outline } from '../analysis/outline.ts'
import type { PlanDrawing, PlanRole } from '../analysis/plan.ts'

export interface PlanInset {
  /** Its own size, px: at most the box it was made for. */
  width: number
  height: number
  floor: string
  /** Low blocks, and what is seen but passed through. */
  low: string
  walls: string
  /** Cue panels, as lines. */
  cues: string
  zones: Array<{ id: Id, d: string }>
  /** px per cm. */
  scale: number
  /** A place of the floor in the picture, and back. */
  at(x: number, z: number): Vec2
  from(px: number, py: number): { x: number, z: number }
  /** By how much an arrow that points up is turned for a heading, degrees clockwise. */
  angle(yaw: number): number
}

/** The least gain in scale for which a plan is turned. */
const TURN_GAIN = 1.3
/** Free round the maze, px: half of the animal's arrow. */
const MARGIN = 4

const px = (value: number) => formatNumber(value, 1)

export function insetOf(
  { bounds, shapes, zones, panels }: PlanDrawing, box: { width: number, height: number },
): PlanInset {
  const w = Math.max(1, bounds.x1 - bounds.x0), h = Math.max(1, bounds.z1 - bounds.z0)
  const room = { width: Math.max(1, box.width - 2 * MARGIN), height: Math.max(1, box.height - 2 * MARGIN) }
  const plain = Math.min(room.width / w, room.height / h), quarter = Math.min(room.width / h, room.height / w)
  const turned = h > w && quarter >= TURN_GAIN * plain
  const scale = turned ? quarter : plain
  const at = (x: number, z: number): Vec2 => (turned
    ? [MARGIN + scale * (bounds.z1 - z), MARGIN + scale * (x - bounds.x0)]
    : [MARGIN + scale * (x - bounds.x0), MARGIN + scale * (z - bounds.z0)])

  const pointOf = ([x, z]: Vec2) => at(x, z).map(px).join(' ')
  const pathOf = (points: readonly Vec2[]) => `M${points.map(pointOf).join('L')}Z`
  const outlineOf = (outline: Outline) => pathOf(cornersOf(outline, 24))
  const allOf = (...roles: PlanRole[]) => shapes.filter(shape => roles.includes(shape.role))
    .map(({ outline, parts }) => (parts ? parts.map(pathOf).join('') : outlineOf(outline))).join('')
  return {
    width: scale * (turned ? h : w) + 2 * MARGIN, height: scale * (turned ? w : h) + 2 * MARGIN, scale,
    floor: allOf('floor'), low: allOf('block', 'cue'), walls: allOf('wall'),
    cues: panels.map(({ from, to }) => `M${pointOf(from)}L${pointOf(to)}`).join(''),
    zones: zones.map(({ id, outline }) => ({ id, d: outlineOf(outline) })),
    at,
    from: (x, y) => (turned
      ? { x: bounds.x0 + (y - MARGIN) / scale, z: bounds.z1 - (x - MARGIN) / scale }
      : { x: bounds.x0 + (x - MARGIN) / scale, z: bounds.z0 + (y - MARGIN) / scale }),
    angle: yaw => (turned ? 90 : 0) - (yaw * 180) / Math.PI,
  }
}

/** The way as path data: only as many points as can be told apart at this scale. */
export function trailPath(inset: Pick<PlanInset, 'at' | 'scale'>, trail: readonly number[]): string {
  if (trail.length < 4) return ''
  const least = 1.2 / inset.scale
  const points: string[] = []
  let [x, z] = [Infinity, Infinity]
  for (let i = 0; i < trail.length; i += 2) {
    const last = i === trail.length - 2
    if (!last && Math.abs(trail[i]! - x) + Math.abs(trail[i + 1]! - z) < least) continue
    x = trail[i]!
    z = trail[i + 1]!
    points.push(inset.at(x, z).map(px).join(' '))
  }
  return `M${points.join('L')}`
}
