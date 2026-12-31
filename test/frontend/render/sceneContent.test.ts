// Render content from compiled experiments (src/render/sceneContent.ts, plan item TS-07): the texture
// coordinates of every face in world units, the material classes, the scene graph against the compiled
// form, lights that take effect, images loaded with their pointers and hashes, and the render host
// warming the content up and drawing it on the stand-in renderer (Node has no WebGL).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { WebGLGeometries } from 'three/src/renderers/webgl/WebGLGeometries.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import type {
  CompiledExperiment, CompiledMaterial, CompiledTexture, PrimitiveShape, Vec2, Vec3
} from '../../../src/compiler/ir.ts'
import { valueAt } from '../../../src/experiment/diagnostics.ts'
import type { ExperimentFile, SceneNode, World } from '../../../src/experiment/types.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import {
  AssetLoadError, buildScene, createAssetLoaders, createPrimitiveGeometry, createRenderHost,
  createSceneMaterial, disposeContent, EXPERIMENT_PROJECTION, loadSceneContent, loadV0Content, setUpTexture
} from '../../../src/render/index.ts'
import type { AssetLoaders, RenderContent } from '../../../src/render/index.ts'
import {
  fetchFromPublic, nodeLoaders, readMaze, REPO_ROOT, servedManager, shippedMazes
} from '../v0Reference/harness.ts'
import { fakeRendererClass } from './fakeRenderer.ts'

function scene(world: Partial<World>, more: Partial<ExperimentFile> = {}): ExperimentFile {
  return {
    format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' }, initialWorld: 'main', ...more,
    worlds: { main: { fall: 'none', objects: [], spawns: { start: { position: [0, 0, 0] } }, ...world } }
  }
}
function compiled(world: Partial<World>, more: Partial<ExperimentFile> = {}): CompiledExperiment {
  const { ir, diagnostics } = compileExperiment(scene(world, more), { rapierVersion: '0.14.0' })
  const errors = diagnostics.filter(d => d.severity === 'error')
  if (!ir || errors.length) throw new Error(JSON.stringify(errors))
  return ir
}

// ---- geometry ----

interface Vertex { p: THREE.Vector3, n: THREE.Vector3, uv: THREE.Vector2 }

/** The triangles of a geometry, as their three vertices. */
function triangles(geometry: THREE.BufferGeometry): [Vertex, Vertex, Vertex][] {
  const attribute = (name: string) => geometry.getAttribute(name) as THREE.BufferAttribute
  const at = (i: number): Vertex => ({
    p: new THREE.Vector3().fromBufferAttribute(attribute('position'), i),
    n: new THREE.Vector3().fromBufferAttribute(attribute('normal'), i),
    uv: new THREE.Vector2().fromBufferAttribute(attribute('uv'), i)
  })
  const index = geometry.getIndex()!
  return Array.from({ length: index.count / 3 }, (_, t) =>
    [0, 1, 2].map(k => at(index.getX(3 * t + k))) as [Vertex, Vertex, Vertex])
}

/** How far one goes over a triangle, in cm, as u or v grows by 1: along the texture's rows and columns. */
function tileVectors([a, b, c]: [Vertex, Vertex, Vertex]): [THREE.Vector3, THREE.Vector3] {
  const e1 = b.p.clone().sub(a.p), e2 = c.p.clone().sub(a.p)
  const [du1, dv1, du2, dv2] = [b.uv.x - a.uv.x, b.uv.y - a.uv.y, c.uv.x - a.uv.x, c.uv.y - a.uv.y]
  const det = du1 * dv2 - du2 * dv1
  return [
    e1.clone().multiplyScalar(dv2 / det).addScaledVector(e2, -dv1 / det),
    e2.clone().multiplyScalar(du1 / det).addScaledVector(e1, -du2 / det)
  ]
}

/** Which way is up on a face with this normal: +Y, on a top straight ahead (-Z), on a bottom +Z. */
const upOf = ({ y }: THREE.Vector3): THREE.Vector3 =>
  Math.abs(y) < 0.5 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, -Math.sign(y))

/** Checks every vertex of flat faces: u and v are its distances from the face's lower left corner. */
function checkFlatFaces(geometry: THREE.BufferGeometry, period: Vec2 | null, faces: number) {
  const byFace = new Map<string, Vertex[]>()
  for (const vertex of triangles(geometry).flat()) {
    const key = vertex.n.toArray().map(Math.round).join()
    byFace.set(key, [...(byFace.get(key) ?? []), vertex])
  }
  expect(byFace.size).toBe(faces)
  for (const [key, vertices] of byFace) {
    const n = vertices[0]!.n, up = upOf(n), right = up.clone().cross(n)
    const across = vertices.map(v => v.p.dot(right)), high = vertices.map(v => v.p.dot(up))
    const left = Math.min(...across), bottom = Math.min(...high)
    const [w, h] = period ?? [Math.max(...across) - left, Math.max(...high) - bottom]
    vertices.forEach((v, i) => {
      expect(v.uv.x, `face ${key}: u`).toBeCloseTo((across[i]! - left) / w, 5)
      expect(v.uv.y, `face ${key}: v`).toBeCloseTo((high[i]! - bottom) / h, 5)
    })
  }
}

describe('createPrimitiveGeometry', () => {
  it('lays the texture on every face of a box from its lower left corner, in tiles of the period', () => {
    for (const size of [[40, 10, 1], [3.5, 12, 80]] as Vec3[]) {
      checkFlatFaces(createPrimitiveGeometry({ kind: 'box', size }, [10, 4]), [10, 4], 6)
      checkFlatFaces(createPrimitiveGeometry({ kind: 'box', size }, null), null, 6)
    }
    // spelled out for one face: a wall 40 wide and 10 high shows 4 tiles across and 2.5 up
    const wall = triangles(createPrimitiveGeometry({ kind: 'box', size: [40, 10, 1] }, [10, 4])).flat()
    const front = wall.filter(({ n }) => n.z > 0.5)
    const corner = (x: number, y: number) => front.find(({ p }) => p.x === x && p.y === y)!.uv.toArray()
    expect([corner(-20, -5), corner(20, -5)]).toEqual([[0, 0], [4, 0]])
    expect([corner(-20, 5), corner(20, 5)]).toEqual([[0, 2.5], [4, 2.5]])
  })

  it('makes a panel that faces its own +Z', () => {
    for (const period of [[7, 3], null] as Array<Vec2 | null>) {
      const geometry = createPrimitiveGeometry({ kind: 'plane', size: [30, 20] }, period)
      checkFlatFaces(geometry, period, 1)
      for (const [a, b, c] of triangles(geometry)) {
        const facing = b.p.clone().sub(a.p).cross(c.p.clone().sub(a.p)).normalize()
        expect(facing.distanceTo(new THREE.Vector3(0, 0, 1))).toBe(0)
      }
    }
  })

  it('gives a texture the same size on every shape, large or small', () => {
    const period: Vec2 = [10, 4]
    const shapes: PrimitiveShape[] = [
      { kind: 'box', size: [200, 10, 1] }, { kind: 'box', size: [2, 3, 4] }, { kind: 'plane', size: [25, 15] },
      { kind: 'cylinder', radius: 2, height: 10 }, { kind: 'cylinder', radius: 20, height: 40 }
    ]
    for (const shape of shapes) {
      for (const triangle of triangles(createPrimitiveGeometry(shape, period))) {
        const [across, up] = tileVectors(triangle)
        // round sides are drawn as flat strips, a little shorter than the arc
        expect(Math.abs(across.length() / period[0] - 1), shape.kind).toBeLessThan(0.002)
        expect(Math.abs(up.length() / period[1] - 1), shape.kind).toBeLessThan(0.002)
        expect(Math.abs(across.dot(up))).toBeLessThan(1e-3)
        // u to the right and v up as seen from outside, never mirrored
        expect(across.clone().cross(up).dot(triangle[0].n)).toBeGreaterThan(0)
      }
    }
  })

  it("unrolls a cylinder's side from +Z toward +X, and lays its caps like a box's top and bottom", () => {
    const r = 5, height = 12
    for (const period of [[4, 3], null] as Array<Vec2 | null>) {
      const geometry = createPrimitiveGeometry({ kind: 'cylinder', radius: r, height }, period)
      const vertices = triangles(geometry).flat()
      const [w, h] = period ?? [2 * Math.PI * r, height]
      const [cw, ch] = period ?? [2 * r, 2 * r]
      let seen = 0
      for (const { p, n, uv } of vertices) {
        if (Math.abs(n.y) < 0.5) {
          const angle = (Math.atan2(p.x, p.z) + 2 * Math.PI) % (2 * Math.PI)
          const turns = (uv.x * w - angle * r) / (2 * Math.PI * r) // the seam is both 0 and a full turn
          expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-5)
          expect(uv.y).toBeCloseTo((p.y + height / 2) / h, 5)
        } else {
          seen++
          expect(uv.x).toBeCloseTo((p.x + r) / cw, 5)
          expect(uv.y).toBeCloseTo((n.y > 0 ? r - p.z : r + p.z) / ch, 5)
        }
      }
      expect(seen).toBeGreaterThan(100)
    }
  })

  it('wraps a ball at its true size around the equator and from pole to pole', () => {
    const r = 6, period: Vec2 = [5, 2]
    const geometry = createPrimitiveGeometry({ kind: 'sphere', radius: r }, period)
    const vertices = triangles(geometry).flat()
    for (const { p, uv } of vertices) {
      const latitude = Math.acos(Math.max(-1, Math.min(1, -p.y / r))) // from the lower pole
      expect(uv.y).toBeCloseTo((latitude * r) / period[1], 3)
    }
    const equator = vertices.filter(v => Math.abs(v.p.y) < 1e-4)
    expect(equator.length).toBeGreaterThan(0)
    for (const { p, uv } of equator) {
      const angle = (Math.atan2(p.z, -p.x) + 2 * Math.PI) % (2 * Math.PI) // from -X toward +Z
      const turns = (uv.x * period[0]) / (2 * Math.PI * r) - angle / (2 * Math.PI)
      expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-5)
    }
    // without a period: the image once around, as three.js lays it
    const once = triangles(createPrimitiveGeometry({ kind: 'sphere', radius: r }, null)).flat()
    const all = once.flatMap(({ uv }) => uv.toArray())
    expect([Math.min(...all), Math.max(...all)]).toEqual([0, 1])
  })

  it('has the shape and size of the compiled form, its faces turned outward', () => {
    const cases: Array<[PrimitiveShape, Vec3]> = [
      [{ kind: 'box', size: [4, 5, 6] }, [4, 5, 6]], [{ kind: 'plane', size: [4, 5] }, [4, 5, 0]],
      [{ kind: 'cylinder', radius: 3, height: 8 }, [6, 8, 6]], [{ kind: 'sphere', radius: 2.5 }, [5, 5, 5]]
    ]
    for (const [shape, size] of cases) {
      const geometry = createPrimitiveGeometry(shape, [3, 3])
      geometry.computeBoundingBox()
      const { min, max } = geometry.boundingBox!
      max.toArray().forEach((v, i) => expect(v).toBeCloseTo(size[i]! / 2, 5))
      min.toArray().forEach((v, i) => expect(v).toBeCloseTo(-size[i]! / 2, 5))
      if (shape.kind === 'plane') continue
      for (const [a, b, c] of triangles(geometry)) {
        const facing = b.p.clone().sub(a.p).cross(c.p.clone().sub(a.p))
        const middle = a.p.clone().add(b.p).add(c.p)
        expect(facing.dot(middle)).toBeGreaterThan(0)
      }
    }
  })

  it('draws round sides to within the 0.02 cm skin of the true circle, up to the largest ball', () => {
    for (const radius of [0.3, 1, 4, 10, 20, 60]) {
      const shapes: PrimitiveShape[] = [{ kind: 'cylinder', radius, height: 1 }, { kind: 'sphere', radius }]
      for (const shape of shapes) {
        // the middle of each strip of the widest ring is where the drawn shape is furthest inside
        const ring = triangles(createPrimitiveGeometry(shape, null)).flat().map(({ p }) => p)
          .filter(({ x, z }) => Math.hypot(x, z) > radius * (1 - 1e-6))
        const angles = ring.map(({ x, z }) => Math.atan2(x, z)).sort((a, b) => a - b)
        const widest = Math.max(...angles.slice(1).map((v, i) => v - angles[i]!))
        expect(radius * (1 - Math.cos(widest / 2)), `${shape.kind} ${radius}`).toBeLessThan(0.0201)
      }
    }
  })
})

// ---- materials ----

describe('createSceneMaterial', () => {
  const full: CompiledMaterial = {
    shading: 'unlit', color: '#336699', texture: null, opacity: 1, side: 'front', emissive: '#110000',
    roughness: 0.4, metalness: 0.25
  }

  it('is unlit unless it is asked for more', () => {
    const plain = createSceneMaterial(null, null) as THREE.MeshBasicMaterial
    expect(plain).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(plain).toMatchObject({ map: null, transparent: false, side: THREE.FrontSide })
    expect(plain.color.getHex()).toBe(0xffffff)

    const texture = new THREE.Texture()
    const unlit = createSceneMaterial(full, texture) as THREE.MeshBasicMaterial
    expect(unlit).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(unlit.color.getHexString()).toBe('336699') // sRGB in, sRGB out
    expect(unlit.map).toBe(texture)

    const lambert = createSceneMaterial({ ...full, shading: 'lambert' }, texture) as THREE.MeshLambertMaterial
    expect(lambert).toBeInstanceOf(THREE.MeshLambertMaterial)
    expect([lambert.color.getHexString(), lambert.emissive.getHexString()]).toEqual(['336699', '110000'])
    expect(lambert.map).toBe(texture)

    const standard = createSceneMaterial({ ...full, shading: 'standard' }, null) as THREE.MeshStandardMaterial
    expect(standard).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect([standard.color.getHexString(), standard.emissive.getHexString()]).toEqual(['336699', '110000'])
    expect(standard).toMatchObject({ roughness: 0.4, metalness: 0.25, map: null })
  })

  it('takes opacity, sides and fog for every shading', () => {
    for (const shading of ['unlit', 'lambert', 'standard'] as const) {
      const glass = createSceneMaterial({ ...full, shading, opacity: 0.3, side: 'double' }, null)
      expect(glass).toMatchObject({ opacity: 0.3, transparent: true, side: THREE.DoubleSide, fog: true })
      expect(createSceneMaterial({ ...full, shading, side: 'back' }, null).side).toBe(THREE.BackSide)
      expect(createSceneMaterial({ ...full, shading }, null).transparent).toBe(false)
    }
  })
})

describe('setUpTexture', () => {
  it('sets sRGB, the filter, and tiling only where there is a period', () => {
    const setUp = (filter: CompiledTexture['filter'], period: Vec2 | null) => {
      const t = new THREE.Texture()
      setUpTexture(t, { image: 'a.png', period, filter }, 4)
      expect(t).toMatchObject({ colorSpace: THREE.SRGBColorSpace, anisotropy: 4 })
      return t
    }
    expect(setUp('trilinear', [1, 1])).toMatchObject({
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true,
      magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter
    })
    expect(setUp('linear', null)).toMatchObject({
      wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, generateMipmaps: false,
      magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter
    })
    expect(setUp('nearest', [2, 2])).toMatchObject({
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: false,
      magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter
    })
  })

  it('asks for a new upload only when something changed', () => {
    const t = new THREE.Texture()
    setUpTexture(t, { image: 'a.png', period: [1, 1], filter: 'linear' }, 1)
    const { version } = t
    expect(version).toBeGreaterThan(0)
    setUpTexture(t, { image: 'a.png', period: [5, 5], filter: 'linear' }, 1) // the period is in the geometry
    expect(t.version).toBe(version)
    setUpTexture(t, { image: 'a.png', period: null, filter: 'linear' }, 1)
    expect(t.version).toBeGreaterThan(version)
  })
})

// ---- the scene graph ----

describe('buildScene', () => {
  const world: Partial<World> = {
    environment: { background: '#204060', fog: { type: 'linear', color: '#888888', near: 5, far: 200 } },
    lights: [
      { type: 'ambient', color: '#ffeedd', intensity: 0.25 },
      { type: 'directional', position: [10, 50, 20], target: [0, 0, -40], intensity: 0.75, castShadow: true },
      { type: 'point', position: [0, 20, 0], intensity: 400, distance: 90, decay: 1.5 }
    ],
    textures: { stripes: { image: 'a.png', period: [10, 5] }, dots: { image: 'b.png' } },
    materials: {
      floor: { shading: 'lambert', color: '#777777' }, near: { texture: 'stripes' },
      far: { texture: 'stripes', color: '#ff0000' }, dot: { texture: 'dots' }
    },
    objects: [
      { type: 'box', id: 'ground', size: [100, 1, 100], position: [0, -0.5, 0], material: 'floor' },
      {
        type: 'group', id: 'arm', position: [0, 0, -30], yaw: 30, children: [
          { type: 'wall', id: 'left', from: [-10, 0], to: [-10, -40], height: 12, material: 'near' },
          { type: 'wall', id: 'right', from: [10, 0], to: [10, -40], height: 12, material: 'near' },
          { type: 'plane', id: 'cue', size: [8, 8], position: [0, 6, -39], material: 'far' }
        ]
      },
      { type: 'cylinder', id: 'post', radius: 2, height: 10, position: [20, 5, 0] },
      { type: 'sphere', id: 'ball', radius: 3, position: [-20, 3, 0], material: 'dot' }
    ]
  }
  const textures = () => new Map(['stripes', 'dots'].map(id => [id, new THREE.Texture()]))

  it('has one mesh per primitive where the compiled form puts it, sharing materials and textures', () => {
    const ir = compiled(world)
    const images = textures()
    const { scene, meshes, materials, lights } = buildScene(ir, images, null)
    expect([...meshes.keys()]).toEqual(['ground', 'left', 'right', 'cue', 'post', 'ball'])
    scene.updateMatrixWorld(true)
    for (const primitive of ir.world.primitives) {
      const mesh = meshes.get(primitive.id)!
      expect([mesh.name, mesh.parent]).toEqual([primitive.id, scene])
      expect(mesh.getWorldPosition(new THREE.Vector3()).toArray()).toEqual(primitive.position)
      const turned = mesh.getWorldQuaternion(new THREE.Quaternion())
      expect(Math.abs(turned.dot(new THREE.Quaternion(...primitive.rotation)))).toBeCloseTo(1, 12)
      expect(mesh.material).toBe(materials.get(primitive.material))
      expect([mesh.castShadow, mesh.receiveShadow]).toEqual([false, false])
    }
    expect([...materials.keys()].sort()).toEqual(['dot', 'far', 'floor', 'near', null].sort())
    const map = (id: string) => (meshes.get(id)!.material as THREE.MeshBasicMaterial).map
    expect(meshes.get('left')!.material).toBe(meshes.get('right')!.material)
    expect([map('left'), map('cue'), map('ball'), map('ground'), map('post')])
      .toEqual([images.get('stripes'), images.get('stripes'), images.get('dots'), null, null])
    // the period is in the geometry: 40 long is 4 tiles, and the ball has the image once
    const largest = (id: string) => {
      const vertices = triangles(meshes.get(id)!.geometry).flat()
      return Math.max(...vertices.flatMap(({ uv }) => uv.toArray()))
    }
    expect([largest('left'), largest('ball')]).toEqual([4, 1])
    expect(images.get('stripes')!.wrapS).toBe(THREE.RepeatWrapping)
    expect(images.get('dots')!.wrapS).toBe(THREE.ClampToEdgeWrapping)
    expect(scene.getObjectsByProperty('isLight', true)).toEqual(lights)
    expect(scene.getObjectsByProperty('isCamera', true)).toEqual([])
  })

  it('has one geometry for all meshes of one shape and texture period, freed once', async () => {
    const post = (id: string, x: number, more: object = {}): SceneNode =>
      ({ type: 'box', id, size: [2, 8, 2], position: [x, 4, 0], ...more })
    const ir = compiled({
      textures: { stripes: { image: 'a.png', period: [10, 5] }, wide: { image: 'a.png', period: [20, 5] },
        once: { image: 'a.png' } },
      materials: {
        stripes: { texture: 'stripes' }, same: { texture: 'stripes', color: '#ff0000' },
        wide: { texture: 'wide' },
        once: { texture: 'once' }, plain: { color: '#00ff00' }
      },
      objects: [
        post('a', 0), post('b', 9, { yaw: 30 }), post('c', 18, { material: 'plain' }),
        post('d', 27, { material: 'once' }),
        post('e', 36, { material: 'stripes' }), post('f', 45, { material: 'same' }),
        post('g', 54, { material: 'wide' }),
        { type: 'box', id: 'h', size: [2, 2, 8], position: [63, 1, 0] },
        { type: 'plane', id: 'i', size: [2, 8] }, { type: 'plane', id: 'j', size: [2, 8], yaw: 90 },
        { type: 'cylinder', id: 'k', radius: 2, height: 8, position: [72, 4, 0] },
        { type: 'cylinder', id: 'l', radius: 8, height: 2, position: [90, 1, 0] },
        { type: 'sphere', id: 'm', radius: 2, position: [110, 2, 0] }
      ]
    })
    const images = new Map(['stripes', 'wide', 'once'].map(id => [id, new THREE.Texture()]))
    const { scene, meshes } = buildScene(ir, images, null)
    const groups = new Map<THREE.BufferGeometry, string[]>()
    for (const [id, { geometry }] of meshes) groups.set(geometry, [...groups.get(geometry) ?? [], id])
    // Without a period the texture coordinates are the same, whether there is an image or not
    expect([...groups.values()])
      .toEqual([['a', 'b', 'c', 'd'], ['e', 'f'], ['g'], ['h'], ['i', 'j'], ['k'], ['l'], ['m']])
    // Each is what the shape by itself would have been given
    for (const { id, shape, material } of ir.world.primitives) {
      const texture = material === null ? null : ir.world.materials[material]!.texture
      const alone = createPrimitiveGeometry(shape, texture === null ? null : ir.world.textures[texture]!.period)
      for (const name of ['position', 'normal', 'uv']) {
        expect(meshes.get(id)!.geometry.getAttribute(name).array, `${id} ${name}`)
          .toEqual(alone.getAttribute(name).array)
      }
    }
    // three.js frees a geometry's buffers when it is disposed of, and once, whoever does it how often
    const info = { memory: { geometries: 0 } }, freed: unknown[] = []
    const geometries = new (WebGLGeometries as unknown as new (...parts: object[]) => {
      get(mesh: THREE.Mesh, geometry: THREE.BufferGeometry): void
    })({}, { remove: (attribute: unknown) => freed.push(attribute) }, info, { releaseStatesOfGeometry() {} })
    for (const mesh of meshes.values()) geometries.get(mesh, mesh.geometry)
    expect(info.memory.geometries).toBe(8)
    disposeContent({ scene } as RenderContent)
    expect([info.memory.geometries, freed.length, new Set(freed).size]).toEqual([0, 8 * 4, 8 * 4])
  })

  it('has the background and the fog', () => {
    const { scene } = buildScene(compiled(world), textures(), null)
    expect((scene.background as THREE.Color).getHexString()).toBe('204060')
    expect(scene.environment).toBeNull()
    expect(scene.fog).toBeInstanceOf(THREE.Fog)
    expect(scene.fog).toMatchObject({ near: 5, far: 200 })
    expect(scene.fog!.color.getHexString()).toBe('888888')
    const exp2 = compiled({ environment: { fog: { type: 'exp2', color: '#ffffff', density: 0.02 } } })
    const thick = buildScene(exp2, new Map(), null).scene
    expect(thick.fog).toBeInstanceOf(THREE.FogExp2)
    expect((thick.fog as THREE.FogExp2).density).toBe(0.02)
    expect(buildScene(compiled({}), new Map(), null).scene.fog).toBeNull()
  })

  it('shows the sky, and lights standard materials with it only if asked', () => {
    for (const lighting of [undefined, true]) {
      const sky = new THREE.DataTexture()
      const skybox = { image: 'sky.exr', ...(lighting ? { lighting } : {}) }
      const ir = compiled({ environment: { background: '#204060', skybox } })
      const { scene } = buildScene(ir, new Map(), sky)
      expect(scene.background).toBe(sky)
      expect(sky.mapping).toBe(THREE.EquirectangularReflectionMapping)
      expect(scene.environment).toBe(lighting ? sky : null)
      // a sky that did not load leaves the colour
      expect((buildScene(ir, new Map(), null).scene.background as THREE.Color).getHexString()).toBe('204060')
    }
  })

  it('turns the sky to the left, and its light with it, without another image', () => {
    const sky = new THREE.DataTexture()
    const at = (yaw?: number) => {
      const environment = { skybox: { image: 'sky.exr', lighting: true,
        ...(yaw === undefined ? {} : { yaw }) } }
      return buildScene(compiled({ environment }), new Map(), sky).scene
    }
    const { version } = sky
    for (const [yaw, turn] of [[undefined, 0], [90, Math.PI / 2], [-30, -Math.PI / 6]] as const) {
      const { background, environment, backgroundRotation, environmentRotation } = at(yaw)
      expect([background, environment]).toEqual([sky, sky])
      // three.js turns a background by its Euler angles as it turns an object: a positive angle about +Y
      // is counter-clockwise seen from above. Seen in Electron on 2026-12-24: with 90 degrees, heading 90
      // (to the left) shows what heading 0 shows without it, in the background and in a mirror alike.
      for (const rotation of [backgroundRotation, environmentRotation]) {
        expect(rotation.toArray().slice(0, 3)).toEqual([0, turn, 0])
      }
    }
    // nothing to decode or upload again
    expect(sky.version).toBe(version)
    // a sky that does not light still stands where it is turned to
    const dark = compiled({ environment: { skybox: { image: 'sky.exr', yaw: 90 } } })
    expect(buildScene(dark, new Map(), sky).scene.backgroundRotation.y).toBe(Math.PI / 2)
  })

  it('has the lights as listed, and a directional light that shines where it points', () => {
    const { scene, lights } = buildScene(compiled(world), textures(), null)
    const [ambient, directional, point] = lights as [THREE.Light, THREE.DirectionalLight, THREE.PointLight]
    expect(ambient).toBeInstanceOf(THREE.AmbientLight)
    expect([ambient.color.getHexString(), ambient.intensity]).toEqual(['ffeedd', 0.25])
    expect(point).toBeInstanceOf(THREE.PointLight)
    expect(point).toMatchObject({ intensity: 400, distance: 90, decay: 1.5, castShadow: false })
    expect(point.position.toArray()).toEqual([0, 20, 0])
    // three.js takes the direction from the world matrices, which the renderer updates with the scene's:
    // a target outside the scene graph would leave the light pointing at the origin
    scene.updateMatrixWorld()
    const from = new THREE.Vector3().setFromMatrixPosition(directional.matrixWorld)
    const to = new THREE.Vector3().setFromMatrixPosition(directional.target.matrixWorld)
    expect([from.toArray(), to.toArray(), directional.intensity]).toEqual([[10, 50, 20], [0, 0, -40], 0.75])
    expect(directional.castShadow).toBe(false) // asked for, but the file has no shadows
  })

  it('casts shadows only with the renderer setting, over the whole world and never from point lights', () => {
    const behind: SceneNode = { type: 'box', id: 'behind', size: [4, 90, 4], position: [40, 45, 45] }
    const objects = [...world.objects!, behind]
    const ir = compiled({ ...world, objects }, { renderer: { shadows: true } })
    const { scene, meshes, lights } = buildScene(ir, textures(), null)
    const [, directional, point] = lights as [THREE.Light, THREE.DirectionalLight, THREE.PointLight]
    expect([directional.castShadow, point.castShadow]).toEqual([true, false])
    expect([...meshes.values()].every(mesh => mesh.castShadow && mesh.receiveShadow)).toBe(true)
    // every corner of every object is in what the shadow's camera sees, also what is behind the light
    scene.updateMatrixWorld()
    directional.shadow.updateMatrices(directional)
    const seen = new THREE.Vector3()
    let largest = 0
    for (const mesh of meshes.values()) {
      const position = mesh.geometry.getAttribute('position')
      for (let i = 0; i < position.count; i++) {
        seen.fromBufferAttribute(position, i)
        seen.applyMatrix4(mesh.matrixWorld).applyMatrix4(directional.shadow.matrix)
        expect(seen.toArray().every(v => v > 0 && v < 1), `${mesh.name}: ${seen.toArray()}`).toBe(true)
        largest = Math.max(largest, seen.x, seen.y)
      }
    }
    expect(largest).toBeGreaterThan(0.95) // and not much more than that
  })

  it('draws a primitive whose texture is missing in its colour', () => {
    const { meshes } = buildScene(compiled(world), new Map([['dots', new THREE.Texture()]]), null)
    const cue = meshes.get('cue')!.material as THREE.MeshBasicMaterial
    expect([cue.map, cue.color.getHexString()]).toEqual([null, 'ff0000'])
  })
})

// ---- loading and the host ----

const PATTERN = 'mazes/Hallway04/assets/Chess_Pattern.jpg'
const SKY = 'mazes/Hallway02/assets/evening_road_01_puresky_1k.exr'
const sha256 = (file: string) =>
  createHash('sha256').update(readFileSync(path.join(REPO_ROOT, 'public', file))).digest('hex')
const resolve = (file: string) => `/${file}`

const maze: Partial<World> = {
  environment: { skybox: { image: SKY, lighting: true } },
  textures: {
    chess: { image: PATTERN, period: [100, 100] }, once: { image: PATTERN, filter: 'nearest' },
    unused: { image: 'nowhere.png' }
  },
  materials: {
    track: { texture: 'chess', shading: 'standard' }, wall: { texture: 'chess' }, cue: { texture: 'once' }
  },
  objects: [
    { type: 'box', id: 'floor', size: [40, 1, 200], position: [0, -0.5, 0], material: 'track' },
    { type: 'wall', id: 'left', from: [-20.5, 100], to: [-20.5, -100], height: 10, material: 'wall' },
    { type: 'plane', id: 'sign', size: [10, 10], position: [0, 5, -99], material: 'cue' }
  ],
  spawns: { start: { position: [1, 0.5, 70], heading: 90 } }
}

function hostFor(settings = {}) {
  const { FakeWebGLRenderer, instances } = fakeRendererClass()
  const canvas = { width: 300, height: 150 } as unknown as OffscreenCanvas
  const host = createRenderHost({
    canvas, width: 1920, height: 1080, pixelRatio: 1, settings, WebGLRenderer: FakeWebGLRenderer,
    presentation: { mode: 'latest', samplePeriodUs: 50_000 }
  })
  return { host, fake: instances[0]! }
}

describe('loadSceneContent', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchFromPublic)
    // Node has no createImageBitmap: an image of the right kind, without pixels
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads each image the scene uses and lists it with its place in the file, status and hash', async () => {
    const file = scene(maze)
    const ir = compileExperiment(file, { rapierVersion: '0.14.0' }).ir!
    const content = await loadSceneContent(ir, createAssetLoaders({ manager: servedManager }), resolve)
    const asset = (kind: string, image: string, pointer: string) =>
      ({ kind, url: `/${image}`, pointer, loaded: true, status: 'loaded', sha256: sha256(image), error: null })
    expect(content.assets).toEqual([
      asset('skybox', SKY, '/worlds/main/environment/skybox/image'),
      asset('texture', PATTERN, '/worlds/main/textures/chess/image'),
      asset('texture', PATTERN, '/worlds/main/textures/once/image')
    ])
    // the pointers lead to the paths in the file
    expect(content.assets.map(({ pointer }) => valueAt(file, pointer))).toEqual([SKY, PATTERN, PATTERN])
    expect(content).toMatchObject({
      source: 'experiment', diagnostics: [], projection: { fov: 75, near: 0.1, far: 1000 },
      start: { x: 1, feetY: 0.5, z: 70, yaw: Math.PI / 2 }
    })
    expect(content.projection).toEqual(EXPERIMENT_PROJECTION)
    // one texture per texture id, shared by its materials
    const map = (id: string) => {
      const mesh = content.scene.getObjectByName(id) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
      return mesh.material.map!
    }
    expect(map('floor')).toBe(map('left'))
    expect(map('floor')).not.toBe(map('sign'))
    expect([map('floor').wrapS, map('sign').magFilter]).toEqual([THREE.RepeatWrapping, THREE.NearestFilter])
    expect(content.scene.background).toBe(content.scene.environment)
  })

  it('warms up and draws in the render host, with nothing left to compile or upload afterwards', async () => {
    const ir = compiled(maze, { renderer: { anisotropy: 8, antialias: false } })
    const content = await loadSceneContent(ir, createAssetLoaders({ manager: servedManager }), resolve)
    const { host, fake } = hostFor(ir.renderer)
    expect(host.setContent(content)).toEqual({ colorMaps: 2, pointLightShadowsOff: 0 })
    const report = await host.warmUp({ refreshHz: 60 })
    expect(linkErrors({ type: 'render.report', t: 0, data: report })).toEqual([])
    expect(report.assets!.map(a => a.sha256)).toEqual([sha256(SKY), sha256(PATTERN)])
    expect([report.programs, report.textures]).toEqual([4, 3]) // track, wall, cue and sky; the sky and two textures
    expect(host.settings).toMatchObject({ antialias: false, anisotropy: 8, shadows: false })

    const drawn: Array<[number, number]> = []
    fake.onRender = (graph, camera) => {
      if (graph !== content.scene) return
      drawn.push([camera.position.z, graph.children.filter(c => (c as THREE.Mesh).isMesh).length])
    }
    const { x, feetY, z, yaw } = content.start
    for (let i = 0; i < 300; i++) {
      host.setPose({ seq: i + 1, epoch: 0, t_dev_us: (i + 1) * 50_000, x, feetY, z: z - i * 0.5, yaw })
      const frame = host.renderFrame()
      expect([frame.outcome, frame.postReadyRise]).toEqual(['scene', false])
    }
    expect(drawn).toHaveLength(300)
    expect(drawn[0]).toEqual([70, 3])
    expect(drawn[299]).toEqual([70 - 299 * 0.5, 3])
    expect(host.camera.position.y).toBe(0.5 + 3.7)
    host.dispose()
  })

  it("names an image that does not load by its pointer; the host refuses such content", async () => {
    const ir = compiled({
      ...maze, environment: { background: '#101010', skybox: { image: 'mazes/missing.exr' } },
      textures: { ...maze.textures, once: { image: 'mazes/missing.png' } }
    })
    const content = await loadSceneContent(ir, createAssetLoaders({ manager: servedManager }), resolve)
    expect(content.assets.map(a => [a.pointer, a.status, a.sha256, a.error])).toEqual([
      ['/worlds/main/environment/skybox/image', 'failed', null, 'HTTP 404 Not Found'],
      ['/worlds/main/textures/chess/image', 'loaded', sha256(PATTERN), null],
      ['/worlds/main/textures/once/image', 'failed', null, 'HTTP 404 Not Found']
    ])
    expect(content.diagnostics).toEqual([
      expect.stringMatching(/^skybox mazes\/missing\.exr \(\/worlds\/main\/environment\/.*\) did not load/),
      expect.stringMatching(/^texture mazes\/missing\.png/)
    ])
    // the rest is there to look at: the colour instead of the sky, the sign in its own colour
    expect((content.scene.background as THREE.Color).getHexString()).toBe('101010')
    const { host } = hostFor()
    host.setContent(content)
    const error = await host.warmUp().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AssetLoadError)
    expect((error as AssetLoadError).assets.map(a => a.pointer)).toEqual([
      '/worlds/main/environment/skybox/image', '/worlds/main/textures/once/image'
    ])
  })

  it('ends when an image never arrives, and when its path has no URL', async () => {
    const never = vi.fn((_url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')))
    }))
    vi.stubGlobal('fetch', never)
    const ir = compiled({ ...maze, environment: {} })
    const slow = await loadSceneContent(ir, createAssetLoaders({ timeoutMs: 30 }), resolve)
    const timeout = { loaded: false, status: 'timeout', error: 'no answer within 30 ms' }
    expect(slow.assets).toMatchObject([timeout, timeout])

    const lost = await loadSceneContent(ir, createAssetLoaders(), (image) => {
      throw new Error(`${image} is not in the folder`)
    })
    expect(lost.assets).toEqual(['chess', 'once'].map(id => ({
      kind: 'texture', url: PATTERN, pointer: `/worlds/main/textures/${id}/image`, loaded: false,
      status: 'failed', sha256: null, error: `${PATTERN} is not in the folder`
    })))
  })

  it('needs no loader for a scene of plain colours, nor a spawn to stand in', async () => {
    const asked = () => { throw new Error('nothing to load') }
    const none: AssetLoaders = { texture: asked, skybox: asked, loads: () => [] }
    const ir = compiled({ objects: [{ type: 'box', id: 'b', size: [1, 1, 1] }] })
    ir.world.spawns = {} // a file being edited: the compiler reports the missing start
    const content = await loadSceneContent(ir, none, resolve)
    expect(content.assets).toEqual([])
    expect(content.start).toEqual({ x: 0, feetY: 0, z: 0, yaw: 0 })
    expect(content.cues!.size).toBe(0)
  })
})

it("shows Hallway04 as the v0 loader does: the same boxes, colours, lights and chess pattern", async () => {
  // public/mazes/Hallway04/Hallway04.json written as an experiment file. v0.3 repeats the image 0.4 x 1.4
  // times over the floor of 40 x 140 and 1.4 x 0.1 times over the walls of 140 x 10: 100 cm per tile everywhere
  const v0 = await loadV0Content(readMaze(shippedMazes().find(m => m.name === 'Hallway04')!), nodeLoaders)
  const box = (id: string, size: Vec3, position: Vec3, material: string): SceneNode =>
    ({ type: 'box', id, size, position, material })
  const ir = compiled({
    fall: 'gravity',
    lights: [
      { type: 'ambient', intensity: 0.5 },
      ...[0, -50, 50].map(z => ({ type: 'point' as const, position: [0, 5, z] as Vec3, distance: 50 }))
    ],
    textures: { chess: { image: PATTERN, period: [100, 100] } },
    materials: {
      chess: { shading: 'standard', texture: 'chess' },
      blue: { shading: 'standard', color: '#0000ff', roughness: 0.7, metalness: 0.2 }
    },
    objects: [
      box('mainFloor', [40, 1, 140], [0, -0.5, 0], 'chess'),
      box('frontBlueFloor', [40, 1, 30], [0, -0.5, 85], 'blue'),
      box('backBlueFloor', [40, 1, 30], [0, -0.5, -85], 'blue'),
      box('leftWall', [1, 10, 140], [-20.5, 5, 0], 'chess'),
      box('rightWall', [1, 10, 140], [20.5, 5, 0], 'chess'),
      box('leftFrontBlueWall', [1, 10, 30], [-20.5, 5, 85], 'blue'),
      box('rightFrontBlueWall', [1, 10, 30], [20.5, 5, 85], 'blue'),
      box('leftBackBlueWall', [1, 10, 30], [-20.5, 5, -85], 'blue'),
      box('rightBackBlueWall', [1, 10, 30], [20.5, 5, -85], 'blue'),
      box('frontWall', [40, 10, 1], [0, 5, 100.5], 'blue'),
      box('backWall', [40, 10, 1], [0, 5, -100.5], 'blue')
    ]
  })
  const { scene: graph } = buildScene(ir, new Map([['chess', new THREE.Texture()]]), null)
  type Lit = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  const meshes = (root: THREE.Scene) => root.children.filter((c): c is Lit => (c as THREE.Mesh).isMesh)
  const describeMesh = (mesh: Lit) => {
    mesh.geometry.computeBoundingBox()
    const { color, emissive, roughness, metalness, opacity, side } = mesh.material
    return {
      material: mesh.material.type, color: color.getHex(), emissive: emissive.getHex(), roughness, metalness,
      opacity, side, textured: mesh.material.map !== null, position: mesh.position.toArray(),
      size: mesh.geometry.boundingBox!.getSize(new THREE.Vector3()).toArray()
    }
  }
  expect(meshes(graph).map(describeMesh)).toEqual(meshes(v0.scene).map(describeMesh))

  const lights = (root: THREE.Scene) => root.children
    .filter((c): c is THREE.PointLight => (c as THREE.Light).isLight)
    .map(l => [l.type, l.color.getHex(), l.intensity, l.position.toArray(), l.distance ?? null, l.decay ?? null])
  expect(lights(graph)).toEqual(lights(v0.scene))

  /** The texture coordinates the shader sees at each corner of the face with this normal. */
  const shown = (mesh: Lit, normal: Vec3) => triangles(mesh.geometry).flat()
    .filter(({ n }) => n.distanceTo(new THREE.Vector3(...normal)) < 1e-6)
    .map(({ p, uv }) => {
      const { x, y } = uv.clone().multiply(mesh.material.map!.repeat)
      return [...p.toArray(), Number(x.toFixed(6)), Number(y.toFixed(6))]
    })
  const faces: Array<[string, Vec3]> = [
    ['mainFloor', [0, 1, 0]], ['leftWall', [1, 0, 0]], ['rightWall', [-1, 0, 0]]
  ]
  faces.forEach(([id, normal]) => {
    const ours = graph.getObjectByName(id) as Lit
    const theirs = meshes(v0.scene).find(m => m.position.distanceTo(ours.position) === 0)!
    expect(shown(ours, normal)).toEqual(shown(theirs, normal))
    expect(shown(ours, normal)).toHaveLength(6)
  })
})
