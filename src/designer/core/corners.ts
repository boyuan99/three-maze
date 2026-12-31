// Where walls meet. In an experiment file every wall stands for itself, between two points of its own;
// nothing says that two of them form a corner. A person sees the corner all the same and expects it to
// stay one when it is dragged. So the designer finds the ends that stand in a corner when the drag
// begins, and moves them together.
//
// Two ends count as meeting when they are as close as the ends of two walls in a square corner can be,
// in any of the ways such a corner is built: on the same point, or one wall running past the end of
// the other, as the maze generators and the wall tool have it. The walls must also reach each other in
// height. Groups do not matter: walls are compared where they stand in the world.
import type { Id, Vec2, WallNode } from '../../experiment/types.ts'
import { toCm } from '../../compiler/units.ts'
import { frameLocal, groupFrame, MIN_EXTENT, planPoint, thicknessOf, wallEnd } from './geometry.ts'
import { findNode, walkNodes } from './tree.ts'
import type { Scope } from './tree.ts'

/** One end of a wall. */
export interface WallEnd {
  id: Id
  end: 'from' | 'to'
}

/** A wall where it stands in the world, cm. */
export interface PlanWall {
  id: Id
  /** Its two ends on the floor plan, [x, z], in the middle of its thickness. */
  from: Vec2
  to: Vec2
  thickness: number
  /** Heights of its lower and its upper edge. */
  bottom: number
  top: number
}

/** What two ends may be apart beyond the thickness of their walls, cm: rounding, not a gap. */
const SLACK = 0.02

/** Every wall of a world, through groups. */
export function planWalls({ world, unit }: Scope): PlanWall[] {
  const walls: PlanWall[] = []
  for (const { node, ancestors } of walkNodes(world.objects)) {
    if (node.type !== 'wall') continue
    const frame = groupFrame(ancestors, unit)
    const [x0, bottom, z0] = wallEnd(node, 'from', frame, unit)
    const [x1, , z1] = wallEnd(node, 'to', frame, unit)
    walls.push({
      id: node.id,
      from: [x0, z0],
      to: [x1, z1],
      bottom,
      top: bottom + toCm(node.height, unit),
      thickness: thicknessOf(node, unit),
    })
  }
  return walls
}

/** The other walls' ends that stand in a corner with this one; none for an end that stands free. */
export function cornerOf(walls: readonly PlanWall[], { id, end }: WallEnd): WallEnd[] {
  const own = walls.find(wall => wall.id === id)
  if (!own) return []
  const [x, z] = own[end]
  return walls.flatMap((wall): WallEnd[] => {
    if (wall.id === id || wall.bottom > own.top + SLACK || wall.top < own.bottom - SLACK) return []
    const reach = Math.hypot(own.thickness, wall.thickness) / 2 + SLACK
    const distance = (which: 'from' | 'to') => Math.hypot(wall[which][0] - x, wall[which][1] - z)
    // Of a wall shorter than the corner is wide, only the nearer end belongs to it
    const nearer = distance('from') <= distance('to') ? 'from' : 'to'
    return distance(nearer) <= reach ? [{ id: wall.id, end: nearer }] : []
  })
}

/**
 * Moves ends of walls by an offset on the floor plan, cm, wherever their walls are in the tree. False,
 * and nothing is changed, if one of the walls would be left without a length.
 */
export function moveEnds({ world, unit }: Scope, ends: readonly WallEnd[], [dx, dz]: Readonly<Vec2>): boolean {
  const changes: Array<{ node: WallNode, end: 'from' | 'to', point: Vec2 }> = []
  for (const { id, end } of ends) {
    const visit = findNode(world, id)
    if (visit?.node.type !== 'wall') return false
    const frame = groupFrame(visit.ancestors, unit)
    const [x, y, z] = wallEnd(visit.node, end, frame, unit)
    const [localX, , localZ] = frameLocal(frame, [x + dx, y, z + dz])
    changes.push({ node: visit.node, end, point: planPoint(localX, localZ, unit) })
  }
  const placed = (node: WallNode, end: 'from' | 'to') =>
    changes.find(c => c.node === node && c.end === end)?.point ?? node[end]
  for (const { node } of changes) {
    const [from, to] = [placed(node, 'from'), placed(node, 'to')]
    if (toCm(Math.hypot(to[0] - from[0], to[1] - from[1]), unit) < MIN_EXTENT - 1e-9) return false
  }
  for (const { node, end, point } of changes) node[end] = point
  return true
}
