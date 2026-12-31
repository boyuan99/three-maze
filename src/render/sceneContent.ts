// Render content from a compiled experiment (src/compiler/ir.ts): the one place where the objects,
// materials, textures, lights and sky of an experiment file become three.js objects (plan item TS-07).
// The render host draws what loadSceneContent() returns; the scene designer's viewport and the
// thumbnails use the same functions, so that what an author sees is what the animal sees.
//
// - Textures lie in world units (the texture's `period`, ADR-0005): the geometry carries texture
//   coordinates counted in tiles, u across and v up from each face's lower left corner as seen from
//   outside. One texture can therefore be shared by objects of any size and has the same scale on all
//   of them. v0.3 stretched an image over each face and repeated it by a count per object.
// - An unlit material shows its colour whatever the lights do, as a visual cue needs; fog applies to
//   every material.
// - Shapes of the same measures share one geometry, as they share materials: three.js then switches
//   vertex buffers only where the shape changes. Of 10,000 boxes of a few sizes a frame took 4.1 ms in
//   place of 7.8 on the development PC (2026-12-24).
// - The sky is turned by the scene, not by its image: a turn is a number in the shader, so the image is
//   decoded, uploaded and filtered once, whatever the angle.
// - Lights are made once, as listed. A light never appears, disappears or changes its kind during a
//   session, since three.js would then compile shaders between frames (ADR-0005 F7).
// - A texture or sky that does not load leaves the colour behind it. The content lists it with its JSON
//   pointer and the reason, and the host refuses to warm such content up (./warmup.ts), so a session
//   never starts with a missing cue.
//
// No DOM (./tsconfig.json, test/frontend/render/domScan.test.ts), and no choices of its own: sizes,
// defaults and references are the compiler's.
import * as THREE from 'three'
import type {
  CompiledExperiment, CompiledLight, CompiledMaterial, CompiledTexture, PrimitiveShape, Vec2
} from '../compiler/ir.ts'
import type { Id } from '../experiment/types.ts'
import type { RenderAsset, RenderContent } from './content.ts'
import type { AssetLoaders } from './loaders.ts'

/**
 * The camera's projection for experiment files: v0.3's, until the rig file has a display section
 * (ADR-0005 F2). Vertical field of view in degrees, near and far planes in cm.
 */
export const EXPERIMENT_PROJECTION: Readonly<RenderContent['projection']> =
  Object.freeze({ fov: 75, near: 0.1, far: 1000 })

// ---- geometry ----

/**
 * How far the drawn side of a ball or cylinder may lie inside its true circle, cm: the skin the agent
 * keeps from the collider, which is exactly round (ADR-0001 R3).
 */
const ROUNDNESS = 0.02

/** Segments around a circle, for ROUNDNESS: 32 (three's default) up to radius 4, at most 128. */
function segmentsAround(radius: number): number {
  const halfAngle = Math.acos(1 - Math.min(1, ROUNDNESS / radius))
  return Math.max(32, Math.min(128, 8 * Math.ceil(Math.PI / halfAngle / 8)))
}

/** Multiplies the texture coordinates of `count` vertices from `first` on, which run from 0 to 1. */
function scaleUv(geometry: THREE.BufferGeometry, first: number, count: number, u: number, v: number): void {
  const uv = geometry.getAttribute('uv')
  for (let i = first; i < first + count; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v)
}

/**
 * The geometry of a shape about its centre, along its own axes. With a `period`, the texture
 * coordinates count tiles of that many cm [across, up] from the lower left corner of each face as seen
 * from outside; without one they run from 0 to 1 once over each face.
 *
 * "Up" is +Y on upright faces, -Z (straight ahead at heading 0) on a top and +Z on a bottom. The side of
 * a cylinder is one face, unrolled from its own +Z toward +X; the caps lie as a box's top and bottom do,
 * in the square around the circle. A ball is unrolled the same way from its own -X toward +Z, at its true
 * scale on the equator and from pole to pole.
 */
export function createPrimitiveGeometry(shape: PrimitiveShape, period: Vec2 | null): THREE.BufferGeometry {
  switch (shape.kind) {
    case 'box': {
      const [x, y, z] = shape.size
      const geometry = new THREE.BoxGeometry(x, y, z)
      // three's order of faces (+x, -x, +y, -y, +z, -z), four vertices each, and how wide and high each is
      const faces: Vec2[] = [[z, y], [z, y], [x, z], [x, z], [x, y], [x, y]]
      if (period) faces.forEach(([w, h], i) => scaleUv(geometry, 4 * i, 4, w / period[0], h / period[1]))
      return geometry
    }
    case 'plane': {
      const [w, h] = shape.size
      const geometry = new THREE.PlaneGeometry(w, h)
      if (period) scaleUv(geometry, 0, 4, w / period[0], h / period[1])
      return geometry
    }
    case 'cylinder': {
      const { radius: r, height } = shape
      const geometry = new THREE.CylinderGeometry(r, r, height, segmentsAround(r))
      const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal')
      const uv = geometry.getAttribute('uv')
      const [across, up] = period ?? [2 * r, 2 * r]
      for (let i = 0; i < uv.count; i++) {
        const ny = normal.getY(i)
        if (ny !== 0) uv.setXY(i, (r + position.getX(i)) / across, (r - ny * position.getZ(i)) / up)
        else if (period) uv.setXY(i, uv.getX(i) * 2 * Math.PI * r / across, uv.getY(i) * height / up)
      }
      return geometry
    }
    case 'sphere': {
      const { radius: r } = shape
      const segments = segmentsAround(r)
      const geometry = new THREE.SphereGeometry(r, segments, segments / 2)
      const { count } = geometry.getAttribute('uv')
      if (period) scaleUv(geometry, 0, count, 2 * Math.PI * r / period[0], Math.PI * r / period[1])
      return geometry
    }
  }
}

/** The same text for two shapes that createPrimitiveGeometry() makes the same of, and only for those. */
function geometryKey(shape: PrimitiveShape, period: Vec2 | null): string {
  const measures = shape.kind === 'box' || shape.kind === 'plane' ? shape.size
    : shape.kind === 'cylinder' ? [shape.radius, shape.height] : [shape.radius]
  return [shape.kind, ...measures, 'by', ...period ?? []].join(' ')
}

// ---- materials and textures ----

const SIDES = { front: THREE.FrontSide, back: THREE.BackSide, double: THREE.DoubleSide } as const

/** The material of a compiled material, with its loaded texture; null is the default, white and unlit. */
export function createSceneMaterial(
  material: CompiledMaterial | null, texture: THREE.Texture | null
): THREE.Material {
  if (!material) return new THREE.MeshBasicMaterial({ color: 0xffffff })
  const common = {
    color: material.color, map: texture, side: SIDES[material.side],
    opacity: material.opacity, transparent: material.opacity < 1
  }
  switch (material.shading) {
    case 'unlit':
      return new THREE.MeshBasicMaterial(common)
    case 'lambert':
      return new THREE.MeshLambertMaterial({ ...common, emissive: material.emissive })
    case 'standard':
      return new THREE.MeshStandardMaterial({
        ...common, emissive: material.emissive, roughness: material.roughness, metalness: material.metalness
      })
  }
}

/** Magnification and minification filters; only 'trilinear' needs the smaller copies of the image. */
const FILTERS = {
  nearest: [THREE.NearestFilter, THREE.NearestFilter],
  linear: [THREE.LinearFilter, THREE.LinearFilter],
  trilinear: [THREE.LinearFilter, THREE.LinearMipmapLinearFilter]
} as const

/**
 * Sets a loaded image up as a compiled texture: sRGB (owner decision D7 a), its filter, tiled if it has
 * a period, otherwise ending at its edges. It is uploaded to the GPU again only if something changed, so
 * a texture already in use may be set up again.
 */
export function setUpTexture(texture: THREE.Texture, settings: CompiledTexture, anisotropy: number): void {
  const wrap = settings.period ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  const [magFilter, minFilter] = FILTERS[settings.filter]
  const wanted = {
    wrapS: wrap, wrapT: wrap, magFilter, minFilter, anisotropy,
    generateMipmaps: settings.filter === 'trilinear', colorSpace: THREE.SRGBColorSpace
  }
  const keys = Object.keys(wanted) as Array<keyof typeof wanted>
  if (keys.every(key => texture[key] === wanted[key])) return
  Object.assign(texture, wanted)
  texture.needsUpdate = true
}

// ---- lights ----

/** Shadow map of a directional light, texels per side; it covers the whole world (fitShadow). */
const SHADOW_MAP_SIZE = 2048

function createLight(light: CompiledLight, shadows: boolean): THREE.Light {
  switch (light.type) {
    case 'ambient':
      return new THREE.AmbientLight(light.color, light.intensity)
    case 'directional': {
      const made = new THREE.DirectionalLight(light.color, light.intensity)
      made.position.fromArray(light.position)
      made.target.position.fromArray(light.target)
      made.castShadow = shadows && light.castShadow
      return made
    }
    case 'point': {
      // Never a shadow: six more renders per light and frame (owner decision D7 a, ./renderer.ts)
      const made = new THREE.PointLight(light.color, light.intensity, light.distance, light.decay)
      made.position.fromArray(light.position)
      return made
    }
  }
}

/** Lets a directional light's shadow map cover `bounds`; three's default covers 10 x 10 units. */
function fitShadow(light: THREE.DirectionalLight, bounds: THREE.Box3): void {
  const { shadow } = light
  const camera = shadow.camera
  // Where three will put the shadow's camera (LightShadow.updateMatrices)
  camera.position.copy(light.position)
  camera.lookAt(light.target.position)
  camera.updateMatrixWorld()
  const { min, max } = bounds.clone().applyMatrix4(camera.matrixWorldInverse)
  const margin = 1
  camera.left = min.x - margin
  camera.right = max.x + margin
  camera.bottom = min.y - margin
  camera.top = max.y + margin
  // What stands behind the light's position casts a shadow too, so `near` may be negative
  camera.near = -max.z - margin
  camera.far = -min.z + margin
  camera.updateProjectionMatrix()
  shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE)
  // Surfaces are looked up two texels off themselves, so that they do not shade themselves in stripes
  shadow.normalBias = (2 * Math.max(camera.right - camera.left, camera.top - camera.bottom)) / SHADOW_MAP_SIZE
}

// ---- the scene ----

export interface SceneBuild {
  scene: THREE.Scene
  /**
   * One mesh per primitive, by object id, in the order of the compiled form; its name is the id. Meshes
   * of one shape and texture period share their geometry: it is disposed of once, whichever of them does
   * it, and must not be changed for one of them.
   */
  meshes: Map<Id, THREE.Mesh>
  /** The materials the meshes share, by material id; null is the default material. */
  materials: Map<Id | null, THREE.Material>
  /** In the order of the compiled form. */
  lights: THREE.Light[]
}

/**
 * The scene graph of a compiled experiment, without a camera: all meshes and lights as children of the
 * scene, in world coordinates. `textures` holds the loaded images by texture id and `sky` the loaded
 * sky; what is missing is drawn without it. Textures are set up here (setUpTexture) and shared, not
 * copied.
 */
export function buildScene(
  ir: CompiledExperiment, textures: ReadonlyMap<Id, THREE.Texture>, sky: THREE.Texture | null
): SceneBuild {
  const { world, renderer } = ir
  const scene = new THREE.Scene()
  scene.name = world.id

  const { background, fog, skybox } = world.environment
  scene.background = new THREE.Color(background)
  if (skybox && sky) {
    sky.mapping = THREE.EquirectangularReflectionMapping
    scene.background = sky
    scene.backgroundRotation.y = skybox.yaw
    if (skybox.lighting) scene.environment = sky
    scene.environmentRotation.y = skybox.yaw
  }
  if (fog?.type === 'linear') scene.fog = new THREE.Fog(fog.color, fog.near, fog.far)
  if (fog?.type === 'exp2') scene.fog = new THREE.FogExp2(fog.color, fog.density)

  const lights = world.lights.map(light => createLight(light, renderer.shadows))
  for (const light of lights) {
    scene.add(light)
    // three reads the target's world matrix, which only objects of the scene graph have kept up to date
    if (light instanceof THREE.DirectionalLight) scene.add(light.target)
  }

  for (const [id, settings] of Object.entries(world.textures)) {
    const texture = textures.get(id)
    if (texture) setUpTexture(texture, settings, renderer.anisotropy)
  }

  const materials = new Map<Id | null, THREE.Material>()
  const materialOf = (id: Id | null): THREE.Material => {
    let made = materials.get(id)
    if (!made) {
      const material = id === null ? null : world.materials[id]
      made = createSceneMaterial(material, material?.texture ? textures.get(material.texture) ?? null : null)
      made.name = id ?? ''
      materials.set(id, made)
    }
    return made
  }

  const geometries = new Map<string, THREE.BufferGeometry>()
  const geometryOf = (shape: PrimitiveShape, period: Vec2 | null): THREE.BufferGeometry => {
    const key = geometryKey(shape, period)
    let made = geometries.get(key)
    if (!made) geometries.set(key, made = createPrimitiveGeometry(shape, period))
    return made
  }

  const meshes = new Map<Id, THREE.Mesh>()
  for (const { id, shape, position, rotation, material } of world.primitives) {
    const texture = material === null ? null : world.materials[material].texture
    const period = texture === null ? null : world.textures[texture].period
    const mesh = new THREE.Mesh(geometryOf(shape, period), materialOf(material))
    mesh.name = id
    mesh.position.fromArray(position)
    mesh.quaternion.fromArray(rotation)
    mesh.castShadow = renderer.shadows
    mesh.receiveShadow = renderer.shadows
    scene.add(mesh)
    meshes.set(id, mesh)
  }

  const casting = lights.filter(light => light.castShadow) as THREE.DirectionalLight[]
  if (casting.length && meshes.size) {
    scene.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(scene)
    for (const light of casting) fitShadow(light, bounds)
  }
  return { scene, meshes, materials, lights }
}

/**
 * The content the render host draws for a compiled experiment. Loads its images through `loaders`
 * (./loaders.ts), one texture per texture id; `resolve` turns an asset path of the experiment file into
 * a URL the loaders can fetch. It resolves when every load has ended, well or badly: an image that did
 * not load is listed in `assets` with its JSON pointer in the experiment file and in `diagnostics`.
 *
 * The session's renderer settings are the compiled form's: createRenderHost({ settings: ir.renderer }).
 */
export async function loadSceneContent(
  ir: CompiledExperiment, loaders: AssetLoaders, resolve: (path: string) => string
): Promise<RenderContent> {
  const { world } = ir
  const root = `/worlds/${world.id}`

  const load = async (kind: 'texture' | 'skybox', path: string, pointer: string) => {
    let url = path
    try {
      url = resolve(path)
      const texture = await (kind === 'skybox' ? loaders.skybox(url) : loaders.texture(url))
      return { kind, path, pointer, url, texture, error: null }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return { kind, path, pointer, url, texture: null, error: reason }
    }
  }
  const { skybox } = world.environment
  const ids = Object.keys(world.textures)
  const [sky, ...images] = await Promise.all([
    skybox ? load('skybox', skybox.image, `${root}/environment/skybox/image`) : null,
    ...ids.map(id => load('texture', world.textures[id].image, `${root}/textures/${id}/image`))
  ])

  const reports = loaders.loads()
  const loads = [...(sky ? [sky] : []), ...images.filter(image => image !== null)]
  const assets = loads.map(({ kind, pointer, url, texture, error }): RenderAsset => {
    const report = reports.find(l => l.url === url && l.kind === (kind === 'skybox' ? 'sky' : 'texture'))
    const loaded = texture !== null
    return {
      kind, url, pointer, loaded,
      status: loaded ? 'loaded' : report?.status === 'timeout' ? 'timeout' : 'failed',
      sha256: loaded ? report?.sha256 ?? null : null,
      error: loaded ? null : report?.error ?? error
    }
  })

  const textures = new Map<Id, THREE.Texture>()
  ids.forEach((id, i) => {
    const texture = images[i]?.texture
    if (texture) textures.set(id, texture)
  })
  const { scene } = buildScene(ir, textures, sky?.texture ?? null)
  const start = world.spawns.start ?? { position: [0, 0, 0], yaw: 0 }
  return {
    scene,
    projection: { ...EXPERIMENT_PROJECTION },
    start: { x: start.position[0], feetY: start.position[1], z: start.position[2], yaw: start.yaw },
    assets,
    diagnostics: loads.flatMap(({ kind, path, pointer, error }) =>
      error === null ? [] : [`${kind} ${path} (${pointer}) did not load, drawn without it: ${error}`]),
    source: 'experiment',
    cues: new Map()
  }
}
