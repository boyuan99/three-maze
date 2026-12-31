// Where the handles of the selection are. Every way a thing can be changed with the mouse has its place
// on or beside the thing, in the order of how much it matters; one that finds no place 16 pixels from
// the others is left out until one looks closer:
//
//   squares    on the faces that can be pulled, the ends of a wall, the round side of a cylinder or ball
//   the disc   moves on the floor (in a flat view: on the plane one sees), and beside it
//   the pill   lifts and lowers
//   the knob   turns: on an arc, at the end of a stem from the foot of the thing
//
// Things that look small get the disc below them instead of on them. Only faces turned to the viewer
// have handles, and only those whose way runs across the picture, not into it. This file decides, in
// numbers; ./gizmo.ts draws, ./shaping.ts and ./moving.ts say what a drag does.
import type { Vec3 } from '../../../experiment/types.ts'
import { boundsCenter, cosSin, IDENTITY } from '../../core/geometry.ts'
import type { OrientedBox } from '../../core/geometry.ts'
import type { Rect } from '../placement.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import { APART, createBoard, INTO, outside, placeKnob, placeMove, placeTurn, seenMiddle } from './board.ts'
import type { Board, Eye, Middle } from './board.ts'
import type { LightSubject, SeveralSubject, ShapeKind, ShapeSubject, SpawnSubject, Subject } from './subject.ts'
import { along, column, cross, distance, dot, inBox, scale, unit, UP } from './vectors.ts'

export type HandleRole = 'move' | 'lift' | 'turn' | 'end' | 'face' | 'radius' | 'heading' | 'aim'

export interface Handle {
  /** Names it among the handles of the same selection: 'face:1:1', 'end:to'. */
  id: string
  role: HandleRole
  /** The length it changes, for people, and how long that is now, cm. */
  length?: { name: string, now: number }
  /** Its place in the world, cm, and how many pixels from there it is drawn (right, down). */
  at: Vec3
  shift: [number, number]
  /** Its place in the window, and how far from there the pointer still takes it, CSS pixels. */
  x: number
  y: number
  reach: number
  /** The way it goes in the world, unit length, if it goes along a line. */
  way?: Vec3
  /** A face: the thing's own axis and which end of it. */
  axis?: 0 | 1 | 2
  side?: -1 | 1
  end?: 'from' | 'to'
  /** The turn handle's line from the thing and its arc, on the floor, cm. */
  stem?: [Vec3, Vec3]
  arc?: Vec3[]
}

/** Smaller on the screen than this, a thing would vanish under the disc. */
const SMALL = 80
/** The disc of a solid: this far under the handle of its top. */
const UNDER = 28
/** Seen thinner than this, a slab has no handle on its top, and a wall none on its side, CSS pixels. */
const SLAB = 14
const THIN = 4
/** Sine of the angle by which a face may be turned away and still counts as seen from its edge. */
const EDGE = -0.03
/** Cosine of the angle to the line of sight at which a way runs into the picture. */
const ALONG = Math.sqrt(1 - INTO * INTO)

const NAMES: Record<ShapeKind, readonly [string, string, string]> = {
  wall: ['Length', 'Height', 'Thickness'],
  box: ['Width', 'Height', 'Depth'],
  zone: ['Width', 'Height', 'Depth'],
  cylinder: ['Radius', 'Height', 'Radius'],
  sphere: ['Radius', 'Radius', 'Radius'],
  panel: ['Width', 'Height', 'Depth'],
}

/** The rectangle of the window that a box fills. */
function frameOf(eye: Eye, corners: readonly Vec3[]): Rect | null {
  const places = corners.map(eye.screen)
  if (places.some(p => !p)) return null
  const xs = places.map(p => p!.x)
  const ys = places.map(p => p!.y)
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}
const cornersOf = (box: OrientedBox): Vec3[] =>
  [-1, 1].flatMap(i => [-1, 1].flatMap(j => [-1, 1].map(k => inBox(box, i, j, k))))

/** The directions along the floor in which a box ends, those toward the viewer first. */
function floorWays(
  eye: Eye,
  box: OrientedBox,
  axes: ReadonlyArray<0 | 2>,
): Array<{ way: Vec3, extent: number }> {
  return axes
    .flatMap(axis =>
      ([1, -1] as const).map(side => {
        const own = scale(column(box.matrix, axis), side)
        const [right, down] = eye.step(box.center, own)
        return { way: unit([own[0], 0, own[2]]), extent: box.size[axis] / 2, right, down }
      }),
    )
    .sort((a, b) => Math.round(8 * (b.down - a.down)) || b.right - a.right)
}

/** A thing with a box around it, as far as its handles go by that box alone. */
function boxed(board: Board, { kind, box }: ShapeSubject) {
  const { stage, eye } = board
  const { matrix, center, size } = box
  /** Its own axes in the world. */
  const axes = [column(matrix, 0), column(matrix, 1), column(matrix, 2)] as const
  /** The rectangle it fills on the screen; `large`: it can carry the disc. */
  const frame = frameOf(eye, cornersOf(box))
  const large = !frame || Math.max(frame.x1 - frame.x0, frame.y1 - frame.y0) >= SMALL
  /** How long one of its sides is on the screen, CSS pixels. */
  const seen = (axis: 0 | 1 | 2) => size[axis] * Math.hypot(...eye.step(center, axes[axis]))
  /** The point of a face with this place along another axis. */
  const onSide = (axis: 0 | 1 | 2, side: number, other: 0 | 1 | 2 = axis, k = side): Vec3 => {
    const p: Vec3 = [0, 0, 0]
    p[other] = k
    p[axis] = side
    return inBox(box, ...p)
  }
  /** The middle of what one sees of a face, along its longer level side, and places beside it. */
  function onFace(axis: 0 | 1 | 2, side: -1 | 1): Array<Vec3 | null> {
    const level = axis === 0 ? 2 : axis === 2 ? 0 : size[0] >= size[2] ? 0 : 2
    const at = (k: number) => onSide(axis, side, level, k)
    return [seenMiddle(eye, at(-1), at(1)), at(-0.5), at(0.5)]
  }
  /** Puts a square on a face, if one sees it and which way it goes: in its middle or at one of `places`. */
  function face(axis: 0 | 1 | 2, side: -1 | 1, places?: Array<Vec3 | null>): Handle | null {
    const at = onSide(axis, side)
    const way = scale(axes[axis], side)
    const toward = dot(eye.from(at), way)
    // Turned to the viewer, or seen from its edge, where it is the outline of the thing: the upper
    // side of a box at eye level, all four sides from above. A panel's edges have no face
    const away = kind !== 'panel' && toward < (stage.flat ? -1e-6 : EDGE)
    if (away || Math.abs(toward) >= ALONG) return null
    const length = { name: NAMES[kind][axis], now: size[axis] }
    return board.put(
      { id: `face:${axis}:${side}`, role: 'face', length, axis, side, way },
      (places ?? [at]).map(p => ({ at: p })),
    )
  }
  return { axes, frame, large, seen, onFace, face }
}

/** A wall: its ends, its upper edge, the disc on the side one sees, the knob at its nearer end, its sides. */
function layWall(board: Board, shape: ShapeSubject): void {
  const { stage, eye } = board
  const { box } = shape
  const { center, size } = box
  const { axes, frame, large, seen, face, onFace } = boxed(board, shape)
  for (const end of ['from', 'to'] as const) {
    const k = end === 'from' ? -1 : 1
    const at = inBox(box, k, 0, 0)
    if (Math.abs(dot(eye.from(at), axes[0])) >= ALONG) continue
    const length = { name: 'Length', now: size[0] }
    board.put({ id: `end:${end}`, role: 'end', length, end, way: scale(axes[0], k) }, [{ at }])
  }
  face(1, 1, onFace(1, 1))
  if (stage.flat) face(1, -1, onFace(1, -1))
  const near = dot(eye.from(center), axes[2]) >= 0 ? 1 : -1
  const beside = (k: number) => inBox(box, k, 0, near)
  const on: Middle[] = large
    ? [{ at: seenMiddle(eye, beside(-1), beside(1)) }, ...[-0.3, 0.3, -0.6, 0.6].map(k => ({ at: beside(k) }))]
    : []
  placeMove(board, [...on, ...outside(eye, center, frame)], true)
  if (eye.floorSeen) {
    for (const { way, extent } of floorWays(eye, box, [0])) {
      if (placeTurn(board, along(inBox(box, 0, -1, 0), way, extent), way)) break
    }
  }
  if (seen(2) >= THIN) face(2, near, [0.5, -0.5, 0.75, -0.75].map(beside))
}

/** The squares of everything else; gives back the one on its top. */
function laySquares(
  board: Board,
  { kind, box }: ShapeSubject,
  { axes, seen, face, onFace }: ReturnType<typeof boxed>,
): Handle | null {
  const { stage, eye } = board
  const { center, size, matrix } = box
  if (kind === 'panel') {
    if (Math.abs(dot(eye.from(center), axes[2])) > 0.05) {
      for (const axis of [0, 1] as const) for (const side of [1, -1] as const) face(axis, side)
    }
    return null
  }
  if (kind === 'cylinder' || kind === 'sphere') {
    // The round side has no middle: its handle is at the right edge of what one sees
    const back = eye.from(center), isUpright = kind === 'sphere' || matrix[4] > 0.999
    const right = isUpright && stage.flat?.axis === 1 ? eye.right : unit(cross(isUpright ? UP : axes[1], back))
    const length = { name: 'Radius', now: size[0] / 2 }
    for (const side of [1, -1]) {
      const at = along(center, right, (side * size[0]) / 2)
      if (board.put({ id: 'radius', role: 'radius', length, way: scale(right, side) }, [{ at }])) break
    }
    if (kind === 'sphere') return null
  } else {
    for (const axis of size[0] >= size[2] ? ([0, 2] as const) : ([2, 0] as const))
      for (const side of [1, -1] as const) face(axis, side, onFace(axis, side))
    // How thick a slab is one cannot judge while it is a line; its top would be pulled by mistake
    if (seen(1) < SLAB) return null
  }
  const top = face(1, 1, kind === 'cylinder' ? undefined : onFace(1, 1))
  if (stage.flat) face(1, -1)
  return top
}

/** A box, a zone, a cylinder, a ball, a panel. */
function laySolid(board: Board, shape: ShapeSubject): void {
  const { stage, eye } = board
  const { kind, box, on: wall } = shape
  const { center, size, matrix } = box
  const boxedShape = boxed(board, shape)
  const { frame, large } = boxedShape
  const top = laySquares(board, shape, boxedShape)

  // The disc: on a solid under the handle of its top, on a slab in its middle, on a small thing below it
  const longer = size[0] >= size[2] ? 0 : 2
  const shorter = longer === 0 ? 2 : 0
  const places: Middle[] = []
  if (large && top && !stage.flat && frame && top.y + UNDER + APART < frame.y1)
    places.push({ at: top.at, shift: [0, UNDER] })
  if (large && (kind === 'box' || kind === 'zone')) {
    const height = top || stage.flat ? 0 : 1
    const at = (k: number) => inBox(box, longer === 0 ? k : 0, height, longer === 2 ? k : 0)
    places.push({ at: seenMiddle(eye, at(-1), at(1)) }, ...[0.3, -0.3, 0.6, -0.6].map(k => ({ at: at(k) })))
  } else if (large) places.push({ at: center })
  placeMove(board, [...places, ...outside(eye, center, frame)], wall === null)

  // What is round has no direction, and what hangs on a wall has the wall's
  if (kind === 'sphere' || (kind === 'cylinder' && matrix[4] > 0.999) || wall !== null || !eye.floorSeen) return
  const low = Math.min(...cornersOf(box).map(p => p[1]))
  // A long floor is turned by its end, like a wall
  const ways = floorWays(eye, box, size[longer] > 2 * size[shorter] && kind !== 'panel' ? [longer] : [0, 2])
  for (const { way, extent } of ways) {
    if (placeTurn(board, along([center[0], low, center[2]], way, extent), way)) break
  }
}

function laySpawn(board: Board, { at, heading, tip }: SpawnSubject): void {
  const { eye } = board
  const [c, s] = cosSin(heading)
  const way: Vec3 = [-s, 0, -c]
  const [dx, dy] = eye.step(at, way)
  const perCm = Math.hypot(dx, dy)
  // The arrow is the stem: the line goes on from its tip, far enough that the knob is clear of the body
  const arrow = distance(at, tip) * perCm
  if (eye.floorSeen) {
    const reach = Math.max(arrow + 14, 52)
    placeKnob(board, { foot: at, direction: way, gap: arrow + 1, reach, role: 'heading' })
  }
  // The disc behind the animal, in line with the arrow
  const back = (k: number) => (perCm > 0 ? Math.round((-30 * k) / perCm) : 0)
  placeMove(board, [{ at, shift: [back(dx), back(dy)], beside: true }, ...around(at, 32)], true)
}

/** Places for the disc of something that is only a sign on the screen: below it, to the right, to the left. */
const around = (at: Vec3, off: number): Middle[] => [
  { at, shift: [0, off] },
  { at, shift: [off, 0], beside: true },
  { at, shift: [-off, 0], beside: true },
]

function layLight(board: Board, { at, target }: LightSubject): void {
  if (target) board.put({ id: 'aim', role: 'aim' }, [{ at: target }])
  placeMove(board, around(at, 28), true)
}

/** Several things: one disc in the middle of the floor they take, with the knob on a stem from it. */
function laySeveral(board: Board, { bounds }: SeveralSubject): void {
  const { stage, eye } = board
  const [x, y, z] = boundsCenter(bounds)
  // In a view from a side in the middle of the picture
  const upright = stage.flat && stage.flat.axis !== 1
  const center: Vec3 = [x, upright ? y : bounds.min[1], z]
  const longer = bounds.max[0] - bounds.min[0] >= bounds.max[2] - bounds.min[2] ? 0 : 2
  const end = (side: 'min' | 'max'): Vec3 => {
    const p: Vec3 = [...center]
    p[longer] = bounds[side][longer]
    return p
  }
  const disc = placeMove(board, [{ at: seenMiddle(eye, end('min'), end('max')), beside: true }], true)
  if (!disc || !eye.floorSeen) return
  const ways = floorWays(eye, { center, matrix: IDENTITY, size: [1, 1, 1] }, [0, 2])
  for (const { way } of ways) if (placeTurn(board, disc.at, way, 14)) return
}

/** The handles of a selection as one sees it now, the ones that matter most first. */
export function layHandles(stage: Stage, subject: Subject): Handle[] {
  const board = createBoard(stage)
  if (subject.kind === 'spawn') laySpawn(board, subject)
  else if (subject.kind === 'light') layLight(board, subject)
  else if (subject.kind === 'several') laySeveral(board, subject)
  else if (subject.kind === 'wall') layWall(board, subject)
  else laySolid(board, subject)
  return board.handles
}

/** The handle under the pointer: the nearest one that is within reach. */
export function handleAt(handles: readonly Handle[], { clientX, clientY }: ToolPointer): Handle | null {
  let best: Handle | null = null
  let least = Infinity
  for (const handle of handles) {
    const away = Math.hypot(handle.x - clientX, handle.y - clientY)
    if (away <= handle.reach && away < least) {
      least = away
      best = handle
    }
  }
  return best
}
