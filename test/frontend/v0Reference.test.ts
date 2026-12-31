// The v0 reference loader (src/compat/v0), which builds what every page of v0.3's control window and the stimulus window
// show, against the record of the loader that it took the place of.
//
// v0Reference/golden/ holds what v0.3's own loader, which stood in PythonCustomScene.vue until f7fe482, made of the
// shipped mazes and of two made-up ones: the scene graph with transforms, materials, textures, lights and camera, the
// renderer settings, and the Rapier bodies and colliders. Nothing can write these files anew: a difference is a mistake
// here, or a change of what the animals of all experiments see.
//
// Not compared (see v0Reference/harness.ts): JPEG pixels and sizes (Node has no <img>), what the GPU
// draws (test/render/liveView.mjs does), and anything after setup (frames, resizes, the physics simulation).
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as THREE from 'three'
import ts from 'typescript'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildV0Scene, describeScene, placeV0Camera, v0Physics } from '../../src/compat/v0/index.ts'
import type { V0SceneConfig } from '../../src/compat/v0/index.ts'
import {
  allMazes, fetchFromPublic, nodeLoaders, readMaze, recordPort, REPO_ROOT, shippedMazes, viaJson, WINDOW
} from './v0Reference/harness.ts'
import type { LoaderRecord } from './v0Reference/harness.ts'

const goldenFile = (name: string) => path.join(import.meta.dirname, 'v0Reference', 'golden', `${name}.json`)
/** What v0.3's own loader made of a maze */
const golden = (name: string): LoaderRecord => JSON.parse(readFileSync(goldenFile(name), 'utf8'))

beforeAll(() => { vi.stubGlobal('fetch', fetchFromPublic) })

afterAll(() => {
  vi.unstubAllGlobals()
})

const mazes = allMazes()

/** Each solid sits at its mesh's position and carries the rotation v0.3's collider drops */
async function expectSolidsAtTheirMeshes(config: V0SceneConfig) {
  const { meshes } = await buildV0Scene(structuredClone(config), { aspect: 1, loaders: nodeLoaders })
  const { solids } = v0Physics(config)
  expect(solids).toHaveLength(meshes.filter(({ objectIndex }) => config.objects![objectIndex]!.physics?.enabled).length)
  for (const solid of solids) {
    const { mesh } = meshes.find(entry => entry.objectIndex === solid.objectIndex)!
    expect(solid.position).toEqual([mesh.position.x, mesh.position.y, mesh.position.z])
    expect(solid.meshRotation).toEqual([mesh.rotation.x, mesh.rotation.y, mesh.rotation.z])
  }
}

it('there is a record of every maze that ships with the app', () => {
  expect(shippedMazes().filter(({ name }) => !existsSync(goldenFile(name)))).toEqual([])
})

it.each(mazes.filter(({ name }) => existsSync(goldenFile(name))))("$name is built as v0.3's own loader did", async maze => {
  expect(viaJson(await recordPort(readMaze(maze), maze.file))).toEqual(golden(maze.name))
})

it.each(mazes)("$name: each solid has its mesh's position and rotation", maze => expectSolidsAtTheirMeshes(readMaze(maze)))

it("reports Example01's sphere as a dynamic body", () => {
  const physics = v0Physics(readMaze(mazes.find(maze => maze.name === 'Example01')!))
  expect(physics.solids.map(solid => [solid.name, solid.body, solid.shape.kind])).toEqual([
    ['floor', 'fixed', 'cuboid'],
    ['sphere', 'dynamic', 'ball']
  ])
  expect(physics.diagnostics).toEqual(['object 1 (sphere): dynamic body; in v0.3 it falls under gravity -500'])
})

describe('quirks (src/compat/v0/README.md)', () => {
  const box = { type: 'box', width: 2, height: 1, depth: 4 }
  const quirky: V0SceneConfig = {
    _basePath: 'mazes/Hallway04/',
    camera: { fov: 0, position: { x: 5, y: 5, z: 5 }, near: 1, far: 10 },
    lights: [
      { type: 'point', color: 0xff0000, intensity: 2, position: { x: 1, y: 2, z: 3 }, castShadow: true, distance: 60, decay: 1 },
      { type: 'hemisphere', color: 0x00ff00 },
      { type: 'directional', position: { x: 0, y: 10, z: 0 } }
    ],
    objects: [
      { name: 'black', geometry: box, material: { color: 0, roughness: 0, metalness: 0.5 }, physics: { enabled: true, friction: 0 } },
      { name: 'rotated', geometry: box, rotation: { x: 0, y: Math.PI / 4, z: 0 }, position: { x: 3, y: 0.5, z: -2 }, physics: { enabled: true, type: 'static' } },
      { name: 'zero size', geometry: { type: 'box', width: 0, height: 0, depth: 0 }, physics: { enabled: true, restitution: 0.25 } },
      { name: 'cone', geometry: { type: 'cylinder', radiusTop: 0.2, radiusBottom: 1, height: 2 }, physics: { enabled: true, type: 'kinematic' } },
      { name: 'plane', geometry: { type: 'plane', width: 5 }, position: { x: -1, y: 0.25, z: 7 }, physics: { enabled: true, type: 'dynamic' } },
      { name: 'missing texture', geometry: box, material: { map: 'assets/missing.jpg', repeat: { x: 2, y: 2 } } },
      { name: 'textured', geometry: box, material: { map: 'assets/Chess_Pattern.jpg', repeat: { x: 2, y: 3 } }, castShadow: true }
    ]
  } as V0SceneConfig   // the extra camera and light keys are what v0.3 ignores

  const built = async (config: V0SceneConfig, name = '') => viaJson(await recordPort(config, name))

  it('are reproduced as v0.3 built them', async () => {
    const record = await built(quirky, 'quirks')
    expect(record).toEqual(golden('quirks'))
    const meshes = record.scene.children.filter(node => node.type === 'Mesh')
    const material = (index: number) => meshes[index].material as Record<string, any>

    // `||` defaults: colour 0 is white, roughness 0 is 1, size 0 is 1, fov 0 is 75, friction 0 is 0.5;
    // the JSON's camera position, near and far are ignored
    expect(material(0).color.hex).toBe('#ffffff')
    expect(material(0).roughness).toBe(1)
    expect(meshes[2].geometry!.parameters).toMatchObject({ width: 1, height: 1, depth: 1 })
    const camera = record.scene.children.at(-1)!.children[0].children[0]
    expect(camera.camera).toMatchObject({ fov: 75, near: 0.1, far: 1000, aspect: WINDOW.innerWidth / WINDOW.innerHeight })
    expect(camera.position).toEqual([0, 1.6, 0])
    expect(record.physics.colliders[0].friction).toBe(0.5)

    // The collider drops the rotation the mesh has
    expect(meshes[1].rotation.slice(0, 3)).toEqual([0, Math.PI / 4, 0])
    expect(record.physics.colliders[1].rotation).toEqual([0, 0, 0, 1])

    // Cylinder collider: radiusTop only; any type but 'dynamic' is fixed
    expect(record.physics.colliders[3].shape).toEqual({ type: 'Cylinder', halfHeight: 1, radius: Math.fround(0.2) })
    expect(record.physics.bodies.slice(0, 5).map(body => body.type)).toEqual(['Fixed', 'Fixed', 'Fixed', 'Fixed', 'Dynamic'])

    // An unsupported geometry has no mesh but, with physics, a body without a collider
    expect(meshes).toHaveLength(6)
    expect(record.physics.bodies).toHaveLength(6)        // five scene bodies and the player
    expect(record.physics.colliders.map(collider => collider.body)).toEqual([0, 1, 2, 3, 5])
    expect(v0Physics(quirky).bodiesWithoutCollider)
      .toEqual([{ objectIndex: 4, name: 'plane', body: 'dynamic', position: [-1, 0.25, 7] }])

    // Point lights: range 50 and decay 2 whatever the JSON says; unsupported light types are skipped
    const lights = record.scene.children.filter(node => node.light)
    expect(lights.map(node => node.type)).toEqual(['PointLight', 'DirectionalLight'])
    expect(lights[0].light).toMatchObject({ distance: 50, decay: 2 })
    expect(lights[0].castShadow).toBe(true)
    expect(lights[1].light!.target).toEqual({ position: [0, 0, 0], inSceneGraph: false })

    // A texture that fails to load leaves the flat colour; textures are not marked sRGB
    expect(material(4).maps).toEqual({})
    expect(material(5).maps.map).toMatchObject({ label: '/mazes/Hallway04/assets/Chess_Pattern.jpg', repeat: [2, 3], wrapS: THREE.RepeatWrapping, colorSpace: '' })

    // Renderer: ACES tone mapping requested in the constructor, shadows always on, pixel ratio never set
    expect(record.renderer).toEqual({
      canvas: 'the scene canvas',
      parameters: { antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1 },
      calls: [['setSize', WINDOW.innerWidth, WINDOW.innerHeight, true]],
      writes: [['shadowMap.enabled', true], ['physicallyCorrectLights', true]]
    })
  })

  it("gives each solid its mesh's position and rotation", () => expectSolidsAtTheirMeshes(quirky))

  it('sphere and cylinder sizes 0 become 1; a texture without repeat is not set to repeat', async () => {
    const zeroCylinder = { type: 'cylinder', radiusTop: 0, radiusBottom: 0, height: 0 }
    const record = await built({
      _basePath: 'mazes/Hallway04/',
      lights: [],
      objects: [
        { name: 'zero ball', geometry: { type: 'sphere', radius: 0 }, physics: { enabled: true } },
        { name: 'zero cylinder', geometry: zeroCylinder, physics: { enabled: true } },
        { name: 'no repeat', geometry: { type: 'box' }, material: { map: 'assets/Chess_Pattern.jpg' } }
      ]
    }, 'sizes')
    expect(record).toEqual(golden('sizes'))
    const meshes = record.scene.children.filter(node => node.type === 'Mesh')
    expect(meshes[0].geometry!.parameters).toMatchObject({ radius: 1, widthSegments: 32 })
    expect(meshes[1].geometry!.parameters).toMatchObject({ radiusTop: 1, radiusBottom: 1, height: 1 })
    expect(record.physics.colliders.slice(0, 2).map(collider => collider.shape))
      .toEqual([{ type: 'Ball', radius: 1 }, { type: 'Cylinder', halfHeight: 0.5, radius: 1 }])
    expect((meshes[2].material as Record<string, any>).maps.map)
      .toMatchObject({ wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, repeat: [1, 1] })
  })

  it('the eye is 3.2 above the player body: 3.7 at the start', async () => {
    const record = await built({ ...quirky, lights: [] })
    expect(record.scene.children.filter(node => node.light)).toEqual([])   // an empty list stays empty
    expect(record.scene.camera!.worldPosition).toEqual([0, 0.5 + 1.6 + 1.6, 0])
    expect(record.scene.camera!.worldDirection).toEqual([0, 0, -1])
  })

  it('without a lights key, v0.3 adds an ambient and a directional light', async () => {
    const { lights: _ignored, ...config } = quirky
    const record = await built(config)
    expect(record.scene.children.filter(node => node.light).map(node => [node.type, node.light!.intensity, node.castShadow]))
      .toEqual([['AmbientLight', 0.5, false], ['DirectionalLight', 1, true]])
  })

  it('fog is ignored', async () => {
    const foggy = { ...quirky, fog: { enabled: true, type: 'linear', color: 0xffffff, near: 5, far: 60 } } as V0SceneConfig
    expect(await built(foggy, 'quirks')).toEqual(golden('quirks'))
  })

  it('the port lists the assets and what it skipped', async () => {
    const build = await buildV0Scene(structuredClone(quirky), { aspect: 1, loaders: nodeLoaders })
    expect(build.assets).toEqual([
      { kind: 'texture', url: '/mazes/Hallway04/assets/missing.jpg', objectIndex: 5, loaded: false },
      { kind: 'texture', url: '/mazes/Hallway04/assets/Chess_Pattern.jpg', objectIndex: 6, loaded: true }
    ])
    expect(build.diagnostics).toEqual([
      "light type 'hemisphere' is not supported, skipped",
      "object 4 (plane): geometry type 'plane' is not supported, skipped",
      'object 5 (missing texture): texture assets/missing.jpg failed to load, flat colour used: no file for /mazes/Hallway04/assets/missing.jpg under public/'
    ])
    expect(v0Physics(quirky).diagnostics).toEqual(["object 4 (plane): dynamic body without a collider (geometry type 'plane')"])
  })

  it('a skybox that fails to load leaves no background instead of hanging (deviation 1)', async () => {
    const build = await buildV0Scene({ ...quirky, skybox: 'assets/missing.exr' }, { aspect: 1, loaders: nodeLoaders })
    expect(build.scene.background).toBeNull()
    expect(build.scene.environment).toBeNull()
    expect(build.assets[0]).toEqual({ kind: 'skybox', url: '/mazes/Hallway04/assets/missing.exr', objectIndex: null, loaded: false })
    expect(build.diagnostics[0]).toMatch(/^skybox assets\/missing\.exr failed to load, no background \(v0\.3 hangs\)/)
  })
})

it("places the camera rig as v0.3's frame loop did", async () => {
  const build = await buildV0Scene({ objects: [] }, { aspect: 1, loaders: nodeLoaders })
  const eye = build.camera, heading = new THREE.Euler()
  for (const [x, y, z, theta] of [[0, 0.5, 0, 0], [1.25, 0.5, -30, 0.7], [-19, 0.49, 69.9, -2.5], [3, 2, 1, Number.NaN]] as const) {
    placeV0Camera(build.rig, { x, y, z }, theta)
    build.scene.updateMatrixWorld(true)
    expect(eye.getWorldPosition(new THREE.Vector3()).toArray()).toEqual([x, y + 1.6 + 1.6, z])
    expect(heading.setFromRotationMatrix(eye.matrixWorld, 'YXZ').toArray().slice(0, 3)).toEqual([0, theta || 0, 0].map(angle => expect.closeTo(angle, 9)))
  }
})

it("describeScene reports a camera's projection matrix as stored, even when out of date", () => {
  const scene = new THREE.Scene()
  const updated = new THREE.PerspectiveCamera(75, 2, 0.1, 1000)
  const stale = new THREE.PerspectiveCamera()
  Object.assign(stale, { fov: 75, aspect: 2, far: 1000 })   // without updateProjectionMatrix()
  scene.add(updated, stale)
  const [described, staleDescribed] = describeScene(scene, null).children.map(node => node.camera!)
  expect({ ...staleDescribed, projectionMatrix: null }).toEqual({ ...described, projectionMatrix: null })
  expect(staleDescribed.projectionMatrix).not.toEqual(described.projectionMatrix)
})

// The port also runs without Vitest's transform: plain Node strips the types (README.md, "Running
// in Node"). Skipped on a Node without type stripping (before 22.6).
const nodeStripsTypes = process.allowedNodeEnvironmentFlags.has('--experimental-strip-types')

it.skipIf(!nodeStripsTypes)('builds the same scenes and solids in plain Node', async () => {
  const port = pathToFileURL(path.join(REPO_ROOT, 'src', 'compat', 'v0', 'index.ts')).href
  const inputs = mazes.map(maze => ({ file: path.join(REPO_ROOT, maze.file), basePath: maze.basePath }))
  const script = `
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { buildV0Scene, describeScene, v0Physics } from ${JSON.stringify(port)}
const loaders = { texture: async () => new THREE.Texture(), skybox: async () => new THREE.Texture() }
const results = []
for (const { file, basePath } of ${JSON.stringify(inputs)}) {
  const config = { ...JSON.parse(readFileSync(file, 'utf8')), _basePath: basePath }
  const build = await buildV0Scene(config, { aspect: 16 / 9, loaders })
  const scene = describeScene(build.scene, build.camera)
  results.push({ scene, diagnostics: build.diagnostics, physics: v0Physics(config) })
}
process.stdout.write(JSON.stringify(results))`
  const output = execFileSync(process.execPath,
    ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script],
    { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: Infinity })

  // The same build under Vitest
  const loaders = { texture: async () => new THREE.Texture(), skybox: async () => new THREE.Texture() }
  const expected = []
  for (const maze of mazes) {
    const config = readMaze(maze)
    const build = await buildV0Scene(config, { aspect: 16 / 9, loaders })
    const scene = describeScene(build.scene, build.camera)
    expected.push({ scene, diagnostics: build.diagnostics, physics: v0Physics(config) })
  }
  expect(JSON.parse(output)).toEqual(viaJson(expected))
})

describe('DOM-free', () => {
  const dir = path.join(REPO_ROOT, 'src', 'compat', 'v0')
  const files = readdirSync(dir).filter(name => name.endsWith('.ts')).map(name => path.join(dir, name))
  const BANNED = new RegExp(`\\b(${[
    'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage', 'indexedDB',
    'alert', 'Image', 'HTMLElement', 'HTMLCanvasElement', 'HTMLImageElement', 'requestAnimationFrame',
    'cancelAnimationFrame', 'addEventListener', 'removeEventListener', 'getComputedStyle',
    'devicePixelRatio', 'innerWidth', 'innerHeight', 'createElement', 'createElementNS',
    'TextureLoader', 'ImageLoader'
  ].join('|')})\\b`, 'g')

  it('src/compat/v0 names no DOM globals or DOM-bound loaders (comments aside)', () => {
    const found = files.flatMap(file => {
      const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      return [...code.matchAll(BANNED)].map(match => `${path.basename(file)}: ${match[0]}`)
    })
    expect(found).toEqual([])
  })

  // three's types (@types/three) name DOM types such as HTMLCanvasElement; skipLibCheck leaves
  // declaration files unchecked, so only this folder's own code is held to the ES2022 library
  it('src/compat/v0 type-checks without the DOM library', () => {
    const program = ts.createProgram(files, {
      lib: ['lib.es2022.d.ts'], types: [], strict: true, noEmit: true, skipLibCheck: true,
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true, allowJs: true, verbatimModuleSyntax: true, erasableSyntaxOnly: true
    } as ts.CompilerOptions)
    const errors = ts.getPreEmitDiagnostics(program)
      .map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
    expect(errors).toEqual([])
  }, 120_000)
})
