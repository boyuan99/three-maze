// The images of the experiment being edited, by the paths the file uses (ADR-0005 F9: relative to the
// file, forward slashes). An image added in the designer (a generated pattern, a chosen photo) stays
// in memory until the experiment is saved, then it is written beside it; one that is already on disk
// is read when it is first needed. Whoever draws gets an object URL that fetch() can load.
import { pointer } from '../../experiment/diagnostics.ts'
import type { ExperimentFile } from '../../experiment/types.ts'

export interface AssetData {
  bytes: Uint8Array
  /** MIME type. */
  type: string
}

/** Reads an image that is already beside the experiment; rejects if it is not there. */
export type AssetReader = (path: string) => Promise<AssetData>

/** The reader of an experiment that has no images beside it. */
export const nowhere: AssetReader = async (path) => { throw new Error(`${path} is not there`) }

export interface AssetStore {
  /** An object URL of an image; rejects if it cannot be read, or is not wanted any more. The same path gives the same URL. */
  url(path: string): Promise<string>
  /** The URL if url() has already given one. */
  urlNow(path: string): string | null
  bytes(path: string): Promise<AssetData>
  /** How large an image is that was read or written, in bytes; null for one that was not. */
  size(path: string): number | null
  /** Finds out whether an image can be read, without keeping it: `failures` says so if it cannot. */
  look(path: string): Promise<void>
  /**
   * Adds an image and gives the path to refer to it by: the one asked for, or a free one beside it if
   * that names another picture already. The same picture again is the same asset.
   */
  add(path: string, data: AssetData): string
  /** Forgets an image that was only for the moment and that nothing refers to, now or after an undo. */
  drop(path: string): void
  /** Images not on disk yet, by path. */
  readonly pending: ReadonlyMap<string, AssetData>
  /**
   * After a save: what was pending is on disk now. `there`, if that is another folder than before, reads
   * the images in it; one that is not there, as after an undo, is still read where it was.
   */
  written(paths: Iterable<string>, there?: AssetReader): void
  /** Why an image could not be read, by path. */
  readonly failures: ReadonlyMap<string, string>
  /** Tells when an image was added, has a URL to show, or cannot be read. */
  subscribe(listener: (path: string) => void): () => void
  dispose(): void
}

export const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', exr: 'image/x-exr',
}

export const imageType = (path: string): string | null => IMAGE_TYPES[path.split('.').at(-1)!.toLowerCase()] ?? null

/** What names an image in a file, with a JSON Pointer to the name: world by world, textures, then the sky. */
export function* imageUsers({ worlds }: ExperimentFile): Generator<{ user: { image: string }, pointer: string }> {
  for (const [id, { textures = {}, environment }] of Object.entries(worlds)) {
    for (const [name, user] of Object.entries(textures)) yield { user, pointer: pointer('worlds', id, 'textures', name, 'image') }
    if (environment?.skybox) yield { user: environment.skybox, pointer: pointer('worlds', id, 'environment', 'skybox', 'image') }
  }
}

/** Every image a file names, each once. */
export const assetPaths = (file: ExperimentFile): string[] => [...new Set([...imageUsers(file)].map(({ user }) => user.image))]

/** 'Left arm (final).PNG' -> 'assets/Left-arm-final.png'. Letters of any script stay: by them a person knows it again. */
export function assetPathFor(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  const stem = fileName.slice(0, dot < 0 ? undefined : dot).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '')
  return `assets/${stem || 'image'}${dot < 0 ? '' : fileName.slice(dot).toLowerCase()}`
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])

/**
 * `named`: the images that may be on the disk, though they have not been read yet: a new picture must
 * not be written over one of them.
 */
export function createAssetStore(from: AssetReader, named: () => Iterable<string> = () => []): AssetStore {
  let read = from
  const pending = new Map<string, AssetData>()
  const loaded = new Map<string, Promise<AssetData>>()
  /** What was read or written, to know the same picture again. */
  const known = new Map<string, AssetData>()
  /** What can be read, though nobody has needed it yet. */
  const seen = new Set<string>()
  const urls = new Map<string, string>()
  const failures = new Map<string, string>()
  const listeners = new Set<(path: string) => void>()
  const tell = (path: string) => { for (const listener of [...listeners]) listener(path) }

  function failed(path: string, error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error)
    // Only what is new: whoever asks again when he is told would otherwise ask for ever
    if (failures.get(path) === reason) return
    failures.set(path, reason)
    tell(path)
  }

  function bytes(path: string): Promise<AssetData> {
    const waiting = pending.get(path)
    if (waiting) return Promise.resolve(waiting)
    let promise = loaded.get(path)
    if (!promise) {
      promise = read(path)
      loaded.set(path, promise)
      promise.then((data) => {
        known.set(path, data)
        if (failures.delete(path)) tell(path)
      }, (error: unknown) => {
        loaded.delete(path) // asked again, it is read again: it may be there by then
        failed(path, error)
      })
    }
    return promise
  }

  return {
    bytes,
    size: path => known.get(path)?.bytes.length ?? null,
    async look(path) {
      if (pending.has(path) || loaded.has(path) || seen.has(path)) return
      try {
        await read(path)
        seen.add(path)
        if (failures.delete(path)) tell(path)
      } catch (error) {
        failed(path, error)
      }
    },
    async url(path) {
      const there = urls.get(path)
      if (there) return there
      const data = await bytes(path)
      const again = urls.get(path)
      if (again) return again
      // Dropped, or the experiment was closed while it was read: nobody would release the URL
      if (!pending.has(path) && !loaded.has(path)) throw new Error(`${path} is no longer wanted`)
      const url = URL.createObjectURL(new Blob([data.bytes as unknown as BlobPart], { type: data.type }))
      urls.set(path, url)
      tell(path)
      return url
    },
    urlNow: path => urls.get(path) ?? null,
    add(path, data) {
      const dot = path.lastIndexOf('.')
      // By small letters: 'Cue.png' and 'cue.png' are one file on Windows. A name whose image is missing
      // is free: this one fills the gap
      const taken = new Map([...named(), ...loaded.keys(), ...pending.keys()]
        .filter(name => !failures.has(name)).map(name => [name.toLowerCase(), name]))
      let name = path
      for (let n = 2; ; n++) {
        const there = taken.get(name.toLowerCase())
        if (there === undefined) break
        const image = pending.get(there) ?? known.get(there)
        if (image && same(image.bytes, data.bytes)) return there
        name = `${path.slice(0, dot)}-${n}${path.slice(dot)}`
      }
      pending.set(name, data)
      failures.delete(name)
      tell(name)
      return name
    },
    drop(path) {
      if (!pending.delete(path)) return
      const url = urls.get(path)
      if (url) URL.revokeObjectURL(url)
      urls.delete(path)
    },
    pending,
    written(paths, there) {
      const before = read
      if (there) read = path => there(path).catch(() => before(path))
      for (const path of paths) {
        const data = pending.get(path)
        if (!data) continue
        pending.delete(path)
        loaded.set(path, Promise.resolve(data))
        known.set(path, data)
      }
    },
    failures,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      for (const url of urls.values()) URL.revokeObjectURL(url)
      urls.clear()
      pending.clear()
      loaded.clear()
      known.clear()
      listeners.clear()
    },
  }
}
