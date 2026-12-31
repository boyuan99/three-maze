// The light of the ready-made designs as a mouse sees it (tools/gallery/light.ts). Worlds that a design compares
// are equally light to it, their materials and the view ahead over a whole run, on either of two displays that
// differ widely: so what an experiment finds between them is no matter of brightness. And the landmarks a
// design relies on stand out from what lies behind them, also where a person would tell them by their colour.
import { afterEach, describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import type { CompiledExperiment } from '../../../../src/compiler/ir.ts'
import { lightOf } from '../../../../src/designer/generators/color.ts'
import type { Rgb } from '../../../../src/designer/generators/color.ts'
import { averageColor, patternFile, patternPeriod } from '../../../../src/designer/generators/index.ts'
import type { PatternSpec } from '../../../../src/designer/generators/index.ts'
import { cueSkyExr } from '../../../../src/designer/skies/index.ts'
import { EXPERIMENT_FORMAT } from '../../../../src/experiment/types.ts'
import type { ExperimentFile, Id, World } from '../../../../src/experiment/types.ts'
import { loadDesign, RAPIER_VERSION } from '../../../../tools/gallery/check.ts'
import { apart, COARSE, eyeIn, lightOfMaterial, meanLight, toMouse } from '../../../../tools/gallery/light.ts'
import type { Eye, Standpoint } from '../../../../tools/gallery/light.ts'

// Vitest takes a worker that computes for a minute without a turn for one that hangs, also where every test has passed
afterEach(() => new Promise(resolve => setImmediate(resolve)))

/** The compiled worlds of an experiment. */
function worldsOf(file: ExperimentFile): Record<Id, CompiledExperiment> {
  const { worlds } = compileExperiment(file, { rapierVersion: RAPIER_VERSION })
  return Object.fromEntries(Object.entries(worlds).map(([id, { ir }]) => [id, ir!]))
}

async function open(id: string) {
  const { file, images } = (await loadDesign(id)).build()
  return { file, images, worlds: worldsOf(file) }
}

describe('the eye that looks at a design', () => {
  const PATTERN: PatternSpec =
    { kind: 'dots', period: 10, diameter: 2, coverage: 0.3, colors: ['#e0c8a0', '#204060'] }
  const { path, bytes } = patternFile(PATTERN)
  /** A white sky with a black card in it, turned by a quarter to the left. */
  const sky = cueSkyExr({
    zenith: '#ffffff', horizon: '#ffffff', ground: '#ffffff', nadir: '#ffffff',
    cues: [{ shape: 'card', azimuth: 0, elevation: 0, width: 60, height: 60, color: '#000000' }],
  }, 512, 256)
  const world: World = {
    fall: 'none', environment: { skybox: { image: 'assets/sky.exr', yaw: 90 } },
    lights: [
      { type: 'ambient', intensity: Math.PI / 2 }, { type: 'directional', intensity: Math.PI / 2, position: [0, 10, 0] },
    ],
    textures: { dots: { image: path, period: patternPeriod(PATTERN)! } },
    materials: {
      dots: { texture: 'dots' }, tinted: { texture: 'dots', color: '#808080' },
      grey: { color: '#bcbcbc', shading: 'lambert' }, white: { color: '#ffffff', shading: 'lambert' },
    },
    objects: [
      { type: 'box', id: 'floor', size: [400, 1, 400], position: [0, -0.5, 0], material: 'grey' },
      { type: 'group', id: 'things', children: [
        { type: 'box', id: 'wall', size: [100, 200, 1], position: [50, 0, -20], material: 'white' },
        { type: 'box', id: 'behind', size: [200, 200, 1], position: [0, 0, 60], material: 'dots' },
        { type: 'plane', id: 'sign', size: [10, 10], position: [-8, 5, -19], material: 'tinted' },
        { type: 'box', id: 'board', size: [1, 20, 20], position: [60, 30, 0], material: 'white' },
      ] },
    ],
    spawns: { start: { position: [0, 0, 0] } },
  }
  const ir = worldsOf({
    format: EXPERIMENT_FORMAT, version: '1.0', units: { length: 'cm' }, worlds: { world }, initialWorld: 'world',
  }).world!
  const images = { [path]: bytes, 'assets/sky.exr': sky }, eye = eyeIn(ir, images)
  /** The light of the point in the middle of the view, a little above the horizon. */
  const ahead = (heading: number) => eye.look({ x: 0, z: 0, heading }, [41, 41])[19 * 41 + 20]!
  const near = (light: Readonly<Rgb>, wanted: readonly number[], digits = 2) =>
    light.forEach((l, c) => expect(l).toBeCloseTo(wanted[c]!, digits))

  it('knows the mean light of a pattern', () => {
    near(lightOfMaterial(ir, images, 'dots'), lightOf(averageColor(PATTERN)))
    near(lightOfMaterial(ir, images, 'tinted'), lightOf(averageColor(PATTERN)).map(l => l * lightOf('#808080')[0]))
    // Half of the light of white, by its display value
    near(lightOfMaterial(ir, images, 'grey'), [0.5, 0.5, 0.5])
  })

  it('sees the light that falls on things, their patterns, and the sky behind them, turned as it is', () => {
    // The wall gets the light from all sides alone, the floor all of it
    near(eye.look({ x: 30, z: 0 }, [41, 41])[20 * 41 + 20]!, [0.5, 0.5, 0.5])
    near(eye.look({ x: 0, z: 0, heading: 180 }, [41, 41]).at(-1)!, [0.5, 0.5, 0.5])
    // A view full of dots has their mean light
    const dots = eye.look({ x: 0, z: 40, heading: 180 }, [160, 100]).slice(0, 160 * 50)
    near(meanLight(dots), lightOf(averageColor(PATTERN)), 1)
    // Ahead the wall begins in the middle; the card of the sky is on the left now
    near(ahead(90), [0, 0, 0])
    near(ahead(-90), [1, 1, 1])
  })

  it('tells by how much a thing stands out from what is behind it', () => {
    // A white board in the shade before a white sky, 19 degrees wide and 18 high: one half against one, but for
    // the points on its edges, which show some of either
    const { contrast, points } = eye.contrast('board', { x: 0, z: 0, heading: -90 })
    expect(contrast).toBeGreaterThan(0.3)
    expect(contrast).toBeLessThan(1 / 3 + 1e-6)
    expect(points).toBeGreaterThan(300)
    expect(points).toBeLessThan(500)
    // With the wall beside it, which is in its group; and there is nothing of it to see behind the animal
    expect(eye.contrast('things', { x: 0, z: 0, heading: -90 }).points).toBeGreaterThan(2 * points)
    expect(eye.contrast('board', { x: 0, z: 0, heading: 90 }).points).toBe(0)
  })

  it('goes by green and blue, and refuses a world it cannot work out', () => {
    const [warm, cool] = ['#d08a70', '#5a8a70'].map(lightOf) as [Rgb, Rgb]
    expect(apart(cool, warm)).toBeLessThan(0.06)
    expect(toMouse([1, 1, 1], 'whiteLeds')).toBeCloseTo(1, 6)
    expect(toMouse([1, 1, 1], 'evenWhite')).toBeCloseTo(1, 6)
    const fog = { type: 'linear' as const, color: '#000000', near: 1, far: 9 }
    const foggy = { ...ir, world: { ...ir.world, environment: { ...ir.world.environment, fog } } }
    expect(() => eyeIn(foggy, images)).toThrow(/does not know/)
  })
})

interface Compared {
  id: string
  worlds: [Id, Id]
  /** Materials that stand for each other, taken together; each world has all of them, or some. */
  materials: Id[][]
  /** The way of the animal, straight ahead on x = 0. */
  from: number
  to: number
}

const COMPARED: Compared[] = [
  {
    id: 'context-a-b-a', worlds: ['contextA', 'contextB'], from: 84, to: -75,
    materials: [['first', 'second', 'third', 'fourth'], ['floor'], ['startWall']],
  },
  {
    id: 'familiar-novel', worlds: ['park', 'desert'], from: 94, to: -84,
    materials: [['path'], ['stone'], ['accent'], ['ground']],
  },
  { id: 'context-random', worlds: ['dots', 'bars'], from: 94, to: -88, materials: [['walls'], ['floor'], ['ends']] },
  // The way to the fork
  { id: 'rule-reversal', worlds: ['reeds', 'waves'], from: 89, to: 0, materials: [['reeds', 'waves'], ['floor']] },
]

describe.each(COMPARED)('$id', ({ id, worlds: pair, materials, from, to }) => {
  it('is equally light to a mouse in either world, whatever the display', async () => {
    const { images, worlds } = await open(id), [a, b] = [worlds[pair[0]]!, worlds[pair[1]]!]
    for (const group of materials) {
      const [p, q] = [a, b].map(ir => meanLight(group.filter(name => ir.world.materials[name])
        .map(name => lightOfMaterial(ir, images, name)))) as [Rgb, Rgb]
      expect(apart(p, q), group.join()).toBeLessThan(0.03)
    }
    // Bars and towers pass close by, so one view may be lighter than the other's; what counts is the run. The
    // places are a little irregular: evenly spaced ones might fall into step with the bars
    const places = Array.from({ length: 48 }, (_, i) => (i + ((0.618 * i) % 1)) / 48)
    const [there, here] = [a, b].map((ir) => {
      const eye = eyeIn(ir, images)
      return places.map(way => meanLight(eye.look({ x: 0, z: from + (to - from) * way }, COARSE)))
    }) as [Rgb[], Rgb[]]
    expect(apart(meanLight(there), meanLight(here)), 'the whole run').toBeLessThan(0.03)
    for (let quarter = 0; quarter < 4; quarter++) {
      const part = (run: Rgb[]) => meanLight(run.slice(12 * quarter, 12 * (quarter + 1)))
      expect(apart(part(there), part(here)), `quarter ${quarter + 1} of the run`).toBeLessThan(0.05)
    }
    // To the sides and behind, where the screens of a rig may reach, photographed skies agree less well
    for (const heading of [-90, -45, 45, 90, 180]) {
      const [p, q] = [a, b].map((ir) => {
        const eye = eyeIn(ir, images)
        return meanLight(places.filter((_, i) => i % 3 === 0)
          .map(way => meanLight(eye.look({ x: 0, z: from + (to - from) * way, heading }, COARSE))))
      }) as [Rgb, Rgb]
      expect(apart(p, q), `turned by ${heading} degrees`).toBeLessThan(0.15)
    }
  })
})

describe('where only the horizon may tell one way from the other, nothing else does', () => {
  type Place = Required<Pick<Standpoint, 'x' | 'z' | 'heading'>>
  /** So far from the middle in a direction, looking into it, or turned by so many degrees to the left. */
  const out = (far: number, direction: number, turned = 0): Place => {
    const angle = (direction * Math.PI) / 180
    return { x: -far * Math.sin(angle), z: -far * Math.cos(angle), heading: direction + turned }
  }
  /** Without its sky a world looks the same to a mouse from all these places. */
  async function expectAlike(id: string, world: Id, places: readonly Place[]) {
    const { images, worlds } = await open(id), ir = worlds[world]!, { environment } = ir.world
    const eye = eyeIn({ ...ir, world: { ...ir.world, environment: { ...environment, skybox: null } } }, images)
    const [first, ...others] = places
      .map(place => eye.look(place, [70, 44]).map(light => toMouse(light, 'whiteLeds')))
    for (const [i, view] of others.entries()) {
      const most = Math.max(...view.map((light, k) => Math.abs(light - first![k]!) / (light + first![k]!)))
      expect(most, `${id}, place ${i + 2} against the first`).toBeLessThan(0.05)
    }
  }

  it('in the plus maze: at both starts, and in the middle before each arm', async () => {
    await expectAlike('plus-maze', 'maze', [out(48, 180, 180), out(48, 0, 180)])
    await expectAlike('plus-maze', 'maze', [0, 90, 180, -90].map(heading => out(0, heading)))
  })

  it('in the radial maze: in the hub before each of the eight arms', async () => {
    await expectAlike('radial-eight-arm', 'allOpen', [0, 45, 90, 135, 180, -135, -90, -45].map(way => out(8, way)))
  })

  it('in the arena: at the four starts, and at the goal as in the other quarters', async () => {
    await expectAlike('hidden-goal-arena', 'arena', [180, 90, 0, -90].map(way => out(46, way, 180)))
    await expectAlike('hidden-goal-arena', 'arena', [-45, 45, 135, -135].map(way => out(30, way)))
  })
})

/** By how much a thing must stand out at least from what is behind it. */
const PLAIN = 0.25
/** Fewer points than these, a few square degrees, are no landmark yet. */
const SMALL = 30

/** Looks at a thing from a place, which must show enough of it, and well. */
function expectPlain(eye: Eye, thing: Id, place: Standpoint): void {
  const { contrast, points } = eye.contrast(thing, place), where = `${thing} from ${place.x}, ${place.z}`
  expect(points, where).toBeGreaterThan(SMALL)
  expect(contrast, where).toBeGreaterThan(PLAIN)
}

describe('the landmarks stand out for a mouse', () => {
  it('beside the linear track, on the way there and on the way back', async () => {
    const { images, worlds: { track } } = await open('linear-track'), eye = eyeIn(track!, images)
    const landmarks = { stripedTower: 52, ballOnPole: 28, columns: -21, cairn: -52, gate: -75 }
    for (const [id, z] of Object.entries(landmarks)) {
      for (const before of [55, 40, 25]) {
        if (z + before < 95) expectPlain(eye, id, { x: 0, z: z + before })
        if (z - before > -95) expectPlain(eye, id, { x: 0, z: z - before, heading: 180 })
      }
    }
  })

  it('beside the familiar path and the new one', async () => {
    const { file, images, worlds } = await open('familiar-novel')
    for (const [name, { objects }] of Object.entries(file.worlds)) {
      const eye = eyeIn(worlds[name]!, images), landmarks = objects.find(o => o.id === 'landmarks')!
      expect(landmarks.type === 'group' && landmarks.children).toHaveLength(6)
      for (const { id } of landmarks.type === 'group' ? landmarks.children : []) {
        const own = worlds[name]!.world.primitives.filter(p => p.id === id || p.groups.includes(id))
        const nearest = Math.max(...own.map(p => p.position[2]))
        expectPlain(eye, id, { x: 0, z: Math.min(94, nearest + 30) })
      }
    }
  })

  it('in the field whose ball has moved, seen from all sides, also at its new place', async () => {
    const { images, worlds } = await open('object-moved')
    for (const [name, ball] of [['before', [21, -20]], ['after', [-21, -20]]] as const) {
      const eye = eyeIn(worlds[name]!, images)
      for (const [thing, [x, z]] of [['ballOnFoot', ball], ['steppedTower', [0, 0]]] as const) {
        for (const [px, pz] of [[0, 38], [38, 0], [-38, 0], [0, -38]] as const) {
          expectPlain(eye, thing, { x: px, z: pz, heading: (Math.atan2(px - x, pz - z) * 180) / Math.PI })
        }
      }
    }
  })

  it('round the S-shaped track, from the lanes on both sides of them, on the way out and on the way back', async () => {
    const { images, worlds: { track } } = await open('s-track'), eye = eyeIn(track!, images), lane = 44.56
    // Out: along the first lane to the east, the middle one to the west and the last one to the east
    for (const x of [-15, 0]) expectPlain(eye, 'stripedColumn', { x, z: lane, heading: -90 })
    for (const x of [30, 15]) expectPlain(eye, 'threeColumns', { x, z: 0, heading: 90 })
    for (const x of [15, 0]) expectPlain(eye, 'ballOnPole', { x, z: 0, heading: 90 })
    for (const x of [-30, -15]) expectPlain(eye, 'gate', { x, z: -lane, heading: -90 })
    // Back, the other way in each of them
    for (const x of [15, 0]) expectPlain(eye, 'ballOnPole', { x, z: -lane, heading: 90 })
    for (const x of [-30, -15]) expectPlain(eye, 'gate', { x, z: 0, heading: -90 })
    for (const x of [-15, 0]) expectPlain(eye, 'stripedColumn', { x, z: 0, heading: -90 })
    for (const x of [30, 15]) expectPlain(eye, 'threeColumns', { x, z: lane, heading: 90 })
  })

  it('in the winding track: a slab shows from more than a bend away', async () => {
    const { images, worlds: { canyon } } = await open('s-winding')
    // 25 cm before the first one, where the canyon runs straight, and a little nearer
    for (const [x, z] of [[9, -19], [11, -21.5]] as const) {
      expectPlain(eyeIn(canyon!, images), 'lapSlab1', { x, z, heading: -45 })
    }
  })

  it('in the S and its mirror image: 35 cm before the first bend one can tell which of them it is', async () => {
    const { images, worlds: { original, mirrored } } = await open('s-mirrored')
    const [one, other] = [original, mirrored].map(ir => eyeIn(ir!, images).look({ x: -5, z: 0, heading: -90 }))
    const differ = one!.filter((light, i) => {
      const [a, b] = [light, other![i]!].map(l => toMouse(l, 'whiteLeds')) as [number, number]
      return Math.abs(a - b) / (a + b) > PLAIN
    })
    expect(differ.length).toBeGreaterThan(SMALL)
  })

  it('in the garden: the closed gate shows from the first junction, before the animal has to choose', async () => {
    const { images, worlds } = await open('detour')
    for (const name of ['closed', 'closedMirrored']) {
      expectPlain(eyeIn(worlds[name]!, images), 'gateLeaf', { x: 0, z: 45 })
    }
  })
})
