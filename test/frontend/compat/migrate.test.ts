// The way from a v0 maze to an experiment file (src/compat/v0/migrate.ts, plan item TS-10), value by
// value. Where v0.3 has its own idea of a value (a size of 0, colour 0, no lights), the reference is
// the v0 loader itself (buildV0Scene), not a number written here. What the notes promise, and what
// happens to broken files, is in migrateNotes.test.ts; the shipped mazes are in equivalence.test.ts.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildV0Scene } from '../../../src/compat/v0/index.ts'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { degreesOf } from '../../../src/compat/v0/migrate.ts'
import { radians } from '../../../src/compiler/rotation.ts'
import type { BoxNode, LengthUnit, Light, SceneNode } from '../../../src/experiment/types.ts'
import { createPrimitiveGeometry } from '../../../src/render/sceneContent.ts'
import { nodeLoaders } from '../v0Reference/harness.ts'
import { compiled, migrated, random, said, withObject, worldOf } from './helpers.ts'

const CHESS = 'assets/Chess_Pattern.jpg'
const box = (width: number, height: number, depth: number) => ({ type: 'box', width, height, depth })
const ball = (radius: number) => ({ type: 'sphere', radius })
const can = (radius: number, height: number) => ({ type: 'cylinder', radiusTop: radius, radiusBottom: radius, height })

/** The only object of a maze made with withObject(), as it is migrated. */
const nodeOf = (config: unknown) => worldOf(migrated(config)).objects[0] as SceneNode & Record<string, any>

/** What v0.3 makes of a maze. */
const v03 = (config: unknown) =>
  buildV0Scene(structuredClone(config) as V0SceneConfig, { aspect: 1, loaders: nodeLoaders })

/** The mesh that v0.3 makes of the only object of a maze. */
async function meshOf(config: unknown) {
  const { meshes } = await v03(config)
  return meshes[0]!.mesh as THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>
}

/** The look of the only object of a maze in the compiled experiment. */
function lookOf(config: unknown) {
  const { world } = compiled(migrated(config)).ir
  return world.materials[world.primitives[0]!.material!]!
}

describe('shapes', () => {
  // Sizes as v0.3 may find them: its `||` takes 1 for 0 and for what is missing
  it.each([
    box(2, 3, 4), { type: 'box' }, { type: 'box', width: 0, height: 0.25, depth: null },
    ball(2.5), { ...ball(2), segments: 12 }, { type: 'sphere' }, ball(0),
    can(2, 7), { type: 'cylinder' }, can(0, 0)
  ])('have the sizes v0.3 drew: %j', async geometry => {
    const config = withObject({ geometry })
    const drawn = (await meshOf(config)).geometry.parameters as unknown as Record<string, number>
    const { shape } = compiled(migrated(config)).ir.world.primitives[0]!
    if (shape.kind === 'box') expect(shape.size).toEqual([drawn.width, drawn.height, drawn.depth])
    else if (shape.kind === 'sphere') expect(shape.radius).toBe(drawn.radius)
    else if (shape.kind === 'cylinder') {
      expect([shape.radius, shape.radius, shape.height]).toEqual([drawn.radiusTop, drawn.radiusBottom, drawn.height])
    }
    expect(shape.kind).toBe(geometry.type)
  })

  it('say where a size was 0, missing or negative', () => {
    const config = withObject({ geometry: { type: 'box', width: 0, height: -3 } })
    expect(nodeOf(config).size).toEqual([1, 3, 1])
    expect(said(config, '/objects/0/geometry/width'))
      .toEqual(['warning: v0.3 drew a size of 0 as 1, which is written.'])
    expect(said(config, '/objects/0/geometry/height'))
      .toEqual(['warning: v0.3 drew a negative size inside out. It is written without its sign.'])
    expect(said(config, '/objects/0/geometry'))
      .toEqual(['info: The depth is missing. v0.3 drew 1, which is written.'])
  })

  it('a cone keeps the radius v0.3 collided with', () => {
    const cone = withObject({ geometry: { type: 'cylinder', radiusTop: 2, radiusBottom: 3, height: 10 } })
    expect(nodeOf(cone)).toMatchObject({ type: 'cylinder', radius: 2, height: 10 })
    expect(said(cone, '/objects/0/geometry/radiusBottom').join())
      .toMatch(/^warning: v0\.3 drew a cone, of radius 2 at the top and 3 at the bottom/)
  })

  it('an object of a kind v0.3 did not draw is left out, with a warning', () => {
    const config = withObject({ geometry: { type: 'plane', width: 5 } })
    expect(worldOf(migrated(config)).objects).toEqual([])
    expect(said(config, '/objects/0/geometry/type'))
      .toEqual(['warning: The object is left out: v0.3 drew nothing for geometry type "plane".'])
  })
})

describe('angles', () => {
  const turned = (x: number, y: number, z: number, extra: object = {}) =>
    withObject({ rotation: { x, y, z }, ...extra })

  it('multiples of a degree come out as the numbers one would write', () => {
    for (let degrees = -720; degrees <= 720; degrees += 0.5) {
      // The ways a program computes such an angle, which differ in the last digit
      const ways = [degrees * (Math.PI / 180), (degrees * Math.PI) / 180, (degrees / 360) * 2 * Math.PI]
      for (const angle of ways) expect(degreesOf(angle)).toBe(degrees + 0)
    }
    expect(degreesOf(0.7853981633974483)).toBe(45)
  })

  it('any other angle keeps all its digits', () => {
    const next = random(1)
    for (let n = 0; n < 20_000; n++) {
      const angle = (next() - 0.5) * 20
      expect(Math.abs(radians(degreesOf(angle)) - angle)).toBeLessThan(1e-14)
    }
    expect(degreesOf(0.5)).toBeCloseTo(28.64788975654116, 13)
  })

  it('a turn about the vertical axis is a yaw, any other a rotation, and none is not written', () => {
    expect(nodeOf(turned(0, Math.PI / 4, 0))).toMatchObject({ yaw: 45 })
    expect(nodeOf(turned(-Math.PI / 2, 0, Math.PI / 3))).toMatchObject({ rotation: [-90, 0, 60] })
    const straight = nodeOf(turned(0, 0, 0))
    expect('yaw' in straight || 'rotation' in straight).toBe(false)
  })

  it('objects stand as v0.3 drew them, however they are turned', async () => {
    const next = random(2)
    const turn = () => next() < 0.3 ? 0 : (next() - 0.5) * 2 * Math.PI
    for (let n = 0; n < 200; n++) {
      const config = turned(turn(), turn(), turn(), {
        geometry: box(1 + next(), 2, 3), physics: { enabled: false },
        position: { x: next() * 100 - 50, y: next() * 10, z: next() * 100 - 50 }
      })
      const mesh = await meshOf(config)
      mesh.updateMatrix()
      const { position, rotation } = compiled(migrated(config)).ir.world.primitives[0]!
      const now = new THREE.Matrix4()
        .compose(new THREE.Vector3(...position), new THREE.Quaternion(...rotation), new THREE.Vector3(1, 1, 1))
      now.elements.forEach((entry, i) => expect(entry).toBeCloseTo(mesh.matrix.elements[i]!, 10))
    }
  })

  it('an angle typed to a few digits becomes the whole degrees it stands for, and a floor stays one', () => {
    const config = turned(1.5708, 0, 0, { geometry: box(30, 20, 1) })
    expect(nodeOf(config).rotation).toEqual([90, 0, 0])
    expect(said(config, '/objects/0/rotation/x'))
      .toEqual(['info: 1.5708 rad is 90.00021 degrees. It is written as 90, which it stands for.'])
    expect(() => compiled(migrated(config))).not.toThrow()
    const yaws = [0.7854, 3.14159, 3.1415, -2.0944, 0.1745].map(y => nodeOf(turned(0, y, 0)).yaw)
    expect(yaws).toEqual([45, 180, 180, -120, 10])
    // Two digits do not say what was meant, and an angle with all its digits is meant as it is
    for (const y of [1.57, 0.5059, 1.5708123456789]) {
      const kept = turned(0, y, 0)
      expect(radians(nodeOf(kept).yaw)).toBeCloseTo(y, 13)
      expect(said(kept, '/objects/0/rotation/y')).toEqual([])
    }
  })
})

describe('looks', () => {
  // Numbers, the ways to write a colour as text that three.js reads, and what is no colour
  it.each([
    0, 1, 255, 0xffffff, 0x123456, 0x1ff0000, 1.5, -1, '#f80', '#12ab9C', '#000000', 'red', 'DarkSlateGray',
    'rgb(255, 128, 0)', 'hsl(120, 100%, 25%)', '', 'no such colour', '#12', null, true, { r: 1, g: 0, b: 0 }, [1, 2]
  ])('colour %j is what v0.3 drew', async color => {
    const config = withObject({ material: { color } })
    expect(lookOf(config).color).toBe(`#${(await meshOf(config)).material.color.getHexString()}`)
  })

  it('colour 0, which v0.3 drew white, is written white, and the note says how to get black', () => {
    const config = withObject({ material: { color: 0 } })
    expect(worldOf(migrated(config)).materials).toEqual({ thing: { shading: 'standard', color: '#ffffff' } })
    expect(said(config, '/objects/0/material/color'))
      .toEqual(['warning: v0.3 drew colour 0 (black) white, so #ffffff is written. Write #000000 if black was meant.'])
  })

  it.each([undefined, {}, { roughness: 0 }, { roughness: 0.3, metalness: 0.9 }, { metalness: 0, roughness: 1 }])(
    'roughness and metalness are those v0.3 drew: %j', async material => {
      const config = withObject({ material })
      const { roughness, metalness } = (await meshOf(config)).material
      expect(lookOf(config)).toMatchObject({ shading: 'standard', roughness, metalness })
    })

  it('roughness and metalness stay between 0 and 1, which is what the shader made of them', () => {
    const config = withObject({ material: { roughness: -0.5, metalness: 3 } })
    expect(lookOf(config)).toMatchObject({ roughness: 0, metalness: 1 })
    expect(said(config, '/objects/0/material/roughness'))
      .toEqual(['warning: -0.5 is under the limit of 0, which is written.'])
    expect(said(config, '/objects/0/material/metalness'))
      .toEqual(['warning: 3 is over the limit of 1, which is written.'])
  })

  describe('objects that look alike share a material named after', () => {
    const blue = { color: 255 }, grey = { color: 0x808080 }
    /** The material of each object, by the object's name. */
    const materialsOf = (looks: Record<string, object>) => {
      const objects = Object.entries(looks).map(([name, material]) => ({ name, geometry: box(9, 1, 9), material }))
      const nodes = worldOf(migrated({ name: 'x', objects })).objects as BoxNode[]
      return Object.fromEntries(nodes.map(({ id, label, material }) => [label ?? id, material]))
    }

    it('the words they have in common', () => {
      expect(materialsOf({ frontBlueFloor: blue, backBlueFloor: blue, sphere: grey }))
        .toEqual({ frontBlueFloor: 'blueFloor', backBlueFloor: 'blueFloor', sphere: 'sphere' })
    })

    it('their colour, or the common colour nearest to it, if they have none', () => {
      expect(materialsOf({ frontWall: blue, floor: blue })).toEqual({ frontWall: 'blue', floor: 'blue' })
      const nameOf = (color: number) => materialsOf({ a: { color }, b: { color } }).a
      expect(nameOf(0x3344ee)).toBe('blue')
      // As numbers these are nearer to gray, but nobody would call them so
      expect([0x3060c0, 0x909ab0].map(nameOf)).toEqual(['blue', 'gray'])
    })

    it('both, where the words alone name two looks', () => {
      expect(materialsOf({ 'wall 1': blue, 'wall 2': blue, 'wall 3': grey, 'wall 4': grey }))
        .toEqual({ 'wall 1': 'wallBlue', 'wall 2': 'wallBlue', 'wall 3': 'wallGray', 'wall 4': 'wallGray' })
    })

    it('their image, and what wears it where one image has two looks', () => {
      const tiles = { map: CHESS, repeat: { x: 2, y: 2 } }, red = { ...tiles, color: 0xff0000 }
      expect(materialsOf({ floor: tiles, wall: tiles })).toEqual({ floor: 'chessPattern', wall: 'chessPattern' })
      expect(materialsOf({ mainFloor: tiles, leftWall: red, rightWall: red }))
        .toEqual({ mainFloor: 'chessPatternMainFloor', leftWall: 'chessPatternWall', rightWall: 'chessPatternWall' })
    })
  })
})

describe('images', () => {
  const textured = (geometry: object, repeat?: object, extra: object = {}) =>
    withObject({ geometry, material: { map: CHESS, repeat }, ...extra })
  const textureOf = (config: unknown) => Object.values(worldOf(migrated(config)).textures!)[0]!

  /** The corners of a geometry: where they are, which way they face and where they lie on the image. */
  const cornersOf = (geometry: THREE.BufferGeometry, times = { x: 1, y: 1 }) => {
    const [p, n, uv] = ['position', 'normal', 'uv'].map(name => geometry.getAttribute(name)!) as THREE.BufferAttribute[]
    return Array.from({ length: p!.count }, (_, i) => ({
      at: [p!.getX(i), p!.getY(i), p!.getZ(i)], normal: [n!.getX(i), n!.getY(i), n!.getZ(i)],
      image: [uv!.getX(i) * times.x, uv!.getY(i) * times.y]
    }))
  }
  /** What the new renderer draws of the only object of a maze, and what v0.3 drew. */
  const drawings = async (geometry: object, repeat: { x: number, y: number }) => {
    const config = textured(geometry, repeat, { physics: { enabled: false } })
    const { world } = compiled(migrated(config)).ir
    const now = createPrimitiveGeometry(world.primitives[0]!.shape, Object.values(world.textures)[0]!.period)
    return { now: cornersOf(now), before: cornersOf((await meshOf(config)).geometry, repeat) }
  }

  it.each([
    { name: 'a floor', geometry: box(40, 1, 140), repeat: { x: 0.4, y: 1.4 }, axis: 1 },
    { name: 'a wall along z', geometry: box(1, 10, 140), repeat: { x: 1.4, y: 0.1 }, axis: 0 },
    { name: 'a wall along x', geometry: box(37, 10, 1), repeat: { x: 3, y: 0.7 }, axis: 2 }
  ])('$name: on its largest faces the image lies exactly as in v0.3', async ({ geometry, repeat, axis }) => {
    const { now, before } = await drawings(geometry, repeat)
    expect(now.map(({ at, normal }) => ({ at, normal }))).toEqual(before.map(({ at, normal }) => ({ at, normal })))
    const largest = now.flatMap(({ normal, image }, i) => normal[axis] ? [[image, before[i]!.image] as const] : [])
    expect(largest).toHaveLength(8)
    for (const [image, old] of largest) image.forEach((v, i) => expect(v).toBeCloseTo(old[i]!, 6))
  })

  it.each([ball(3), can(3, 5)])('around a $type the image lies as in v0.3', async geometry => {
    const { now, before } = await drawings(geometry, { x: 6, y: 2.5 })
    // The two are cut into triangles of another number: compared where they share a corner, but not where
    // the image begins and ends (one corner, two places on the image), nor on the ends of a cylinder
    const places = (corners: typeof now) => {
      const map = new Map<string, number[][]>()
      for (const { at, normal, image } of corners) {
        if (geometry.type === 'cylinder' && Math.abs(normal[1]!) > 0.5) continue
        const key = at.map(v => (v + 0).toFixed(3)).join()
        map.set(key, [...(map.get(key) ?? []), image])
      }
      return map
    }
    const old = places(before)
    const shared = [...places(now)].filter(([key, images]) => images.length === 1 && old.get(key)?.length === 1)
    expect(shared.length).toBeGreaterThan(30)
    for (const [key, [image]] of shared) image!.forEach((v, i) => expect(v).toBeCloseTo(old.get(key)![0]![i]!, 5))
  })

  it('without a repeat, or repeated once, it covers every face once', () => {
    expect(textureOf(textured(box(5, 6, 7)))).toEqual({ image: CHESS })
    const once = textured(box(5, 6, 7), { x: 1, y: 1 })
    expect(textureOf(once)).toEqual({ image: CHESS })
    expect(said(once, '/objects/0/material/repeat')).toEqual([])
  })

  it('warns where a visible face showed it at another scale, and names the scale', () => {
    const repeat = { x: 1.4, y: 0.1 }
    const material = { map: CHESS, repeat }
    const wall = { name: 'wall', geometry: box(1, 10, 140), position: { x: 0, y: 5, z: 0 }, material }
    const end = (z: number) => ({ name: `end ${z > 0}`, geometry: box(3, 10, 2), position: { x: 0, y: 5, z } })
    const warning = (...others: object[]) =>
      said({ name: 'x', objects: [wall, ...others] }, '/objects/0/material/repeat').join()
    expect(warning()).toBe('warning: One image covers 100 \u00d7 100 cm on every face now, as v0.3 drew it on the largest ' +
      'faces (+X and -X). v0.3 stretched it on the others: 0.714 \u00d7 1400 on +Y and -Y, 0.714 \u00d7 100 on +Z and -Z.')
    // A box against one end hides it, boxes against both ends hide both; a box 0.1 away hides nothing
    expect(warning(end(71))).toMatch(/0\.714 \u00d7 100 on -Z\.$/)
    expect(warning(end(71), end(-71))).toMatch(/stretched it on the others: 0\.714 \u00d7 1400 on \+Y and -Y\.$/)
    expect(warning(end(71.1), end(-71))).toMatch(/0\.714 \u00d7 100 on \+Z\.$/)
    // Two boxes that cover an end together hide it as well; with a gap between them they do not
    const part = (y: number, height: number) => ({ geometry: box(1, height, 2), position: { x: 0, y, z: 71 } })
    expect(warning(end(-71), part(2, 4), part(7, 6))).not.toMatch(/Z/)
    expect(warning(end(-71), part(2, 4), part(7.1, 5.8))).toMatch(/on \+Z\.$/)
  })

  it('gives each image a name, and each scale of one image a name of its own', () => {
    const object = (name: string, map: string, times: number) =>
      ({ name, geometry: box(10, 10, 1), material: { map, repeat: { x: times, y: times } } })
    const objects = [
      object('floor', CHESS, 2), object('wall a', CHESS, 5), object('wall b', CHESS, 5),
      object('cue', 'assets/Stripes 45°.png', 1)
    ]
    expect(worldOf(migrated({ name: 'x', objects })).textures).toEqual({
      chessPatternFloor: { image: CHESS, period: [5, 5] },
      chessPatternWall: { image: CHESS, period: [2, 2] },
      stripes45: { image: 'assets/Stripes 45°.png' }
    })
  })

  // As src/services/mazeText.ts gives the folder of a maze: under the served root, or anywhere else
  it.each([
    ['assets/a.jpg', 'assets/a.jpg'], ['./assets/a.jpg', 'assets/a.jpg'], ['x/../assets/a.jpg', 'assets/a.jpg'],
    ['assets\\walls\\a.jpg', 'assets/walls/a.jpg'],
    ['/mazes/Hallway04/assets/a.jpg', 'assets/a.jpg'], ['@/mazes/Hallway04/a.jpg', 'a.jpg']
  ])('names %s relative to the maze', (map, image) => {
    const from = (_basePath: string) => withObject({ material: { map } }, { _basePath })
    expect(textureOf(from('mazes/Hallway04/')).image).toBe(image)
    expect(said(from('mazes/Hallway04/'), '/objects/0/material/map').join()).not.toMatch(/Copy/)
    if (!/^[/@]/.test(map)) expect(textureOf(from('maze://m0123456789abcdef/')).image).toBe(image)
  })

  it.each([
    '/assets/a.jpg', '@/textures/a.jpg', 'http://example.org/pictures/a.jpg?size=2', '../shared/a.jpg',
    'C:\\pictures\\a.jpg'
  ])('asks for a copy of %s, which is outside the maze', map => {
    const config = withObject({ material: { map } }, { _basePath: 'mazes/Hallway04/' })
    expect(textureOf(config).image).toBe('assets/a.jpg')
    expect(said(config, '/objects/0/material/map')[0])
      .toMatch(/^warning: .* Copy it to assets\/a\.jpg next to the experiment file\.$/)
  })

  it('gives two files of one name two places', () => {
    const maps = ['/walls/1.jpg', '/floors/1.jpg', '/walls/1.jpg', 'assets/1.jpg', 'http://example.org/1']
    const objects = maps.map(map => ({ geometry: box(1, 1, 1), material: { map } }))
    const world = worldOf(migrated({ name: 'x', objects, skybox: 'assets/12.jpg' }))
    const images = (world.objects as BoxNode[])
      .map(({ material }) => world.textures![world.materials![material!]!.texture!]!.image)
    // assets/1.jpg is the maze's own, wherever in the file it is named
    expect(images).toEqual(['assets/13.jpg', 'assets/14.jpg', 'assets/13.jpg', 'assets/1.jpg', 'assets/1'])
  })

  it('warns about an image of a kind that is not read any more', () => {
    expect(said(withObject({ material: { map: 'assets/a.gif' } }), '/objects/0/material/map'))
      .toContain('warning: "assets/a.gif" has to be converted: only PNG, JPEG and WebP images are read now.')
  })
})

describe('ids', () => {
  const idsOf = (...names: Array<string | undefined>) => {
    const objects = names.map(name => ({ name, geometry: box(1, 1, 1) }))
    return worldOf(migrated({ name: 'x', objects })).objects
      .map(({ id, label }) => label === undefined ? id : `${id} (${label})`)
  }

  it('are the names of the objects where these are ids', () => {
    expect(idsOf('mainFloor', 'left_wall_2', 'X')).toEqual(['mainFloor', 'left_wall_2', 'X'])
  })

  it('are made from other names, which stay as labels', () => {
    expect(idsOf('zero size', 'left-wall 2', 'Décor (red)', '3rd wall', '左墙', 'LED panel')).toEqual([
      'zeroSize (zero size)', 'leftWall2 (left-wall 2)', 'decorRed (Décor (red))', 'box (3rd wall)', 'box2 (左墙)',
      'ledPanel (LED panel)'
    ])
  })

  it('differ in more than letter case, and no made-up id takes the name of another object', () => {
    expect(idsOf('wall', 'wall', 'Wall', 'wall2', undefined, undefined))
      .toEqual(['wall', 'wall3 (wall)', 'Wall4 (Wall)', 'wall2', 'box', 'box2'])
  })

  it('are as long as a session can take, and a longer name stays as the label', () => {
    const long = 'left wall of the first arm '.repeat(5), same = 'x'.repeat(64)
    const [first, second, ...kept] = idsOf(long, `${long}!`, same, same)
    expect([first, second].map(text => /^\w+/.exec(text!)![0])).toEqual([
      `leftWallOfTheFirstArm${'LeftWallOfTheFirstArm'.repeat(2)}L`,
      `leftWallOfTheFirstArm${'LeftWallOfTheFirstArm'.repeat(2).slice(0, 38)}2`,
    ])
    expect(kept).toEqual([same, `${'x'.repeat(59)}2 (${same})`])
    const file = migrated({ name: 'm'.repeat(80), objects: [{ name: long, geometry: box(1, 1, 1) }] })
    expect(compiled(file).ir.initialWorld).toBe('m'.repeat(64))
  })

  it('say where a name was no id', () => {
    const names = ['wall', 'wall', 'left wall', 'right wall', undefined]
    const config = { name: 'x', objects: names.map(name => ({ name, geometry: box(1, 1, 1) })) }
    expect(said(config, '/objects/0/name')).toEqual([])
    expect(said(config, '/objects/1/name').join()).toMatch(/^info: Another object has this name/)
    // One note for both
    expect(said(config, '/objects/2/name')).toEqual(said(config, '/objects/3/name'))
    expect(said(config, '/objects/3/name').join()).toMatch(/^info: This is no valid id/)
    expect(said(config, '/objects/4')).toEqual(['info: The object has no name: its id is made from its kind.'])
  })

  it.each([
    ['Hallway Scene V4', 'hallwaySceneV4'], ['Hallway Serial Scene (Migrated)', 'hallwaySerialSceneMigrated'],
    ['Room_1', 'Room_1'], ['4 arms', 'maze'], ['迷宫', 'maze'], [12, 'maze']
  ])('the world of a maze called %s is %s', (name, id) => {
    const file = migrated({ name, objects: [] })
    expect(file.initialWorld).toBe(id)
    expect(file.meta).toEqual({ title: String(name) })
  })
})

describe('lights', () => {
  const lit = (lights: unknown) => ({ name: 'x', objects: [], lights })

  it.each([
    { name: 'none given', lights: undefined },
    { name: 'an empty list', lights: [] },
    {
      name: 'all kinds, with what v0.3 ignored and what is missing',
      lights: [
        { type: 'ambient' }, { type: 'ambient', color: 0, intensity: 0 },
        { type: 'point', color: 0xff8800, intensity: 3, distance: 60, decay: 1 },
        { type: 'point', position: { x: 1, y: 2, z: 3 } },
        { type: 'directional', color: 'red' },
        { type: 'directional', position: { x: 4, y: 5, z: 6 }, intensity: 0.5, castShadow: true },
        { type: 'spot', intensity: 2 }, { type: 'hemisphere' }
      ]
    }
  ])('are those v0.3 made: $name', async ({ lights }) => {
    const { lights: before } = await v03(lit(lights))
    const now = compiled(migrated(lit(lights))).ir.world.lights
    expect(now.map(light => ({ ...light, castShadow: undefined }))).toEqual(before.map(light => ({
      type: light.type.replace('Light', '').toLowerCase(), color: `#${light.color.getHexString()}`,
      intensity: light.intensity, castShadow: undefined,
      ...(light instanceof THREE.AmbientLight ? {} : { position: light.position.toArray() }),
      ...(light instanceof THREE.DirectionalLight ? { target: [0, 0, 0] } : {}),
      ...(light instanceof THREE.PointLight ? { distance: light.distance, decay: light.decay } : {})
    })))
  })

  it('say what v0.3 made of them', () => {
    const config = lit([
      { type: 'point', position: { x: 0, y: 5, z: 0 }, distance: 60, castShadow: true }, { type: 'spot' },
      { type: 'directional', castShadow: true }, { type: 'ambient', intensity: -1 },
      { type: 'point', position: { x: 1, z: 2 } }
    ])
    expect(said(config, '/lights/0/distance')).toEqual(["warning: The file says distance 60, but v0.3's experiment " +
      'scene gave every point light 50, which is written.'])
    expect(said(config, '/lights/0/castShadow'))
      .toEqual(["warning: v0.3 drew this point light's shadows. Point lights cast none now."])
    expect(said(config, '/lights/1/type'))
      .toEqual(['warning: Left out: v0.3\'s experiment scene drew no light of type "spot" (its gallery did).'])
    expect(said(config, '/lights/2'))
      .toEqual(['info: The light has no position: it shines straight down, as in v0.3.'])
    expect(said(config, '/lights/2/castShadow').join()).toMatch(/off now: Shadows, on the sheet of the world, switches them on/)
    expect(said(config, '/lights/3/intensity')).toEqual(['warning: -1 is under the limit of 0, which is written.'])
    expect(said(config, '/lights/4/position'))
      .toEqual(['warning: Without y v0.3 could not place the light. 0 is taken.'])
    expect(said(lit(undefined), '')).toContain('info: The maze has no lights: the two that v0.3 added are written ' +
      'out (ambient 0.5, directional 1).')
  })

  it('a point light is as bright as it was, whatever the unit of the maze', () => {
    type Point = { intensity: number, distance: number }
    // three.js: intensity / distance^2, faded out toward the end of its range
    const brightness = ({ intensity, distance }: Point, at: number) =>
      (intensity / at ** 2) * (1 - (at / distance) ** 4) ** 2
    const maze = lit([{ type: 'point', intensity: 2, position: { x: 0, y: 5, z: 0 } }])
    const cm: Record<LengthUnit, number> = { cm: 1, mm: 0.1, m: 100 }
    for (const units of ['cm', 'mm', 'm'] as const) {
      const light = compiled(migrated(maze, units)).ir.world.lights[0] as Point
      // 10 of the maze's units away, as v0.3 lit it, which drew a unit as a unit
      expect(brightness(light, 10 * cm[units])).toBeCloseTo(brightness({ intensity: 2, distance: 50 }, 10), 12)
    }
    const [inMetres] = worldOf(migrated(maze, 'm')).lights as Light[]
    expect(inMetres).toMatchObject({ intensity: 20000, distance: 50, position: [0, 5, 0] })
  })
})

describe('surroundings', () => {
  const empty = (extra: object) => ({ name: 'x', objects: [], lights: [], ...extra })
  const environmentOf = (extra: object) => worldOf(migrated(empty(extra))).environment

  it('the sky keeps lighting the objects', () => {
    const skybox = 'assets/sky.exr'
    expect(environmentOf({ skybox })).toEqual({ skybox: { image: skybox, lighting: true } })
    expect(environmentOf({})).toBeUndefined()
  })

  it("fog is kept as v0.3's gallery drew it, with a warning that it is seen now", () => {
    const fogOf = (fog: object) => environmentOf({ fog })?.fog
    expect(fogOf({ enabled: true, color: 0, near: 5, far: 60 }))
      .toEqual({ type: 'linear', color: '#000000', near: 5, far: 60 })
    expect(fogOf({ enabled: true })).toEqual({ type: 'linear', color: '#ffffff', near: 10, far: 100 })
    expect(fogOf({ enabled: true, type: 'exponential', density: 0.02, color: 0xff }))
      .toEqual({ type: 'exp2', color: '#0000ff', density: 0.02 })
    expect(fogOf({ near: 5, far: 60 })).toBeUndefined()
    expect(fogOf({ enabled: true, near: 60, far: 5 })).toBeUndefined()
    const config = empty({ fog: { enabled: true, near: -5, far: 60, density: 1 } })
    expect(said(config, '/fog').join()).toMatch(/^warning: v0\.3's experiment scene did not draw this fog/)
    expect(said(config, '/fog/near')).toEqual(['warning: -5 is under the limit of 0, which is written.'])
    expect(said(config, '/fog/density')).toEqual(['info: Left out: only exponential fog has a density.'])
  })

  it('the session starts where v0.3 started it, and a start for the physics tab is reported', () => {
    const config = empty({ player: { position: { x: 5, y: 0.5, z: -10 } } })
    expect(worldOf(migrated(config)).spawns).toEqual({ start: { position: [0, 0, 0], heading: 0 } })
    expect(said(config, '/player/position')).toEqual(["warning: Only v0.3's physics tab started at (5, 0.5, -10). " +
      'Its experiment scene started at the origin.'])
  })

  it('a field of view other than 75 degrees is a warning, since the picture changes', () => {
    const at = (fov: number) => said(empty({ camera: { fov } }), '/camera/fov').join()
    expect(at(60)).toMatch(/^warning: v0\.3 drew this maze with a field of view of 60 degrees/)
    expect(at(75)).toMatch(/^info/)
    expect(at(0)).toMatch(/^info/) // v0.3 drew 75 for 0
  })
})

describe('collisions', () => {
  it('only what v0.3 collided gets a collider', () => {
    const colliderOf = (physics: unknown) => nodeOf(withObject({ physics })).collider
    expect(colliderOf({ enabled: true, type: 'static' })).toBeUndefined() // auto, the default
    for (const physics of [undefined, null, { type: 'static' }, { enabled: false }]) {
      expect(colliderOf(physics)).toBe('none')
    }
  })

  it('a dynamic body becomes fixed, with a warning; other types always were', () => {
    const typed = (type?: string) => withObject({ geometry: ball(1), physics: { enabled: true, type } })
    expect(nodeOf(typed('dynamic')).collider).toBeUndefined()
    expect(said(typed('dynamic'), '/objects/0/physics/type').join()).toMatch(/^warning: .* It is fixed now/)
    expect(said(typed('kinematic'), '/objects/0/physics/type'))
      .toEqual(['info: Type "kinematic" is fixed, as in v0.3\'s experiment scene.'])
    expect(said(typed(), '/objects/0/physics').join()).toMatch(/^info: The physics has no type/)
  })

  it.each([
    { name: 'a box at an angle', geometry: box(1, 5, 20), rotation: { y: 0.5 }, elsewhere: true },
    { name: 'a wall standing across', geometry: box(1, 5, 20), rotation: { y: Math.PI / 2 }, elsewhere: true },
    { name: 'a box turned half around', geometry: box(1, 5, 20), rotation: { y: Math.PI }, elsewhere: false },
    { name: 'a square pillar turned across', geometry: box(2, 5, 2), rotation: { y: Math.PI / 2 }, elsewhere: false },
    { name: 'a ball', geometry: ball(2), rotation: { x: 1, y: 1, z: 1 }, elsewhere: false },
    { name: 'a cylinder turned about its axis', geometry: can(1, 5), rotation: { y: 1 }, elsewhere: false },
    { name: 'a lying cylinder', geometry: can(1, 5), rotation: { x: Math.PI / 2 }, elsewhere: true }
  ])('$name: a warning if v0.3 collided it elsewhere than it drew it', ({ geometry, rotation, elsewhere }) => {
    const warning = "warning: v0.3's collider ignored this rotation. It now stands where the object is drawn."
    expect(said(withObject({ geometry, rotation }), '/objects/0/rotation')).toEqual(elsewhere ? [warning] : [])
    // Without a collider there was nothing in the wrong place
    expect(said(withObject({ geometry, rotation, physics: { enabled: false } }), '/objects/0/rotation')).toEqual([])
  })
})
