// The geometry of a corridor with bends: a way made of legs, straight or round, and the walls along it.
// The S-shaped track is built with it (./mazes/sTrack.ts), and so are ready-made designs.
//
// Format 1.0 has no curved wall, so a bend is a polygon of upright pieces:
// - The outer wall lies round its circle: each piece touches it in the middle, and the first and the last,
//   half as long, go on in line with a straight wall. The inner wall lies within its circle, with its
//   corners on it. So a corridor is nowhere narrower than asked for, and nowhere over 3 % wider.
// - A wall is off its circle by half a millimetre, and turns by 7.5 degrees at a corner; where its pieces would
//   then be shorter than twice their thickness, by a whole millimetre and by 22.5 degrees at most. A mouse
//   resolves half a cycle per degree, so it cannot see that millimetre from more than 6 cm. At 20 cm from the
//   middle of a bend a piece is 2.6 cm long, at 10 cm 2.2.
// - Two pieces of an outer wall meet in front and gape behind; each goes on a hair behind the next one, so that
//   no light comes through. Of an inner wall they would stand in each other: there a thin board is the face
//   and goes from corner to corner, and the pieces behind it stop where their backs touch. So no two walls
//   overlap, no two faces lie in one plane, nothing can be seen through, and a pattern keeps its rows over the
//   corners. A straight wall keeps its length: the pieces of a bend make room.
// - What gapes is seen from above and from outside only, by no animal. Posts fill it (./scene.ts).
// - An inner wall so tight that it would be hardly more than its corners is one round post: the end of a
//   wall that one walks round.
//
// A texture begins anew at the left end of every face; format 1.0 cannot shift it. So a pattern with upright
// edges runs on through a bend only if a piece is a whole number of its periods long. As far as the 3 % allow,
// it gets such pieces; pieces() says whether it does. Level stripes and plain walls fit anywhere, and so
// does every pattern on a round post, whose side is one face.
import type { CylinderNode, GroupNode, Id, SceneNode, Vec2, WallNode, Zone } from '../../experiment/types.ts'
import { patternPeriod } from './patterns.ts'
import type { PatternSpec } from './patterns.ts'
import { backedCorner, cosSin, group, grown, outward, tidy, wallBehind, zoneOver } from './scene.ts'
import type { Rect, Stretch, WallSize } from './scene.ts'

/**
 * One stretch of a way: straight on for so many cm, or a bend by so many degrees, positive to the left
 * as headings are, with this radius of the middle line.
 */
export type Leg = { straight: number } | Bend
export interface Bend { turn: number, radius: number }
/** A way over the floor: where it begins, which way it goes there, and its legs one after the other. */
export interface Way { start: Vec2, heading: number, legs: readonly Leg[] }
/** Seen from who goes along the way. */
export type Side = 'left' | 'right'
export interface Place { at: Vec2, heading: number }

const RADIAN = Math.PI / 180
export const isBend = (leg: Leg): leg is Bend => 'turn' in leg
const lengthOf = (leg: Leg): number =>
  (isBend(leg) ? Math.abs(leg.turn) * RADIAN * leg.radius : leg.straight)

// ---- the way ----

/** The point so far ahead of a place, and so far to its right. */
export function beside({ at, heading }: Place, ahead: number, aside: number): Vec2 {
  const [x, z] = outward(heading, ahead, aside)
  return [at[0] + x, at[1] + z]
}

/** The other way round: how far ahead of a place a point lies, and how far to its right. */
export function seenFrom({ at, heading }: Place, [x, z]: Vec2): { ahead: number, aside: number } {
  const [c, s] = cosSin(heading), dx = x - at[0], dz = z - at[1]
  return { ahead: -s * dx - c * dz, aside: c * dx - s * dz }
}

/** The point that a bend goes round, seen from where it begins. */
const middleOf = ({ turn, radius }: Bend, begin: Place): Vec2 => beside(begin, 0, -Math.sign(turn) * radius)

/** The place after a share of a leg, 0 to 1. */
function goOn(leg: Leg, begin: Place, share: number): Place {
  if (!isBend(leg)) return { at: beside(begin, leg.straight * share, 0), heading: begin.heading }
  // To a billionth of a degree: what adds up to a quarter turn must be one
  const heading = Math.round((begin.heading + leg.turn * share) * 1e9) / 1e9
  return { at: beside({ at: middleOf(leg, begin), heading }, 0, Math.sign(leg.turn) * leg.radius), heading }
}

/** A leg with the place where it begins, how far along the way that is, and its length. */
export interface Stage { leg: Leg, begin: Place, from: number, length: number }

/** The legs of a way, one after the other. */
export function stagesOf({ start, heading, legs }: Way): Stage[] {
  let begin: Place = { at: start, heading }, from = 0
  return legs.map((leg) => {
    const stage = { leg, begin, from, length: lengthOf(leg) }
    begin = goOn(leg, begin, 1)
    from += stage.length
    return stage
  })
}

/** Length of the middle line. */
export const wayLength = (way: Way): number => way.legs.reduce((sum, leg) => sum + lengthOf(leg), 0)

/** The place so many cm along the middle line, and which way it goes there; beyond its ends straight on. */
export function placeOn(way: Way, along: number): Place {
  const beyond = along - wayLength(way)
  if (along <= 0) return { at: beside({ at: way.start, heading: way.heading }, along, 0), heading: way.heading }
  const stages = stagesOf(way).filter(({ length }) => length > 0)
  const here = stages.find(stage => along <= stage.from + stage.length) ?? stages.at(-1)!
  const { leg, begin, from, length } = here
  if (beyond <= 0) return goOn(leg, begin, (along - from) / length)
  const end = goOn(leg, begin, 1)
  return { at: beside(end, beyond, 0), heading: end.heading }
}

/** How many points stand for a bend where one asks how far it reaches: it is off by less than 0.02 %. */
const POINTS = 90

/** Points on both edges of a strip along a stretch of the way, `reach` cm to either side of its middle. */
function edgesOf(way: Way, from: number, to: number, reach: number): Vec2[] {
  const stops = stagesOf(way).flatMap(stage =>
    Array.from({ length: isBend(stage.leg) ? POINTS : 1 }, (_, i) => stage.from + (stage.length * i) / POINTS))
  return [from, ...stops.filter(stop => stop > from && stop < to), to].flatMap((stop) => {
    const place = placeOn(way, stop)
    return [beside(place, 0, -reach), beside(place, 0, reach)]
  })
}

function around(points: readonly Vec2[]): Rect {
  const xs = points.map(([x]) => x), zs = points.map(([, z]) => z)
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }
}

/**
 * What the floor of a corridor has to reach: the rectangle around it with its walls, those across its ends as
 * well, and a little more, since the corners of a bend's pieces lie farther out than its circle.
 */
export const boundsOf = (way: Way, width: number, thickness: number): Rect => grown(
  around(edgesOf(way, -thickness, wayLength(way) + thickness, width / 2 + thickness)),
  Math.max(OFF.most, WIDER.outer * width))

/**
 * A zone over a stretch of the corridor, from and to so many cm along the way: a box, turned as the way is in
 * the middle of the stretch, and the smallest that holds all of the corridor there. In a bend it reaches into
 * its walls and a little farther on their sides.
 */
export function zoneAlong(way: Way, from: number, to: number, width: number, wallHeight: number): Zone {
  const middle = placeOn(way, (from + to) / 2)
  const box = around(edgesOf(way, from, to, width / 2).map((point): Vec2 => {
    const { ahead, aside } = seenFrom(middle, point)
    return [aside, ahead]
  }))
  const { position: [, y], size } = zoneOver(box, wallHeight), yaw = tidy(middle.heading % 180)
  const [x, z] = beside(middle, (box.z0 + box.z1) / 2, (box.x0 + box.x1) / 2)
  return { position: [tidy(x), y, tidy(z)], size, ...(yaw === 0 ? {} : { yaw }) }
}

// ---- the pieces of a bend ----

/** How far a wall is off its circle, cm: as it should be, and at most. */
const OFF = { good: 0.05, most: 0.1 }
/** The same at most for the sake of a pattern, as a share of the corridor's width. */
const WIDER = { inner: 0.02, outer: 0.01 }
/** By how much a wall turns at a corner, degrees: as it should be, and at most. */
const CORNER = { good: 7.5, most: 22.5 }
/** How long a piece should be, in thicknesses of the wall: shorter ones look like posts. */
const LONG = 2
/** An inner wall with a radius of fewer thicknesses than this is one round post. */
const TIGHT = 3
/** By how much of a period a piece may miss a whole number of them: at a corner nobody sees it. */
const NEARLY = 0.05

/** Whether a side of a bend is the inner one. */
export const isInner = ({ turn }: Bend, side: Side): boolean => turn > 0 === (side === 'left')
/** The radius of a wall of a bend, at its face. */
const radiusOf = (bend: Bend, side: Side, width: number): number =>
  bend.radius + (isInner(bend, side) ? -width : width) / 2

/** After how many cm a pattern repeats along a wall; 0 if it is the same all along it. */
function repeatOf(look: PatternSpec): number {
  const isLevel = (look.kind === 'grating' && look.orientation === 0)
    || (look.kind === 'stripes' && !look.orientation)
  return isLevel ? 0 : patternPeriod(look)?.[0] ?? 0
}

/** How the wall on one side of a bend is divided. */
export interface Pieces {
  /** How many pieces an inner wall has, or corners an outer one; 0 for a round post. */
  count: number
  /** Length of a piece on the side of the corridor, cm; the first and the last of an outer wall are half. */
  length: number
  /** Whether the pattern runs on from piece to piece. */
  fits: boolean
}

/** The pieces corridorAlong() makes, for who wants to fit a pattern to their length or tell where it is cut. */
export function pieces(
  bend: Bend, side: Side, size: { width: number, thickness: number }, look?: PatternSpec,
): Pieces {
  const { width, thickness } = size
  const inner = isInner(bend, side), radius = radiusOf(bend, side, width), turn = Math.abs(bend.turn) * RADIAN
  if (inner && radius < TIGHT * thickness) return { count: 0, length: radius * turn, fits: true }
  const lengthAt = (n: number) => 2 * radius * (inner ? Math.sin(turn / n / 2) : Math.tan(turn / n / 2))
  const off = (n: number) => radius * (inner ? 1 - Math.cos(turn / n / 2) : 1 / Math.cos(turn / n / 2) - 1)
  const isLong = (n: number) =>
    lengthAt(n) - (inner ? 2 * thickness * Math.tan(turn / n / 2) : 0) >= LONG * thickness
  const wider = WIDER[inner ? 'inner' : 'outer'] * width
  const atMost = (degrees: number) => Math.max(1, Math.ceil(Math.abs(bend.turn) / degrees - 1e-9))
  let fewest = atMost(CORNER.most)
  while (off(fewest) > wider) fewest++
  let count = fewest
  while (off(count) > OFF.most
    || ((off(count) > OFF.good || count < atMost(CORNER.good)) && isLong(count + 1))) count++

  const repeat = look ? repeatOf(look) : 0
  if (repeat === 0) return { count, length: lengthAt(count), fits: true }
  const miss = (n: number) => {
    const repeats = lengthAt(n) / repeat
    return Math.abs(repeats - Math.max(1, Math.round(repeats)))
  }
  let best = count
  for (let n = fewest; n < count || isLong(n); n++) if (miss(n) < miss(best) - 1e-9) best = n
  if (miss(best) <= NEARLY) return { count: best, length: lengthAt(best), fits: true }
  return { count, length: lengthAt(count), fits: false }
}

// ---- the walls ----

/** What a wall wears: a material, and the pattern this shows, by which a bend is divided (pieces()). */
export interface Dress { material: Id, look?: PatternSpec }

export interface CorridorOptions extends WallSize {
  /** Free width between the walls. */
  width: number
  /** What the wall of a leg wears on one side; legs count from 0. */
  dress(leg: number, side: Side): Dress
  /** The walls across the two ends, which must be straight there; an end without one is open. */
  start?: Stretch
  end?: Stretch
  /** The ids of the two groups; 'left' and 'right' by themselves. */
  ids?: Readonly<Record<Side, Id>>
  /** What the walls of a leg are called after; by itself 'straight1', 'bend1', 'straight2' and so on. */
  nameOf?(leg: number): Id
}

export interface Corridor {
  /**
   * The walls on either side: of a straight leg one, 'straight1Left'; of a bend a group 'bend1Left' with its
   * pieces 'bend1Left1' and so on, what is behind them, and posts, or one round post of that name.
   */
  left: GroupNode
  right: GroupNode
  /** The walls across the ends that were asked for. */
  ends: WallNode[]
}

/** The walls of a corridor along a way, which must not cross itself. */
export function corridorAlong(way: Way, options: CorridorOptions): Corridor {
  const { width, thickness, start, end, ids = { left: 'left', right: 'right' } } = options
  const legs = stagesOf(way).map((stage, i) => ({ ...stage, i })).filter(({ length }) => length > 0)
  if ((start && isBend(legs[0]!.leg)) || (end && isBend(legs.at(-1)!.leg))) {
    throw new RangeError('where a wall closes the corridor it must be straight')
  }
  /** The wall across an end, seen from inside: the way comes to it, or goes from it. */
  const across = ({ id, material }: Stretch, { at, heading }: Place) => {
    const place = { at, heading }, beyond = behind(heading, thickness)
    return wallBehind(id, beside(place, 0, -width / 2), beside(place, 0, width / 2 + beyond), options, material)
  }
  const first = placeOn(way, 0), last = placeOn(way, wayLength(way))
  return {
    left: group(ids.left, wallsOn('left', legs, options, end ? behind(last.heading, thickness) : 0)),
    right: group(ids.right, wallsOn('right', legs, options, start ? behind(first.heading, thickness) : 0)),
    ends: [
      ...(start ? [across(start, { at: first.at, heading: first.heading + 180 })] : []),
      ...(end ? [across(end, last)] : []),
    ],
  }
}

/** Two faces so far apart, cm, do not flicker, and nobody sees the step between them. */
const STEP = 0.04
/**
 * How far one of two walls at a square corner runs on to fill it behind the other (./scene.ts): as far as this
 * is thick. At odd angles rounding would bring faces into one plane there, and it stops a little short.
 */
const behind = (heading: number, thickness: number): number => thickness - (heading % 90 === 0 ? 0 : STEP)

/** A leg that is there, and which one of the way it is. */
type Leading = Stage & { i: number }

/** 1 on the right, -1 on the left, as beside() counts. */
const handOf = (side: Side) => (side === 'left' ? -1 : 1)

/** A stretch of a wall's face, in the direction of the way. */
interface Face {
  leg: number
  kind: 'straight' | 'outer' | 'inner'
  from: Vec2
  to: Vec2
  /** How much the wall behind it leaves out at either end, cm; less than nothing where it goes on. */
  cut: [number, number]
}

const sizeOf = ({ from, to }: Face): number => Math.hypot(to[0] - from[0], to[1] - from[1])
const headingOf = ({ from, to }: Face): number => Math.atan2(from[0] - to[0], from[1] - to[1]) / RADIAN

/** The faces on one side of the corridor. A bend with a round post there has none. */
function facesOf(side: Side, legs: readonly Leading[], options: CorridorOptions): Face[] {
  const aside = handOf(side) * options.width / 2
  return legs.flatMap(({ leg, begin, length, i }): Face[] => {
    if (!isBend(leg)) {
      const [from, to] = [beside(begin, 0, aside), beside(begin, length, aside)]
      return [{ leg: i, kind: 'straight', from, to, cut: [0, 0] }]
    }
    const { count } = pieces(leg, side, options, options.dress(i, side).look)
    if (count === 0) return []
    const radius = radiusOf(leg, side, options.width), kind = isInner(leg, side) ? 'inner' : 'outer'
    const middle = middleOf(leg, begin), outside = radius / Math.cos((leg.turn * RADIAN) / count / 2)
    /** The point after a share of the bend, so far from its middle. */
    const point = (share: number, distance: number) =>
      beside({ at: middle, heading: begin.heading + leg.turn * share }, 0, Math.sign(leg.turn) * distance)
    const corners = kind === 'inner'
      ? Array.from({ length: count + 1 }, (_, k) => point(k / count, radius))
      : [
          point(0, radius), ...Array.from({ length: count }, (_, k) => point((k + 0.5) / count, outside)),
          point(1, radius),
        ]
    return corners.slice(1).map((to, k) => ({ leg: i, kind, from: corners[k]!, to, cut: [0, 0] }))
  })
}

/** Thickness of the board that is the face of an inner wall, cm: at a corner two hardly stand in each other. */
const BOARD = 0.04
/** How far the piece behind it keeps off: rounding to a micrometre must not bring one into the other. */
const OFF_BOARD = 0.001
/** How far a piece of an outer wall goes on behind the next one, cm: more than rounding could open there. */
const LAP = 0.005

/** Fits the walls together where two faces meet at an angle, and gives the posts for the gaps, by legs. */
function joinAt(side: Side, faces: readonly Face[], { height, thickness }: WallSize): Map<number, Post[]> {
  const posts = new Map<number, Post[]>(), hand = handOf(side)
  faces.slice(1).forEach((after, k) => {
    const before = faces[k]!, heading = headingOf(before)
    const turn = ((headingOf(after) - heading + 540) % 360) - 180, angle = Math.abs(turn) * RADIAN
    // In one line; or with a round post between them
    if (angle < 1e-6 || Math.hypot(after.from[0] - before.to[0], after.from[1] - before.to[1]) > 1e-6) return
    const both = before.kind === after.kind
    if (both && before.kind === 'outer') before.cut[1] = -LAP
    else {
      // Of two pieces of an inner wall each makes half of the room, beside any other wall its piece all of it
      const room = thickness * Math.tan(both ? angle / 2 : angle)
      if (before.kind === 'inner') before.cut[1] = room
      if (after.kind === 'inner') after.cut[0] = room
    }
    const leg = both || after.kind === 'inner' ? after.leg : before.leg
    // Never so thick that it reaches the next one. Where that makes it slimmer than the wall it stands where the
    // gap is wide: behind the face of an inner wall, and at the back of an outer one, where there is more room
    const isOuter = both && before.kind === 'outer', sizes = [sizeOf(before), sizeOf(after)]
    const room = isOuter ? Math.max(...sizes) + thickness * Math.tan(angle / 2) : 0.9 * Math.min(...sizes)
    const size = { height, thickness: Math.min(thickness, room) }
    const back = isOuter ? thickness - size.thickness : 0, away = outward(heading + turn / 2 - 90 * hand, 1)
    const post: Post = (id, material) =>
      backedCorner(id, [after.from[0] + back * away[0], after.from[1] + back * away[1]], away, size, material)
    posts.set(leg, [...posts.get(leg) ?? [], post])
  })
  return posts
}
type Post = (id: Id, material: Id) => CylinderNode

/** Everything on one side, leg by leg; `beyond` is how far the wall runs on past the end on its right. */
function wallsOn(side: Side, legs: readonly Leading[], options: CorridorOptions, beyond: number): SceneNode[] {
  const { width, height, thickness } = options, hand = handOf(side)
  const nameOf = options.nameOf ?? defaultNames(legs)
  const faces = facesOf(side, legs, options), posts = joinAt(side, faces, options)
  if (beyond && side === 'left') faces.at(-1)!.cut[1] = -beyond
  if (beyond && side === 'right') faces[0]!.cut[0] = -beyond

  return legs.map(({ leg, begin, i }): SceneNode => {
    const name = `${nameOf(i)}${side === 'left' ? 'Left' : 'Right'}`, { material } = options.dress(i, side)
    /** The wall from one depth behind a face to another, between two places along it. */
    const wall = (id: Id, face: Face, from: number, to: number, near = 0, far = thickness): WallNode => {
      const place = { at: face.from, heading: headingOf(face) }
      const [a, b] = [beside(place, from, hand * near), beside(place, to, hand * near)]
      const [left, right] = side === 'left' ? [a, b] : [b, a]
      return wallBehind(id, left, right, { height, thickness: far - near }, material)
    }
    const own = faces.filter(face => face.leg === i)
    if (!isBend(leg)) return wall(name, own[0]!, own[0]!.cut[0], sizeOf(own[0]!) - own[0]!.cut[1])
    if (own.length === 0) {
      // Its texture begins where the wall does, on the left for who looks at it from the corridor
      const { heading } = side === 'left' ? begin : goOn(leg, begin, 1), radius = radiusOf(leg, side, width)
      return roundWall(name, middleOf(leg, begin), radius, options, material, heading + 90 * hand)
    }
    const inner = own[0]!.kind === 'inner'
    return group(name, [
      ...(inner ? own.map((face, k) => wall(`${name}${k + 1}`, face, 0, sizeOf(face), 0, BOARD)) : []),
      ...own.map((face, k) => wall(`${name}${inner ? 'Back' : ''}${k + 1}`,
        face, face.cut[0], sizeOf(face) - face.cut[1], inner ? BOARD + OFF_BOARD : 0)),
      ...(posts.get(i) ?? []).map((post, k) => post(`${name}Post${k + 1}`, material)),
    ])
  })
}

function defaultNames(legs: readonly Leading[]): (leg: number) => Id {
  const count = { bend: 0, straight: 0 }
  const names = new Map(legs.map(({ leg, i }) => {
    const kind = isBend(leg) ? 'bend' : 'straight'
    return [i, `${kind}${++count[kind]}`]
  }))
  return leg => names.get(leg)!
}

/** How far a round wall stands back from the faces it touches, cm. */
const SET_BACK = 0.015

/** The inner wall of a tight bend. Its texture begins on the side that has this heading from its middle. */
function roundWall(
  id: Id, at: Vec2, radius: number, { height, thickness }: WallSize, material: Id, heading: number,
): CylinderNode {
  if (radius < thickness - 1e-6) throw new RangeError(`there is no room for a wall in the bend of '${id}'`)
  // A texture begins at +Z (src/render/sceneContent.ts), which lies behind who looks along the heading
  const yaw = tidy((((heading % 360) + 720) % 360) - 180)
  return {
    type: 'cylinder', id, radius: tidy(radius - SET_BACK), height: tidy(height),
    position: [tidy(at[0]), tidy(height / 2 - STEP), tidy(at[1])], ...(yaw === 0 ? {} : { yaw }), material,
  }
}
