// What the render host draws: a scene graph built from a render description, without a camera (the
// host owns the camera and places it from the pose records). It comes from a world of an experiment file
// (./sceneContent.ts, plan item TS-07) or from a v0 maze (./v0Content.ts, plan item TS-28).
import * as THREE from 'three'
import type { AssetHash } from '../protocol/linkTypes.ts'
import type { AssetStatus } from './loaders.ts'
import type { StimulusSettings } from './renderer.ts'

export interface RenderAsset {
  /** 'texture' (a colour texture) or 'skybox' (an equirectangular sky, also the environment map) */
  kind: string
  url: string
  /** Where the description names the asset, as a JSON pointer, for example /objects/3/material/map */
  pointer: string
  loaded: boolean
  /** The load report's status (./loaders.ts): loaded, failed or timeout */
  status: AssetStatus
  /** SHA-256 of the bytes loaded; null if none arrived, or if the loaders keep no report */
  sha256: string | null
  error: string | null
}

export interface RenderContent {
  /** The scene graph. The host owns it from setContent() on and disposes of it with the host. */
  scene: THREE.Scene
  /** The camera's projection: vertical field of view in degrees, near and far planes. */
  projection: { fov: number, near: number, far: number }
  /** Where the agent starts: feet position and heading, as a pose record gives them (ADR-0001 R1). */
  start: { x: number, feetY: number, z: number, yaw: number }
  /** Every asset the build tried to load, and what happened to it. */
  assets: RenderAsset[]
  /** What the build skipped or replaced, one line each. */
  diagnostics: string[]
  /** The description the content was built from, for reports: 'v0' (a v0 maze JSON) or 'experiment'. */
  source: string
  /**
   * The renderer settings it was made for, if any. A host that draws with others refuses it: without its
   * shadows, for example, it would be another stimulus. All worlds of a host have the same (ADR-0005 F7).
   */
  settings?: Partial<StimulusSettings>
  /**
   * Cue objects by id: parts of the scene graph that render-state changes show and hide (plan item
   * REN-10; the gate schedule's cue toggles, TS-30). The warm-up draws them visible, so that nothing
   * is compiled or uploaded when one is shown after ready (REN-8); v0 mazes have none. A cue holds no
   * light: three compiles programs for the visible lights only, so a light switched after ready
   * recompiles every lit material (ADR-0005 F7; reconciliation R23).
   */
  cues?: ReadonlyMap<string, THREE.Object3D>
}

/** Content with an asset that did not load: the host refuses to warm it up (ADR-0003 1b) */
export class AssetLoadError extends Error {
  readonly assets: RenderAsset[]

  constructor(assets: RenderAsset[]) {
    super(`${assets.length === 1 ? 'an asset' : `${assets.length} assets`} did not load: ` +
      assets.map(a => `${a.kind} ${a.url} (${a.pointer}): ${a.status}${a.error ? `, ${a.error}` : ''}`).join('; '))
    this.name = 'AssetLoadError'
    this.assets = assets
  }
}

/** The assets that did not load */
export function failedAssets(content: RenderContent): RenderAsset[] {
  return content.assets.filter(asset => !asset.loaded || asset.status !== 'loaded')
}

/**
 * The ready report's asset list (render.report ready, `assets`): each loaded asset once, by URL, with
 * the SHA-256 of its bytes. The id is the file name without its extension, made to fit the protocol's
 * id grammar (common.schema.json, id): every character other than a letter, a digit, '_', ':' or '-'
 * becomes '_' (so no '.py' name either), a letter comes first, at most 64 characters, and ':2', ':3',
 * ... are added when two files share a name.
 */
export function assetHashes(assets: RenderAsset[]): AssetHash[] {
  const seen = new Set<string>()
  const ids = new Map<string, number>()
  const hashes: AssetHash[] = []
  for (const asset of assets) {
    if (!asset.sha256 || seen.has(asset.url)) continue
    seen.add(asset.url)
    const file = asset.url.split(/[?#]/)[0]!.split('/').pop() ?? ''
    const stem = file.includes('.') ? file.slice(0, file.lastIndexOf('.')) : file
    let id = stem.replace(/[^A-Za-z0-9_:-]/g, '_')
    if (!/^[A-Za-z]/.test(id)) id = `a_${id}`
    id = id.slice(0, 58)
    const n = (ids.get(id) ?? 0) + 1
    ids.set(id, n)
    hashes.push({ id: n === 1 ? id : `${id}:${n}`, sha256: asset.sha256 })
  }
  return hashes
}

export function checkProjection(projection: RenderContent['projection']): void {
  const { fov, near, far } = projection
  if (!(Number.isFinite(fov) && fov > 0 && fov < 180)) throw new TypeError(`render content: fov must be in (0, 180) degrees (got ${fov})`)
  if (!(Number.isFinite(near) && near > 0 && Number.isFinite(far) && far > near)) {
    throw new TypeError(`render content: need 0 < near < far (got near ${near}, far ${far})`)
  }
}

/** Checks that the content was made for the renderer settings it will be drawn with. */
export function checkSettings({ settings = {} }: RenderContent, drawnWith: Readonly<StimulusSettings>): void {
  for (const [name, value] of Object.entries(settings) as Array<[keyof StimulusSettings, unknown]>) {
    if (value === undefined || value === drawnWith[name]) continue
    throw new TypeError(`render content: it was made for the renderer setting ${name} = ${value}, `
      + `and the host draws with ${drawnWith[name]}`)
  }
}

/** Checks that every cue is an object of the content's scene graph with no light in it. */
export function checkCues(content: RenderContent): void {
  for (const [id, object] of content.cues ?? []) {
    if (!(object as THREE.Object3D | null)?.isObject3D) throw new TypeError(`render content: cue ${id} is not an object of the scene graph`)
    let root: THREE.Object3D = object
    while (root.parent) root = root.parent
    if (root !== content.scene) throw new TypeError(`render content: cue ${id} is not in the content's scene graph`)
    let light: THREE.Object3D | null = null
    object.traverse(part => { if ((part as THREE.Light).isLight) light ??= part })
    if (light) throw new TypeError(`render content: cue ${id} holds a light; lights never change during a session (ADR-0005 F7)`)
  }
}

const TEXTURE_SLOTS = ['map', 'envMap', 'lightMap', 'aoMap', 'emissiveMap', 'bumpMap', 'normalMap',
  'displacementMap', 'roughnessMap', 'metalnessMap', 'alphaMap', 'specularMap', 'specularColorMap',
  'specularIntensityMap', 'sheenColorMap', 'sheenRoughnessMap', 'clearcoatMap', 'clearcoatNormalMap',
  'clearcoatRoughnessMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap', 'iridescenceThicknessMap',
  'anisotropyMap', 'gradientMap', 'matcap'] as const

/** Every texture a scene graph uses: material slots, the background and the environment. */
export function sceneTextures(scene: THREE.Scene): THREE.Texture[] {
  const textures = new Set<THREE.Texture>()
  const add = (value: unknown) => {
    if ((value as THREE.Texture | null | undefined)?.isTexture) textures.add(value as THREE.Texture)
  }
  add(scene.background)
  add(scene.environment)
  scene.traverse(object => {
    const material = (object as THREE.Mesh).material
    if (!material) return
    for (const m of Array.isArray(material) ? material : [material]) {
      const slots = m as unknown as Record<string, unknown>
      for (const slot of TEXTURE_SLOTS) add(slots[slot])
    }
  })
  return [...textures]
}

/** Frees the GPU resources of a scene graph's geometries, materials and textures. */
export function disposeContent(content: RenderContent): void {
  for (const texture of sceneTextures(content.scene)) texture.dispose()
  content.scene.traverse(object => {
    const mesh = object as THREE.Mesh
    mesh.geometry?.dispose()
    if (!mesh.material) return
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose()
  })
}
