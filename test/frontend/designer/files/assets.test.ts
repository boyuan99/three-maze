import { describe, expect, it, vi } from 'vitest'
import { assetPathFor, assetPaths, createAssetStore, imageType } from '../../../../src/designer/files/assets.ts'
import { fixture } from '../core/fixture.ts'

const png = (...bytes: number[]) => ({ bytes: new Uint8Array(bytes), type: 'image/png' })

describe('the images of an experiment', () => {
  it('reads each image once, and again after a failure', async () => {
    const read = vi.fn(async (path: string) => {
      if (read.mock.calls.length === 1) throw new Error('not there yet')
      return png(1, 2, path.length)
    })
    const store = createAssetStore(read)
    const told: string[] = []
    store.subscribe(path => told.push(path))
    await expect(store.url('assets/a.png')).rejects.toThrow('not there yet')
    expect([...store.failures]).toEqual([['assets/a.png', 'not there yet']])
    const url = await store.url('assets/a.png')
    expect(url).toMatch(/^blob:/)
    expect(new Uint8Array(await (await fetch(url)).arrayBuffer())).toEqual(new Uint8Array([1, 2, 12]))
    expect([await store.url('assets/a.png'), store.urlNow('assets/a.png'), store.failures.size]).toEqual([url, url, 0])
    expect(read).toHaveBeenCalledTimes(2)
    // That it failed, that it is there after all, and that it can be shown
    expect(told).toEqual(['assets/a.png', 'assets/a.png', 'assets/a.png'])
    store.dispose()
  })

  it('says once that an image cannot be read, however often it is asked for', async () => {
    const store = createAssetStore(async (path) => { throw new Error(`${path} is not there`) })
    const told: string[] = []
    // Whoever draws tries every missing image again when something has happened to one of them
    const ask = () => { for (const path of ['assets/a.png', 'assets/b.png']) store.url(path).catch(() => {}) }
    store.subscribe((path) => {
      told.push(path)
      if (told.length < 50) ask()
    })
    ask()
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(told).toEqual(['assets/a.png', 'assets/b.png'])
  })

  it('keeps new images in memory until they are written', async () => {
    const read = vi.fn(async () => png(9))
    const store = createAssetStore(read)
    expect(store.add('assets/grating.png', png(1))).toBe('assets/grating.png')
    expect(store.add('assets/grating.png', png(1))).toBe('assets/grating.png') // the same picture
    expect(store.add('assets/grating.png', png(2))).toBe('assets/grating-2.png') // another one
    expect([...store.pending.keys()]).toEqual(['assets/grating.png', 'assets/grating-2.png'])
    expect((await store.bytes('assets/grating-2.png')).bytes).toEqual(new Uint8Array([2]))
    store.written(['assets/grating.png'])
    expect([...store.pending.keys()]).toEqual(['assets/grating-2.png'])
    expect((await store.bytes('assets/grating.png')).bytes).toEqual(new Uint8Array([1]))
    expect(read).not.toHaveBeenCalled()
    // A name that is on disk already is not taken by another picture
    expect(store.add('assets/grating.png', png(3))).toBe('assets/grating-3.png')
  })

  it('never writes a new picture over one that lies on the disk', async () => {
    const store = createAssetStore(async () => png(9), () => ['assets/wall.png'])
    // Not read yet, so nobody knows whether it is the same picture
    expect(store.add('assets/wall.png', png(9))).toBe('assets/wall-2.png')
    await store.bytes('assets/wall.png')
    expect(store.add('assets/wall.png', png(9))).toBe('assets/wall.png')
    expect(store.add('assets/wall.png', png(8))).toBe('assets/wall-3.png')
    store.drop('assets/wall-3.png')
    expect([...store.pending.keys()]).toEqual(['assets/wall-2.png'])
  })

  it('takes names that differ only in letter case for one, as Windows does', async () => {
    const store = createAssetStore(async () => png(9), () => ['assets/Wall.png'])
    expect(store.add('assets/Cue.png', png(1))).toBe('assets/Cue.png')
    expect(store.add('assets/cue.png', png(1))).toBe('assets/Cue.png') // the same picture
    expect(store.add('assets/cue.png', png(2))).toBe('assets/cue-2.png') // another one
    expect(store.add('assets/CUE.png', png(3))).toBe('assets/CUE-3.png')
    expect(store.add('assets/wall.png', png(4))).toBe('assets/wall-2.png')
  })

  it('fills the place of an image that is missing', async () => {
    const store = createAssetStore(async () => { throw new Error('gone') }, () => ['assets/wall.png'])
    await store.bytes('assets/wall.png').catch(() => {})
    expect(store.add('assets/wall.png', png(1))).toBe('assets/wall.png')
    expect(store.failures.size).toBe(0)
  })

  it('names images as the format allows', () => {
    expect(['Left arm (final).PNG', 'Übergang.jpeg', '???.webp', 'a/b\\c.png'].map(assetPathFor)).toEqual(
      ['assets/Left-arm-final.png', 'assets/Ubergang.jpeg', 'assets/image.webp', 'assets/a-b-c.png'])
    // Two walls whose names have no Latin letter are not image.png and image-2.png
    expect(['左墙 #1.png', '右墙 #1.png', '한글.png'].map(assetPathFor)).toEqual(['assets/左墙-1.png', 'assets/右墙-1.png', 'assets/한글.png'])
    expect([imageType('x/y.JPG'), imageType('sky.exr'), imageType('notes.txt')]).toEqual(['image/jpeg', 'image/x-exr', null])
    expect(assetPaths(fixture())).toEqual(['assets/stripes.png'])
  })

  it('releases every URL it has made, also one for an image that arrives when the experiment is closed', async () => {
    const alive = new Set<string>()
    const { createObjectURL, revokeObjectURL } = URL
    URL.createObjectURL = (blob) => { const url = createObjectURL(blob); alive.add(url); return url }
    URL.revokeObjectURL = (url) => { alive.delete(url); revokeObjectURL(url) }
    try {
      let arrive = () => {}
      const store = createAssetStore(async () => {
        await new Promise<void>((resolve) => { arrive = resolve })
        return { bytes: new Uint8Array([1]), type: 'image/png' }
      })
      const drawn = store.add('assets/drawn.png', { bytes: new Uint8Array([2]), type: 'image/png' })
      expect(await store.url(drawn)).toBe(await store.url(drawn))
      expect(alive.size).toBe(1)
      const dropped = store.url(store.add('assets/passing.png', { bytes: new Uint8Array([3]), type: 'image/png' }))
      store.drop('assets/passing.png')
      await expect(dropped).rejects.toThrow(/no longer wanted/)
      const late = store.url('assets/photo.png')
      store.dispose()
      arrive()
      await expect(late).rejects.toThrow(/no longer wanted/)
      expect(alive.size).toBe(0)
    } finally {
      Object.assign(URL, { createObjectURL, revokeObjectURL })
    }
  })
})
