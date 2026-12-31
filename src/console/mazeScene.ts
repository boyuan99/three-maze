// A maze of v0.3 as the animal sees it, for everything that shows one: the stimulus window, the live view, a look round
// the maze and the previews of the lists. All of them load it here, so that what a person checks is what the animal gets.
//
//   const maze = await loadMaze(config, width / height)            // the maze as the stimulus window gets it (JSON)
//   const renderer = createV0Renderer({ canvas, width, height })   // src/compat/v0, which also builds the scene
//   placeV0Camera(maze.rig, body, heading)                         // where the animal is; at first at the start
//   renderer.render(maze.scene, maze.camera)
//
// An image that is not there leaves a plain colour, and a sky none at all; `missing` names them.
import * as THREE from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { buildV0Scene } from '../compat/v0/index.ts'
import type { V0AssetLoaders, V0SceneBuild, V0SceneConfig } from '../compat/v0/index.ts'
import { DEFAULT_ASSET_TIMEOUT_MS, withTimeout } from '../render/loaders.ts'

export interface MissingImage {
  kind: 'texture' | 'skybox'
  /** As the maze names it */
  path: string
  why: string
}

export interface MazeScene extends V0SceneBuild {
  missing: MissingImage[]
}

/**
 * An <img> decodes the textures, as in every session so far. A photograph that says in its file how it is to be turned
 * comes out a little different from what createImageBitmap makes of it, which src/render uses.
 */
function imageLoaders(): V0AssetLoaders {
  const images = new Map<string, Promise<THREE.Source>>()
  const inTime = <T>(url: string, load: () => Promise<T>) => withTimeout(load, DEFAULT_ASSET_TIMEOUT_MS, url.slice(0, 200))
  return {
    // Each object has a texture of its own, which repeats as often as the object says; the image is loaded once
    async texture(url) {
      if (!images.has(url)) {
        images.set(url, inTime(url, () => new THREE.ImageLoader().loadAsync(url)).then(image => new THREE.Source(image)))
      }
      const texture = new THREE.Texture()
      texture.source = await images.get(url)!
      texture.needsUpdate = true
      return texture
    },
    skybox: url => inTime(url, () => new EXRLoader().loadAsync(url))
  }
}

export async function loadMaze(maze: V0SceneConfig, aspect: number): Promise<MazeScene> {
  const loaders = imageLoaders(), reasons = new Map<string, string>()
  const saying = <T>(load: (url: string) => Promise<T>) => (url: string) => load(url).catch((error: unknown) => {
    // An <img> gives an event without a word
    const why = error instanceof Error ? error.message : 'the browser cannot read it'
    reasons.set(url, why)
    throw new Error(why)
  })
  const build = await buildV0Scene(maze, { aspect, loaders: { texture: saying(loaders.texture), skybox: saying(loaders.skybox) } })
  const missing = build.assets.filter(({ loaded }) => !loaded).map(({ kind, url, objectIndex }): MissingImage => ({
    kind, path: objectIndex === null ? maze.skybox! : maze.objects![objectIndex]!.material!.map!, why: reasons.get(url) ?? ''
  }))
  return { ...build, missing }
}

/** What a person has to know of images that are missing; '' if none is */
export function missingWords({ missing }: MazeScene): string {
  const paths = [...new Set(missing.map(({ path }) => path))]
  if (!paths.length) return ''
  return `An image could not be loaded: ${paths.join(', ')}` + (missing.some(({ kind }) => kind === 'skybox') ? '. Without its sky no session begins' : '')
}

/** Frees what the graphics card holds of a maze, for a renderer that goes on with another */
export function disposeMaze({ scene, lights }: V0SceneBuild): void {
  for (const light of lights) light.dispose() // and its shadows
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    object.geometry.dispose()
    object.material.map?.dispose()
    object.material.dispose()
  })
  if (scene.background instanceof THREE.Texture) scene.background.dispose() // and its light, which three.js made of it
}
