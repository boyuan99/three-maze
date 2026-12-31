// What an experiment that somebody imports becomes (src/services/mazeText.ts): one maze for each world, which is
// then built here as the stimulus window builds it (src/compat/v0). What a face shows is worked out from the
// lights, colours and skies in that scene as three.js r169 does; that the screen shows it is looked at in
// test/designer/scenarios/import-experiment.mjs.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import * as THREE from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildV0Scene } from '../../src/compat/v0/index.ts'
import type { V0SceneConfig } from '../../src/compat/v0/index.ts'
import { encodeExr } from '../../src/designer/skies/exr.ts'
import type { ExperimentFile, Light, Material, SceneNode, Vec3, World } from '../../src/experiment/types.ts'
import { exrTexture } from '../../src/render/loaders.ts'
import { mazesFromText } from '../../src/services/mazeText.ts'
import type { LoadedMaze, MazeTextOptions, ShadeTables } from '../../src/services/mazeText.ts'
import { resolveAssetPath } from '../../src/utils/resolveAssetPath.js'
import { REPO_ROOT } from './v0Reference/harness.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Rgb = [number, number, number]
const rgb = (color: string): Rgb => new THREE.Color(color).toArray() as Rgb
const each = (value: (channel: number) => number): Rgb => [value(0), value(1), value(2)]
const vector = (at: readonly number[]) => new THREE.Vector3(...at)

const experiment = (objects: SceneNode[], world: Partial<World> = {}, file: Partial<ExperimentFile> = {}) => ({
  format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' }, initialWorld: 'room',
  worlds: { room: { fall: 'gravity', objects, spawns: { start: { position: [0, 0, 0] } }, ...world } }, ...file
}) as ExperimentFile
/** A block for every material, named after it. */
const blocks = (materials: Record<string, Material>, world: Partial<World> = {}) =>
  experiment(Object.keys(materials).map(id => ({ type: 'box', id, size: [4, 4, 4], material: id })), { materials, ...world })

/** The files beside an experiment, by path. */
type Files = Record<string, ArrayBuffer | Uint8Array>
const bufferOf = (bytes: ArrayBuffer | Uint8Array) => new Uint8Array(bytes).slice().buffer
const load = (file: unknown, files: Files = {}, options: MazeTextOptions = {}) =>
  mazesFromText(typeof file === 'string' ? file : JSON.stringify(file), {
    read: async (path) => {
      if (!files[path]) throw new Error('none')
      return bufferOf(files[path])
    },
    decode: async image => new Uint8Array(image),
    ...options
  })
/** The one maze of an experiment, as it comes back from the program's storage. */
const mazeOf = async (...given: Parameters<typeof load>): Promise<LoadedMaze> => {
  const { mazes } = await load(...given)
  expect(mazes).toHaveLength(1)
  return JSON.parse(JSON.stringify(mazes[0]))
}

/** An EXR sky whose colour depends on the height, -1 straight down to 1 straight up. */
const skyOf = (color: (height: number) => Rgb) => encodeExr(64, 32, Float32Array.from({ length: 64 * 32 * 3 }, (_, i) =>
  color(Math.sin((0.5 - (Math.floor(i / 192) + 0.5) / 32) * Math.PI))[i % 3]!))

// ---- the scene of the stimulus window ----

type Drawn = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
interface Built { scene: THREE.Scene, names: Array<string | null>, mesh(name: string): Drawn, eye: Vec3 }

const bytesAt = async (url: string) => (await fetch(url)).arrayBuffer()

async function build(maze: LoadedMaze): Promise<Built> {
  const { scene, camera, meshes } = await buildV0Scene(maze as V0SceneConfig, {
    aspect: 1,
    loaders: {
      texture: async url => Object.assign(new THREE.Texture(), { name: url }),
      skybox: async url => exrTexture(new EXRLoader(), await bytesAt(url))
    }
  })
  scene.updateMatrixWorld(true)
  return {
    scene, names: meshes.map(({ name }) => name), mesh: name => meshes.find(mesh => mesh.name === name)!.mesh as Drawn,
    eye: camera.getWorldPosition(new THREE.Vector3()).toArray()
  }
}

/**
 * What a face of a mesh shows, linear light: the material's part of the even light, of the light from one side and of the
 * sky, and what it mirrors of the last two. sky: what three.js has the sky give a face; pixel: what its image has there.
 */
function shown({ scene, mesh }: Built, name: string, side: readonly number[], sky: (normal: Vec3) => Rgb = () => [0, 0, 0], pixel: Rgb = [1, 1, 1]): Rgb {
  const { material: { color, metalness, roughness }, matrixWorld } = mesh(name)
  expect(roughness).toBe(1)
  const normal = vector(side).transformDirection(matrixWorld), fromSky = scene.environment ? sky(normal.toArray()) : [0, 0, 0]
  const even = [0, 0, 0], direct = [0, 0, 0]
  scene.traverse((light) => {
    if (!(light instanceof THREE.Light)) return
    const given = light instanceof THREE.AmbientLight ? even : direct
    const share = light instanceof THREE.AmbientLight ? 1 : Math.max(0, light.position.clone().normalize().dot(normal))
    light.color.toArray().forEach((v, c) => { given[c]! += v * light.intensity * share / Math.PI })
  })
  const own = each(c => color.toArray()[c]! * pixel[c]!)
  if (metalness === 1) return each(c => 0.4524 * own[c]! * fromSky[c]!)
  return each(c => own[c]! * (even[c]! + direct[c]! + fromSky[c]!) + 0.0165 * (direct[c]! + fromSky[c]!))
}
/** How far a colour of light is from another on a screen, in steps of 255; a screen shows nothing below black or above white. */
const apart = (a: Rgb, b: Rgb) => {
  const [p, q] = [a, b].map(color => new THREE.Color(...each(c => Math.min(1, Math.max(0, color[c]!)))).convertLinearToSRGB().toArray())
  return Math.max(...p!.map((v, c) => 255 * Math.abs(v - q![c]!)))
}
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]]

/** The pixel at (u, v) of the image that a mesh has of its light, a BMP file. */
async function pixelOf({ mesh }: Built, name: string, u: number, v: number): Promise<Rgb> {
  const file = new DataView(await bytesAt(mesh(name).material.map!.name))
  const [width, height] = [file.getUint32(18, true), file.getUint32(22, true)]
  expect([file.getUint16(0), file.byteLength, width % 4]).toEqual([0x424d, 54 + 3 * width * height, 0])
  const at = 54 + 3 * (width * Math.floor(v * height) + Math.floor(u * width))
  return each(c => file.getUint8(at + 2 - c) / 255)
}

describe('an experiment', () => {
  const several = experiment([], {}, {
    version: '1.1', initialWorld: 'novel', meta: { title: 'Two contexts', description: 'A track. And then another one.' },
    worlds: Object.fromEntries(['familiar', 'novel'].map(id =>
      [id, { fall: 'gravity', objects: [{ type: 'box', id: `${id}Floor`, size: [9, 1, 9] }], spawns: { start: { position: [0, 0, 0] } } }])) as never
  })

  it('is a maze for each world, the one it starts in first', async () => {
    const { mazes } = await load(several)
    expect(mazes.map(maze => [maze.name, maze._about, maze.objects.map(object => object.name)])).toEqual([
      ['Two contexts - novel', 'A track.', ['novelFloor']], ['Two contexts - familiar', 'A track.', ['familiarFloor']]
    ])
    expect((await mazeOf(blocks({}))).name).toBe('room') // no title
  })

  it('is refused with its first errors in words', async () => {
    const wrong = blocks({ red: { color: '#f00' }, blue: { colour: '#0000ff' } as Material, green: { roughness: 2 }, plain: {} })
    ;(wrong.worlds.room!.objects as Array<{ size: number[] }>)[3]!.size = [1, 0, 1]
    const refused = await load(wrong).catch((error: Error) => error.message)
    expect(refused).toMatch(/^The experiment has 4 errors\. [^\n]*Unknown key "colour"[^\n]* There is 1 more\. The scene designer shows where, and helps to repair it\.$/)
    expect(refused).not.toMatch(/ at |\/worlds\//)
    await expect(load(experiment([{ type: 'box', id: 'a', size: [1, 1, 1], material: 'wood' }])))
      .rejects.toThrow(/^The experiment has an error\. Box "a" refers to the material "wood", which does not exist/)
    await expect(load('{\n  "format": "three-maze-experiment"\n  "version": "1.0" }')).rejects.toThrow(/^The file is not valid JSON\. Line 2, column 36: a comma is missing here/)
  })
})

describe('images', () => {
  const { createMazeFiles } = createRequire(import.meta.url)('../../electron/mazeFiles.cjs') as {
    createMazeFiles(options: { store: object }): { baseFor(folder: string): string, respond(request: { url: string }): Promise<Response> }
  }
  const poster = (image: string) => blocks({ wall: { texture: 'picture' } }, { textures: { picture: { image, period: [2, 2] } } })

  it('are found beside the file, whatever its folder is called, and become part of the maze', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maze text '))
    try {
      const folder = path.join(root, '实验室 mazes #1', 'T maze (50%)')
      fs.mkdirSync(path.join(folder, 'assets'), { recursive: true })
      fs.writeFileSync(path.join(folder, 'assets', 'wall 1.png'), Buffer.from([1, 2, 3]))
      const files = createMazeFiles({ store: { read: async () => ({}), change: async () => true } })
      const real = globalThis.fetch
      vi.stubGlobal('fetch', (url: string) => url.startsWith('maze:') ? files.respond({ url }) : real(url))
      const file = poster('assets/wall 1.png'), { objects } = file.worlds.room!
      objects.push({ ...objects[0]!, id: 'other' })
      const maze = await mazeOf(file, {}, { read: undefined, basePath: files.baseFor(folder) })
      expect(Object.keys(maze._basePath)).toHaveLength(1) // once, although it is on two walls
      for (const { material } of maze.objects) {
        expect([...new Uint8Array(await bytesAt(resolveAssetPath(material!.map!, maze._basePath) as string))]).toEqual([1, 2, 3])
        expect(material!.repeat).toEqual({ x: 2, y: 2 })
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('leave the colour behind them if they are not there, and the list says so', async () => {
    const lost = poster('assets/gone.png')
    Object.assign(lost.worlds.room!, { environment: { background: '#804020', skybox: { image: 'gone.exr' } } })
    lost.worlds.room!.materials!.wall!.color = '#336699'
    // In a browser: the development server answers every path with the app's page
    const real = globalThis.fetch
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }))
    for (const [options, why] of [[{}, 'Images that could not be read'], [{ read: undefined }, 'A browser cannot read the images beside a file']] as const) {
      const { mazes: [maze], notes } = await load(lost, {}, options)
      expect(maze!.objects[0]!.material).not.toHaveProperty('map')
      expect(maze!._about).toBe(`${why}: gone.exr and assets/gone.png.`)
      expect(notes).toContain(maze!._about)
    }
    vi.stubGlobal('fetch', real)
    const maze = await mazeOf(lost), sky = rgb('#804020')
    expect(apart(shown(await build(maze), 'wall', [0, 0, 1], () => sky), rgb('#336699'))).toBeLessThan(1)
  })

  it('are kept in bounds: a wide sky is made smaller', async () => {
    const wide = encodeExr(4096, 32, Float32Array.from({ length: 4096 * 32 * 3 }, (_, i) => Math.floor(i / 3) % 2))
    const { skybox, _basePath } = await mazeOf(blocks({}, { environment: { skybox: { image: 'wide.exr', yaw: 90 } } }), { 'wide.exr': wide })
    const { image: { width, height, data } } = exrTexture(new EXRLoader(), await bytesAt(resolveAssetPath(skybox!, _basePath) as string))
    expect([width, height]).toEqual([2048, 16])
    expect(new Set(data)).toEqual(new Set([0.5, 1].map(THREE.DataUtils.toHalfFloat)))
  })

  describe('of which the last is ready first', () => {
    const ids = ['a', 'b', 'c', 'd'], files = Object.fromEntries(ids.map((id, i) => [`${id}.png`, new Uint8Array([i])]))
    const file = blocks(Object.fromEntries(ids.map(id => [id, { texture: id }])), {
      textures: Object.fromEntries(ids.map(id => [id, { image: `${id}.png` }]))
    })
    const lastFirst = (path: string) => new Promise(resolve => setTimeout(resolve, 10 * (ids.length - files[path]![0]!)))

    it('have the names they have in any other order', async () => {
      const maze = await mazeOf(file, files, { read: async path => { await lastFirst(path); return bufferOf(files[path]!) } })
      expect([...new Set(maze.objects.map(object => object.material!.map))]).toEqual(['image 1', 'image 2', 'image 3', 'image 4'])
      expect(maze).toEqual(await mazeOf(file, files))
    })

    it('are missed in the order of the objects', async () => {
      const { notes } = await load(file, {}, { read: async path => { await lastFirst(path); throw new Error('none') } })
      expect(notes).toContain('Images that could not be read: a.png, b.png, c.png and 1 more.')
    })
  })

  it('come with their colours decoded, as light', async () => {
    let tables: ShadeTables | undefined
    await mazeOf(poster('a.png'), { 'a.png': new Uint8Array(1) }, { decode: async (image, shades) => { tables = shades; return new Uint8Array(image) } })
    for (const shades of tables!) {
      expect(shades).toHaveLength(256)
      for (const v of [0, 20, 128, 188, 255]) expect(shades[v]).toBe(Math.round(255 * new THREE.Color(v * 0x010101).r))
    }
  })

  it('have the scale they should have on every face of a box that is seen, and on the top of a round floor', async () => {
    const world = { textures: { stripes: { image: 'a.png', period: [2, 1] as [number, number] } }, materials: { stripes: { texture: 'stripes' } } }
    const { objects } = await mazeOf(experiment([
      { type: 'box', id: 'hill', size: [40, 10, 20], position: [0, 5, -30], yaw: 90, material: 'stripes' },
      { type: 'cylinder', id: 'floor', radius: 16, height: 1, position: [0, -0.5, 0], material: 'stripes' },
      // One end of the wall stands against another one; the tops of both are too narrow to matter
      { type: 'wall', id: 'wall', from: [-9, 9], to: [9, 9], height: 8, material: 'stripes' },
      { type: 'wall', id: 'plain', from: [9.5, 0], to: [9.5, 20], height: 8 }
    ], world), { 'a.png': new Uint8Array(1) })
    expect(Object.fromEntries(objects.map(({ name, material }) => [name, Object.values(material!.repeat ?? {})]))).toEqual({
      hill: [20, 20], 'hill side 1': [10, 10], 'hill side 2': [10, 10], 'hill side 5': [20, 10], 'hill side 6': [20, 10],
      floor: [16, 32], wall: [9, 8], 'wall side 2': [0.5, 8], plain: []
    })
    // They stand 0.25 mm in front of the faces of the turned box, and nothing collides with them
    const { mesh } = await build({ ...(await mazeOf(experiment([]))), objects })
    const edges = (name: string) => {
      const { min, max } = new THREE.Box3().setFromObject(mesh(name))
      return [min.toArray(), max.toArray()].flat().map(v => +v.toFixed(3))
    }
    expect(edges('hill')).toEqual([-10, 0, -50, 10, 10, -10])
    expect(edges('hill side 1')).toEqual([-10, 0, -50.025, 10, 10, -50.015])
    expect(edges('hill side 2')).toEqual([-10, 0, -9.985, 10, 10, -9.975])
    expect(edges('hill side 5')).toEqual([10.015, 0, -50, 10.025, 10, -10])
    expect(edges('hill side 6')).toEqual([-10.025, 0, -50, -10.015, 10, -10])
    expect(objects.filter(object => object.physics!.enabled).map(object => object.name)).toEqual(['hill', 'floor', 'wall', 'plain'])
  })
})

describe('what is seen', () => {
  const COLORS: Record<string, Material> = {
    white: {}, cue: { color: '#2f5f8f' }, red: { color: '#c02010' }, dark: { color: '#141210' }, black: { color: '#000000' }
  }
  const expectColors = (built: Built, colors: Record<string, Material>, within: number, sky?: (normal: Vec3) => Rgb) => {
    for (const [id, { color = '#ffffff' }] of Object.entries(colors)) {
      for (const side of SIDES) expect(apart(shown(built, id, side, sky), rgb(color)), `${id} on ${side}`).toBeLessThan(within)
    }
  }

  it('unlit colours as they are, with no sky and with a plain one', async () => {
    expectColors(await build(await mazeOf(blocks(COLORS))), COLORS, 1)
    const background = '#8090a0'
    const plain = await build(await mazeOf(blocks(COLORS, { environment: { background } })))
    expectColors(plain, COLORS, 1.5, () => rgb(background))
    const { image } = plain.scene.background as THREE.DataTexture
    expect([0, 1, 2].every(c => Math.abs(THREE.DataUtils.fromHalfFloat(image.data[c] as number) - rgb(background)[c]!) < 1e-3)).toBe(true)
  })

  it('unlit colours as they are under a photographed sky with a low sun', async () => {
    const SKY = 'evening_road_01_puresky_1k.exr'
    const bytes = fs.readFileSync(path.join(REPO_ROOT, 'public/mazes/Hallway02/assets', SKY))
    // What three.js r169 has this sky give a white matt face (Electron 44.7, 2026-12-24): +x, -x, +y, -y, +z, -z
    const MEASURED: Rgb[] = [
      [1.474, 1.393, 1.186], [0.557, 0.808, 1.026], [0.724, 0.932, 1.153], [0.352, 0.427, 0.494], [1.495, 1.612, 1.571], [0.574, 0.751, 0.896]
    ]
    const sky = (normal: Vec3) => MEASURED[2 * normal.findIndex(v => Math.abs(v) > 0.99) + (normal.some(v => v < -0.99) ? 1 : 0)]!
    // Where all is square, black is black as well
    const environment = { skybox: { image: SKY } }, files = { [SKY]: bytes }
    expectColors(await build(await mazeOf(blocks(COLORS, { environment }), files)), COLORS, 6, sky)
    // With something round about, what looks to the sides is right on average, and dark things mirror a little of the sky
    const round = blocks(COLORS, { environment })
    round.worlds.room!.objects.push({ type: 'cylinder', id: 'post', radius: 1, height: 5, material: 'white' })
    const built = await build(await mazeOf(round, files)), { white, cue } = COLORS
    expectColors(built, { white: white!, cue: cue! }, 6, sky)
    expect(built.mesh('black').material).toMatchObject({ metalness: 1, roughness: 1 })
    expect(Math.max(...shown(built, 'black', [0, 0, 1], sky))).toBeLessThan(0.001)
  })

  it('walls that look anywhere are alike, under a sky that is bright on one side', async () => {
    // As in a Y-maze: walls turned by 30 and 60 degrees, on the left and on the right
    const turns = [30, 60, 120, 150], file = experiment(turns.map(yaw =>
      ({ type: 'box', id: `wall${yaw}`, size: [20, 9, 1], position: [0, 4.5, -yaw], yaw, material: 'grey' })
    ), { materials: { grey: { color: '#808080' } }, environment: { skybox: { image: 'sky.exr' } } })
    // Bright within 45 degrees of +x: sharper than what lights from four sides can take back everywhere
    const isBright = (x: number, z: number) => x > Math.abs(z)
    const sky = encodeExr(64, 32, Float32Array.from({ length: 64 * 32 * 3 }, (_, i) => {
      const longitude = ((Math.floor(i / 3) % 64 + 0.5) / 64 - 0.5) * 2 * Math.PI
      return isBright(Math.cos(longitude), Math.sin(longitude)) ? 1.2 : 0.2
    }))
    const built = await build(await mazeOf(file, { 'sky.exr': sky }))
    // What three.js has it give: the mean about the direction, by a Gaussian of 0.582 rad (PMREMGenerator.js)
    const given = (normal: Vec3): Rgb => {
      let total = 0, all = 0
      for (let i = 0; i < 128 * 64; i++) {
        const longitude = ((i % 128 + 0.5) / 128 - 0.5) * 2 * Math.PI, latitude = ((Math.floor(i / 128) + 0.5) / 64 - 0.5) * Math.PI
        const [x, y, z] = [Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude), Math.cos(latitude) * Math.sin(longitude)]
        const weight = Math.cos(latitude) * Math.exp(-((Math.acos(Math.max(-1, Math.min(1, x * normal[0] + y * normal[1] + z * normal[2]))) / 0.582) ** 2) / 2)
        total += weight * (isBright(x, z) ? 1.2 : 0.2)
        all += weight
      }
      return [total / all, total / all, total / all]
    }
    for (const yaw of turns) expect(apart(shown(built, `wall${yaw}`, [0, 0, 1], given), rgb('#808080')), `wall${yaw}`).toBeLessThan(4)
  })

  const LIGHTS: Light[] = [
    { type: 'ambient', color: '#ffe0c0', intensity: 1.2 }, { type: 'directional', color: '#ffffff', intensity: 1.5, position: [30, 40, 0] }
  ]
  const lit = (color: string, [x, y]: readonly number[]): Rgb =>
    each(c => rgb(color)[c]! * (rgb('#ffe0c0')[c]! * 1.2 + 1.5 * Math.max(0, 0.6 * x! + 0.8 * y!)) / Math.PI)

  it('light and shade as they are, also under a sky that lights nothing', async () => {
    const materials: Record<string, Material> = { stone: { shading: 'lambert', color: '#908a80' }, chalk: { shading: 'lambert' } }
    const sky = skyOf(height => height > 0 ? [0.3, 0.4, 0.6] : [0.1, 0.08, 0.06])
    // What it gives, by three.js's blur: worked out for the sides, up and down
    const given = ([, y]: Vec3): Rgb => y > 0.9 ? [0.299, 0.398, 0.597] : y < -0.9 ? [0.101, 0.082, 0.063] : [0.2, 0.24, 0.33]
    for (const files of [{}, { 'sky.exr': sky }] as Files[]) {
      const world = { lights: LIGHTS, ...('sky.exr' in files && { environment: { skybox: { image: 'sky.exr' } } }) }
      const built = await build(await mazeOf(blocks(materials, world), files))
      for (const [id, { color = '#ffffff' }] of Object.entries(materials)) {
        for (const side of SIDES) expect(apart(shown(built, id, side, given), lit(color, side)), `${id} on ${side}`).toBeLessThan(6)
      }
    }
    // Black walls mirror nothing where the light comes from above
    const above: Light[] = [{ type: 'ambient', intensity: 2.1 }, { type: 'directional', position: [0, 99, 0] }]
    const coal = blocks({ coal: { shading: 'lambert', color: '#000000' } }, { lights: above, environment: { skybox: { image: 'sky.exr' } } })
    const built = await build(await mazeOf(coal, { 'sky.exr': sky }))
    for (const [x, y, z] of SIDES) if (!y) expect(apart(shown(built, 'coal', [x!, y, z!], given), [0, 0, 0])).toBeLessThan(3)
  })

  it('an unlit cue shows its own colour among lit walls', async () => {
    const materials: Record<string, Material> = { wall: { shading: 'lambert', color: '#908a80' }, cue: { color: '#f0e8d0' } }
    const cue: SceneNode = { type: 'plane', id: 'cue', size: [3, 3], position: [0, 3, -9], material: 'cue' }
    const file = experiment([{ type: 'box', id: 'wall', size: [20, 9, 1], position: [0, 4, -10], material: 'wall' }, cue], { materials, lights: LIGHTS })
    const built = await build(await mazeOf(file))
    expect(apart(shown(built, 'cue', [0, 0, 1]), rgb('#f0e8d0'))).toBeLessThan(3)
    expect(apart(shown(built, 'wall', [0, 0, 1]), lit('#908a80', [0, 0, 1]))).toBeLessThan(3)
  })

  describe('where some things are lit and others are not', () => {
    // White walls and a floor that are always the same, with a lit block and a lit ball between them
    const room = (lights: Light[]) => experiment([
      { type: 'wall', id: 'left', from: [-10, 20], to: [-10, -20], height: 10, material: 'white' },
      { type: 'wall', id: 'right', from: [10, -20], to: [10, 20], height: 10, material: 'white' },
      { type: 'box', id: 'floor', size: [22, 1, 42], position: [0, -0.5, 0], material: 'white' },
      { type: 'box', id: 'block', size: [2, 4, 2], position: [-4, 2, -8], material: 'clay' },
      { type: 'sphere', id: 'ball', radius: 1.5, position: [4, 3, -8], material: 'clay' }
    ], { materials: { white: {}, clay: { shading: 'lambert', color: '#c06a48' } }, lights })
    const clay = (light: Rgb): Rgb => each(c => rgb('#c06a48')[c]! * light[c]!)
    const expectWalls = (built: Built) => {
      for (const [name, side] of [['left', [0, 0, 1]], ['left', [0, 0, -1]], ['right', [0, 0, 1]], ['right', [0, 0, -1]], ['floor', [0, 1, 0]]] as const) {
        expect(apart(shown(built, name, side), [1, 1, 1]), `${name} ${side}`).toBeLessThan(1)
      }
    }

    it('a sun lights the lit ones, and no wall is lighter than another', async () => {
      const built = await build(await mazeOf(room(LIGHTS)))
      expectWalls(built)
      const facing = (share: number): Rgb => clay(each(c => (rgb('#ffe0c0')[c]! * 1.2 + 1.5 * share) / Math.PI))
      // One side of the block has the block's own colour, any that has another light a panel
      for (const [number, side, share] of [[1, [1, 0, 0], 0.6], [2, [-1, 0, 0], 0], [5, [0, 0, 1], 0]] as const) {
        const panel = `block side ${number}`, drawn = built.names.includes(panel) ? shown(built, panel, [0, 0, 1]) : shown(built, 'block', side)
        expect(apart(drawn, facing(share)), panel).toBeLessThan(2)
      }
      // The ball where it faces the sun, and its foot
      expect(apart(shown(built, 'ball', [0.6, 0.8, 0], undefined, await pixelOf(built, 'ball', 0.5, 1 - Math.acos(0.8) / Math.PI)), facing(1))).toBeLessThan(3)
      expect(apart(shown(built, 'ball', [0, -1, 0], undefined, await pixelOf(built, 'ball', 0.5, 0)), facing(0))).toBeLessThan(3)
    })

    it('a lamp does so too, and makes no pool of light on the walls', async () => {
      const lamp: Light = { type: 'point', position: [4, 20, 0], intensity: 1200 }
      const built = await build(await mazeOf(room([lamp])))
      expectWalls(built)
      // The middle of the block's near side, 21 cm from the lamp, and the top and the foot of the ball
      const near = 1200 / Math.PI * 7 / Math.hypot(8, 18, 7) ** 3
      expect(apart(shown(built, 'block side 5', [0, 0, 1], undefined, await pixelOf(built, 'block side 5', 0.5, 0.5)), clay([near, near, near]))).toBeLessThan(3)
      const top = 1200 / Math.PI * 15.5 / Math.hypot(0, 15.5, 8) ** 3
      expect(apart(shown(built, 'ball', [0, 1, 0], undefined, await pixelOf(built, 'ball', 0, 0.999)), clay([top, top, top]))).toBeLessThan(5)
      expect(await pixelOf(built, 'ball', 0, 0)).toEqual([0, 0, 0])
    })

    it('lit walls keep their light if only the floor is unlit, and their black is black', async () => {
      const file = room(LIGHTS), { materials, objects, textures = {} } = file.worlds.room!
      Object.assign(file.worlds.room!, { textures: { ...textures, stripes: { image: 'a.png', period: [4, 40] } } })
      Object.assign(materials!, { bright: { shading: 'lambert', texture: 'stripes' } })
      objects.splice(3)
      for (const wall of objects.slice(0, 2)) Object.assign(wall, { material: 'bright' })
      // An image is here the number of the table it is made with
      const tables: ShadeTables[] = []
      const built = await build(await mazeOf(file, { 'a.png': new Uint8Array(1) }, { decode: async (_, shades) => new Uint8Array([tables.push(shades) - 1]) }))
      expect(apart(shown(built, 'floor', [0, 1, 0]), [1, 1, 1])).toBeLessThan(2)
      for (const [name, z] of [['left', 1], ['left', -1], ['right', 1], ['right', -1]] as const) {
        const { material: { map }, matrixWorld } = built.mesh(name), [table] = new Uint8Array(await bytesAt(map!.name))
        const [black, white] = [0, 255].map(v => each(c => tables[table!]![c]![v]! / 255)), { x } = vector([0, 0, z]).transformDirection(matrixWorld)
        // White is a little darker on the darker side, where v0.3 mirrors less: an image has nothing lighter to make up for it
        expect(apart(shown(built, name, [0, 0, z], undefined, white), lit('#ffffff', [x, 0, 0])), `${name} ${z}`).toBeLessThan(5)
        expect(apart(shown(built, name, [0, 0, z], undefined, black), [0, 0, 0]), `${name} ${z}`).toBeLessThan(3)
      }
    })
  })

  it('a sky that lights the scene goes on lighting it, and standard materials stay as they are', async () => {
    const materials: Record<string, Material> = { steel: { shading: 'standard', color: '#8899aa', roughness: 0.4, metalness: 0.8 }, clay: { shading: 'standard', color: '#a05030' } }
    const file = blocks(materials, { lights: LIGHTS, environment: { skybox: { image: 'sky.exr', lighting: true } } })
    const maze = await mazeOf(file, { 'sky.exr': skyOf(() => [0.4, 0.4, 0.4]) })
    expect(maze.lights.map(({ type, intensity }) => [type, +intensity!.toFixed(6)])).toEqual([['ambient', 1.2], ['directional', 1.5]])
    expect(maze.objects.map(({ material }) => material)).toEqual([
      { color: 0x8899aa, roughness: 0.4, metalness: 0.8 }, { color: 0xa05030, roughness: 1, metalness: 0 }
    ])
  })
})

describe('where things are', () => {
  /** Bright on the right of somebody who looks along -Z, in one column of its 64 */
  const sky = encodeExr(64, 32, Float32Array.from({ length: 64 * 32 * 3 }, (_, i) => Math.floor(i / 3) % 64 === 32 ? 1 : 0))

  it('the world stays where it is, and the list says where the animal has to go', async () => {
    const file = experiment([{ type: 'box', id: 'post', size: [1, 9, 2], position: [30, 6, 4] }], { spawns: { start: { position: [20, 1.5, 4], heading: -90 } } })
    const { mazes: [maze] } = await load(file)
    expect(maze!.objects[0]!.position).toEqual({ x: 30, y: 6, z: 4 })
    expect(maze!._about).toBe('The start is at x 20, y 1.5, z 4, heading -90: write START = (20, 4) and START_HEADING = -1.5708 into the Python experiment.')
    expect((await build(maze!)).eye).toEqual([0, 3.7, 0])
  })

  it('a sky that is turned by 90 degrees shows ahead what it had on the right', async () => {
    const { scene } = await build(await mazeOf(blocks({}, { environment: { skybox: { image: 'sky.exr', yaw: 90 } } }), { 'sky.exr': sky }))
    const { width, data } = (scene.background as THREE.DataTexture).image as unknown as { width: number, data: Uint16Array }
    const bright = Array.from({ length: width }, (_, column) => column).filter(column => THREE.DataUtils.fromHalfFloat(data[4 * (width * 16 + column)]!) > 0.5)
    expect(bright.map(column => column / width)).toEqual([0.25]) // three.js begins at -X, and goes round by -Z
  })
})

describe('what is said', () => {
  const file = () => experiment([
    { type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0], material: 'tiles' },
    { type: 'wall', id: 'askew', from: [0, 0], to: [9, 9], height: 6 }, { type: 'plane', id: 'glass', size: [3, 3], material: 'glass' }
  ], {
    fall: 'none', textures: { tiles: { image: 'a.png', period: [4, 4] } }, materials: { tiles: { texture: 'tiles' }, glass: { opacity: 0.5 } },
    environment: { background: '#777777', fog: { type: 'linear', color: '#777777', near: 10, far: 90 } }
  }, { meta: { title: 'Room', description: 'One room, two walls! And more to say about it.' }, renderer: { anisotropy: 8 } })
  const images = { 'a.png': new Uint8Array(1) }

  it('what one has to know stands in the list, else what it is about, and the rest in the notes', async () => {
    const { mazes: [maze], notes } = await load(file(), images)
    // An older program would show a description over the stimulus
    expect([maze!._about, maze!.description, maze!.fog]).toEqual(['The fog is not drawn here.', undefined, undefined])
    expect(notes).toEqual([
      'The fog is not drawn here.', 'The animal can fall off open edges.', 'glass is drawn opaque.', 'Patterns blur sooner in the distance.'
    ])
    const clear = file()
    delete clear.worlds.room!.environment!.fog
    expect((await load(clear, images)).mazes[0]!._about).toBe('One room, two walls!')
  })

  it('to the stimulus window, that turned walls stop the animal where they are drawn, however fast it runs', async () => {
    const [maze] = (await load(file(), images)).mazes
    expect(maze!._ccd).toBe(true)
    expect(maze!.objects.slice(0, 3).map(({ name, physics }) => [name, physics])).toEqual([
      ['floor', { enabled: true, type: 'static' }], ['askew', { enabled: true, type: 'static' }], ['glass', { enabled: false }]
    ])
  })

  it('what has one brightness all over, if the light is made even', async () => {
    const lamp: Light = { type: 'point', position: [0, 20, 0], intensity: 1200 }
    const lit: Record<string, Material> = { tiles: { shading: 'lambert', texture: 'tiles' }, clay: { shading: 'lambert' } }
    const partly = experiment([
      { type: 'box', id: 'floor', size: [90, 1, 90], position: [0, -0.5, 0] }, { type: 'box', id: 'rug', size: [9, 0.2, 9], position: [0, 0.1, 0], material: 'tiles' },
      { type: 'sphere', id: 'ball', radius: 2, position: [8, 2, 0], material: 'clay' }
    ], { textures: { tiles: { image: 'a.png', period: [4, 4] } }, materials: lit, lights: [lamp] })
    expect((await load(partly, images)).notes).toEqual(['rug is lit evenly.'])
  })

  it('nothing where nothing is lost', async () => {
    const plain = blocks({ wall: { color: '#808080' } })
    expect((await load(plain)).notes).toEqual([])
  })
})
