// Where one can go from a place on the floor: how far to the next wall, which way the corridor runs,
// how wide it is. The spawn tool looks along the corridor, the zone tool fills it from wall to wall.
import type { Vec2 } from '../../../experiment/types.ts'
import { clipLine, distanceTo } from '../../analysis/outline.ts'
import type { Rect } from '../../analysis/outline.ts'
import { boundsCenter, boundsSize, wrapDegrees } from '../../core/geometry.ts'
import { sceneBounds } from '../../core/commands.ts'
import { snapTo } from '../../core/snapping.ts'
import type { Stage } from '../stage.ts'
import { shownThings } from './sheet.ts'
import { turnOf } from './vectors.ts'

/** What rises less than this above the floor is a step, not a wall, cm. */
const STEP = 0.3
/** What begins higher than this above the floor one walks under, cm. */
const OVERHEAD = 3
/** A passage up to this wide is a corridor, cm; from half of that on only if it is longer than wide. */
const CORRIDOR = 40
const LONGER = 1.5

/** What stands in the way of somebody on a floor of this height, as rectangles, also what is round. */
export function obstaclesAt(stage: Stage, ground: number): Rect[] {
  return shownThings(stage).flatMap(({ ref, bounds }): Rect[] => {
    if (bounds.max[1] < ground + STEP || bounds.min[1] > ground + OVERHEAD) return []
    const box = stage.box(ref)
    if (!box || box.size[2] === 0) return []
    const upright = box.matrix[4] > 0.999
    const [ux, uz] = upright ? [box.matrix[0], box.matrix[6]] : [1, 0]
    const [w, , d] = upright ? box.size : boundsSize(bounds)
    const [x, , z] = boundsCenter(bounds)
    return [{ kind: 'rect', x, z, ux, uz, hu: w / 2, hv: d / 2 }]
  })
}

/** How far it is from a point to the first obstacle in a direction (a unit vector on the plan), cm. */
export function freeWay(obstacles: readonly Rect[], [x, z]: Readonly<Vec2>, [dx, dz]: Readonly<Vec2>): number {
  const hits = obstacles.flatMap(plan => {
    const { ux, uz, hu, hv } = plan
    // Along a side that one touches the way is free: across the way it is a hair slimmer
    const slim = {
      ...plan,
      hu: Math.abs(dx * ux + dz * uz) < HAIR ? hu - HAIR : hu,
      hv: Math.abs(dz * ux - dx * uz) < HAIR ? hv - HAIR : hv,
    }
    const span = clipLine(slim, x, z, dx, dz)
    return span && span[1] > HAIR ? [Math.max(0, span[0])] : []
  })
  return Math.min(Infinity, ...hits)
}
const HAIR = 1e-9

/** The passage a point is in: which way it runs, and how far the walls are to all four sides. */
interface Passage {
  /** Along it and to its right (seen along it from above), unit vectors on the plan. */
  along: Vec2
  across: Vec2
  /** Free way ahead, back, to the right and to the left, cm. */
  ahead: number
  back: number
  right: number
  left: number
  width: number
}

/** The passage at a point, by the wall that is nearest; null in the open. */
export function passageAt(obstacles: readonly Rect[], point: Readonly<Vec2>): Passage | null {
  const away = obstacles.map(obstacle => Math.max(0, distanceTo(obstacle, ...point)))
  const least = Math.min(Infinity, ...away)
  if (least > CORRIDOR) return null
  const { ux, uz } = obstacles[away.indexOf(least)]!
  const ways: Vec2[] = [[ux, uz], [-uz, ux]]
  const passages = ways
    .map(([x, z]): Passage => {
      const free = (dx: number, dz: number) => freeWay(obstacles, point, [dx, dz])
      const [forth, back] = [free(x, z), free(-x, -z)]
      // Along it means the longer way out
      const along: Vec2 = forth >= back ? [x, z] : [-x, -z]
      const across: Vec2 = [-along[1], along[0]]
      const [right, left] = [free(...across), free(-across[0], -across[1])]
      return {
        along,
        across,
        ahead: Math.max(forth, back),
        back: Math.min(forth, back),
        right,
        left,
        width: right + left,
      }
    })
    // In a wall there is no way to any side
    .filter(({ width, ahead, back }) => width > 0 && (width <= CORRIDOR / 2
      || (width <= CORRIDOR && ahead + back >= LONGER * width)))
    .sort((a, b) => a.width - b.width)
  return passages[0] ?? null
}

/** The heading of a direction on the plan, degrees: 0 along -z, positive to the left. */
export const headingOf = ([x, z]: Readonly<Vec2>): number => wrapDegrees(turnOf(x, z) - 90)

/** Where an animal that is put down here should look: along the corridor, or to the middle of the maze. */
export function sensibleHeading(stage: Stage, point: Readonly<Vec2>, ground: number): number {
  const passage = passageAt(obstaclesAt(stage, ground), point)
  if (passage && passage.ahead > 1.2 * passage.back) return headingOf(passage.along)
  const bounds = sceneBounds(stage.model.doc.scope)
  const [mx, , mz] = bounds ? boundsCenter(bounds) : [0, 0, 0]
  const way: Vec2 = [mx - point[0], mz - point[1]]
  if (passage) {
    // Both ways are as long: the one toward the middle
    const forth = passage.along[0] * way[0] + passage.along[1] * way[1] >= 0
    return headingOf(forth ? passage.along : [-passage.along[0], -passage.along[1]])
  }
  return Math.hypot(...way) < 1 ? 0 : wrapDegrees(snapTo(headingOf(way), stage.state.snap.angle))
}
