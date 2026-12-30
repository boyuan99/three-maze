// Corridors with bends (src/designer/generators/bends.ts), measured on the compiled walls with the rays and
// overlaps of ./plan.ts: the way and the places on it, the free width everywhere, corners that nothing shows
// through, how far a bend is off its circle, patterns that run on from piece to piece, and the zones and the
// floor that go with them.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import {
  beside, boundsOf, corridorAlong, isInner, pieces, placeOn, seenFrom, stagesOf, wayLength, zoneAlong,
} from '../../../../src/designer/generators/bends.ts'
import type { Bend, CorridorOptions, Leg, Side, Way } from '../../../../src/designer/generators/bends.ts'
import { experimentOf, renderPattern } from '../../../../src/designer/generators/index.ts'
import type { PatternSpec } from '../../../../src/designer/generators/index.ts'
import { BARS, LEVEL_STRIPES, PLAIN_WALL } from '../../../../src/designer/generators/looks.ts'
import {
  createPalette, floorUnder, mazeScene, spawnAt, stretch, zoneOver,
} from '../../../../src/designer/generators/scene.ts'
import { buildScene } from '../../../../src/render/sceneContent.ts'
import {
  cast, clearance, flickeringFaces, footprints, gaps, obstacles, overlappingWalls, supported, widthAt, within,
} from './plan.ts'
import type { Point } from './plan.ts'

const SIZE = { width: 10, height: 10, thickness: 1 }

/** A corridor on its floor, compiled; closed at its ends unless they are bends. */
function build(way: Way, { look = PLAIN_WALL, ...given }: Partial<CorridorOptions> & { look?: PatternSpec } = {}) {
  const palette = createPalette(), material = palette.material('walls', look), size = { ...SIZE, ...given }
  const isStraight = (leg: Leg) => 'straight' in leg, end = (id: string) => stretch(id, material)
  const corridor = corridorAlong(way, {
    dress: () => ({ material, look }),
    ...(isStraight(way.legs[0]!) ? { start: end('startWall') } : {}),
    ...(isStraight(way.legs.at(-1)!) ? { end: end('endWall') } : {}), ...size,
  })
  const floor = floorUnder('floor', boundsOf(way, size.width, size.thickness), PLAIN_WALL, material)
  const scene = mazeScene(palette, '#000000', spawnAt(...placeOn(way, 1).at), {
    objects: [floor, corridor.left, corridor.right, ...corridor.ends], zones: {}, task: null, dimensions: [], notes: [],
  })
  const { ir, diagnostics } = compileExperiment(experimentOf(scene, {}), { rapierVersion: '0.14.0' })
  expect(diagnostics).toEqual([])
  return { corridor, scene, ir: ir!, plan: footprints(ir!) }
}

const way = (...legs: Leg[]): Way => ({ start: [-3, 40], heading: -90, legs })
const bend = (turn: number, radius: number): Bend => ({ turn, radius })
const S = way({ straight: 60 }, bend(180, 15), { straight: 60 }, bend(-180, 15), { straight: 60 })

/** Straight walls into bends and out of them, bends one after the other to either side and to the same, tight ones. */
const WAYS: Record<string, Way> = {
  'the letter S': S,
  'a slalom without a straight stretch': way(
    { straight: 20 }, bend(60, 15), bend(-120, 15), bend(120, 15), bend(-60, 15), { straight: 20 }),
  'hairpins round the ends of walls': way(
    { straight: 25 }, bend(-180, 6), { straight: 25 }, bend(180, 6), { straight: 25 }),
  'bends to one side, ever wider': way({ straight: 15 }, bend(90, 9), bend(90, 20), bend(45, 40), { straight: 0 }, { straight: 9 }),
  'odd angles from an odd heading': {
    start: [3.3, -7.7], heading: 23, legs: [{ straight: 20 }, bend(-37, 22), { straight: 13 }, bend(71, 9.3), { straight: 25 }],
  },
  'nothing but bends': way(bend(180, 8), bend(-180, 12.5)),
}
/** Places on the way, more of them than there are pieces. */
const along = (of: Way, count: number, off = 0.6) =>
  Array.from({ length: count }, (_, i) => off + ((wayLength(of) - 2 * off) * (i + 0.37)) / count)

describe('a way', () => {
  it('is as long as its legs, and goes round its bends', () => {
    expect(wayLength(S)).toBeCloseTo(180 + 30 * Math.PI, 9)
    expect(placeOn(S, 0)).toEqual({ at: [-3, 40], heading: -90 })
    // The first bend goes round to the left: north of the first lane, back to the west, and east again
    for (const [cm, at, heading] of [
      [60, [57, 40], -90], [60 + 7.5 * Math.PI, [72, 25], 0], [60 + 15 * Math.PI, [57, 10], 90],
      [120 + 15 * Math.PI, [-3, 10], 90], [120 + 22.5 * Math.PI, [-18, -5], 0], [180 + 30 * Math.PI, [57, -20], -90],
    ] as Array<[number, Point, number]>) {
      const place = placeOn(S, cm)
      expect(place.heading, `at ${cm}`).toBeCloseTo(heading, 9)
      expect(Math.hypot(place.at[0] - at[0], place.at[1] - at[1]), `at ${cm}`).toBeLessThan(1e-9)
    }
    expect(stagesOf(S).map(stage => Number(stage.from.toFixed(3)))).toEqual([0, 60, 107.124, 167.124, 214.248])
  })

  it('goes on evenly, in the direction of its heading, and straight on beyond its ends', () => {
    for (const [name, of] of Object.entries(WAYS)) {
      for (const cm of [-5, ...along(of, 60), wayLength(of) + 3]) {
        const here = placeOn(of, cm), next = seenFrom(here, placeOn(of, cm + 0.01).at)
        expect(next.ahead, `${name}, ${cm}`).toBeCloseTo(0.01, 5)
        expect(Math.abs(next.aside), `${name}, ${cm}`).toBeLessThan(2e-5)
        const { ahead, aside } = seenFrom(here, beside(here, 3, -7))
        expect([ahead, aside].map(v => Number(v.toFixed(9)))).toEqual([3, -7])
      }
    }
  })
})

describe('the walls along a way', () => {
  const shapes = [SIZE, { width: 7.5, height: 4, thickness: 0.4 }, { width: 11, height: 38, thickness: 0.45 }]
  const cases = Object.keys(WAYS).flatMap(name => shapes.map(shape => [name, shape] as const))

  it.each(cases)('leave %s as wide as asked for, and at most 3 %% wider: %j', (name, shape) => {
    const of = WAYS[name]!, plan = obstacles(build(of, shape).plan)
    for (const cm of along(of, 180)) {
      const { at, heading } = placeOn(of, cm), free = widthAt(plan, at, heading)
      expect(free, `${name}, ${cm.toFixed(1)} cm`).toBeGreaterThan(shape.width - 2e-4)
      expect(free, `${name}, ${cm.toFixed(1)} cm`).toBeLessThan(1.03 * shape.width)
    }
  })

  it.each(cases)('close every corner of %s, and stand on the floor and not in each other: %j', (name, shape) => {
    const of = WAYS[name]!, { plan } = build(of, shape)
    expect(overlappingWalls(plan), 'overlapping').toEqual([])
    expect(flickeringFaces(plan), 'faces in one plane').toEqual([])
    expect(obstacles(plan).filter(f => supported(plan, f) < 1 - 1e-6).map(f => f.id), 'beside the floor').toEqual([])
    // An end that is a bend is open: there one sees out
    if ('turn' in of.legs[0]!) return
    // The walls alone, without the posts behind their corners, from the middle and from close to either side
    const walls = plan.filter(f => !/Post\d+$/.test(f.id))
    for (const cm of along(of, 9, 3)) {
      const place = placeOn(of, cm)
      for (const aside of [0, 0.42, -0.42]) expect(gaps(walls, beside(place, 0, aside * shape.width)), `from ${cm}`).toEqual([])
    }
  })

  it.each([[1, 15], [3, 15], [5, 15], [5, 10], [1, 2]])('%d cm thick do not gape from above in a bend of %d cm', (thickness, radius) => {
    const width = Math.min(10, 2 * (radius - thickness)), one = way(bend(180, radius)), { plan } = build(one, { width, thickness })
    // On half circles behind the face of the outer wall, from the front of it to its back: a point in a solid, or not
    const solid = obstacles(plan), open: boolean[] = []
    for (let i = 1; i < 400; i++) {
      const place = placeOn(one, (radius * Math.PI * i) / 400)
      for (const deep of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
        open.push(cast(solid, beside(place, 0, width / 2 + deep * thickness), [1, 0])?.distance !== 0)
      }
    }
    expect(open.filter(Boolean).length / open.length).toBeLessThan(0.01)
    expect(flickeringFaces(plan), 'faces in one plane').toEqual([])
  })

  it('are off their circle by half a millimetre, or by a whole one where the pieces would be too short', () => {
    // The least number of pieces that comes so near: 180 degrees by twice the angle between the middle and a corner
    for (const [radius, off] of [[9, 0.1], [15, 0.065], [25, 0.05], [60, 0.05]] as const) {
      const one = way(bend(180, radius)), solid = obstacles(build(one).plan)
      const most = { left: 0, right: 0 }
      for (let i = 1; i < 720; i++) {
        const { at, heading } = placeOn(one, (radius * Math.PI * i) / 720)
        for (const [side, to] of [['left', 90], ['right', -90]] as const) {
          const beyond = clearance(solid, at, heading + to) - 5
          expect(beyond, `radius ${radius}, ${side}, ${i / 4} degrees`).toBeGreaterThan(-2e-4)
          most[side] = Math.max(most[side], beyond)
        }
      }
      expect(most.right, `radius ${radius}, outside`).toBeLessThan(0.0502)
      expect(most.left, `radius ${radius}, inside`).toBeLessThan(off)
    }
    // 24 corners of 7.5 degrees, and as many pieces as are twice as long as thick behind their face
    expect(pieces(bend(180, 15), 'right', SIZE)).toEqual({ count: 24, length: 40 * Math.tan(Math.PI / 48), fits: true })
    expect(pieces(bend(180, 15), 'left', SIZE)).toEqual({ count: 14, length: 20 * Math.sin(Math.PI / 28), fits: true })
    // However tight the bend, no corner is sharper than 22.5 degrees
    expect(pieces(bend(180, 8), 'left', SIZE).count).toBe(8)
    expect(pieces(bend(-45, 8.2), 'right', SIZE).count).toBe(2)
    // The end of a wall that one walks round is round, whatever it wears
    expect(pieces(bend(180, 6), 'left', SIZE, BARS)).toEqual({ count: 0, length: Math.PI, fits: true })
    expect(build(way({ straight: 20 }, bend(180, 6), { straight: 20 })).corridor.left.children[1])
      .toMatchObject({ type: 'cylinder', id: 'bend1Left' })
  })

  it('have their names, their own looks for every leg and side, and are open where nothing closes them', () => {
    const { left, right, ends } = corridorAlong(S, { ...SIZE, dress: (leg, side) => ({ material: `${side}${leg}` }) })
    expect([left.id, right.id, ends]).toEqual(['left', 'right', []])
    expect(left.children.map(node => node.id)).toEqual(['straight1Left', 'bend1Left', 'straight2Left', 'bend2Left', 'straight3Left'])
    right.children.forEach((node, i) => {
      const nodes = node.type === 'group' ? node.children : [node]
      expect(new Set(nodes.map(it => 'material' in it && it.material))).toEqual(new Set([`right${i}`]))
    })
    const seen = gaps(build(way({ straight: 30 }), { start: undefined, end: undefined }).plan, [12, 40])
    expect(Math.min(...seen.map(a => Math.abs(Math.abs(a) - 90)))).toBeLessThan(1)
    const named = corridorAlong(S, {
      ...SIZE, dress: () => ({ material: 'walls' }), ids: { left: 'a', right: 'b' }, nameOf: leg => `part${leg}`,
    })
    expect([named.left.id, named.right.children[1]!.id]).toEqual(['a', 'part1Right'])
  })

  it('refuse what cannot be built', () => {
    const dress = () => ({ material: 'walls' })
    expect(() => corridorAlong(way({ straight: 20 }, bend(90, 5.9)), { ...SIZE, dress })).toThrow(/no room/)
    expect(() => corridorAlong(way({ straight: 20 }, bend(90, 15)), { ...SIZE, dress, end: stretch('end', 'walls') }))
      .toThrow(/must be straight/)
  })
})

describe('a pattern in a bend', () => {
  /** The colour on a wall of the bend, at a height and after a share of the turn. */
  function wallColour(look: PatternSpec, side: Side, { turn, radius }: Bend) {
    const one = way(bend(turn, radius)), { scene, ir } = build(one, { look })
    const { scene: graph } = buildScene(ir, new Map(), null), ray = new THREE.Raycaster()
    graph.updateMatrixWorld(true)
    const image = renderPattern(Object.values(scene.patterns)[0]!), { width, height, palette, pixels } = image
    const share = (value: number) => value - Math.floor(value)
    return (of: number, y: number): string => {
      const { at: [x, z], heading } = placeOn(one, wayLength(one) * of), a = ((heading + (side === 'left' ? 90 : -90)) * Math.PI) / 180
      ray.set(new THREE.Vector3(x, y, z), new THREE.Vector3(-Math.sin(a), 0, -Math.cos(a)))
      const { uv } = ray.intersectObjects(graph.children, false)[0]!
      const row = Math.min(height - 1, Math.floor((1 - share(uv!.y)) * height))
      return palette[pixels[row * width + Math.min(width - 1, Math.floor(share(uv!.x) * width))]!]!.join()
    }
  }
  /** Lengths of one colour after another along the wall, cm, without those cut at its ends. */
  function runs(colour: (of: number) => string, length: number): number[] {
    const steps = 6000, found: number[] = []
    let from = 0
    for (let i = 1; i < steps; i++) {
      if (colour((i + 0.5) / steps) === colour((i - 0.5) / steps)) continue
      found.push(((i - from) * length) / steps)
      from = i
    }
    return found.slice(1)
  }

  it.each<[string, PatternSpec, number]>([['bars', BARS, 3], ['a checkerboard', { kind: 'checker', period: 4 }, 3.1]])(
    'of %s goes on at every corner, on both walls', (_, look, y) => {
      for (const [turn, radius] of [[180, 15], [-180, 15], [120, 26]] as const) {
        const it = bend(turn, radius)
        for (const side of ['left', 'right'] as const) {
          expect(pieces(it, side, SIZE, look).fits).toBe(true)
          const colour = wallColour(look, side, it), face = radius + (isInner(it, side) ? -5 : 5)
          const stripes = runs(of => colour(of, y), (Math.abs(turn) * Math.PI * face) / 180)
          expect(stripes.length).toBeGreaterThan(10)
          // Two centimetres each. Only the outer wall begins with half a piece, and there with two half stripes
          const odd = stripes.filter(cm => Math.abs(cm - 2) > 0.15), halves = isInner(it, side) ? 0 : 2
          expect(odd.length, `${turn} degrees round ${radius} cm, ${side}: ${odd.join()}`).toBeLessThanOrEqual(halves)
          for (const cm of odd) expect(cm).toBeCloseTo(1, 1)
        }
      }
    })

  it('of level stripes keeps its rows over all corners, to a tenth of a millimetre', () => {
    // Dark from 1.2 to 2.8 cm, and again every 4 cm; the edges are soft over a fifth of a millimetre
    for (const side of ['left', 'right'] as const) {
      const colour = wallColour(LEVEL_STRIPES, side, bend(180, 15))
      for (const [y, dark] of [[1.185, false], [1.215, true], [2.785, true], [2.815, false], [5.215, true], [6.815, false]] as const) {
        const seen = new Set(Array.from({ length: 1500 }, (_, i) => colour((i + 0.5) / 1500, y)))
        expect([...seen], `${side}, ${y} cm`).toEqual([dark ? '0,0,0' : '255,255,255'])
      }
    }
  })

  it('that no piece can hold is told of', () => {
    const around = bend(180, 15)
    for (const look of [{ ...BARS, period: 9 }, { kind: 'dots', period: 20, diameter: 2.5 }] satisfies PatternSpec[]) {
      expect(pieces(around, 'right', SIZE, look)).toEqual({ ...pieces(around, 'right', SIZE), fits: false })
    }
    expect(pieces(around, 'right', SIZE, { ...BARS, orientation: 0, period: 9 }).fits).toBe(true)
  })
})

describe('what goes with a corridor', () => {
  it('is a zone over a stretch: in a straight one exactly, in a bend all of it and no more than needed', () => {
    // The first lane goes to the east from x = -3, the second one back to the west from x = 57
    const lane = (x0: number, x1: number, z: number) => zoneOver({ x0, x1, z0: z - 5, z1: z + 5 }, 10)
    const turned = zoneAlong(S, 10, 25, 10, 10), { position, size } = lane(7, 22, 40)
    expect(turned).toEqual({ position, size: [size[2], size[1], size[0]], yaw: -90 })
    const north = { ...S, heading: 0 }
    expect(zoneAlong(north, 0, 12, 10, 10)).toEqual(zoneOver({ x0: -8, x1: 2, z0: 28, z1: 40 }, 10))
    expect(zoneAlong(north, wayLength(north) - 12, wayLength(north), 10, 10).yaw).toBeUndefined()

    for (const [from, to] of [[62, 90], [50, 75], [100, 130], [160, 220]] as const) {
      const zone = zoneAlong(S, from, to, 10, 8), sides = [Infinity, Infinity, Infinity, Infinity]
      const { position: [x, y, z], size: [w, h, d], yaw = 0 } = zone
      expect([y - h / 2, h]).toEqual([0, 8])
      for (let i = 0; i <= 400; i++) {
        for (const aside of [-5, 0, 5]) {
          const point = beside(placeOn(S, from + ((to - from) * i) / 400), 0, aside)
          expect(within({ ...zone, size: [w + 0.01, h, d + 0.01] }, point), `${from} to ${to}, ${point}`).toBe(true)
          const { ahead, aside: right } = seenFrom({ at: [x, z], heading: yaw }, point);
          [w / 2 - right, w / 2 + right, d / 2 - ahead, d / 2 + ahead].forEach((off, k) => { sides[k] = Math.min(sides[k]!, off) })
        }
      }
      for (const off of sides) expect(Math.abs(off), `${from} to ${to}`).toBeLessThan(0.01)
    }
  })

  it('is the rectangle its floor has to reach', () => {
    for (const [name, of] of Object.entries(WAYS)) {
      const { x0, x1, z0, z1 } = boundsOf(of, 10, 1), points = obstacles(build(of).plan).flatMap(f => f.corners)
      const xs = points.map(p => p[0]), zs = points.map(p => p[1])
      const spare = [Math.min(...xs) - x0, x1 - Math.max(...xs), Math.min(...zs) - z0, z1 - Math.max(...zs)]
      for (const cm of spare) {
        expect(cm, name).toBeGreaterThan(0.04)
        expect(cm, name).toBeLessThan(name === 'nothing but bends' ? 1.2 : 0.15)
      }
    }
  })
})
