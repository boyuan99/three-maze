// The floor plan of a compiled experiment as the generator tests see it: upright boxes and cylinders
// from the compiled form (src/compiler/ir.ts), with rays, overlaps, a coarse flood fill and the search
// for faces that would flicker. Written for the tests alone, so that what the generators promise
// (widths, closed corners, no two faces in one plane) is measured and not recomputed with their code.
import type { CompiledPrimitive } from '../../../../src/compiler/ir.ts'

export type Point = [number, number]
type Point3 = [number, number, number]

export interface Footprint {
  id: string
  /** Convex polygon [x, z] of a box, clockwise seen from above; empty for a cylinder. */
  corners: Point[]
  circle: { centre: Point, radius: number } | null
  bottom: number
  top: number
}

/** World coordinates of a point of a primitive's own frame. */
function toWorld({ position, rotation }: CompiledPrimitive, [a, b, c]: Point3): Point3 {
  const [x, y, z, w] = rotation
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a)
  return [
    position[0] + a + w * tx + (y * tz - z * ty),
    position[1] + b + w * ty + (z * tx - x * tz),
    position[2] + c + w * tz + (x * ty - y * tx),
  ]
}

/** The solids of a compiled world on the floor plan. Everything a generator makes stands upright. */
export function footprints({ world }: { world: { primitives: CompiledPrimitive[] } }): Footprint[] {
  return world.primitives.filter(p => p.solid).map((p): Footprint => {
    const up = toWorld({ ...p, position: [0, 0, 0] }, [0, 1, 0])
    if (Math.abs(up[1] - 1) > 1e-12) throw new Error(`${p.id} does not stand upright`)
    if (p.shape.kind === 'cylinder') {
      const { radius, height } = p.shape
      return {
        id: p.id, corners: [], circle: { centre: [p.position[0], p.position[2]], radius },
        bottom: p.position[1] - height / 2, top: p.position[1] + height / 2,
      }
    }
    if (p.shape.kind !== 'box') throw new Error(`${p.id}: no plan of a ${p.shape.kind}`)
    const [x, y, z] = p.shape.size.map(s => s / 2) as Point3
    const corners = ([[-x, -z], [x, -z], [x, z], [-x, z]] as Point[]).map(([a, c]): Point => {
      const [wx, , wz] = toWorld(p, [a, 0, c])
      return [wx, wz]
    })
    return { id: p.id, corners, circle: null, bottom: p.position[1] - y, top: p.position[1] + y }
  })
}

/** What an agent on the floor runs into: whatever reaches from below 0.28 to above. */
export const obstacles = (plan: Footprint[]): Footprint[] => plan.filter(f => f.top > 0.28 && f.bottom < 4)
/** What it stands on at height 0. */
export const ground = (plan: Footprint[]): Footprint[] => plan.filter(f => Math.abs(f.top) < 1e-9)

/** Whether a point of the floor plan lies in an upright zone, turned by `yaw` degrees. */
export function within(zone: { position: Point3, size: Point3, yaw?: number }, [px, pz]: Point): boolean {
  const { position: [x, , z], size, yaw = 0 } = zone, angle = (yaw * Math.PI) / 180
  const dx = px - x, dz = pz - z, s = Math.sin(angle), c = Math.cos(angle)
  return Math.abs(c * dx - s * dz) <= size[0] / 2 && Math.abs(s * dx + c * dz) <= size[2] / 2
}

// ---- rays ----

export interface Hit { distance: number, id: string }

/** The first obstacle a ray from `from` along the unit vector `d` meets, or null. */
export function cast(plan: Footprint[], from: Point, d: Point): Hit | null {
  let first: Hit | null = null
  for (const { id, corners, circle } of plan) {
    let near = -Infinity, far = Infinity
    if (circle) {
      const cx = circle.centre[0] - from[0], cz = circle.centre[1] - from[1]
      const along = cx * d[0] + cz * d[1], aside2 = cx * cx + cz * cz - along * along
      const half2 = circle.radius ** 2 - aside2
      if (half2 < 0) continue
      near = along - Math.sqrt(half2)
      far = along + Math.sqrt(half2)
    } else {
      // Clipped by the half planes of the polygon's four sides
      for (let i = 0; i < corners.length; i++) {
        const a = corners[i]!, b = corners[(i + 1) % corners.length]!
        const nx = b[1] - a[1], nz = a[0] - b[0] // outward for this order of corners
        const ahead = nx * d[0] + nz * d[1], outside = nx * (a[0] - from[0]) + nz * (a[1] - from[1])
        if (ahead === 0) {
          if (outside < 0) near = Infinity
        } else if (ahead < 0) near = Math.max(near, outside / ahead)
        else far = Math.min(far, outside / ahead)
      }
    }
    if (near > far || far < 0) continue
    const distance = Math.max(0, near)
    if (!first || distance < first.distance) first = { distance, id }
  }
  return first
}

/** Distance to the next wall in the direction of a heading (degrees, 0 ahead, positive to the left). */
export function clearance(plan: Footprint[], from: Point, heading: number): number {
  const quarter = heading / 90, angle = (heading * Math.PI) / 180
  const d: Point = Number.isInteger(quarter)
    ? ([[0, -1], [-1, 0], [0, 1], [1, 0]] as Point[])[((quarter % 4) + 4) % 4]!
    : [-Math.sin(angle), -Math.cos(angle)]
  return cast(plan, from, d)?.distance ?? Infinity
}

/** Free width at a point, measured square to a heading. */
export const widthAt = (plan: Footprint[], at: Point, heading: number): number =>
  clearance(plan, at, heading + 90) + clearance(plan, at, heading - 90)

/**
 * Whether anything can be seen past the walls from a place: rays all round, and rays aimed at every
 * corner and end of a wall and close by its sides, since that is where walls that do not quite meet
 * leave a gap. Gives the headings (degrees, 0 ahead, positive to the left) at which there is nothing.
 */
export function gaps(plan: Footprint[], from: Point): number[] {
  const solid = obstacles(plan)
  const angles = Array.from({ length: 720 }, (_, i) => (i * Math.PI) / 360)
  for (const f of solid) {
    for (const [x, z] of outlineOf(f).slice(0, f.circle ? 8 : 4)) {
      const angle = Math.atan2(from[0] - x, from[1] - z)
      for (const aside of [0, 1e-7, 1e-6, 1e-5, 1e-4, 1e-3]) angles.push(angle - aside, angle + aside)
    }
  }
  return angles.filter((a) => {
    const d: Point = [-Math.sin(a), -Math.cos(a)]
    return !solid.some(f => cast([f], from, d))
  })
    .map(a => ((a * 180) / Math.PI + 540) % 360 - 180)
}

// ---- overlaps ----

/** The area of a polygon, positive if its corners go round clockwise seen from above. */
const signedArea = (polygon: Point[]): number => polygon.reduce((sum, a, i) => {
  const b = polygon[(i + 1) % polygon.length]!
  return sum + (a[0] * b[1] - b[0] * a[1]) / 2
}, 0)

/** Area that two convex polygons share (Sutherland-Hodgman). */
export function sharedArea(p: Point[], q: Point[]): number {
  const turn = Math.sign(signedArea(q))
  let rest = p
  for (let i = 0; i < q.length && rest.length > 0; i++) {
    const a = q[i]!, b = q[(i + 1) % q.length]!
    const inside = (c: Point) => turn * ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
    rest = rest.flatMap((c, k): Point[] => {
      const e = rest[(k + 1) % rest.length]!, from = inside(c), to = inside(e)
      const crosses = (from > 0 && to < 0) || (from < 0 && to > 0), share = from / (from - to)
      const cut: Point = [c[0] + (e[0] - c[0]) * share, c[1] + (e[1] - c[1]) * share]
      return [...(from >= 0 ? [c] : []), ...(crosses ? [cut] : [])]
    })
  }
  return rest.length > 2 ? Math.abs(signedArea(rest)) : 0
}

/** The outline on the plan; a circle as 64 corners. */
function outlineOf({ corners, circle }: Footprint): Point[] {
  if (!circle) return corners
  const { centre: [x, z], radius } = circle
  return Array.from({ length: 64 }, (_, i): Point => {
    const angle = (i * Math.PI) / 32
    return [x + radius * Math.cos(angle), z + radius * Math.sin(angle)]
  })
}

/** A circle around a solid on the plan. */
const around = ({ corners: [a, , b], circle }: Footprint): NonNullable<Footprint['circle']> => circle ?? {
  centre: [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2], radius: Math.hypot(b![0] - a![0], b![1] - a![1]) / 2,
}
/** Whether two solids are too far from each other to touch. */
function areApart(a: Footprint, b: Footprint): boolean {
  const p = around(a), q = around(b)
  return Math.hypot(p.centre[0] - q.centre[0], p.centre[1] - q.centre[1]) > p.radius + q.radius + SAME_PLANE
}

/** Two planes closer than this flicker where their faces overlap, seen from a few metres away. */
const SAME_PLANE = 0.03
/** Overlaps smaller than this, cm², are rounding: coordinates are written to a micrometre. */
const NO_AREA = 1e-3

/**
 * Pairs of faces of different solids that look the same way, lie in one plane and overlap: they
 * flicker wherever both are seen. Faces that look at each other from either side of a plane are pressed
 * together, and nobody sees them.
 */
export function flickeringFaces(plan: Footprint[]): string[] {
  const found: string[] = []
  plan.forEach((a, i) => plan.slice(i + 1).forEach((b) => {
    if (areApart(a, b)) return
    for (const face of ['top', 'bottom'] as const) {
      if (Math.abs(a[face] - b[face]) < SAME_PLANE && sharedArea(outlineOf(a), outlineOf(b)) > NO_AREA) {
        found.push(`the ${face}s of ${a.id} and ${b.id}`)
      }
    }
    const high = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom)
    if (high <= 0) return
    a.corners.forEach((p, k) => b.corners.forEach((q, m) => {
      const pe = a.corners[(k + 1) % 4]!, qe = b.corners[(m + 1) % 4]!
      const length = Math.hypot(pe[0] - p[0], pe[1] - p[1]), other = Math.hypot(qe[0] - q[0], qe[1] - q[1])
      const u: Point = [(pe[0] - p[0]) / length, (pe[1] - p[1]) / length]
      const sameWay = ((qe[0] - q[0]) * u[0] + (qe[1] - q[1]) * u[1]) / other > 1 - 1e-9
      const off = (q[0] - p[0]) * u[1] - (q[1] - p[1]) * u[0]
      const along = (c: Point) => (c[0] - p[0]) * u[0] + (c[1] - p[1]) * u[1]
      const wide = Math.min(length, along(qe)) - Math.max(0, along(q))
      if (sameWay && Math.abs(off) < SAME_PLANE && wide > 0 && wide * high > NO_AREA) {
        found.push(`a side of ${a.id} and one of ${b.id}`)
      }
    }))
  }))
  return found
}

/** Pairs of walls whose bodies overlap on the plan; posts may stand in the walls they join. */
export function overlappingWalls(plan: Footprint[]): string[] {
  const walls = obstacles(plan).filter(f => !f.circle)
  return walls.flatMap((a, i) => walls.slice(i + 1)
    .filter(b => Math.min(a.top, b.top) > Math.max(a.bottom, b.bottom) + 1e-9 && !areApart(a, b)
      && sharedArea(a.corners, b.corners) > NO_AREA)
    .map(b => `${a.id} and ${b.id}`))
}

/** Share of a solid's foot that has floor under it. */
export function supported(plan: Footprint[], solid: Footprint): number {
  const foot = outlineOf(solid)
  const shared = ground(plan).map(floor => sharedArea(foot, floor.corners))
  return shared.reduce((sum, area) => sum + area, 0) / signedArea(foot)
}

// ---- walking ----

/** The agent's radius and the skin it keeps, cm (ADR-0001 R3), plus a little for the coarse grid. */
const BODY = 0.55

export interface Reach {
  /** Whether the agent can stand at a point it can walk to. */
  at(p: Point): boolean
  /** One of all the places it can walk to, by a share from 0 to 1: the start, near ones, far ones. */
  place(share: number): Point
  /** A way there from the start, from square to square; empty if there is none. */
  way(p: Point): Point[]
  /** Whether it can leave the floor. */
  escapes: boolean
}

/** Where the agent can walk from `start`: a flood fill over squares of `cell` cm. */
export function reachable(plan: Footprint[], start: Point, cell = 0.5): Reach {
  const outline = plan.flatMap(outlineOf), xs = outline.map(p => p[0]), zs = outline.map(p => p[1])
  const x0 = Math.min(...xs) - 2, z0 = Math.min(...zs) - 2
  const columns = Math.ceil((Math.max(...xs) + 2 - x0) / cell)
  const rows = Math.ceil((Math.max(...zs) + 2 - z0) / cell)
  const index = ([x, z]: Point) => Math.floor((z - z0) / cell) * columns + Math.floor((x - x0) / cell)
  const middle = (k: number): Point =>
    [x0 + ((k % columns) + 0.5) * cell, z0 + (Math.floor(k / columns) + 0.5) * cell]

  /** The squares whose middle is at most `within` cm from a solid's outline or inside it. */
  const near = (f: Footprint, within: number): number[] => {
    const own = outlineOf(f), fx = own.map(p => p[0]), fz = own.map(p => p[1])
    const first = index([Math.max(x0, Math.min(...fx) - within), Math.max(z0, Math.min(...fz) - within)])
    const last = index([Math.max(...fx) + within, Math.max(...fz) + within])
    const squares: number[] = []
    for (let row = first - (first % columns); row <= last; row += columns) {
      for (let k = row + (first % columns); k <= row + (last % columns); k++) {
        if (distanceTo(f, middle(k)) <= within) squares.push(k)
      }
    }
    return squares
  }
  const floored = new Uint8Array(columns * rows), blocked = new Uint8Array(columns * rows)
  for (const f of ground(plan)) for (const k of near(f, 1e-9)) floored[k] = 1
  for (const f of obstacles(plan)) for (const k of near(f, BODY)) blocked[k] = 1

  /** From which square each one was reached; -1: not reached. */
  const from = new Int32Array(columns * rows).fill(-1)
  const queue: number[] = []
  const enter = (k: number, before: number) => {
    if (from[k] !== -1 || blocked[k]) return
    from[k] = before
    queue.push(k)
  }
  enter(index(start), index(start))
  let escapes = false
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i]!, column = k % columns
    if (!floored[k]) escapes = true
    if (column > 0) enter(k - 1, k)
    if (column < columns - 1) enter(k + 1, k)
    if (k >= columns) enter(k - columns, k)
    if (k + columns < columns * rows) enter(k + columns, k)
  }
  return {
    at: p => from[index(p)] !== -1,
    place: share => middle(queue[Math.floor(share * queue.length)]!),
    way(p) {
      const points: Point[] = []
      for (let k = index(p); from[k] !== -1; k = from[k]!) {
        points.push(middle(k))
        if (from[k] === k) break
      }
      return points.reverse()
    },
    escapes,
  }
}

/** Distance from a point to a solid on the plan, 0 inside it. */
function distanceTo({ corners, circle }: Footprint, p: Point): number {
  if (circle) return Math.max(0, Math.hypot(p[0] - circle.centre[0], p[1] - circle.centre[1]) - circle.radius)
  // In the box's own frame, whose axes are its first two sides
  const [a, b, , d] = corners as [Point, Point, Point, Point]
  const over = (e: Point) => {
    const length = Math.hypot(e[0] - a[0], e[1] - a[1])
    const t = ((p[0] - a[0]) * (e[0] - a[0]) + (p[1] - a[1]) * (e[1] - a[1])) / length
    return Math.max(0, -t, t - length)
  }
  return Math.hypot(over(b), over(d))
}
