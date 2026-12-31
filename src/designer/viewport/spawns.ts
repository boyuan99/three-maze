// How a spawn is drawn: an arrow on the floor in the direction of its heading, and the animal's body as
// the motion core has it, a cylinder of radius 0.5 and as high as its eye and a little more. The arrow
// is as long as a corridor is wide, and ends before a wall; it is only a sign, though, and neither
// shrinks to a dot from far away nor fills the picture from close by. The body is always life-size.
import type { CompiledSpawn } from '../../compiler/ir.ts'
import type { Id, Vec2 } from '../../experiment/types.ts'
import type { RigFacts } from '../analysis/index.ts'
import { clipLine } from '../analysis/outline.ts'
import type { Body } from './bodies.ts'
import { bodyOf } from './bodies.ts'
import { planOf } from './plans.ts'

export interface SpawnFigure {
  id: Id
  /** The animal's body. */
  body: Body
  /** The corners of the arrow in the plan, [x, z], and the height of the floor it lies on. */
  arrow: Vec2[]
  height: number
}

/** The arrow of a corridor 10 wide: where the shaft begins and the head begins and ends; half widths. */
const ARROW = { start: 1.6, head: 4, tip: 12.2, shaft: 0.55, wing: 2.1 }
/** The least and the most it is long on the plate, CSS pixels. */
const SEEN = [30, 124] as const

/** How much larger than life the arrow is drawn where a CSS pixel covers `pixel` cm. */
export const arrowScale = (pixel: number): number =>
  Math.max((SEEN[0] * pixel) / ARROW.tip, Math.min((SEEN[1] * pixel) / ARROW.tip, 1))

/** `k`: how much larger than life the arrow is. */
export function spawnFigure(
  id: Id, { position, yaw }: CompiledSpawn, rig: RigFacts, bodies: readonly Body[], k: number,
): SpawnFigure {
  const [x, y, z] = position
  const d: Vec2 = [-Math.sin(yaw), -Math.cos(yaw)]
  let free = Infinity
  for (const body of bodies) {
    if (body.bounds.max[1] < y + 0.5 || body.bounds.min[1] > y + rig.bodyTop) continue
    const plan = planOf(body), span = plan && clipLine(plan, x, z, d[0], d[1])
    if (span && span[1] > 0) free = Math.min(free, Math.max(0, span[0]))
  }
  const { head, shaft, wing } = ARROW
  // It begins beside the body, however small it is
  const start = Math.max(ARROW.start * k, rig.radius + 0.35 * k)
  const tip = Math.max(start + (head + 1) * k, Math.min(start + (ARROW.tip - ARROW.start) * k, free - 0.6))
  const neck = tip - head * k
  const outline: Vec2[] = [
    [-shaft, start], [shaft, start], [shaft, neck], [wing, neck], [0, tip], [-wing, neck], [-shaft, neck],
  ]
  return {
    id, height: y,
    body: bodyOf({
      id, shape: { kind: 'cylinder', radius: rig.radius, height: rig.bodyTop },
      position: [x, y + rig.bodyTop / 2, z], rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
    }),
    // Across to the right of the heading, along it
    arrow: outline.map(([a, l]): Vec2 => [x + l * d[0] - k * a * d[1], z + l * d[1] + k * a * d[0]]),
  }
}

/** Which corner of an arrow is its tip. */
export const ARROW_TIP = 4
/** The triangles of an arrow, as corners in the order of spawnFigure(). */
export const ARROW_TRIANGLES = [0, 1, 2, 0, 2, 6, 5, 3, 4] as const
