// The image of a sky that another thread has read (src/console/sky.ts), with a stand-in for that thread. That it is one is
// seen in Electron (test/render, test/scenes/smoke.mjs --view).
import type { DataTexture } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { readSky } from '../../../src/console/sky.ts'
import { createAssetLoaders } from '../../../src/render/index.ts'
import { serveImages } from './designs.ts'

afterEach(() => { vi.unstubAllGlobals() })

it('is the same as the loader of the stimulus makes of it', async () => {
  serveImages()
  const sky = await readSky('/noon.exr'), own = await createAssetLoaders().skybox('/noon.exr') as DataTexture
  const setUpOf = ({ image, type, format, colorSpace, wrapS, wrapT, minFilter, magFilter, anisotropy, generateMipmaps, flipY, mapping, version }: DataTexture) =>
    ({ image, type, format, colorSpace, wrapS, wrapT, minFilter, magFilter, anisotropy, generateMipmaps, flipY, mapping, version })
  expect(setUpOf(sky)).toEqual(setUpOf(own))
  expect(sky.image).toMatchObject({ width: 4, height: 2, data: expect.any(Uint16Array) })
})

it('says why there is none, also if the thread itself does not come to life, and lets go of the thread', async () => {
  serveImages(['gone.exr'])
  await expect(readSky('/gone.exr')).rejects.toThrow('sky /gone.exr could not be loaded: HTTP 404 Not Found')
  const ended: string[] = []
  vi.stubGlobal('Worker', class {
    onerror = () => {}
    postMessage() { this.onerror() }
    terminate() { ended.push('ended') }
  })
  await expect(readSky('/noon.exr')).rejects.toThrow('sky /noon.exr could not be loaded')
  expect(ended).toEqual(['ended'])
})
