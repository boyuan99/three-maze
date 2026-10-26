// Scene-list thumbnails (src/thumbnails.ts, plan item REN-7; ADR-0003 1b): kept by a content hash,
// drawn with at most one renderer per batch whose WebGL context is released, and never while a scene
// window is open. Also the main process's side (electron/main.js): the thumbnail files and the
// scene-window state, run from main.js's own source text as the e2e harness runs it.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import type * as THREE from 'three'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import packageJson from '../../package.json'
import {
  canonicalJson, generatePreviews, releaseThumbnailRenderer, THUMBNAIL_FORMAT, thumbnailKey
} from '../../src/thumbnails.ts'
import type { ThumbnailScene, ThumbnailStore } from '../../src/thumbnails.ts'

const require = createRequire(import.meta.url)
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')

const PNG = (n: number) => `data:image/png;base64,${Buffer.from(`png ${n}`).toString('base64')}`

/** A storage service stand-in: the kept thumbnails, and whether a scene window is open */
function store(options: { open?: boolean | (() => boolean), failRead?: boolean, failWrite?: boolean } = {}) {
  const kept = new Map<string, string>()
  const s: ThumbnailStore & { kept: Map<string, string>, reads: number, writes: number } = {
    kept, reads: 0, writes: 0,
    async getThumbnails(keys) {
      s.reads++
      if (options.failRead) throw new Error('no user data')
      return Object.fromEntries(keys.filter(key => kept.has(key)).map(key => [key, kept.get(key)!]))
    },
    async storeThumbnail(key, dataUrl) {
      s.writes++
      if (options.failWrite) throw new Error('disk full')
      kept.set(key, dataUrl)
      return true
    },
    async isSceneWindowOpen() {
      return typeof options.open === 'function' ? options.open() : options.open === true
    }
  }
  return s
}

/** A renderer stand-in whose construction and release the tests count */
function renderers() {
  const made: Array<{ dispose: ReturnType<typeof vi.fn>, forceContextLoss: ReturnType<typeof vi.fn>, order: string[] }> = []
  const createRenderer = () => {
    const order: string[] = []
    const renderer = { order, dispose: vi.fn(() => order.push('dispose')), forceContextLoss: vi.fn(() => order.push('forceContextLoss')) }
    made.push(renderer)
    return renderer as unknown as THREE.WebGLRenderer
  }
  return { made, createRenderer }
}

/** Scenes as the store keeps them: two from files, one defined in code */
function scenes() {
  const used: unknown[] = []
  const make = (id: string, config: unknown, n: number): ThumbnailScene & { calls: number } => {
    const scene = {
      id, config, calls: 0,
      previewGenerator: async (renderer: THREE.WebGLRenderer) => { scene.calls++; used.push(renderer); return PNG(n) }
    }
    return scene
  }
  const list = [
    make('serial_custom_1', { name: 'Hallway04', objects: [{ type: 'box' }], _basePath: 'mazes/Hallway04/' }, 1),
    make('gallery_custom_2', { name: 'Example01', objects: [] }, 2),
    make('scene1', undefined, 3)
  ]
  return { list, used }
}

const log = () => {}

describe('keys', () => {
  it('canonical JSON sorts every object key and drops undefined, so key order does not matter', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } })).toBe('{"a":{"d":[1,{"y":2,"z":1}]},"b":1}')
    expect(canonicalJson([undefined, 'x'])).toBe('[null,"x"]')
    expect(canonicalJson(null)).toBe('null')
  })

  it('hashes the configuration for a scene from a file and the id with the app version for one in code (D9 a)', async () => {
    const a = await thumbnailKey({ id: 'serial_custom_1', config: { name: 'x', objects: [1, 2] } })
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    // Same configuration, other key order or another custom id of the same kind: the same thumbnail
    expect(await thumbnailKey({ id: 'serial_custom_99', config: { objects: [1, 2], name: 'x' } })).toBe(a)
    // A change of the configuration, or another kind of list (drawn by another world class)
    expect(await thumbnailKey({ id: 'serial_custom_1', config: { name: 'x', objects: [1, 3] } })).not.toBe(a)
    expect(await thumbnailKey({ id: 'physics_custom_1', config: { name: 'x', objects: [1, 2] } })).not.toBe(a)
    const code = await thumbnailKey({ id: 'scene1' })
    const { createHash } = await import('node:crypto')
    expect(code).toBe(createHash('sha256').update(`${THUMBNAIL_FORMAT}\ncode\nscene1\n${packageJson.version}`).digest('hex'))
    expect(await thumbnailKey({ id: 'scene2' })).not.toBe(code)
  })
})

describe('a batch of thumbnails', () => {
  it('draws the missing ones with one renderer, keeps them, and releases its WebGL context after dispose', async () => {
    const { list, used } = scenes()
    const s = store()
    const r = renderers()
    const batch = await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    expect(batch).toMatchObject({ generated: ['serial_custom_1', 'gallery_custom_2', 'scene1'], cached: [], skipped: [], failed: [], renderers: 1 })
    expect(batch.previews).toEqual({ serial_custom_1: PNG(1), gallery_custom_2: PNG(2), scene1: PNG(3) })
    expect(r.made).toHaveLength(1)
    expect(new Set(used)).toEqual(new Set([r.made[0]]))
    expect(r.made[0]!.order).toEqual(['dispose', 'forceContextLoss'])
    expect(s.kept.size).toBe(3)
  })

  it('serves a second visit from the kept thumbnails: no generator runs and no renderer is made', async () => {
    const { list } = scenes()
    const s = store()
    const r = renderers()
    await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    const second = await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    expect(second).toMatchObject({ cached: ['serial_custom_1', 'gallery_custom_2', 'scene1'], generated: [], renderers: 0 })
    expect(second.previews.scene1).toBe(PNG(3))
    expect(list.map(scene => scene.calls)).toEqual([1, 1, 1])
    expect(r.made).toHaveLength(1)
  })

  it('draws again only the scene whose configuration changed', async () => {
    const { list } = scenes()
    const s = store()
    const r = renderers()
    await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    ;(list[1]!.config as { objects: unknown[] }).objects.push({ type: 'sphere' })
    const batch = await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    expect(batch).toMatchObject({ cached: ['serial_custom_1', 'scene1'], generated: ['gallery_custom_2'], renderers: 1 })
    expect(list.map(scene => scene.calls)).toEqual([1, 2, 1])
  })

  it('draws nothing while a scene window is open: no generator, no renderer, every missing one skipped', async () => {
    const { list } = scenes()
    const r = renderers()
    const batch = await generatePreviews(list, store({ open: true }), { createRenderer: r.createRenderer, log })
    expect(batch).toMatchObject({ generated: [], skipped: ['serial_custom_1', 'gallery_custom_2', 'scene1'], renderers: 0 })
    expect(batch.previews).toEqual({})
    expect(list.map(scene => scene.calls)).toEqual([0, 0, 0])
    expect(r.made).toHaveLength(0)
  })

  it('stops before the next thumbnail when a scene window opens during the batch', async () => {
    const { list } = scenes()
    let open = false
    list[0]!.previewGenerator = async () => { open = true; return PNG(1) } // the session starts meanwhile
    const r = renderers()
    const batch = await generatePreviews(list, store({ open: () => open }), { createRenderer: r.createRenderer, log })
    expect(batch).toMatchObject({ generated: ['serial_custom_1'], skipped: ['gallery_custom_2', 'scene1'], renderers: 1 })
    expect(list.slice(1).map(scene => scene.calls)).toEqual([0, 0])
    expect(r.made[0]!.order).toEqual(['dispose', 'forceContextLoss'])
  })

  it('goes on after a scene that cannot be drawn, and releases the renderer whatever happens', async () => {
    const { list } = scenes()
    list[0]!.previewGenerator = async () => { throw new Error('no WebGL') }
    list[1]!.previewGenerator = async () => 'data:image/jpeg;base64,AAAA'
    const r = renderers()
    const logged: string[] = []
    const batch = await generatePreviews(list, store(), { createRenderer: r.createRenderer, log: message => logged.push(message) })
    expect(batch).toMatchObject({ generated: ['scene1'], failed: ['serial_custom_1', 'gallery_custom_2'], renderers: 1 })
    expect(logged).toHaveLength(2)
    expect(r.made[0]!.order).toEqual(['dispose', 'forceContextLoss'])
  })

  it('still shows a thumbnail it could not keep, and draws when the kept ones cannot be read', async () => {
    const { list } = scenes()
    const r = renderers()
    const unwritable = await generatePreviews(list, store({ failWrite: true }), { createRenderer: r.createRenderer, log })
    expect(unwritable.generated).toHaveLength(3)
    const unreadable = await generatePreviews(list, store({ failRead: true }), { createRenderer: r.createRenderer, log })
    expect(unreadable.generated).toHaveLength(3)
  })

  it('releases a renderer by dispose and then forceContextLoss', () => {
    const order: string[] = []
    releaseThumbnailRenderer({ dispose: () => order.push('dispose'), forceContextLoss: () => order.push('forceContextLoss') } as unknown as THREE.WebGLRenderer)
    expect(order).toEqual(['dispose', 'forceContextLoss'])
  })
})

describe('the scenes store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('takes its thumbnails from the batch, notes those left for later, and follows the scene windows once', async () => {
    const storage = (await import('../../src/storage.js')).storageService
    const changed: Array<(open: boolean) => void> = []
    vi.spyOn(storage, 'getThumbnails').mockResolvedValue({})
    vi.spyOn(storage, 'storeThumbnail').mockResolvedValue(true)
    vi.spyOn(storage, 'onSceneWindowsChanged').mockImplementation(callback => { changed.push(callback) })
    const open = vi.spyOn(storage, 'isSceneWindowOpen').mockResolvedValue(true)
    const { useScenesStore } = await import('../../src/stores/scenes.js')
    const scenesStore = useScenesStore()
    const scene = { id: 'serial_custom_7', config: { name: 'x', objects: [] }, previewGenerator: vi.fn(async () => PNG(7)) }
    expect(await scenesStore.generatePreviews([scene])).toEqual({})
    expect(scenesStore.previewsPaused).toBe(true)
    expect(scene.previewGenerator).not.toHaveBeenCalled()
    // The main process says a scene window opened, then that the last one closed
    changed[0]!(true)
    expect(scenesStore.sceneWindowOpen).toBe(true)
    changed[0]!(false)
    expect(scenesStore.sceneWindowOpen).toBe(false)
    open.mockResolvedValue(false)
    expect(await scenesStore.generatePreviews([])).toEqual({})
    expect(scenesStore.previewsPaused).toBe(false)
    expect(changed).toHaveLength(1) // it follows the scene windows once, whatever the number of batches
    vi.restoreAllMocks()
  })

  it('knows of a scene window already open when it starts following them, so that its closing redraws', async () => {
    const storage = (await import('../../src/storage.js')).storageService
    const changed: Array<(open: boolean) => void> = []
    try {
      vi.spyOn(storage, 'getThumbnails').mockResolvedValue({})
      vi.spyOn(storage, 'storeThumbnail').mockResolvedValue(true)
      vi.spyOn(storage, 'onSceneWindowsChanged').mockImplementation(callback => { changed.push(callback) })
      // The control window was reloaded during a session: no notification comes until the window closes
      const open = vi.spyOn(storage, 'isSceneWindowOpen').mockResolvedValue(true)
      const { useScenesStore } = await import('../../src/stores/scenes.js')
      const scenesStore = useScenesStore()
      const scene = { id: 'serial_custom_8', config: { name: 'y', objects: [] }, previewGenerator: vi.fn(async () => PNG(8)) }
      expect(await scenesStore.generatePreviews([scene])).toEqual({})
      expect([scenesStore.previewsPaused, scenesStore.sceneWindowOpen]).toEqual([true, true])
      // Closing it is a change the list pages see (their watch draws what was left)
      open.mockResolvedValue(false)
      changed[0]!(false)
      expect(scenesStore.sceneWindowOpen).toBe(false)
      // A scene loaded from a file meanwhile is a batch of its own: whatever becomes of it (here it
      // cannot be drawn, Node has no WebGL), it does not clear what the list left undrawn
      const loaded = { id: 'serial_custom_9', config: { name: 'z', objects: [] }, previewGenerator: vi.fn(async () => PNG(9)) }
      expect(await scenesStore.previewOf(loaded)).toBeNull()
      expect(scenesStore.previewsPaused).toBe(true)
      // The list's own batch, with no scene window open, leaves nothing for later
      expect(await scenesStore.generatePreviews([scene])).toEqual({})
      expect(scenesStore.previewsPaused).toBe(false)
    } finally {
      vi.restoreAllMocks()
    }
  })
})

describe('main process: thumbnail files and the scene-window state (electron/main.js)', () => {
  const mainJs = require('../e2e/harness/mainjs.cjs')
  const src = mainJs.readMainJs(REPO_ROOT)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-thumbnails-'))
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  /** main.js's thumbnail handlers and sceneWindowOpen, evaluated with stand-ins for Electron */
  function load(sceneWindows: Map<string, { isDestroyed(): boolean }>, opening = 0) {
    const handlers: Record<string, (...args: unknown[]) => unknown> = {}
    const ipcMain = { handle: (channel: string, fn: (...args: unknown[]) => unknown) => { handlers[channel] = fn } }
    const blocks = mainJs.ipcBlocks(src).filter((b: { channel: string }) => ['get-thumbnails', 'store-thumbnail', 'get-scene-window-state'].includes(b.channel))
    const constants = ['const THUMBNAIL_KEY = ', 'const PNG_DATA_URL = ', 'const MAX_THUMBNAIL_BYTES = '].map(start => mainJs.grab(src, start))
    const code = [...constants, mainJs.grab(src, 'function sceneWindowOpen('), ...blocks.map((b: { code: string }) => b.code)].join('\n')
    // eslint-disable-next-line no-new-func
    new Function('ipcMain', 'fs', 'path', 'thumbnailsPath', 'sceneWindows', 'sceneWindowsOpening', 'console', 'Buffer', code)(
      ipcMain, fs, path, dir, sceneWindows, opening, { error: () => {} }, Buffer)
    expect(Object.keys(handlers).sort()).toEqual(['get-scene-window-state', 'get-thumbnails', 'store-thumbnail'])
    return handlers
  }

  it('keeps PNG thumbnails as files named by their key and gives them back as data URLs', async () => {
    const h = load(new Map())
    const key = 'ab'.repeat(32)
    expect(await h['store-thumbnail']!({}, key, PNG(1))).toBe(true)
    expect(fs.readFileSync(path.join(dir, `${key}.png`), 'utf8')).toBe('png 1')
    expect(fs.readdirSync(dir).filter(name => name.endsWith('.tmp'))).toEqual([])
    expect(await h['get-thumbnails']!({}, [key, 'cd'.repeat(32)])).toEqual({ [key]: PNG(1) })
  })

  it('refuses keys that are not a SHA-256, data that is not a PNG data URL, and an oversized thumbnail', async () => {
    const h = load(new Map())
    for (const key of ['../evil', 'AB'.repeat(32), 'ab'.repeat(31), 42]) expect(await h['store-thumbnail']!({}, key, PNG(1))).toBe(false)
    expect(await h['store-thumbnail']!({}, 'ef'.repeat(32), 'data:image/jpeg;base64,AAAA')).toBe(false)
    expect(await h['store-thumbnail']!({}, 'ef'.repeat(32), `data:image/png;base64,${Buffer.alloc(4 * 1024 * 1024 + 1).toString('base64')}`)).toBe(false)
    expect(await h['get-thumbnails']!({}, ['../../package', null])).toEqual({})
    expect(await h['get-thumbnails']!({}, 'not a list')).toEqual({})
  })

  it('says a scene window is open while one is being created or is registered and not destroyed', async () => {
    const alive = { isDestroyed: () => false }
    const gone = { isDestroyed: () => true }
    expect(await load(new Map())['get-scene-window-state']!({})).toEqual({ open: false })
    expect(await load(new Map(), 1)['get-scene-window-state']!({})).toEqual({ open: true })
    expect(await load(new Map([['a', gone]]))['get-scene-window-state']!({})).toEqual({ open: false })
    expect(await load(new Map([['a', gone], ['b', alive]]))['get-scene-window-state']!({})).toEqual({ open: true })
  })

  it('counts a window as open from the open-scene request until it is registered or has failed', () => {
    const openScene = mainJs.grab(src, "ipcMain.on('open-scene',")
    const at = (text: string) => openScene.indexOf(text)
    expect(at('sceneWindowsOpening++')).toBeGreaterThan(-1)
    expect(at('sceneWindowsOpening++')).toBeLessThan(at('await createSceneWindow(sceneName)'))
    expect(at('} finally {')).toBeGreaterThan(at('await createSceneWindow(sceneName)'))
    expect(at('sceneWindowsOpening--')).toBeGreaterThan(at('} finally {'))
    const createSceneWindow = mainJs.grab(src, 'async function createSceneWindow(')
    expect(createSceneWindow.indexOf('notifySceneWindows()')).toBeGreaterThan(createSceneWindow.indexOf('sceneWindows.set(sceneName, sceneWindow)'))
    expect(createSceneWindow.match(/notifySceneWindows\(\)/g)).toHaveLength(3) // registered, closed, closing
  })
})
