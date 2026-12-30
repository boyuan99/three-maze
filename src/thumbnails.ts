// The pictures of the control window's list: the maze of an experiment as the animal sees it at the start,
// drawn as the stimulus window draws it (src/console/preview.ts), and a scene in code. They are drawn in
// Chromium's one GPU process, which the stimulus window shares (ADR-0003 1b). So:
//
// - Each thumbnail is kept by a key: the SHA-256 of the maze's configuration, or of the id and the app
//   version for a scene defined in code, with THUMBNAIL_FORMAT. The PNG data URLs are kept in the
//   user-data folder by the main process (thumbnails/<key>.png) through the storage service (src/storage.js).
//   A second visit draws only those that lacked an image of their maze: the key does not cover the images.
// - The missing ones are drawn one at a time, whichever part of the page asks for them, with one
//   renderer for all, which gives its WebGL context back when nobody asks for more. Scenes with the
//   same key, such as experiments in one maze, share a thumbnail.
// - Nothing is drawn while any scene window is open (the main process tracks them): the page shows a
//   placeholder, and draws the missing thumbnails once the scene window has closed. A scene window
//   opened during a batch stops it before the next thumbnail.
//
// The two physics mazes defined as Vue components (HallwayControlScene*.vue) draw their thumbnail
// with renderers of their own, once per app version (cached afterwards).
import type * as THREE from 'three'
import { version as APP_VERSION } from '../package.json'

export const THUMBNAIL_WIDTH = 640
export const THUMBNAIL_HEIGHT = 360
/** Part of every key: changing how thumbnails are drawn changes it, so that all are drawn again */
export const THUMBNAIL_FORMAT = 'three-maze-thumbnail-2'

/** A maze, or a scene in code (src/scenes/kinds.js) */
export interface ThumbnailScene {
  id: string
  /** The configuration of a maze; absent for a scene defined in code */
  config?: unknown
  /**
   * Draws the thumbnail with the batch's renderer (a scene may ignore it) and gives a PNG data URL, or an object
   * that says whether it may be kept
   */
  previewGenerator: (renderer: THREE.WebGLRenderer, width: number, height: number) => Promise<Thumbnail> | Thumbnail
}

type Thumbnail = string | { png: string, keep: boolean }

/** Where thumbnails are kept, by key (src/storage.js) */
export interface ThumbnailStore {
  getThumbnails(keys: string[]): Promise<Record<string, string>>
  storeThumbnail(key: string, dataUrl: string): Promise<unknown>
  /** Whether a scene window is open now (the main process's state) */
  isSceneWindowOpen(): Promise<boolean>
}

export interface ThumbnailOptions {
  /** Makes the renderer if there is none (default createThumbnailRenderer; tests pass a stand-in) */
  createRenderer?: () => THREE.WebGLRenderer | Promise<THREE.WebGLRenderer>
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
  /** Renderers made for the batch: 0 or 1; 0 too if it shared that of another */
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

/**
 * The thumbnail's key: SHA-256 of THUMBNAIL_FORMAT and the canonical configuration for a maze; of
 * THUMBNAIL_FORMAT, the id and the app version for a scene in code. null where the page has no
 * SubtleCrypto (then nothing is cached).
 */
export async function thumbnailKey(scene: Pick<ThumbnailScene, 'id' | 'config'>): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null
  const text = scene.config !== undefined && scene.config !== null
    ? `${THUMBNAIL_FORMAT}\nconfig\n${canonicalJson(scene.config)}`
    : `${THUMBNAIL_FORMAT}\ncode\n${scene.id}\n${APP_VERSION}`
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

/** The renderer of the stimulus window, on a detached canvas. three.js is loaded only for it */
export async function createThumbnailRenderer(): Promise<THREE.WebGLRenderer> {
  const { createV0Renderer } = await import('./compat/v0/index.ts')
  return createV0Renderer({ canvas: document.createElement('canvas'), width: THUMBNAIL_WIDTH, height: THUMBNAIL_HEIGHT, updateStyle: false })
}

/** Frees the renderer and releases its WebGL context at once, instead of when it is collected */
export function releaseThumbnailRenderer(renderer: THREE.WebGLRenderer): void {
  renderer.dispose()
  renderer.forceContextLoss()
}

/** The renderer of all batches, how many there are at the moment, and the last drawing that one has asked for */
let renderer: THREE.WebGLRenderer | null = null
let batches = 0
let last: Promise<unknown> = Promise.resolve()

/** Draws when all that was asked for before is drawn */
function inTurn<T>(draw: () => Promise<T>): Promise<T> {
  const drawn = last.then(draw)
  last = drawn.catch(() => {})
  return drawn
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

  batches++
  try {
    for (const [i, { scene, key }] of missing.entries()) {
      const same = key ? kept[key] : undefined // another scene of the batch had the same one
      if (same) {
        batch.previews[scene.id] = same
        batch.cached.push(scene.id)
        continue
      }
      const isDrawn = await inTurn(async () => {
        // Before each thumbnail: never draw while a scene window is open
        if (await store.isSceneWindowOpen()) return false
        try {
          if (!renderer) {
            renderer = await (options.createRenderer ?? createThumbnailRenderer)()
            batch.renderers++
          }
          const drawn = await scene.previewGenerator(renderer, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT)
          const { png, keep } = typeof drawn === 'string' ? { png: drawn, keep: true } : drawn
          if (typeof png !== 'string' || !png.startsWith('data:image/png;base64,')) throw new Error('the preview is not a PNG data URL')
          batch.previews[scene.id] = png
          batch.generated.push(scene.id)
          if (key) kept[key] = png
          if (key && keep) {
            await Promise.resolve(store.storeThumbnail(key, png)).catch(error => log(`Thumbnails: the preview of ${scene.id} could not be kept`, error))
          }
        } catch (error) {
          batch.failed.push(scene.id)
          log(`Thumbnails: the preview of ${scene.id} could not be drawn`, error)
        }
        return true
      })
      if (!isDrawn) {
        batch.skipped.push(...missing.slice(i).map(m => m.scene.id))
        break
      }
    }
  } finally {
    if (!--batches && renderer) {
      releaseThumbnailRenderer(renderer)
      renderer = null
    }
  }
  return batch
}
