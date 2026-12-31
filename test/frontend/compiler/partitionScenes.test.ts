// The collider partitioner (src/compiler/physics/partition.ts) on 3,000 random scenes, against a
// plain version of its rules written here: every solid compared with every other, every cell of a
// floor looked up in every part. partition() leaves out comparisons that cannot matter, because the
// scene designer partitions on every edit and, while an object is dragged, once per frame. This
// checks that it leaves out no other, and that large scenes stay fast.
import { describe, expect, it } from 'vitest'
import {
  isRound, MAX_EXTENT, partition, RISE, SIDE_REACH, WHY,
} from '../../../src/compiler/physics/partition.ts'
import type { BoxSolid, RoundSolid, Solid } from '../../../src/compiler/physics/partition.ts'
import type { Quat, Vec3 } from '../../../src/motion/manifest.ts'
import { lcg } from '../motion/coreScript.ts'

type Point = [x: number, z: number]
/** Coordinates this close count as equal. */
const SAME = 1e-6

// ---- the rules, the plain way: upright boxes turned about +Y, balls and upright cylinders ----

const yawOf = ({ rotation: [, y, , w] }: BoxSolid) => 2 * Math.atan2(y, w)
/** A point of the ground in a frame turned by `yaw` about +Y. */
const turned = ([x, z]: Point, yaw: number): Point =>
  [x * Math.cos(yaw) - z * Math.sin(yaw), x * Math.sin(yaw) + z * Math.cos(yaw)]

/** The four corners of a box seen from above, in order. */
function corners(b: BoxSolid): Point[] {
  const [hx, , hz] = b.halfExtents, [x, , z] = b.translation
  return ([[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]] as Point[]).map((p) => {
    const [px, pz] = turned(p, -yawOf(b))
    return [x + px, z + pz]
  })
}
const sides = (c: Point[]) => c.map((p, i): [Point, Point] => [p, c[(i + 1) % 4]])
/** Positive if p lies on one side of the line through a and b, negative on the other. */
const side = ([ax, az]: Point, [bx, bz]: Point, [px, pz]: Point) =>
  (bx - ax) * (pz - az) - (bz - az) * (px - ax)
const inside = (p: Point, c: Point[]) => {
  const signs = sides(c).map(([a, b]) => Math.sign(side(a, b, p)))
  return !(signs.includes(1) && signs.includes(-1))
}
function toSide([px, pz]: Point, [[ax, az], [bx, bz]]: [Point, Point]): number {
  const dx = bx - ax, dz = bz - az
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz)))
  return Math.hypot(px - ax - t * dx, pz - az - t * dz)
}
const toShape = (p: Point, c: Point[]) =>
  (inside(p, c) ? 0 : Math.min(...sides(c).map((s) => toSide(p, s))))
/** The distance of two boxes seen from above, 0 if they meet. */
function gap(a: Point[], b: Point[]): number {
  // two sides cross if the ends of each lie on either side of the other; below -1e-9, since two
  // sides on one line give products like -1e-28 by rounding, wherever they are on it
  const cross = sides(a).some(([p, q]) => sides(b).some(([r, s]) =>
    side(p, q, r) * side(p, q, s) < -1e-9 && side(r, s, p) * side(r, s, q) < -1e-9))
  return cross ? 0 : Math.min(...a.map((p) => toShape(p, b)), ...b.map((p) => toShape(p, a)))
}

/** The box's extent [low x, high x, low z, high z] in a frame turned by `yaw`. */
function extentIn(b: BoxSolid, yaw: number): [number, number, number, number] {
  const [xs, zs] = [0, 1].map((i) => corners(b).map((p) => turned(p, yaw)[i]))
  return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
}
/** Whether two boxes are turned alike, or by quarter turns against each other. */
const aligned = (a: BoxSolid, b: BoxSolid) => Math.abs(Math.sin(2 * (yawOf(a) - yawOf(b)))) < 1e-9

const top = (s: BoxSolid) => s.translation[1] + s.halfExtents[1]
/** The lowest height of a solid one can stand on. */
function stand(s: Solid): number {
  if (!isRound(s)) return top(s)
  return s.translation[1] + (s.shape.kind === 'ball'
    ? s.shape.radius * Math.cos(Math.PI / 6) : s.shape.halfHeight)
}
const apart = (b: BoxSolid, s: Solid) => (isRound(s)
  ? toShape([s.translation[0], s.translation[2]], corners(b)) - s.shape.radius
  : gap(corners(b), corners(s)))

/** What partition() must decide: each collider's sources and reason, and the groups kept apart. */
function plain(solids: Solid[]): { colliders: string[], kept: string[] } {
  const reachable = (b: BoxSolid) => solids.some((s) =>
    s !== b && top(b) - stand(s) >= RISE - SAME && apart(b, s) <= SIDE_REACH)
  const floors = solids.filter((s): s is BoxSolid => !isRound(s) && !reachable(s)
    && (s.layer ?? 'world') === 'world' && s.enabled !== false)
  const joined = (a: BoxSolid, b: BoxSolid) => {
    if (Math.abs(top(a) - top(b)) > SAME) return false
    if (Math.abs(a.halfExtents[1] - b.halfExtents[1]) > SAME) return false
    if (!aligned(a, b)) return gap(corners(a), corners(b)) <= SAME
    // a common edge or area; a common corner does not join them
    const [ax0, ax1, az0, az1] = extentIn(a, yawOf(a)), [bx0, bx1, bz0, bz1] = extentIn(b, yawOf(a))
    const dx = Math.min(ax1, bx1) - Math.max(ax0, bx0), dz = Math.min(az1, bz1) - Math.max(az0, bz0)
    return (dx > SAME && dz > -SAME) || (dz > SAME && dx > -SAME)
  }
  const groups: BoxSolid[][] = []
  const left = new Set(floors)
  for (const floor of floors) {
    if (!left.delete(floor)) continue
    const group = [floor]
    for (const member of group) {
      for (const other of left) {
        if (joined(member, other)) {
          left.delete(other)
          group.push(other)
        }
      }
    }
    groups.push(floors.filter((f) => group.includes(f)))
  }
  const isBox = (group: BoxSolid[]) => {
    if (!group.every((b) => aligned(group[0], b))) return false
    const parts = group.map((b) => extentIn(b, yawOf(group[0])))
    const cells = (low: 0 | 2) => {
      const edges = parts.flatMap((p) => [p[low], p[low + 1]]).sort((a, b) => a - b)
      return edges.slice(1).flatMap((e, i) => (e - edges[i] > SAME ? [(e + edges[i]) / 2] : []))
    }
    return cells(0).every((x) => cells(2).every((z) => parts.some(([x0, x1, z0, z1]) =>
      x0 < x && x < x1 && z0 < z && z < z1)))
  }
  const merged = new Map<Solid, BoxSolid[]>()
  for (const group of groups) {
    if (group.length > 1 && isBox(group)) for (const b of group) merged.set(b, group)
  }
  const names = (group: Solid[]) => group.map((b) => b.id).join(', ')
  return {
    colliders: solids.flatMap((s) => {
      if (isRound(s)) return [`${s.id}: ${WHY[s.shape.kind]}`]
      const group = merged.get(s)
      if (group) return group[0] === s ? [`${names(group)}: ${WHY.mergedFloor}`] : []
      if (!reachable(s)) return [`${s.id}: ${WHY.floor}`]
      const n = s.halfExtents.reduce((k, h) => k * Math.ceil((2 * h) / MAX_EXTENT - 1e-9), 1)
      return Array.from({ length: n }, () => `${s.id}: ${n > 1 ? WHY.piece : WHY.swept}`)
    }),
    kept: groups.filter((g) => g.length > 1 && !merged.has(g[0])).map(names),
  }
}

// ---- the scenes ----

type Area = [x0: number, z0: number, x1: number, z1: number]
const yaw = (radians: number): Quat => [0, Math.sin(radians / 2), 0, Math.cos(radians / 2)]

/** A square floor cut into n pieces, each cut across a piece chosen at random. */
function cut(next: () => number, size: number, n: number, where: () => number): Area[] {
  const pieces: Area[] = [[0, 0, size, size]]
  while (pieces.length < n) {
    const i = Math.floor(next() * pieces.length), [x0, z0, x1, z1] = pieces[i], f = where()
    const x = x0 + f * (x1 - x0), z = z0 + f * (z1 - z0), acrossX = next() < 0.5
    pieces[i] = acrossX ? [x0, z0, x, z1] : [x0, z0, x1, z]
    pieces.push(acrossX ? [x, z0, x1, z1] : [x0, z, x1, z1])
  }
  return pieces
}

/**
 * A scene turned as a whole: mostly a floor cut into pieces at the same height, with now and then a
 * piece missing, doubled, raised, moved off or turned against the others, and solids beside it; or
 * boxes, balls and cylinders anywhere. The sizes, shifts and heights are such that no gap is
 * exactly 1 and no rise exactly 0.28: at these limits rounding would decide.
 */
function scene(next: () => number): Solid[] {
  const pick = <T>(values: T[]) => values[Math.floor(next() * values.length)]
  const base = pick([0, 0, Math.PI / 2, next() * 6]), solids: Solid[] = []
  /** A box from (x0, z0) to (x1, z1) in the scene's own frame. */
  const add = ([x0, z0, x1, z1]: Area, height: number, { thick = 1, turn = 0 } = {}) => {
    const quarter = next() < 0.2 ? Math.PI / 2 : 0
    const hx = (x1 - x0) / 2, hz = (z1 - z0) / 2
    const [x, z] = turned([(x0 + x1) / 2, (z0 + z1) / 2], -base)
    solids.push({
      id: `s${solids.length}`, halfExtents: quarter ? [hz, thick / 2, hx] : [hx, thick / 2, hz],
      translation: [x, height - thick / 2, z], rotation: yaw(base + turn + quarter),
      layer: next() < 0.03 ? 'agentBarrier' : 'world', enabled: next() >= 0.03,
    })
  }
  const beside = (x: number, z: number): RoundSolid => {
    const [tx, tz] = turned([x, z], -base), r = 0.5 + 3 * next(), h = 0.5 + 3 * next()
    const height = pick([0.5, -0.1, -0.5, -3]), ball = next() < 0.5
    return {
      id: `s${solids.length}`, rotation: [0, 0, 0, 1],
      shape: ball ? { kind: 'ball', radius: r } : { kind: 'cylinder', halfHeight: h, radius: r },
      translation: [tx, height - (ball ? r * Math.cos(Math.PI / 6) : h), tz],
    }
  }
  if (next() < 0.7) {
    const size = pick([6.1, 19.3, 87.7])
    const pieces = cut(next, size, 1 + Math.floor(next() * 11), () => pick([0.5, 0.25, 0.4]))
    if (next() < 0.2 && pieces.length > 1) pieces.splice(Math.floor(next() * pieces.length), 1)
    if (next() < 0.2) pieces.push(pick(pieces))
    for (const piece of pieces) {
      if (next() < 0.96) add(piece, 0)
      else {
        const [x0, z0, x1, z1] = piece, off = pick([0, 0.53, 0.91, 1.07, 2.13])
        add([x0 + off, z0, x1 + off, z1], pick([0, 0.25, 0.3, -0.3, 2]),
          { thick: pick([1, 2]), turn: pick([0, Math.PI / 4]) })
      }
    }
    if (next() < 0.4) {
      const off = size + pick([0, 0.94, 1.06, 1.93, 2.17])
      if (next() < 0.5) add([off, 0, off + 5, size / 2], pick([0, -0.25, -0.3, -4]))
      else solids.push(beside(off + 1, size / 2))
    }
  } else {
    const span = pick([5, 15, 60])
    for (let k = 1 + Math.floor(next() * 12); k > 0; k--) {
      const x = span * next(), z = span * next(), wide = 9 * next(), deep = pick([9, 50]) * next()
      if (next() < 0.2) solids.push(beside(x, z))
      else {
        add([x, z, x + 0.2 + wide, z + 0.2 + deep], pick([0, 0, 0.25, 0.3, 5]),
          { turn: pick([0, 0, next() * 6]) })
      }
    }
  }
  return solids
}

describe('partition() on random scenes', () => {
  it('decides as the plain version does: floors merged, kept apart or capped', () => {
    const next = lcg(7)
    const seen = { merged: 0, kept: 0, floors: 0, capped: 0, rounds: 0 }
    for (let i = 0; i < 3000; i++) {
      const solids = scene(next), { colliders, notes } = partition({ solids })
      const kept = notes.flatMap((n) => /^(.*): coplanar .* union is not a box/.exec(n)?.[1] ?? [])
      const expected = plain(solids)
      if (JSON.stringify(expected) !== JSON.stringify({
        colliders: colliders.map((c) => `${c.sources.join(', ')}: ${c.why}`), kept,
      })) {
        expect({ i, solids, colliders, kept }).toEqual({ i, solids, ...expected })
      }
      seen.kept += kept.length
      for (const { why } of colliders) {
        if (why === WHY.mergedFloor) seen.merged++
        else if (why === WHY.floor) seen.floors++
        else if (why === WHY.ball || why === WHY.cylinder) seen.rounds++
        else seen.capped++
      }
    }
    for (const [what, count] of Object.entries(seen)) {
      expect([what, count > 300]).toEqual([what, true])
    }
  })
})

describe('partition() on large scenes', () => {
  // On the development PC these take about 10 and 20 ms, and 300 solids 1 ms. A version that takes
  // every pair through the exact tests, or looks up every cell of a floor in every part, needs
  // 250 ms or more
  const n = 1500
  const floor = ([x0, z0, x1, z1]: Area, height: number, i: number): BoxSolid => ({
    id: `s${i}`, halfExtents: [(x1 - x0) / 2, 0.5, (z1 - z0) / 2], rotation: yaw(0),
    translation: [(x0 + x1) / 2, height - 0.5, (z0 + z1) / 2],
  })
  const tiles = () => {
    const next = lcg(3)
    return Array.from({ length: n }, (_, i) => {
      const x = 10 * (i % 40), z = 10 * Math.floor(i / 40)
      return floor([x, z, x + 10, z + 10], Math.floor(next() * 20) / 2, i)
    })
  }
  const pieces = () => {
    const next = lcg(4)
    return cut(next, 400, n, () => 0.3 + 0.4 * next()).map((area, i) => floor(area, 0, i))
  }

  it.each([
    ['tiles at different heights', tiles, (count: number) => count > n / 2],
    ['a floor of unequal pieces', pieces, (count: number) => count === 1],
  ] as const)('takes well under 100 ms for 1,500 solids: %s', (_, make, colliders) => {
    // The processor's time: on a busy computer a clock would measure the other programs too
    const solids = make(), runs = 10, before = process.cpuUsage()
    for (let i = 0; i < runs; i++) expect(colliders(partition({ solids }).colliders.length)).toBe(true)
    const { user, system } = process.cpuUsage(before) // µs
    expect((user + system) / 1000 / runs).toBeLessThan(100)
  })
})
