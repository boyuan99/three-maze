// Asset loaders that work without the DOM, in the scene window and in a worker (ADR-0003 1c), with a
// timeout, a rejection for every failure and a load report (ADR-0003 1b; plan item REN-8).
//
// Each asset is fetched once per loader set: its bytes are hashed (SHA-256, for the ready report and
// session provenance) and decoded from the same bytes, so the hash names what was drawn. Every load
// rejects when the fetch fails, the server answers with an error status, the bytes do not decode,
// or nothing has come back within the timeout (DEFAULT_ASSET_TIMEOUT_MS); the fetch is then
// aborted. Nothing falls back silently: the load report says what happened to each asset, and the
// warm-up refuses content with an asset that did not load (./warmup.ts).
//
// Colour textures: three's TextureLoader decodes through an <img> element
// (node_modules/three/src/loaders/ImageLoader.js:39), which a worker does not have. They are decoded
// with createImageBitmap and the options three's ImageBitmapLoader would pass
// (node_modules/three/src/loaders/ImageBitmapLoader.js:24, :28-30, :93):
// - imageOrientation 'flipY': the bitmap is flipped when it is decoded. WebGL ignores
//   UNPACK_FLIP_Y_WEBGL for ImageBitmap sources, so Texture.flipY cannot do it at upload as it does
//   for an <img>; the texture's flipY is set false to say so.
// - premultiplyAlpha 'none' and colorSpaceConversion 'none', ImageBitmapLoader's defaults (three
//   disables the browser's colour conversion for an <img> upload too).
//
// The sky (an EXR) is decoded by three's EXRLoader.parse, which needs no DOM, and set up as
// EXRLoader.load would set it up (exrTexture below).
import * as THREE from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import type { V0AssetLoaders } from '../compat/v0/index.ts'

/** The createImageBitmap options for colour textures (ADR-0003 1c); colorSpaceConversion is added */
export const IMAGE_BITMAP_OPTIONS = Object.freeze({ imageOrientation: 'flipY', premultiplyAlpha: 'none' } as const)

/**
 * How long one asset may take, from the request to the decoded image. The shipped assets come from
 * the same computer and load in milliseconds; the timeout bounds a request that never ends, so that
 * a missing or broken asset gives an error instead of a hang.
 */
export const DEFAULT_ASSET_TIMEOUT_MS = 10_000

export type AssetKind = 'texture' | 'sky'
export type AssetStatus = 'loading' | 'loaded' | 'failed' | 'timeout'

/** What happened to one asset: an entry of the load report (ADR-0003 1b) */
export interface AssetLoad {
  kind: AssetKind
  url: string
  status: AssetStatus
  /** SHA-256 of the bytes, hex; null until they have arrived */
  sha256: string | null
  bytes: number | null
  /** From the request to the decoded image, ms; null while loading */
  ms: number | null
  error: string | null
}

/** A load that did not finish within its timeout */
export class AssetTimeoutError extends Error {
  readonly timeoutMs: number

  constructor(what: string, timeoutMs: number) {
    super(`${what}: no answer within ${timeoutMs} ms`)
    this.name = 'AssetTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

/**
 * Runs work with an AbortSignal and rejects with AssetTimeoutError if it has not settled within
 * timeoutMs; the signal is then aborted, so that a fetch given it stops. The timer is cleared when
 * the work settles.
 */
export function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, timeoutMs: number, what: string): Promise<T> {
  if (!(Number.isFinite(timeoutMs) && timeoutMs > 0)) {
    return Promise.reject(new TypeError(`${what}: the timeout must be a positive number of ms (got ${timeoutMs})`))
  }
  const controller = new AbortController()
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AssetTimeoutError(what, timeoutMs))
      controller.abort()
    }, timeoutMs)
    let started: Promise<T>
    try {
      started = work(controller.signal)
    } catch (error) {
      clearTimeout(timer)
      reject(error)
      return
    }
    started.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) }
    )
  })
}

export interface AssetLoaderOptions {
  /** Per asset, ms (default DEFAULT_ASSET_TIMEOUT_MS) */
  timeoutMs?: number
  /** Its resolveURL is applied to every URL before the request (tests serve public/ elsewhere) */
  manager?: THREE.LoadingManager
}

/** The v0 reference loader's loaders, plus the load report */
export interface AssetLoaders extends V0AssetLoaders {
  /** Every asset asked for, in the order first asked, with what happened to it (copies) */
  loads(): AssetLoad[]
}

const hex = (digest: ArrayBuffer) => Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** The bytes at url and their SHA-256; rejects on a network error or an error status */
async function fetchBytes(url: string, signal: AbortSignal): Promise<{ bytes: ArrayBuffer, sha256: string }> {
  // Images only: for a missing file the Vite dev server gives a request for any type its index.html
  const response = await fetch(url, { signal, headers: { Accept: 'image/*' } })
  // 0: a file: URL in some browsers, which three's FileLoader accepts too
  if (!(response.status === 0 || (response.status >= 200 && response.status < 300))) {
    throw new Error(`HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`)
  }
  const bytes = await response.arrayBuffer()
  return { bytes, sha256: hex(await crypto.subtle.digest('SHA-256', bytes)) }
}

/** A sky texture as EXRLoader.load sets it up (DataTextureLoader.js:25-109, EXRLoader.js:2543-2557) */
export function exrTexture(loader: EXRLoader, bytes: ArrayBuffer): THREE.DataTexture {
  const data = loader.parse(bytes) as unknown as {
    data: THREE.TypedArray, width: number, height: number, format?: THREE.PixelFormat, type?: THREE.TextureDataType, colorSpace?: THREE.ColorSpace
  }
  const texture = new THREE.DataTexture()
  texture.image.width = data.width
  texture.image.height = data.height
  texture.image.data = data.data as unknown as Uint8Array
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.anisotropy = 1
  if (data.format !== undefined) texture.format = data.format
  if (data.type !== undefined) texture.type = data.type
  if (data.colorSpace !== undefined) texture.colorSpace = data.colorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.flipY = false
  texture.needsUpdate = true
  return texture
}

/**
 * Loaders for the render host: colour textures and EXR skies, with the load report. Each asset is
 * fetched, decoded and uploaded once, in however many objects and worlds it is:
 * - each call for a texture gives a new Texture, because each object sets its own repeat, but all
 *   textures of a URL share one image source, and three keeps one GPU texture per source and way of
 *   sampling it;
 * - each call for a sky gives the same Texture, since nothing of it belongs to a scene (the scene turns
 *   it, not the image). three makes its cube map and its light once per Texture, not per source; whoever
 *   disposes of it frees it for all, and three uploads it again where it is still drawn.
 * A load that failed is tried again on the next call.
 */
export function createAssetLoaders(options: AssetLoaderOptions = {}): AssetLoaders {
  const timeoutMs = options.timeoutMs ?? DEFAULT_ASSET_TIMEOUT_MS
  const resolve = (url: string) => options.manager ? options.manager.resolveURL(url) : url
  const records = new Map<string, AssetLoad>()
  const sources = new Map<string, Promise<THREE.Source>>()
  const skies = new Map<string, Promise<THREE.Texture>>()
  const exr = new EXRLoader()

  /** Fetches, hashes and decodes one asset under the timeout, keeping its record up to date */
  function load<T>(kind: AssetKind, url: string, decode: (bytes: ArrayBuffer, signal: AbortSignal) => Promise<T>): Promise<T> {
    const record: AssetLoad = { kind, url, status: 'loading', sha256: null, bytes: null, ms: null, error: null }
    records.set(`${kind} ${url}`, record)
    const t0 = performance.now()
    const what = `${kind} ${url}`
    return withTimeout(async signal => {
      const fetched = await fetchBytes(resolve(url), signal)
      record.sha256 = fetched.sha256
      record.bytes = fetched.bytes.byteLength
      return decode(fetched.bytes, signal)
    }, timeoutMs, what).then(value => {
      record.status = 'loaded'
      record.ms = performance.now() - t0
      return value
    }, error => {
      const timedOut = error instanceof AssetTimeoutError
      record.status = timedOut ? 'timeout' : 'failed'
      record.ms = performance.now() - t0
      record.error = timedOut ? `no answer within ${timeoutMs} ms` : errorText(error)
      throw new Error(`${what} could not be loaded: ${record.error}`)
    })
  }

  /** What was loaded from a URL before, or is loading; a load that fails is forgotten */
  function once<T>(known: Map<string, Promise<T>>, url: string, start: () => Promise<T>): Promise<T> {
    let loading = known.get(url)
    if (!loading) {
      loading = start()
      known.set(url, loading)
      loading.catch(() => known.delete(url))
    }
    return loading
  }

  async function texture(url: string): Promise<THREE.Texture> {
    const result = new THREE.Texture()
    result.source = await once(sources, url, () => load('texture', url, async (bytes, signal) => {
      const image = await createImageBitmap(
        new Blob([bytes]), { ...IMAGE_BITMAP_OPTIONS, colorSpaceConversion: 'none' }
      )
      if (signal.aborted) {
        image.close() // decoded after the timeout: nobody uses it
        throw new Error('decoded after the timeout')
      }
      return new THREE.Source(image)
    }))
    result.flipY = false // the bitmap was flipped when decoded (imageOrientation 'flipY')
    result.needsUpdate = true
    return result
  }

  function skybox(url: string): Promise<THREE.Texture> {
    return once(skies, url, () => load('sky', url, async bytes => exrTexture(exr, bytes)))
  }

  return { texture, skybox, loads: () => [...records.values()].map(record => ({ ...record })) }
}

/** The loaders the v0 reference loader asks for (src/compat/v0/scene.ts, V0AssetLoaders) */
export function hostV0Loaders(options: AssetLoaderOptions = {}): AssetLoaders {
  return createAssetLoaders(options)
}
