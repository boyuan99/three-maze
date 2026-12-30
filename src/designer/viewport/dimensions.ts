// The lengths beside the selection, as on a drawing: a line parallel to what it measures, a finger's
// width off it, with the figure on the line. A box has four edges for every length; the one taken is on
// the outline as it is seen, so that its line stands outside the thing, and in the order one expects:
// the length of a wall over its top, width and depth on the floor in front, the height at the side.
//
// The line stands off along an axis of the thing, so that it lies in the scene like the thing itself,
// but always by as many pixels: near it, or a step farther out where a handle is in the way. While the
// view turns, the edge that was taken is kept until another is clearly better. Plain numbers: runs in
// Node.
import type { Vec2, Vec3 } from '../../experiment/types.ts'
import { hullOf } from '../analysis/outline.ts'
import type { OrientedBox } from '../core/geometry.ts'
import type { Axis } from './bodies.ts'
import { axisOf, pointOf } from './bodies.ts'
import type { Lens } from './picking.ts'
import type { Stroke } from './placement.ts'
import { add, along, cross, dot, length, scale, unit } from './tools/vectors.ts'

export interface Dimension {
  key: string
  from: Vec3
  to: Vec3
  offset: Vec3
  /** cm. */
  length: number
  /** Written before the figure: the sign of a diameter. */
  sign?: string
  /** Where on the line the figure stands, 0 to 1. */
  at: number
}

/** What is measured: its kind says which edges are preferred. */
export type MeasuredKind = 'wall' | 'box' | 'zone' | 'panel' | 'cylinder' | 'sphere' | 'frame'

/** How far the line stands off at least, and how much farther if it has to go round something, CSS pixels. */
export const STAND_OFF = 27
const AROUND = 39
/** Half the height of a line of text, and the air between a text and the thing, CSS pixels. */
const [HALF_LINE, AIR] = [7, 9]

/**
 * How bad it is to draw a line there, by what it would run through: 0 for nothing, 5 for a handle or the
 * view cube.
 */
export type Blocked = (line: Stroke) => number

/** Signed distance from a point to a convex outline, positive outside. */
function outside(outline: readonly Vec2[], x: number, y: number): number {
  if (outline.length < 3) return Infinity
  let most = -Infinity
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length > 1e-9) {
      most = Math.max(most, -((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / length)
    }
  }
  return most
}

/** An edge that a line may be drawn beside: which side of the two other axes it is on, and along which of them. */
interface Beside { signs: [number, number, number], out: Axis }
interface Edge extends Pick<Dimension, 'from' | 'to' | 'offset'> {
  /** Its name among the edges of the same length: its sides, and how it stands off. */
  name: string
  score: number
}

/** The edges along an own axis that a line can be drawn beside, with how good each is. */
function edgesAlong(
  box: OrientedBox, k: Axis, lens: Lens, outline: readonly Vec2[], text: number, blocked: Blocked,
  like: (edge: Beside) => number,
): Edge[] {
  const { size } = box, across = [(k + 1) % 3, (k + 2) % 3] as [Axis, Axis]
  const sidesOf = (i: Axis) => (size[i] < 1e-9 ? [1] : [-1, 1])
  return sidesOf(across[0]).flatMap(si => sidesOf(across[1]).flatMap((sj): Edge[] => {
    const signs: Beside['signs'] = [0, 0, 0]
    signs[across[0]] = si
    signs[across[1]] = sj
    const at = (end: number) => {
      const [x, y, z] = signs.map((side, i) => ((i === k ? end : side) * size[i]!) / 2) as Vec3
      return pointOf(box, x, y, z)
    }
    const [from, middle, to] = [at(-1), at(0), at(1)]
    const [p, m, q] = [lens.project(from), lens.project(middle), lens.project(to)]
    const long = p && q ? Math.hypot(q.x - p.x, q.y - p.y) : 0
    if (!p || !q || !m || long < 1) return []
    // A text across a steep line reaches farther toward the thing than one along a level line
    const near = Math.max(
      STAND_OFF, ((text / 2) * Math.abs(q.y - p.y) + HALF_LINE * Math.abs(q.x - p.x)) / long + AIR,
    )
    const pixel = lens.pixelSize(middle)
    return across.filter(out => size[out] >= 1e-9).flatMap((out) => {
      const way = scale(axisOf(box, out), signs[out]), step = lens.project(along(middle, way, 10 * pixel))
      // How much of a step off the edge is seen across it: 0 if it runs along the edge or into the picture
      const seen = step ? Math.abs((q.x - p.x) * (step.y - m.y) - (q.y - p.y) * (step.x - m.x)) / long / 10 : 0
      if (seen < 0.3) return []
      return [near, near + AROUND].flatMap((stand, far): Edge[] => {
        const offset = scale(way, (stand / seen) * pixel)
        const [a, line, b] = [from, middle, to].map(place => lens.project(add(place, offset)))
        if (!a || !line || !b || outside(outline, line.x, line.y) < 0.6 * stand) return []
        return [{
          name: `${si}${sj}${out}${far}`, from, to, offset,
          // Low on the plate is near to the viewer
          score: like({ signs, out }) + 1.5 * seen + 0.004 * m.y - 1.2 * far - blocked([a.x, a.y, b.x, b.y]),
        }]
      })
    })
  }))
}

export interface DimensionOptions {
  /** The side of a wall where nothing is, along its thin axis. */
  away: -1 | 0 | 1
  blocked: Blocked
  /** How wide the texts on a line are, CSS pixels. */
  width: (key: string, length: number) => number
}

/** The dimensions of a box in its own axes. `memory`: which edge each was at, by its key. */
export function dimensionsOf(
  kind: MeasuredKind, box: OrientedBox, lens: Lens, memory: Map<string, string>,
  { away, blocked, width }: DimensionOptions,
): Dimension[] {
  const { size } = box, half = [-0.5, 0.5]
  const corners = half.flatMap(x => half.flatMap(y => half.map(
    z => lens.project(pointOf(box, x * size[0], y * size[1], z * size[2])),
  )))
  if (!corners.every(p => p !== null)) return []
  const outline = hullOf(corners.map((p): Vec2 => [p.x, p.y]))
  const measure = (key: string, k: Axis, like: (edge: Beside) => number, at = 0.5): Dimension[] => {
    const edges = size[k] < 1e-9 ? [] : edgesAlong(box, k, lens, outline, width(key, size[k]), blocked, like)
    if (!edges.length) return []
    const best = edges.reduce((a, b) => (b.score > a.score ? b : a))
    const kept = edges.find(edge => edge.name === memory.get(key) && best.score < edge.score + 0.8)
    const { name, from, to, offset } = kept ?? best
    memory.set(key, name)
    return [{ key, from, to, offset, length: size[k], at }]
  }
  if (kind === 'wall') {
    // Over the top; seen from above, on the side away from the corridor
    const over = ({ signs, out }: Beside) => out === 1
      ? (signs[1] > 0 ? 6 : 0) + 0.3 * away * signs[2]
      : 2 * away * signs[2] + (signs[1] > 0 ? 0.5 : 0)
    return [
      ...measure('length', 0, over, 0.64),
      ...measure('height', 1, ({ signs, out }) => out === 2 ? 1 + 1.5 * away * signs[2] : 0),
    ]
  }
  if (kind === 'panel') {
    return [...measure('width', 0, ({ signs }) => signs[1] > 0 ? 2 : 0), ...measure('height', 1, () => 0)]
  }
  const onFloor = ({ signs, out }: Beside) => out === 1 ? -3 : signs[1] < 0 ? 2 : 0
  return [
    ...measure('width', 0, onFloor), ...measure('depth', 2, onFloor),
    ...measure('height', 1, ({ signs }) => -0.4 * signs[2]),
  ]
}

/** The dimensions of something round, seen from where the camera is: how wide it looks, and how long. */
export function roundDimensions(
  kind: 'cylinder' | 'sphere', box: OrientedBox, right: Readonly<Vec3>, forward: Readonly<Vec3>, lens: Lens,
): Dimension[] {
  const { center, size } = box, radius = size[0] / 2, half = size[1] / 2, pixel = lens.pixelSize(center)
  const standOff = (way: Readonly<Vec3>, seen = 1) => scale(way, (STAND_OFF / seen) * pixel)
  const diameter = (middle: Readonly<Vec3>, across: Readonly<Vec3>, offset: Vec3): Dimension => ({
    key: 'diameter', from: along(middle, across, -radius), to: along(middle, across, radius), offset,
    length: 2 * radius, sign: '\u2300', at: 0.5,
  })
  const height = (foot: Readonly<Vec3>, way: Readonly<Vec3>, out: Readonly<Vec3>): Dimension => ({
    key: 'height', from: along(foot, out, radius), to: along(along(foot, out, radius), way, 2 * half),
    offset: standOff(out), length: 2 * half, at: 0.5,
  })
  const axis = axisOf(box, 1)
  if (kind === 'sphere' || Math.abs(axis[1]) > 0.999) {
    const across = unit([right[0], 0, right[2]])
    // Toward the viewer along the floor; straight down it is what is below on the plate
    const near: Vec3 = Math.hypot(forward[0], forward[2]) > 1e-3
      ? unit([-forward[0], 0, -forward[2]]) : [-across[2], 0, across[0]]
    const foot: Vec3 = [center[0], center[1] - half, center[2]]
    const [p, q] = [lens.project(foot), lens.project(along(foot, near, 10 * pixel))]
    if (!p || !q) return []
    const seen = Math.hypot(q.x - p.x, q.y - p.y) / 10
    // Level with the floor its front is seen edge-on: the line goes below instead
    const offset = seen > 0.25 ? add(scale(near, radius), standOff(near, seen)) : standOff([0, -1, 0])
    return [
      diameter(foot, across, offset), ...kind === 'cylinder' ? [height(foot, [0, 1, 0], across)] : [],
    ]
  }
  // Lying or tilted: along the line where its side turns away from the viewer, on the lower side
  const [place, beyond] = [lens.project(center), lens.project(along(center, axis, 10 * pixel))]
  const turned = cross(axis, forward)
  if (!place || !beyond || length(turned) < 0.1) return [] // seen from its end
  const side = unit(turned)
  const [one, other] = [radius, -radius].map(r => lens.project(along(center, side, r)))
  const across = one && other && other.y > one.y ? scale(side, -1) : side
  const found = [height(along(center, axis, -half), axis, across)]
  // The diameter beyond the end that is nearer to the viewer
  const seen = Math.hypot(beyond.x - place.x, beyond.y - place.y) / 10, end = dot(axis, forward) > 0 ? -1 : 1
  if (seen > 0.3) {
    found.push(diameter(along(center, axis, end * half), across, standOff(scale(axis, end), seen)))
  }
  return found
}
