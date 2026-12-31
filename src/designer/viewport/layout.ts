// How a scene is put together, as far as the drawing has to know: which shapes are floors, which stand
// as walls and what floor lies on either side of them, which posts fill the corners between walls and
// which panels hang on one. The cut-away (./cutaway.ts) follows from it. The file does not say any of
// this, and a name proves nothing, so it is read off the shapes and works for mazes at any angle, round
// ones and floors above one another.
//
// A wall is looked at from points along its two long faces: is there floor in front of the face, can
// the animal get there from a spawn (./reach.ts), and what does one meet going straight on over it?
// Another wall: the floor is enclosed, a corridor or a room. The end of the floor: a rim. The side with
// the better claim is the inside. If both have the same, the wall stands between two corridors, unless
// it is a thing by itself in a wide hall. Plain numbers: runs in Node.
//
// All of it is worked out anew when an edit is finished. In the middle of a drag only what moves is
// looked at again, against what the others were before; several things that are moved together stay what
// they are, or an arm of a maze would change its look on the way. An edit in one place does not turn the walls in
// another: while the corridors have a gap, or a part of them is closed off, nothing is known of where the
// animal can be there. What was known about a wall before then stays, as long as the wall and what lies
// on either side of it are the same.
import type { Id, Vec2, Vec3 } from '../../experiment/types.ts'
import { boundsMeet, clipLine, distanceTo } from '../analysis/outline.ts'
import { subtract } from '../core/geometry.ts'
import { OVERHEAD, setJoined } from './attached.ts'
import type { Standing } from './attached.ts'
import { axisOf, ownWay } from './bodies.ts'
import type { Body } from './bodies.ts'
import { jointsOf } from './joints.ts'
import { doTouch, lengthwise, piecesOf, planOf, TOUCH } from './plans.ts'
import type { Lengthwise, Piece } from './plans.ts'
import { floodFrom } from './reach.ts'
import type { Reach } from './reach.ts'

/** What lies in front of one face of a wall. */
export interface Side {
  kind: 'none' | 'rim' | 'enclosed'
  /** Whether the animal can be there. */
  reached: boolean
  /** How far the floor goes, cm. */
  depth: number
}

export interface Wall {
  id: Id
  /** Its middle and its thin direction (a unit vector) in the plan, [x, z]. */
  center: Vec2
  normal: Vec2
  /** Whether there is floor worth seeing in front of the face toward the normal, and of the opposite one. */
  inside: [boolean, boolean]
  /** What lies in front of these two faces. */
  sides: [Side['kind'], Side['kind']]
  /** It is known where the animal can be: on one of its sides, or on both. */
  certain: boolean
  /** Height of the floor it stands on: of the higher one, if there is another on either side. */
  floor: number
  /** Height of the lower one. */
  lower: number
}

export type Part =
  /** Seen from above, walked on. */
  | { kind: 'floor' }
  | { kind: 'wall', wall: Wall }
  /** Stands in a corner between walls and goes with them. */
  | { kind: 'post', walls: Id[] }
  /**
   * Hangs on a wall, or stands on top of walls, and goes with them. `over`: it stands on them with all of
   * its length, as the upper part of a wall does, or goes over a gap between them, as a lintel does.
   */
  | { kind: 'mounted', walls: Id[], over?: 'wall' | 'gap' }
  | { kind: 'thing' }

export interface Layout {
  readonly parts: ReadonlyMap<Id, Part>
  /** A usual wall's height above its floor, cm; 0 without walls. */
  readonly wallHeight: number
  /** The layout after some shapes have changed, for the middle of a gesture: only those are looked at. */
  touched(bodies: readonly Body[], changed: readonly Id[]): Layout
}

/**
 * A wall is at least this many times as long as thick, and this many times as high; a crate is not. A piece of a
 * curve may be shorter: it goes on in others.
 */
const LONG = 1.8
const TALL = 1.5
/** A free wall in a hall this many times as deep as the wall is high hides little of it. */
const HALL = 3
/** What a floor may lie below the foot of a wall and still be the one it stands on, cm. */
const FOOT = 1.2

/** The same rectangle by its shorter side. */
const crosswise = ({ along, normal, length, thickness }: Lengthwise): Lengthwise =>
  ({ along: normal, normal: along, length: thickness, thickness: length })

/** Of a piece that is longer than thick, seen from above, and clearly higher than the drawing cuts. */
function wallAxes(piece: Piece, upright: readonly Piece[]): Lengthwise | null {
  const { body, plan, low, high } = piece, height = high - low
  if (plan.kind === 'disc') return null
  let axes = lengthwise(plan)
  if (axes.length < LONG * axes.thickness) {
    const [joint] = jointsOf(body, upright.filter(p => p !== piece && doTouch(p, piece)).map(p => p.body))
    if (!joint) return null
    if ((joint.axis === 0) !== (plan.hu >= plan.hv)) axes = crosswise(axes)
  }
  return height < TALL * axes.thickness - 1e-6 || height < 0.3 ? null : axes
}

/** What lies in front of one long face of a wall, and the height of the floor there. */
function lookFrom(
  piece: Piece, axes: Lengthwise, sign: 1 | -1, floors: readonly Piece[], standing: readonly Piece[],
  reach: Reach,
): Side & { floor: number } {
  const { plan, low, high } = piece, { along, normal, length, thickness } = axes
  const count = Math.max(3, Math.min(9, Math.round(length / 8)))
  const span = length / 2 - Math.min(0.1 * length, 1)
  const [dx, dz] = [normal[0] * sign, normal[1] * sign]
  // Only what lies in the strip in front of the face can be met
  const ahead = (p: Piece): boolean => {
    const x = (p.x0 + p.x1) / 2 - plan.x
    const z = (p.z0 + p.z1) / 2 - plan.z
    const hx = (p.x1 - p.x0) / 2
    const hz = (p.z1 - p.z0) / 2
    const reaches = length / 2 + Math.abs(along[0]) * hx + Math.abs(along[1]) * hz
    return Math.abs(x * along[0] + z * along[1]) <= reaches
      && x * dx + z * dz >= -Math.abs(dx) * hx - Math.abs(dz) * hz
  }
  const under = floors.filter(f => f.high >= low - FOOT && f.high <= high - Math.min(FOOT, 0.3 * (high - low)))
  const inFront = under.length ? standing.filter(ahead) : []
  let found = 0, enclosed = 0, reached = 0
  const depths: number[] = [], levels: number[] = []
  for (let i = 0; i < count && under.length; i++) {
    const s = span * ((2 * i) / (count - 1) - 1), off = thickness / 2 + 0.3
    const x = plan.x + along[0] * s + dx * off, z = plan.z + along[1] * s + dz * off
    // The floors one after the other, as far as they go without a gap; one stands on the highest right here
    const spans = under.flatMap(({ plan, high }) => {
      const over = clipLine(plan, x, z, dx, dz)
      return over ? [{ from: over[0], to: over[1], high }] : []
    })
    let end = -Infinity
    for (let grown = true; grown;) {
      grown = false
      for (const { from, to } of spans) {
        if (to <= end || from > Math.max(end, 0) + TOUCH) continue
        end = to
        grown = true
      }
    }
    if (end < 0.5) continue
    const here = spans.filter(({ from, to }) => from <= TOUCH && to > TOUCH)
    const level = Math.max(...here.map(span => span.high))
    found++
    levels.push(level)
    let stop = Infinity
    for (const w of inFront) {
      if (w.high < level + 0.4 * (high - level) || w.low > level + 0.5 * (high - level)) continue
      const over = clipLine(w.plan, x, z, dx, dz)
      if (over && over[1] > 0) stop = Math.min(stop, Math.max(0, over[0]))
    }
    if (stop <= end + TOUCH) enclosed++
    const depth = Math.min(stop, end)
    // The raster of the reach takes a cell beside a wall for the wall
    if ([2.2, 1.2, 3.5].some(d => d < depth && reach.at(x + dx * d, z + dz * d, level))) reached++
    depths.push(depth)
  }
  if (found < 0.34 * count) return { kind: 'none', reached: false, depth: 0, floor: -Infinity }
  depths.sort((a, b) => a - b)
  levels.sort((a, b) => b - a)
  return {
    kind: enclosed >= found / 2 ? 'enclosed' : 'rim', reached: reached >= found / 3,
    // A bed along the wall counts for its floor, a single step before it does not
    depth: depths[depths.length >> 1]!, floor: levels[Math.floor(found / 3)]!,
  }
}

/** How good the claim of a side is to be the inside of a wall. */
function claim({ kind, reached }: Side): number {
  if (kind === 'none') return 0
  return (kind === 'rim' ? 1 : 2) + (reached ? 2 : 0)
}

/** Whether a piece goes from one part of a wall to the next, over the gap between them: over a door. */
function isBetween(piece: Piece, { along, normal, thickness }: Lengthwise, upright: readonly Piece[]): boolean {
  const { plan, low, high } = piece
  const sides = upright.map((other) => {
    if (other.low > low - OVERHEAD || other.high < high - 1 || !doTouch(other, piece)) return 0
    const [x, z] = [other.plan.x - plan.x, other.plan.z - plan.z]
    const inLine = Math.abs(x * normal[0] + z * normal[1]) < thickness / 2
    return inLine ? Math.sign(x * along[0] + z * along[1]) : 0
  })
  return sides.includes(1) && sides.includes(-1)
}

/** Whether the animal can be before a piece, but far below it: over a door, on the roof of a passage. */
function isOverhead(
  { plan, low }: Piece, { normal, thickness }: Lengthwise, floors: readonly Piece[], reach: Reach,
): boolean {
  const off = thickness / 2 + 2.2
  return [-off, off].some((s) => {
    const [x, z] = [plan.x + s * normal[0], plan.z + s * normal[1]]
    return floors.some(f => f.high <= low - OVERHEAD && distanceTo(f.plan, x, z) <= 0 && reach.at(x, z, f.high))
  })
}

/** The wall an upright shape is, or null if it is none: too short, too low, or without a floor. */
function wallOf(piece: Piece, floors: readonly Piece[], upright: readonly Piece[], reach: Reach): Wall | null {
  const axes = wallAxes(piece, upright)
  if (!axes || !floors.some(f => boundsMeet(f, piece, 0.5))) return null
  const others = upright.filter(p => p !== piece)
  const front = lookFrom(piece, axes, 1, floors, others, reach)
  const back = lookFrom(piece, axes, -1, floors, others, reach)
  if (front.kind === 'none' && back.kind === 'none') return null
  if (!front.reached && !back.reached && (
    isOverhead(piece, axes, floors, reach) || isBetween(piece, axes, upright)
  )) return null
  const height = piece.high - piece.low
  // A free wall with a hall on both sides is a thing in it; one that joins others divides the floor
  const free = () => !others.some(p => p.high > piece.low + 0.4 * height && doTouch(p, piece))
  const inside = (side: Side, other: Side) => claim(side) > claim(other)
    || (claim(side) === claim(other) && side.kind === 'enclosed' && (side.depth <= HALL * height || !free()))
  const facing = [inside(front, back), inside(back, front)] as [boolean, boolean]
  return {
    id: piece.body.id, center: [piece.plan.x, piece.plan.z], normal: axes.normal,
    inside: facing, sides: [front.kind, back.kind],
    certain: front.reached || back.reached,
    floor: Math.max(front.floor, back.floor),
    lower: Math.min(...[front, back].filter(side => side.kind !== 'none').map(side => side.floor)),
  }
}

/** How much two floors beside the walls of one maze may differ for these to be cut at one height, cm. */
const BED = 1

/**
 * Gives walls that meet one floor. Of two walls on one path the one with a bed behind it would be cut
 * higher than the next, with a step at every corner: they share the higher floor.
 */
function setLevels(parts: Map<Id, Part>, walls: readonly Standing[], wanted: (id: Id) => boolean): void {
  for (const { piece, wall } of walls) {
    if (!wanted(wall.id)) continue
    const beside = walls.filter(other => other.wall !== wall && Math.abs(other.wall.lower - wall.floor) < 0.05
      && other.wall.floor - wall.floor <= BED && doTouch(other.piece, piece))
    const floor = Math.max(wall.floor, ...beside.map(other => other.wall.floor))
    if (floor > wall.floor) parts.set(wall.id, { kind: 'wall', wall: { ...wall, floor } })
  }
}

/** The wall as it was seen before an edit, if only that was certain and nothing about it has changed. */
function remembered(wall: Wall, before: Part | undefined): Wall {
  if (wall.certain || before?.kind !== 'wall' || !before.wall.certain) return wall
  const { center, normal, sides, lower, inside } = before.wall
  const [a, b] = [[...center, ...normal, lower], [...wall.center, ...wall.normal, wall.lower]]
  const same = a.every((v, i) => Math.abs(v - b[i]!) < 1e-3) && sides.every((kind, i) => kind === wall.sides[i])
  return same ? { ...wall, inside, certain: true } : wall
}

/**
 * Tells of the bodies that are wanted what they are, and gives the walls; what the others are stands in `parts`
 * already. `before`: the layout that an edit began with.
 */
function tellParts(
  parts: Map<Id, Part>, bodies: readonly Body[], { all, floors, upright }: ReturnType<typeof piecesOf>,
  reach: Reach, wanted: (id: Id) => boolean, before: Layout | null = null,
): Standing[] {
  for (const { id } of bodies) if (wanted(id)) parts.set(id, { kind: 'thing' })
  for (const { body: { id } } of floors) if (wanted(id)) parts.set(id, { kind: 'floor' })
  const walls = upright.flatMap((piece): Standing[] => {
    const { id } = piece.body, seen = wanted(id) ? wallOf(piece, floors, upright, reach) : null
    if (seen) parts.set(id, { kind: 'wall', wall: remembered(seen, before?.parts.get(id)) })
    const part = parts.get(id)
    return part?.kind === 'wall' ? [{ piece, wall: part.wall }] : []
  })
  setJoined(parts, bodies, all, walls, wanted)
  setLevels(parts, walls, wanted)
  return walls
}

/** `starts`: where the animal begins. `before`: the layout that an edit began with. */
export function layOut(
  bodies: readonly Body[], starts: readonly Readonly<Vec3>[] = [], before: Layout | null = null,
): Layout {
  const pieces = piecesOf(bodies), reach = floodFrom(starts, pieces.floors, pieces.upright)
  const parts = new Map<Id, Part>(), walls = tellParts(parts, bodies, pieces, reach, () => true, before)
  const heights = walls.map(({ piece, wall }) => piece.high - wall.floor).sort((a, b) => a - b)
  return layoutOf(parts, heights[heights.length >> 1] ?? 0, bodies, reach)
}

/** Whether bodies were moved or turned as one: from the first of them all are seen where they were. */
function areRigid(pairs: ReadonlyArray<readonly [before: Body, now: Body]>): boolean {
  const seen = (from: Body, body: Body) =>
    [subtract(body.center, from.center), axisOf(body, 0), axisOf(body, 1), axisOf(body, 2)]
      .flatMap(way => ownWay(from, way))
  const [first, now] = pairs[0]!
  return pairs.every(([a, b]) => {
    if (a.kind !== b.kind || a.half.some((v, i) => Math.abs(v - b.half[i]!) > 1e-6)) return false
    const [p, q] = [seen(first, a), seen(now, b)]
    return p.every((v, i) => Math.abs(v - q[i]!) < 1e-6)
  })
}

/** A part that was moved with others and is what it was. */
function carriedAlong(part: Part, before: Body, now: Body): Part {
  const was = planOf(before), plan = planOf(now)
  if (part.kind !== 'wall' || was?.kind !== 'rect' || plan?.kind !== 'rect') return part
  const up = now.bounds.min[1] - before.bounds.min[1], { wall } = part
  // A piece of a curve may face along its longer side
  const [x, z] = lengthwise(was).normal, isLengthwise = Math.abs(wall.normal[0] * x + wall.normal[1] * z) > 0.5
  const { along, normal } = lengthwise(plan)
  return { kind: 'wall', wall: {
    ...wall, center: [plan.x, plan.z], normal: isLengthwise ? normal : along, floor: wall.floor + up,
    lower: wall.lower + up,
  } }
}

function layoutOf(
  parts: ReadonlyMap<Id, Part>, wallHeight: number, before: readonly Body[], reach: Reach,
): Layout {
  return {
    parts, wallHeight,
    touched(bodies, changed) {
      const [were, are] = [before, bodies].map(list => new Map(list.map(body => [body.id, body])))
      const next = new Map([...parts].filter(([id]) => are!.has(id)))
      const pairs = changed.flatMap((id) => {
        const [was, is] = [were!.get(id), are!.get(id)]
        return was && is ? [[was, is] as const] : []
      })
      if (changed.length > 1 && pairs.length === changed.length && areRigid(pairs)) {
        for (const [was, is] of pairs) next.set(is.id, carriedAlong(next.get(is.id)!, was, is))
      } else {
        const wanted = new Set(changed)
        tellParts(next, bodies, piecesOf(bodies), reach, id => wanted.has(id))
      }
      return layoutOf(next, wallHeight, bodies, reach)
    },
  }
}
