// The pictures of the list (src/thumbnails.ts, plan item REN-7; ADR-0003 1b): kept by a content hash,
// drawn with at most one renderer per batch whose WebGL context is released, and never while a scene
// window is open. Also the main process's side: the thumbnail files (electron/stores.cjs).
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import type * as THREE from 'three'
import { afterAll, describe, expect, it, vi } from 'vitest'
import packageJson from '../../package.json'
import {
  canonicalJson, generatePreviews, releaseThumbnailRenderer, THUMBNAIL_FORMAT, THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH, thumbnailKey
} from '../../src/thumbnails.ts'
import type { ThumbnailScene, ThumbnailStore } from '../../src/thumbnails.ts'

const { createStores, registerStoresIpc } = createRequire(import.meta.url)('../../electron/stores.cjs')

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

/** Two mazes, and one scene defined in code */
function scenes() {
  const used: unknown[] = []
  const make = (id: string, config: unknown, n: number): ThumbnailScene & { calls: number } => {
    const scene = {
      id, config, calls: 0,
      previewGenerator: async (...given: unknown[]) => { scene.calls++; used.push(given); return PNG(n) }
    }
    return scene
  }
  const list = [
    make('serial_custom_1', { name: 'Hallway04', objects: [{ type: 'box' }], _basePath: 'mazes/Hallway04/' }, 1),
    make('serial_custom_2', { name: 'Example01', objects: [] }, 2),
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

  it('hashes the configuration for a maze and the id with the app version for a scene in code (D9 a)', async () => {
    const a = await thumbnailKey({ id: 'serial_custom_1', config: { name: 'x', objects: [1, 2] } })
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    // Same configuration, other key order or another id: the same thumbnail. All mazes are drawn in one way
    expect(await thumbnailKey({ id: 'Hallway04', config: { objects: [1, 2], name: 'x' } })).toBe(a)
    expect(await thumbnailKey({ id: 'serial_custom_1', config: { name: 'x', objects: [1, 3] } })).not.toBe(a)
    const code = await thumbnailKey({ id: 'scene1' })
    const { createHash } = await import('node:crypto')
    expect(code).toBe(createHash('sha256').update(`${THUMBNAIL_FORMAT}\ncode\nscene1\n${packageJson.version}`).digest('hex'))
    expect(await thumbnailKey({ id: 'scene2' })).not.toBe(code)
  })

  it('take none that was drawn in another way before: those of 300 x 200 pixels are still on the disk', async () => {
    const { createHash } = await import('node:crypto')
    const keyOf = (format: string) => createHash('sha256').update(`${format}\nconfig\n{"name":"x"}`).digest('hex')
    const key = await thumbnailKey({ id: 'serial_custom_1', config: { name: 'x' } })
    expect([key, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT]).toEqual([keyOf(THUMBNAIL_FORMAT), 640, 360])
    expect(key).not.toBe(keyOf('three-maze-thumbnail-1'))
  })
})

describe('a batch of thumbnails', () => {
  it('draws the missing ones with one renderer, keeps them, and releases its WebGL context after dispose', async () => {
    const { list, used } = scenes()
    const s = store()
    const r = renderers()
    const batch = await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    expect(batch).toMatchObject({ generated: ['serial_custom_1', 'serial_custom_2', 'scene1'], cached: [], skipped: [], failed: [], renderers: 1 })
    expect(batch.previews).toEqual({ serial_custom_1: PNG(1), serial_custom_2: PNG(2), scene1: PNG(3) })
    expect(r.made).toHaveLength(1)
    expect(used).toEqual(Array(3).fill([r.made[0], THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT]))
    expect(r.made[0]!.order).toEqual(['dispose', 'forceContextLoss'])
    expect(s.kept.size).toBe(3)
  })

  it('serves a second visit from the kept thumbnails: no generator runs and no renderer is made', async () => {
    const { list } = scenes()
    const s = store()
    const r = renderers()
    await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    const second = await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    expect(second).toMatchObject({ cached: ['serial_custom_1', 'serial_custom_2', 'scene1'], generated: [], renderers: 0 })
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
    expect(batch).toMatchObject({ cached: ['serial_custom_1', 'scene1'], generated: ['serial_custom_2'], renderers: 1 })
    expect(list.map(scene => scene.calls)).toEqual([1, 2, 1])
  })

  it('draws nothing while a scene window is open: no generator, no renderer, every missing one skipped', async () => {
    const { list } = scenes()
    const r = renderers()
    const batch = await generatePreviews(list, store({ open: true }), { createRenderer: r.createRenderer, log })
    expect(batch).toMatchObject({ generated: [], skipped: ['serial_custom_1', 'serial_custom_2', 'scene1'], renderers: 0 })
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
    expect(batch).toMatchObject({ generated: ['serial_custom_1'], skipped: ['serial_custom_2', 'scene1'], renderers: 1 })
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
    expect(batch).toMatchObject({ generated: ['scene1'], failed: ['serial_custom_1', 'serial_custom_2'], renderers: 1 })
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

  it('shows a thumbnail that is not to be kept, and draws it again on the next visit', async () => {
    const { list } = scenes()
    const s = store()
    const r = renderers()
    list[0]!.previewGenerator = async () => ({ png: PNG(1), keep: false }) // the sky of the maze is not there yet
    const first = await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    expect([first.previews.serial_custom_1, first.failed, s.kept.size]).toEqual([PNG(1), [], 2])
    list[0]!.previewGenerator = async () => PNG(4)
    const second = await generatePreviews(list, s, { createRenderer: r.createRenderer, log })
    expect(second).toMatchObject({ generated: ['serial_custom_1'], cached: ['serial_custom_2', 'scene1'] })
    expect([second.previews.serial_custom_1, s.kept.size]).toEqual([PNG(4), 3])
  })

  it('draws one thumbnail for all scenes with the same maze', async () => {
    const { list } = scenes(), s = store()
    const again = { ...list[0]!, id: 'serial_custom_experiment_b.py', previewGenerator: vi.fn(async () => PNG(9)) }
    const batch = await generatePreviews([...list, again], s, { createRenderer: renderers().createRenderer, log })
    expect(batch.previews[again.id]).toBe(PNG(1))
    expect([again.previewGenerator.mock.calls.length, s.writes]).toEqual([0, 3])
  })

  it('draws one at a time whoever asks, with one renderer, and releases it when nobody asks for more', async () => {
    const r = renderers(), order: string[] = []
    let drawing = 0, mostAtOnce = 0
    const scene = (id: string): ThumbnailScene => ({
      id, config: { name: id }, previewGenerator: async () => {
        mostAtOnce = Math.max(mostAtOnce, ++drawing)
        await new Promise(resolve => setImmediate(resolve))
        drawing--
        order.push(id)
        return PNG(1)
      }
    })
    const options = { createRenderer: r.createRenderer, log }, list = ['a', 'b', 'c', 'd'].map(id => scene(`serial_custom_${id}`))
    const all = generatePreviews(list, store(), options)
    // Loaded meanwhile: it need not wait for the whole list
    const [one, rest] = await Promise.all([generatePreviews([scene('serial_custom_new')], store(), options), all])
    expect([one.generated.length, rest.generated.length, one.renderers + rest.renderers]).toEqual([1, 4, 1])
    expect(order.indexOf('serial_custom_new')).toBeLessThan(4)
    expect([mostAtOnce, r.made.length, r.made[0]!.order]).toEqual([1, 1, ['dispose', 'forceContextLoss']])
    await generatePreviews(list, store(), options)
    expect(r.made.map(({ order }) => order.length)).toEqual([2, 2])
  })

  it('releases a renderer by dispose and then forceContextLoss', () => {
    const order: string[] = []
    releaseThumbnailRenderer({ dispose: () => order.push('dispose'), forceContextLoss: () => order.push('forceContextLoss') } as unknown as THREE.WebGLRenderer)
    expect(order).toEqual(['dispose', 'forceContextLoss'])
  })
})

describe('the files that the main process keeps them in (electron/stores.cjs)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-thumbnails-'))
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
  const handlers: Record<string, (event: object, ...args: unknown[]) => Promise<unknown>> = {}
  registerStoresIpc({ ipcMain: { handle: (channel: string, fn: (typeof handlers)[string]) => { handlers[channel] = fn } }, stores: createStores(dir), folder: dir })
  const ask = (channel: string, ...args: unknown[]) => handlers[channel]!({}, ...args)

  it('are PNG files named by their key, given back as data URLs', async () => {
    const key = 'ab'.repeat(32)
    expect(await ask('store-thumbnail', key, PNG(1))).toBe(true)
    expect(fs.readFileSync(path.join(dir, 'thumbnails', `${key}.png`), 'utf8')).toBe('png 1')
    expect(fs.readdirSync(path.join(dir, 'thumbnails')).filter(name => name.endsWith('.tmp'))).toEqual([])
    expect(await ask('get-thumbnails', [key, 'cd'.repeat(32)])).toEqual({ [key]: PNG(1) })
  })

  it('refuse keys that are not a SHA-256, data that is not a PNG data URL, and an oversized thumbnail', async () => {
    for (const key of ['../evil', 'AB'.repeat(32), 'ab'.repeat(31), 42]) expect(await ask('store-thumbnail', key, PNG(1))).toBe(false)
    expect(await ask('store-thumbnail', 'ef'.repeat(32), 'data:image/jpeg;base64,AAAA')).toBe(false)
    expect(await ask('store-thumbnail', 'ef'.repeat(32), `data:image/png;base64,${Buffer.alloc(4 * 1024 * 1024 + 1).toString('base64')}`)).toBe(false)
    expect(await ask('get-thumbnails', ['../../package', null])).toEqual({})
    expect(await ask('get-thumbnails', 'not a list')).toEqual({})
  })
})
