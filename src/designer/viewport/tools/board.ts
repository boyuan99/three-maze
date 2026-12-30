// Finding a place for handles on the plate: what the camera shows of a place and a way in the world, and
// a board that keeps the handles apart. One that finds no free place among those it is offered is left
// out, so the order in which they are put decides what stays when a thing is small. The disc with its
// pill and the knob with its stem and arc, which take more room than a square, are put here as a whole.
import type { Vec3 } from '../../../experiment/types.ts'
import type { Rect } from '../placement.ts'
import type { Stage } from '../stage.ts'
import type { Handle } from './handles.ts'
import { add, along, cameraAxes, cross, middle, scale, subtract, unit, UP } from './vectors.ts'

/** Half of the 20 pixels in which a handle can be taken. */
const REACH = 10
/** What stays free between two handles, and around the disc, which is larger, CSS pixels. */
export const APART = 16
const APART_DISC = 21
/** From the middle of the disc to the middle of the pill. */
const PAIR = 24
/** The disc of a small thing: this far below it. */
const BELOW = 22
/**
 * The length of the stem. With the first the knob stands where the line with the length of that side
 * would be (../dimensions.ts), which then goes farther out as a whole; a little longer, and the line
 * would pass between the two with no room for its figure. The second brings the knob past the disc of a
 * small thing.
 */
const STEMS = [26, 44] as const
/** Half of the arc: its angle at most, and its length. */
const ARC = (32 * Math.PI) / 180
const ARC_LENGTH = 18
/** A way that is seen shorter than this share of its length runs into the picture. */
export const INTO = 0.24
/** The floor counts as seen from its edge below this sine of the angle to it. */
const EDGE_ON = 0.13
/** What the interface covers at the edges of the view (tools, line of views, status), CSS pixels. */
const COVERED = { left: 76, right: 14, top: 40, bottom: 36 }

/** What the layout asks of the camera. */
export interface Eye {
  /** Toward the viewer from a point, unit length. */
  from(p: Readonly<Vec3>): Vec3
  /** To the right in the picture, unit length. */
  right: Vec3
  screen(p: Readonly<Vec3>): { x: number, y: number } | null
  /** Pixels that a step of 1 cm in a direction makes on the screen: right, down. */
  step(p: Readonly<Vec3>, way: Readonly<Vec3>): [number, number]
  /** Whether a place of the window is on the plate, with room for a handle to its edge and to the view cube. */
  onPlate(at: { x: number, y: number } | null): boolean
  floorSeen: boolean
}

function eyeOf(stage: Stage): Eye {
  const { camera, flat, plate, cube } = stage
  const { right, back } = cameraAxes(stage)
  const place = camera.position.toArray()
  const isIn = ({ x, y }: { x: number, y: number }) =>
    x >= plate.x0 + COVERED.left && x <= plate.x1 - COVERED.right
    && y >= plate.y0 + COVERED.top && y <= plate.y1 - COVERED.bottom
  /** The view cube takes the pointer: a handle next to it could be seen but not reached all round. */
  const isCovered = ({ x, y }: { x: number, y: number }) =>
    cube !== null && x > cube.x0 - REACH && x < cube.x1 + REACH && y > cube.y0 - REACH && y < cube.y1 + REACH
  const screen = (p: Readonly<Vec3>) => stage.toScreen(p)
  return {
    screen,
    from: p => (flat ? back : unit(subtract(place, p))),
    right,
    step(p, way) {
      const reach = 8 * stage.pixelSize(p)
      const [a, b] = [screen(p), screen(along(p, way, reach))]
      return a && b ? [(b.x - a.x) / reach, (b.y - a.y) / reach] : [0, 0]
    },
    onPlate: at => at !== null && isIn(at) && !isCovered(at),
    floorSeen: flat ? flat.axis === 1 : Math.abs(back[1]) > EDGE_ON,
  }
}

/** The middle of the part of a line that can be seen: a long wall keeps its handles when one is close to it. */
export function seenMiddle(eye: Eye, a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 | null {
  const at = (i: number) => along(a, subtract(b, a), i / STEPS)
  let best: [number, number] | null = null
  let start: number | null = null
  for (let i = 0; i <= STEPS; i++) {
    if (eye.onPlate(eye.screen(at(i)))) {
      start ??= i
      if (!best || i - start > best[1] - best[0]) best = [start, i]
    } else start = null
  }
  if (!best) return null
  return best[0] === 0 && best[1] === STEPS ? middle(a, b) : at((best[0] + best[1]) / 2)
}
const STEPS = 24

interface Spot {
  x: number
  y: number
  apart: number
}
interface Place {
  at: Vec3 | null
  shift?: [number, number]
}
const NO_SHIFT: [number, number] = [0, 0]

/** The handles found so far, and whether another has room beside them. */
export interface Board {
  readonly stage: Stage
  readonly eye: Eye
  readonly handles: Handle[]
  free(x: number, y: number, apart: number): boolean
  /** Puts a handle at the first of these places that is in the picture and free; null if there is none. */
  put(
    handle: Omit<Handle, 'at' | 'shift' | 'x' | 'y' | 'reach'> & { reach?: number },
    places: readonly Place[],
    apart?: number,
  ): Handle | null
  /** Keeps other handles away from a place. */
  block(x: number, y: number, apart: number): void
}

export function createBoard(stage: Stage): Board {
  const eye = eyeOf(stage)
  const handles: Handle[] = []
  const taken: Spot[] = []
  const free: Board['free'] = (x, y, apart) =>
    taken.every(spot => Math.hypot(spot.x - x, spot.y - y) >= Math.max(spot.apart, apart))
  return {
    stage,
    eye,
    handles,
    free,
    put(handle, places, apart = APART) {
      for (const { at, shift = NO_SHIFT } of places) {
        const screen = at && eye.screen(at)
        if (!screen) continue
        const [x, y] = [screen.x + shift[0], screen.y + shift[1]]
        if (!eye.onPlate({ x, y }) || !free(x, y, apart)) continue
        const made: Handle = { reach: REACH, ...handle, at, shift, x, y }
        handles.push(made)
        taken.push({ x, y, apart })
        return made
      }
      return null
    },
    block(x, y, apart) {
      taken.push({ x, y, apart })
    },
  }
}

/** A place for the disc and the pill: their common middle, or beside a thing, with the disc next to it. */
export interface Middle extends Place {
  beside?: boolean
}

/**
 * The disc and, in the perspective view, the pill beside it. In the middle of something the two stand
 * around that middle; beside a thing the pill is on the far side of the disc.
 */
export function placeMove(board: Board, places: readonly Middle[], liftable: boolean): Handle | null {
  const { stage, eye } = board
  for (const { at, shift = NO_SHIFT, beside = false } of places) {
    const upSeen = at !== null && Math.hypot(...eye.step(at, UP)) * stage.pixelSize(at) > INTO
    const lift = liftable && !stage.flat && upSeen
    const lead = lift && !beside ? PAIR / 2 : 0
    const place: Place = { at, shift: [shift[0] - lead, shift[1]] }
    const disc = board.put({ id: 'move', role: 'move', reach: 12 }, [place], APART_DISC)
    if (!disc) continue
    if (lift) {
      const side = beside && shift[0] < 0 ? -PAIR : PAIR
      const sides = [side, -side].map((by): Place => ({ at, shift: [disc.shift[0] + by, disc.shift[1]] }))
      board.put({ id: 'lift', role: 'lift', reach: 11, way: [...UP] }, sides, 12)
    }
    return disc
  }
  return null
}

/** Below the thing on the screen, which fills a rectangle of the window, else beside or above it. */
export function outside(eye: Eye, center: Vec3, frame: Rect | null): Middle[] {
  const c = eye.screen(center)
  if (!c || !frame) return [{ at: center, shift: [0, BELOW] }]
  const [mx, my] = [(frame.x0 + frame.x1) / 2, (frame.y0 + frame.y1) / 2]
  const place = (x: number, y: number, beside: boolean): Middle => ({
    at: center,
    shift: [Math.round(x - c.x), Math.round(y - c.y)],
    beside,
  })
  return [
    place(mx, frame.y1 + BELOW, false),
    place(frame.x1 + BELOW, my, true),
    place(frame.x0 - BELOW, my, true),
    place(mx, frame.y0 - BELOW, false),
  ]
}

/** What turns a thing: from a foot of it in a direction along the floor, lengths in pixels. */
interface Turn {
  foot: Readonly<Vec3>
  direction: Readonly<Vec3>
  /** From the foot to where the stem begins, and to the knob. */
  gap: number
  reach: number
  role: 'turn' | 'heading'
}

/** The stem, the arc and the knob of the turn handle from a foot of the thing, if there is room. */
export function placeTurn(board: Board, foot: Readonly<Vec3>, direction: Readonly<Vec3>, gap = 4): boolean {
  return STEMS.some(stem => placeKnob(board, { foot, direction, gap, reach: gap + stem, role: 'turn' }))
}

/** The same at a given distance; false if something is in the way, or if one could not see it turn there. */
export function placeKnob(board: Board, { foot, direction, gap, reach, role }: Turn): boolean {
  const { eye } = board
  const perCm = Math.hypot(...eye.step(foot, direction))
  const across: Vec3 = cross(UP, direction)
  const full = Math.max(perCm, Math.hypot(...eye.step(foot, across)))
  // Seen from its end the stem would be a point, and seen from the edge of the floor the arc a line
  if (full === 0 || perCm / full < INTO) return false
  // Not much longer than it is when seen across, so that the arc keeps its shape
  const radius = role === 'heading' ? reach / perCm : reach / Math.max(perCm, 0.45 * full)
  const knob = along(foot, direction, radius)
  // The arc of a heading runs far from its middle: it is as long as the other one, not as wide an angle
  const half = Math.min(ARC, ARC_LENGTH / (full * radius))
  const arc = Array.from({ length: 25 }, (_, i) => {
    const a = (i / 12 - 1) * half
    return add(along(foot, direction, radius * Math.cos(a)), scale(across, radius * Math.sin(a)))
  })
  const ends = [arc[0]!, arc.at(-1)!].map(eye.screen)
  if (ends.some(p => !p || !board.free(p.x, p.y, 9))) return false
  const stem: [Vec3, Vec3] = [along(foot, direction, gap / perCm), knob]
  if (!board.put({ id: role, role, stem, arc }, [{ at: knob }])) return false
  for (const p of ends) if (p) board.block(p.x, p.y, 12)
  return true
}
