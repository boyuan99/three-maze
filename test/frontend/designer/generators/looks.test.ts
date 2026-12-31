// What the walls and floors of the generated mazes show (src/designer/generators): rays into the scene
// that the render host would draw (src/render/sceneContent.ts) are looked up in the pattern images, so
// this is the colour an agent sees at a place, whatever textures and coordinates it comes from. Both
// sides of a corridor look alike, floors run on from slab to slab, and no side is favoured.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { experimentOf, generatorById, renderPattern } from '../../../../src/designer/generators/index.ts'
import type { ParameterValues, Segment } from '../../../../src/designer/generators/index.ts'
import { BARS, FLOOR } from '../../../../src/designer/generators/looks.ts'
import { buildScene } from '../../../../src/render/sceneContent.ts'

type Vector = [number, number, number]

interface View {
  /** The display colour of the first surface a ray meets, and the object it is on; '' if there is none. */
  see(from: Vector, direction: Vector): { color: string, id: string }
}

function view(id: string, values: ParameterValues = {}): View {
  const scene = generatorById(id).build(values)
  const { ir } = compileExperiment(experimentOf(scene, {}), { rapierVersion: '0.14.0' })
  const { primitives, materials } = ir!.world
  const { scene: graph } = buildScene(ir!, new Map(), null)
  graph.updateMatrixWorld(true)
  const images = new Map(Object.entries(scene.textures).map(([texture, { image }]) =>
    [texture, renderPattern(scene.patterns[image]!)]))
  const ray = new THREE.Raycaster()
  return {
    see(from, direction) {
      ray.set(new THREE.Vector3(...from), new THREE.Vector3(...direction).normalize())
      const hit = ray.intersectObjects(graph.children, false)[0]
      if (!hit) return { color: '', id: '' }
      const { id, material } = primitives.find(p => p.id === hit.object.name)!
      const { texture, color } = materials[material!]!
      if (texture === null) return { color, id }
      const { width, height, palette, pixels } = images.get(texture)!
      const share = (value: number) => value - Math.floor(value)
      const column = Math.min(width - 1, Math.floor(share(hit.uv!.x) * width))
      const row = Math.min(height - 1, Math.floor((1 - share(hit.uv!.y)) * height))
      return { color: palette[pixels[row * width + column]!]!.join(), id }
    },
  }
}

/** At how many of the places two ways of looking show another colour; a pixel at an edge may. */
const differences = (places: number[], a: (at: number) => string, b: (at: number) => string): number =>
  places.filter(at => a(at) !== b(at)).length

/** Places along a stretch, off any round number. */
const along = (from: number, to: number, count = 200) =>
  Array.from({ length: count }, (_, i) => from + ((to - from) * (i + 0.37)) / count)

describe('walls', () => {
  /** At how many of 200 places between two points of a corridor along z its two walls differ. */
  function unlike(v: View, x: number, from: number, to: number, y = 2.3): number {
    const wall = (side: number) => (z: number) => v.see([x, y, z], [side, 0, 0]).color
    return differences(along(from, to), wall(-1), wall(1))
  }

  it('on both sides of a corridor are alike at every place, if it is a whole number of periods long', () => {
    for (const y of [2.3, 7.1]) {
      expect(unlike(view('linearTrack'), 0, -99, 99, y)).toBeLessThan(4)
      expect(unlike(view('tMaze'), 0, 5.5, 104.5, y)).toBeLessThan(4)
      expect(unlike(view('figureEight'), 0, -39, 39, y)).toBeLessThan(4)
    }
    // The outer lanes of the serpentine lie between a wall and a divider, the inner ones between two dividers
    const lanes = view('serpentine')
    for (const lane of [-2, -1, 0, 1, 2]) {
      expect(unlike(lanes, 11 * lane, -19, 19), `lane ${lane}`).toBeLessThan(6)
    }
    // Half a period more, and the bars of the two walls stand against the gaps: that is what the note says
    expect(unlike(view('tMaze', { stemLength: 98 }), 0, 6, 100)).toBeGreaterThan(150)
    expect(generatorById('tMaze').build({ stemLength: 98 }).notes).toEqual([
      'The patterns on the two walls of the stem do not mirror each other: 98 cm is not a whole number of '
        + 'periods of 4 cm.',
    ])
    for (const id of ['linearTrack', 'tMaze', 'figureEight', 'serpentine']) {
      expect(generatorById(id).build().notes, id).toEqual([])
    }
  })

  it.each<[string, ParameterValues, number, string, boolean]>([
    ['serpentine', { width: 12, laneLength: 60 }, 26, 'the outer lanes', false],
    ['serpentine', { width: 12, laneLength: 60 }, 13, 'the inner lanes', true],
    ['serpentine', { width: 12, laneLength: 62 }, 26, 'the outer lanes', true],
    ['serpentine', { width: 12, laneLength: 62 }, 13, 'the inner lanes', false],
    ['figureEight', { leftLook: BARS, stemLength: 80 }, -40, 'the left way back', false],
    ['figureEight', { leftLook: BARS, stemLength: 82 }, -40, 'the left way back', true],
    ['figureEight', { rightLook: BARS, stemLength: 82 }, 0, 'the stem', false],
    ['figureEight', { rightLook: BARS, stemLength: 81 }, 40, 'the right way back', false],
  ])('of the %s %j at x = %d are alike unless a note names %s: %s', (id, values, x, what, alike) => {
    const { notes } = generatorById(id).build(values)
    expect(notes.some(note => note.includes(what))).toBe(!alike)
    const count = unlike(view(id, values), x, -17, 17)
    expect(alike ? count < 6 : count > 10, `${count} of 200 places differ`).toBe(true)
  })

  it('of the arms of a Y do too, at any angle, unless a note says otherwise', () => {
    for (const armAngle of [120, 90, 150]) {
      const values = { armAngle, leftLook: BARS, rightLook: BARS }
      const maze = view('yMaze', values), { notes } = generatorById('yMaze').build(values)
      for (const [side, name] of [[1, 'left'], [-1, 'right']] as const) {
        const a = (side * armAngle * Math.PI) / 360, s = Math.sin(a), c = Math.cos(a)
        /** The wall on the left (-1) or on the right hand (1), some way out in the arm. */
        const wall = (hand: number) => (far: number) =>
          maze.see([-s * far, 3, -c * far], [hand * c, 0, -hand * s]).color
        const count = differences(along(15, 55), wall(-1), wall(1))
        const noted = notes.some(note => note.includes(`the ${name} arm`))
        expect(noted ? count > 10 : count < 6, `${name}, ${armAngle} degrees: ${count} places`).toBe(true)
      }
      expect(notes.length).toBe(armAngle === 120 ? 0 : 1)
    }
  })

  it('of the arms can be told apart, and those of the goals are blue', () => {
    const maze = view('tMaze')
    expect(maze.see([0, 5, 0], [-1, 0, 0])).toMatchObject({ id: 'leftArmEnd' })
    expect(maze.see([0, 5, 0], [1, 0, 0])).toMatchObject({ id: 'rightArmEnd' })
    for (const x of [-1, 1]) {
      const [r, g, b] = maze.see([0, 5, 0], [x, 0, 0]).color.split(',').map(Number)
      expect(b! > 2 * r! && b! > 1.8 * g!).toBe(true)
    }
    const look = (side: number) => (x: number) => maze.see([side * x, 3, 0], [0, 0, -1]).color
    expect(differences(along(6, 44, 60), look(-1), look(1))).toBeGreaterThan(15)
  })

  it('of every segment of a track begin with their own look exactly where the segment does', () => {
    const segments = [20, 33, 12, 40].map((length, i): Segment =>
      ({ name: `s${i}`, length, look: { kind: 'plain', color: `#0000${i + 1}0` }, floor: i === 1 }))
    const track = view('linearTrack', { segments, rewards: 'none' })
    let near = 52.5
    for (const { name, length, look, floor } of segments) {
      const own = look.kind === 'plain' && look.color
      for (const z of [near - 0.01, near - length + 0.01]) {
        for (const x of [-1, 1]) expect(track.see([0, 5, z], [x, 0, 0]).color, name).toBe(own)
        expect(track.see([0, 5, z], [0, -1, 0]).color === own, `the floor of ${name}`).toBe(floor)
      }
      near -= length
    }
  })
})

describe('floors', () => {
  const below = (v: View, x: number, z: number) => v.see([x, 5, z], [0, -1, 0])

  it('are the same to the left and to the right of the axis, where the stem or the start is', () => {
    const cases: Array<[string, ParameterValues, number[], [number, number]]> = [
      ['linearTrack', {}, [0.3, 1.1, 3.3, 4.7], [-90, 90]],
      ['linearTrack', { width: 7, wallThickness: 0.5 }, [0.3, 1.1, 3.3], [-90, 90]],
      ['tMaze', {}, [0.3, 1.1, 4.7], [-4, 104]],
      ['tMaze', { width: 13, armLength: 33, wallThickness: 0.7 }, [0.3, 2.9, 6.1], [-6, 100]],
      ['yMaze', {}, [0.3, 1.1, 4.7], [4, 80]],
      ['plusMaze', { width: 9 }, [0.3, 2.2, 4.1], [-40, 40]],
      ['radialArm', {}, [0.3, 2.2, 4.1], [-50, 50]],
      ['openField', { size: 47 }, [0.3, 7.7, 22.9], [-20, 20]],
      ['figureEight', { width: 9 }, [0.3, 2.2, 4.1], [-40, 40]],
      ['room', { sizeX: 31 }, [0.3, 7.9, 15.1], [-29, 29]],
    ]
    for (const [id, values, xs, zs] of cases) {
      const v = view(id, values)
      for (const x of xs) {
        const count = differences(along(...zs, 80), z => below(v, x, z).color, z => below(v, -x, z).color)
        expect(count, `${id} at ${x}`).toBeLessThan(3)
      }
    }
  })

  it('go on with their pattern from one slab to the next', () => {
    const { period } = FLOOR
    const cases: Array<[string, ParameterValues, number[]]> = [
      ['tMaze', {}, along(1, 11)],
      ['tMaze', { width: 11, wallThickness: 0.6, stemLength: 63 }, along(1, 11)],
      ['plusMaze', {}, along(-11, 11)],
      ['plusMaze', { width: 14.5 }, along(-13, 13)],
    ]
    for (const [id, values, places] of cases) {
      const v = view(id, values)
      const slabs = new Set(places.flatMap(at => [below(v, 0.7, at).id, below(v, at, 0.7).id]))
      expect(slabs.size, `${id} has a seam here`).toBeGreaterThan(1)
      // One period on, the same again, also where the two places lie on different slabs
      const lengthwise = (on: number) => (z: number) => below(v, 0.7, z + on).color
      const across = (on: number) => (x: number) => below(v, x + on, 0.7).color
      expect(differences(places, lengthwise(0), lengthwise(period)), id).toBeLessThan(4)
      if (id === 'plusMaze') expect(differences(places, across(0), across(period)), id).toBeLessThan(4)
    }
  })

  it('are one slab where the segments of a track have no floor of their own', () => {
    const floors = (values: ParameterValues) => generatorById('linearTrack').build(values).objects
      .filter(o => o.type === 'box').map(o => o.id)
    expect(floors({})).toEqual(['floor'])
    const segments = [false, true, false, false].map((floor, i): Segment =>
      ({ name: `s${i}`, length: 20, look: { kind: 'checker', period: 4 }, floor }))
    expect(floors({ segments })).toEqual(['floor', 'floor2'])
  })
})
