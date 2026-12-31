// The render host's DOM-free loaders (src/render/loaders.ts, plan items REN-9 and REN-8): the timeout
// wrapper, the colour textures and the sky, each with its load report. Node has no createImageBitmap,
// so the colour-texture tests stand in for it and for fetch and check what the loaders ask of them;
// the sky is a real EXR from public/, decoded by three's EXRLoader.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AssetTimeoutError, createAssetLoaders, DEFAULT_ASSET_TIMEOUT_MS, IMAGE_BITMAP_OPTIONS, withTimeout
} from '../../../src/render/index.ts'
import { fetchFromPublic, REPO_ROOT, servedManager } from '../v0Reference/harness.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

/** fetch and createImageBitmap stand-ins: what was fetched and decoded, and with which options */
function standIns({ status = 200, decodeFails = false, hang = [] as string[] } = {}) {
  const fetched: string[] = []
  const decoded: unknown[] = []
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', async (url: string, init: { signal: AbortSignal }) => {
    fetched.push(String(url))
    signals.push(init.signal)
    if (hang.includes(url)) return new Promise(() => {})
    return { status, statusText: status === 404 ? 'Not Found' : '', arrayBuffer: async () => JPEG.slice().buffer }
  })
  vi.stubGlobal('createImageBitmap', async (blob: Blob, options: unknown) => {
    decoded.push({ size: blob.size, options: structuredClone(options) })
    if (decodeFails) throw new Error('The source image could not be decoded.')
    return { width: 64, height: 32, close() {} }
  })
  return { fetched, decoded, signals }
}

describe('timeout wrapper', () => {
  it('gives the work its result and clears its timer', async () => {
    vi.useFakeTimers()
    const result = withTimeout(async () => 42, 1000, 'work')
    await expect(result).resolves.toBe(42)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("passes on the work's own error, thrown or rejected, and clears its timer", async () => {
    vi.useFakeTimers()
    await expect(withTimeout(async () => { throw new Error('broken') }, 1000, 'work')).rejects.toThrow('broken')
    await expect(withTimeout(() => { throw new Error('at once') }, 1000, 'work')).rejects.toThrow('at once')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects after the timeout with AssetTimeoutError and aborts the signal it gave the work', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | null = null
    const result = withTimeout(s => { signal = s; return new Promise(() => {}) }, 250, 'texture /a.jpg')
    const settled = result.catch((error: AssetTimeoutError) => error)
    await vi.advanceTimersByTimeAsync(249)
    expect(signal!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const error = await settled as AssetTimeoutError
    expect(error).toBeInstanceOf(AssetTimeoutError)
    expect(error.message).toBe('texture /a.jpg: no answer within 250 ms')
    expect(error.timeoutMs).toBe(250)
    expect(signal!.aborted).toBe(true)
  })

  it('refuses a timeout that is not a positive number of ms', async () => {
    for (const ms of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(withTimeout(async () => 1, ms, 'work')).rejects.toThrow(/positive number of ms/)
    }
  })
})

describe('colour textures', () => {
  it("decodes with ADR-0003 1c's options, flipped at decode instead of at upload, and hashes the bytes", async () => {
    const { decoded } = standIns()
    const loaders = createAssetLoaders()
    const texture = await loaders.texture('/mazes/Hallway04/assets/Chess_Pattern.jpg')
    expect(decoded).toEqual([{ size: JPEG.length, options: { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' } }])
    expect(texture).toBeInstanceOf(THREE.Texture)
    expect(texture.image).toMatchObject({ width: 64, height: 32 })
    expect(texture.flipY).toBe(false)
    expect(texture.premultiplyAlpha).toBe(false)
    expect(texture.version).toBe(1) // needsUpdate: uploaded at its first use
    expect(loaders.loads()).toEqual([{
      kind: 'texture', url: '/mazes/Hallway04/assets/Chess_Pattern.jpg', status: 'loaded', sha256: sha256(JPEG), bytes: JPEG.length,
      ms: expect.any(Number), error: null
    }])
    // The shared options object is never written to
    expect(IMAGE_BITMAP_OPTIONS).toEqual({ imageOrientation: 'flipY', premultiplyAlpha: 'none' })
    expect(Object.isFrozen(IMAGE_BITMAP_OPTIONS)).toBe(true)
  })

  it('gives a new texture per call, on one image source per URL from one fetch and decode', async () => {
    const { fetched, decoded } = standIns()
    const loaders = createAssetLoaders()
    const [a, b] = await Promise.all([loaders.texture('/a.jpg'), loaders.texture('/a.jpg')])
    const c = await loaders.texture('/b.jpg')
    expect(a).not.toBe(b)
    // three keeps one GPU texture per source and way of sampling it: the same image twice is one upload
    expect(a.source).toBe(b.source)
    expect(c.source).not.toBe(a.source)
    expect([a, b, c].map(t => [t.flipY, t.version])).toEqual([[false, 1], [false, 1], [false, 1]])
    expect(fetched).toEqual(['/a.jpg', '/b.jpg'])
    expect(decoded).toHaveLength(2)
    expect(loaders.loads().map(load => [load.url, load.status])).toEqual([['/a.jpg', 'loaded'], ['/b.jpg', 'loaded']])
  })

  it('rejects a texture the server does not have, naming it and the status', async () => {
    standIns({ status: 404 })
    const loaders = createAssetLoaders()
    await expect(loaders.texture('/mazes/missing.jpg')).rejects.toThrow('texture /mazes/missing.jpg could not be loaded: HTTP 404 Not Found')
    expect(loaders.loads()).toEqual([{
      kind: 'texture', url: '/mazes/missing.jpg', status: 'failed', sha256: null, bytes: null, ms: expect.any(Number), error: 'HTTP 404 Not Found'
    }])
  })

  it('rejects a texture that cannot be decoded, naming it, and tries again on the next call', async () => {
    const { fetched } = standIns({ decodeFails: true })
    const loaders = createAssetLoaders()
    await expect(loaders.texture('/mazes/broken.jpg')).rejects.toThrow(/^texture \/mazes\/broken\.jpg could not be loaded: The source image could not be decoded\./)
    await expect(loaders.texture('/mazes/broken.jpg')).rejects.toThrow(/could not be loaded/)
    expect(fetched).toEqual(['/mazes/broken.jpg', '/mazes/broken.jpg'])
    // The bytes arrived, so their hash is known, but the texture failed
    expect(loaders.loads()).toEqual([expect.objectContaining({ status: 'failed', sha256: sha256(JPEG), error: 'The source image could not be decoded.' })])
  })

  it('gives an error, not a hang, when a request never ends, and aborts it', async () => {
    const { signals } = standIns({ hang: ['/hangs.jpg'] })
    const loaders = createAssetLoaders({ timeoutMs: 40 })
    const t0 = performance.now()
    await expect(loaders.texture('/hangs.jpg')).rejects.toThrow('texture /hangs.jpg could not be loaded: no answer within 40 ms')
    expect(performance.now() - t0).toBeLessThan(1000)
    expect(signals[0]!.aborted).toBe(true)
    expect(loaders.loads()).toEqual([expect.objectContaining({ url: '/hangs.jpg', status: 'timeout', error: 'no answer within 40 ms' })])
    expect(DEFAULT_ASSET_TIMEOUT_MS).toBe(10_000)
  })
})

describe('sky (EXR)', () => {
  const SKY = '/mazes/Hallway02/assets/evening_road_01_puresky_1k.exr'

  it('decodes the shipped EXR sky without the DOM, as EXRLoader.load sets it up, and hashes its bytes', async () => {
    vi.stubGlobal('fetch', fetchFromPublic)
    const loaders = createAssetLoaders({ manager: servedManager })
    const sky = await loaders.skybox(SKY) as THREE.DataTexture
    const reference = await new EXRLoader(servedManager).loadAsync(SKY)
    expect(sky).toBeInstanceOf(THREE.DataTexture)
    expect([sky.image.width, sky.image.height]).toEqual([1024, 512])
    expect(sky.type).toBe(THREE.HalfFloatType)
    const fields = (t: THREE.Texture) => ({
      width: t.image.width, height: t.image.height, format: t.format, type: t.type, colorSpace: t.colorSpace, wrapS: t.wrapS,
      wrapT: t.wrapT, magFilter: t.magFilter, minFilter: t.minFilter, anisotropy: t.anisotropy, flipY: t.flipY,
      generateMipmaps: t.generateMipmaps, mipmaps: t.mipmaps?.length ?? 0, version: t.version
    })
    expect(fields(sky)).toEqual(fields(reference))
    const data = (t: THREE.DataTexture) => Buffer.from((t.image.data as unknown as Uint16Array).buffer)
    expect(data(sky).equals(data(reference))).toBe(true)
    const file = readFileSync(path.join(REPO_ROOT, 'public', SKY))
    expect(loaders.loads()).toEqual([{ kind: 'sky', url: SKY, status: 'loaded', sha256: sha256(file), bytes: file.length, ms: expect.any(Number), error: null }])
  })

  it('rejects a sky that cannot be fetched, naming it', async () => {
    vi.stubGlobal('fetch', fetchFromPublic)
    const loaders = createAssetLoaders({ manager: servedManager })
    await expect(loaders.skybox('/mazes/Hallway02/assets/missing.exr'))
      .rejects.toThrow('sky /mazes/Hallway02/assets/missing.exr could not be loaded: HTTP 404 Not Found')
    expect(loaders.loads()[0]).toMatchObject({ kind: 'sky', status: 'failed' })
  })
})
