// Render content from the v0 reference loader (src/render/v0Content.ts): every maze of public/mazes as
// v0.3 builds it, without v0.3's camera rig, through the render host on a stand-in renderer; and
// with the host's own loaders, their load report and the warm-up (plan item REN-8).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildV0Scene, describeScene, placeV0Camera, V0_PLAYER } from '../../../src/compat/v0/index.ts'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import { AssetLoadError, createAssetLoaders, createRenderHost, loadV0Content } from '../../../src/render/index.ts'
import { allMazes, fetchFromPublic, nodeLoaders, readMaze, REPO_ROOT, servedManager, shippedMazes } from '../v0Reference/harness.ts'
import { fakeRendererClass } from './fakeRenderer.ts'

beforeAll(() => {
  vi.stubGlobal('fetch', fetchFromPublic)
  // Node has no createImageBitmap: an image of the right kind, without pixels
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
})

afterAll(() => {
  vi.unstubAllGlobals()
})

const mazes = allMazes()

function hostFor() {
  const { FakeWebGLRenderer } = fakeRendererClass()
  const canvas = { width: 300, height: 150 } as unknown as OffscreenCanvas
  return createRenderHost({
    canvas, width: 1920, height: 1080, pixelRatio: 1, WebGLRenderer: FakeWebGLRenderer,
    presentation: { mode: 'latest', samplePeriodUs: 50_000 }
  })
}

describe.each(mazes)('$name', maze => {
  it("holds v0.3's scene graph without v0.3's camera rig", async () => {
    const config = readMaze(maze)
    const build = await buildV0Scene(structuredClone(config), { aspect: 1, loaders: nodeLoaders })
    const content = await loadV0Content(structuredClone(config), nodeLoaders)

    const expected = describeScene(build.scene, null)
    const rig = expected.children.pop()!
    expect(rig.type).toBe('Object3D') // yaw > pitch > camera, added last (src/compat/v0/scene.ts)
    expect(rig.children[0]!.children[0]!.type).toBe('PerspectiveCamera')
    expect(describeScene(content.scene, null)).toEqual(expected)
    expect(content.scene.getObjectsByProperty('isCamera', true)).toEqual([])

    expect(content.projection).toEqual({ fov: config.camera?.fov || 75, near: 0.1, far: 1000 })
    expect(content.start).toEqual({ x: 0, feetY: 0, z: 0, yaw: 0 })
    expect(content.assets).toEqual(build.assets.map(({ kind, url, loaded, objectIndex }) => ({
      kind, url, loaded, pointer: objectIndex === null ? '/skybox' : `/objects/${objectIndex}/material/map`,
      status: 'loaded', sha256: null, error: null
    })))
    expect(content.assets.every(asset => asset.loaded)).toBe(true)
    expect(content.diagnostics).toEqual(build.diagnostics)
    expect(content.source).toBe('v0')
    expect(content.cues).toEqual(new Map())
  })

  it("loads through the host's loaders with each file's hash, and warms up into a valid ready report", async () => {
    const config = readMaze(maze)
    const loaders = createAssetLoaders({ manager: servedManager })
    const content = await loadV0Content(structuredClone(config), loaders)
    for (const asset of content.assets) {
      const file = readFileSync(path.join(REPO_ROOT, 'public', decodeURIComponent(asset.url)))
      expect(asset).toMatchObject({ loaded: true, status: 'loaded', error: null, sha256: createHash('sha256').update(file).digest('hex') })
    }
    const h = hostFor()
    h.setContent(content)
    const report = await h.warmUp({ refreshHz: 60 })
    expect(linkErrors({ type: 'render.report', t: 0, data: report })).toEqual([])
    expect(report.assets).toHaveLength(new Set(content.assets.map(asset => asset.url)).size)
    expect(report.programs).toBeGreaterThan(0)
    // An image on several objects is on the GPU once (twice if only some of them repeat it)
    const images = new Set(content.assets.map(({ url, pointer }) =>
      `${url} ${config.objects?.[Number(pointer.split('/')[2])]?.material?.repeat ? 'repeated' : 'clamped'}`))
    expect(report.textures).toBe(images.size)

    // A scripted walk of 600 frames, blanked and shown again every 50: nothing compiled or uploaded
    for (let i = 0; i < 600; i++) {
      if (i % 50 === 0) h.setRenderState({ display: (i / 50) % 2 ? 'blank' : 'on' })
      h.setPose({ seq: i + 1, epoch: 0, t_dev_us: (i + 1) * 50_000, x: 0, feetY: 0, z: -40 * Math.sin(i / 100), yaw: 0.6 * Math.sin(i / 40) })
      expect(h.renderFrame().postReadyRise).toBe(false)
    }
    expect(h.info()).toMatchObject({ programs: report.programs, textures: report.textures, postReadyRises: 0 })
  })
})

describe.each(shippedMazes())('$name', maze => {
  it("keeps v0.3's colours and lights; the host makes colour textures sRGB and stops point-light shadows", async () => {
    const config: V0SceneConfig = readMaze(maze)
    const content = await loadV0Content(structuredClone(config), nodeLoaders)
    const h = hostFor()
    const policy = h.setContent(content)

    const objects = config.objects ?? []
    const meshes = content.scene.children.filter((child): child is THREE.Mesh => (child as THREE.Mesh).isMesh)
    expect(meshes).toHaveLength(objects.length)
    meshes.forEach((mesh, i) => {
      const material = mesh.material as THREE.MeshStandardMaterial
      // v0.3's `||` default: colour 0 and no colour are both drawn white (v0 quirk 3)
      expect(material.color.getHex()).toBe(objects[i]!.material?.color || 0xffffff)
      if (objects[i]!.material?.map) expect(material.map?.colorSpace).toBe(THREE.SRGBColorSpace)
      else expect(material.map).toBeNull()
    })
    const pointShadowsAsked = (config.lights ?? []).filter(light => light.type === 'point' && light.castShadow).length
    expect(policy).toEqual({ colorMaps: objects.filter(object => object.material?.map).length, pointLightShadowsOff: pointShadowsAsked })
    const lights = content.scene.children.filter((child): child is THREE.Light => (child as THREE.Light).isLight)
    expect(lights.filter(light => (light as THREE.PointLight).isPointLight && light.castShadow)).toEqual([])
    expect(lights.map(light => [light.type, light.color.getHex(), light.intensity]))
      .toEqual((config.lights ?? []).map(light => [
        { ambient: 'AmbientLight', directional: 'DirectionalLight', point: 'PointLight' }[light.type], light.color, light.intensity
      ]))
    // The sky stays linear: it is not a colour texture of a material
    if (config.skybox) {
      expect((content.scene.background as THREE.Texture).colorSpace).not.toBe(THREE.SRGBColorSpace)
      expect(content.scene.environment).toBe(content.scene.background)
    }
  })
})

describe('an asset that does not load', () => {
  it('gives an error naming its pointer, not a flat colour or a missing sky', async () => {
    const config: V0SceneConfig = readMaze(mazes.find(maze => maze.name === 'Hallway02')!)
    const textured = (config.objects ?? []).findIndex(object => object.material?.map)
    config.objects![textured]!.material!.map = 'assets/missing.jpg'
    config.skybox = 'assets/missing.exr'
    const content = await loadV0Content(config, createAssetLoaders({ manager: servedManager }))
    // The v0 reference loader goes on, as v0.3 did ...
    expect(content.diagnostics.join(' ')).toMatch(/failed to load/)
    // ... and the host refuses to warm it up
    const h = hostFor()
    h.setContent(content)
    const error = await h.warmUp().catch(e => e)
    expect(error).toBeInstanceOf(AssetLoadError)
    expect((error as AssetLoadError).assets.map(asset => [asset.pointer, asset.status, asset.error])).toEqual([
      ['/skybox', 'failed', 'HTTP 404 Not Found'],
      [`/objects/${textured}/material/map`, 'failed', 'HTTP 404 Not Found']
    ])
    expect(h.ready).toBe(false)
  })
})

it("shows v0.3's view: the host's camera for a pose is v0.3's camera for the same body", async () => {
  const build = await buildV0Scene({ objects: [] }, { aspect: 1920 / 1080, loaders: nodeLoaders })
  const h = hostFor()
  h.setContent(await loadV0Content({ objects: [] }, nodeLoaders))
  await h.warmUp()
  const radius = V0_PLAYER.shape.radius
  for (const [x, feetY, z, yaw] of [[0, 0, 0, 0], [1.25, 0, -30, 0.7], [-19, 0, 69.9, -2.5], [3, 7.25, 1, 3.1]]) {
    // v0.3 places its rig at the player ball's centre, a radius above the feet (:231-240)
    placeV0Camera(build.rig, { x, y: feetY + radius, z }, yaw)
    build.scene.updateMatrixWorld(true)
    h.setPose({ seq: 1, epoch: 0, t_dev_us: 0, x, feetY, z, yaw })
    h.renderFrame()
    const v03 = { position: build.camera.getWorldPosition(new THREE.Vector3()), quaternion: build.camera.getWorldQuaternion(new THREE.Quaternion()) }
    const ours = { position: h.camera.getWorldPosition(new THREE.Vector3()), quaternion: h.camera.getWorldQuaternion(new THREE.Quaternion()) }
    expect(ours.position.distanceTo(v03.position)).toBeLessThan(1e-12)
    expect(Math.abs(ours.quaternion.dot(v03.quaternion))).toBeCloseTo(1, 12)
    expect([h.camera.fov, h.camera.near, h.camera.far]).toEqual([build.camera.fov, build.camera.near, build.camera.far])
  }
})
