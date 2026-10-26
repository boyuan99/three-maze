// Thumbnails of the control window's scene lists (plan item REN-7; ADR-0003 1b). Until now every
// visit to a list page drew every thumbnail again, each with a WebGL renderer of its own and no
// forceContextLoss (src/stores/scenes.js, generatePreviews), in Chromium's one GPU process, which the
// stimulus window shares. Now:
//
// - Each thumbnail is kept by a key: the SHA-256 of the scene's configuration for a scene loaded from
//   a file, of its id and the app version for a scene defined in code (owner decision D9 a), with the
//   kind of list and THUMBNAIL_FORMAT. The PNG data URLs are kept in the user-data folder by the main
//   process (electron/main.js, thumbnails/<key>.png) through the storage service (src/storage.js).
//   A second visit draws nothing.
// - The missing ones are drawn with one renderer per batch, reused for every thumbnail, then
//   disposed of with its WebGL context released (forceContextLoss).
// - Nothing is drawn while any scene window is open (the main process tracks them): the page shows a
//   placeholder, and draws the missing thumbnails once the scene window has closed. A scene window
//   opened during a batch stops it before the next thumbnail.
//
// The two physics mazes defined as Vue components (HallwayControlScene*.vue) draw their thumbnail
// with renderers of their own, once per app version (cached afterwards).
import * as THREE from 'three'
import { version as APP_VERSION } from '../package.json'

export const THUMBNAIL_WIDTH = 300
export const THUMBNAIL_HEIGHT = 200
/** Part of every key: changing how thumbnails are drawn changes it, so that all are drawn again */
export const THUMBNAIL_FORMAT = 'three-maze-thumbnail-1'

/** A scene of a list page as the store keeps it (src/stores/scenes.js) */
export interface ThumbnailScene {
  id: string
  /** The scene file's configuration; absent for a scene defined in code */
  config?: unknown
  /** Draws the thumbnail with the batch's renderer (a scene may ignore it) and gives a PNG data URL */
  previewGenerator: (renderer: THREE.WebGLRenderer) => Promise<string> | string
}

/** Where thumbnails are kept, by key (src/storage.js) */
export interface ThumbnailStore {
  getThumbnails(keys: string[]): Promise<Record<string, string>>
  storeThumbnail(key: string, dataUrl: string): Promise<unknown>
  /** Whether a scene window is open now (the main process's state) */
  isSceneWindowOpen(): Promise<boolean>
}

export interface ThumbnailOptions {
  /** Makes the batch's renderer (default createThumbnailRenderer; tests pass a stand-in) */
  createRenderer?: () => THREE.WebGLRenderer
  log?: (message: string, error?: unknown) => void
}

/** What a batch did, by scene id */
export interface ThumbnailBatch {
  previews: Record<string, string>
  cached: string[]
  generated: string[]
  /** Not drawn because a scene window was open */
  skipped: string[]
  failed: string[]
  /** Renderers made for the batch: 0 or 1 */
  renderers: number
}

/** JSON with every object's keys sorted, so that the same configuration always gives the same text */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item === undefined ? null : item)).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

const hex = (digest: ArrayBuffer) => Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')

/** The kind of list a custom scene belongs to, from its id, which decides how it is drawn */
function sceneKind(id: string) {
  return /^(gallery|physics|serial)_custom_/.exec(id)?.[1] ?? 'scene'
}

/**
 * The thumbnail's key: SHA-256 of THUMBNAIL_FORMAT, the list kind and the canonical configuration
 * for a scene from a file; of THUMBNAIL_FORMAT, the id and the app version for a scene in code
 * (D9 a). null where the page has no SubtleCrypto (then nothing is cached).
 */
export async function thumbnailKey(scene: Pick<ThumbnailScene, 'id' | 'config'>): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null
  const text = scene.config !== undefined && scene.config !== null
    ? `${THUMBNAIL_FORMAT}\nconfig\n${sceneKind(scene.id)}\n${canonicalJson(scene.config)}`
    : `${THUMBNAIL_FORMAT}\ncode\n${scene.id}\n${APP_VERSION}`
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

/** The batch's renderer: a detached canvas of the thumbnail's size */
export function createThumbnailRenderer(): THREE.WebGLRenderer {
  const canvas = document.createElement('canvas')
  canvas.width = THUMBNAIL_WIDTH
  canvas.height = THUMBNAIL_HEIGHT
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setSize(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, false)
  return renderer
}

/** Frees the renderer and releases its WebGL context at once, instead of when it is collected */
export function releaseThumbnailRenderer(renderer: THREE.WebGLRenderer): void {
  renderer.dispose()
  renderer.forceContextLoss()
}

/**
 * The thumbnails of the scenes: the kept ones, and the missing ones drawn with one renderer unless a
 * scene window is open. A scene whose thumbnail could not be drawn, or was not because a scene window
 * was open, has none (the page shows a placeholder).
 */
export async function generatePreviews(scenes: readonly ThumbnailScene[], store: ThumbnailStore, options: ThumbnailOptions = {}): Promise<ThumbnailBatch> {
  const log = options.log ?? ((message: string, error?: unknown) => console.error(message, error))
  const batch: ThumbnailBatch = { previews: {}, cached: [], generated: [], skipped: [], failed: [], renderers: 0 }
  const keys = await Promise.all(scenes.map(scene => thumbnailKey(scene)))
  let kept: Record<string, string> = {}
  try {
    kept = await store.getThumbnails(keys.filter((key): key is string => key !== null))
  } catch (error) {
    log('Thumbnails: the kept thumbnails could not be read', error)
  }
  const missing: Array<{ scene: ThumbnailScene, key: string | null }> = []
  scenes.forEach((scene, i) => {
    const key = keys[i] ?? null
    const png = key ? kept[key] : undefined
    if (png) {
      batch.previews[scene.id] = png
      batch.cached.push(scene.id)
    } else {
      missing.push({ scene, key })
    }
  })

  let renderer: THREE.WebGLRenderer | null = null
  try {
    for (const [i, { scene, key }] of missing.entries()) {
      // Before each thumbnail: never draw while a scene window is open
      if (await store.isSceneWindowOpen()) {
        batch.skipped.push(...missing.slice(i).map(m => m.scene.id))
        break
      }
      try {
        if (!renderer) {
          renderer = (options.createRenderer ?? createThumbnailRenderer)()
          batch.renderers++
        }
        const png = await scene.previewGenerator(renderer)
        if (typeof png !== 'string' || !png.startsWith('data:image/png;base64,')) throw new Error('the preview is not a PNG data URL')
        batch.previews[scene.id] = png
        batch.generated.push(scene.id)
        if (key) {
          await Promise.resolve(store.storeThumbnail(key, png)).catch(error => log(`Thumbnails: the preview of ${scene.id} could not be kept`, error))
        }
      } catch (error) {
        batch.failed.push(scene.id)
        log(`Thumbnails: the preview of ${scene.id} could not be drawn`, error)
      }
    }
  } finally {
    if (renderer) releaseThumbnailRenderer(renderer)
  }
  return batch
}
