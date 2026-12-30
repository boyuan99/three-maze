// The sky converter (tools/assets/exr-to-half.mjs): an EXR it writes gives the app the very values of the
// image it was made from, and the skies that ship with the app are stored as it writes them.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as THREE from 'three'
import { EXRExporter } from 'three/examples/jsm/exporters/EXRExporter.js'
import { describe, expect, it } from 'vitest'
import { decodeExr, encodeHalfExr } from '../../../tools/assets/exr-to-half.mjs'
import { REPO_ROOT } from '../v0Reference/harness.ts'

const OPAQUE = 0x3c00 // 1.0 as a half float

/** Half floats that differ from pixel to pixel and channel to channel, negative ones among them */
function image(width: number, height: number, format: THREE.PixelFormat, alpha?: number) {
  const data = Uint16Array.from({ length: width * height * (format === THREE.RGBAFormat ? 4 : 1) }, (_, i) =>
    alpha !== undefined && i % 4 === 3 ? alpha : (i * 2654435761 >>> 16) & 0xbbff)
  return { width, height, data, format }
}

describe('an EXR written as uncompressed half floats', () => {
  it.each([
    ['colour without a visible alpha', image(7, 5, THREE.RGBAFormat, OPAQUE), 'B,G,R'],
    ['colour with alpha', image(7, 5, THREE.RGBAFormat), 'A,B,G,R'],
    ['a single channel', image(5, 3, THREE.RedFormat), 'Y'],
    ['one pixel', image(1, 1, THREE.RGBAFormat, OPAQUE), 'B,G,R']
  ])('decodes to the values it was made from: %s', (_what, source, channels) => {
    const { header, width, height, data, format, type } = decodeExr(encodeHalfExr(source))
    expect({ width, height, data, format }).toEqual(source)
    expect(type).toBe(THREE.HalfFloatType)
    const { compression, channels: stored } = header as { compression: string, channels: Array<{ name: string }> }
    expect([compression, stored.map(channel => channel.name).join()]).toEqual(['NO_COMPRESSION', channels])
  })

  it('takes the place of a compressed file of 32-bit floats, from the command line', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'three-maze-exr-'))
    try {
      const file = path.join(dir, 'my sky.exr')
      const colours = Float32Array.from({ length: 9 * 5 * 4 }, (_, i) => i % 4 === 3 ? 1 : i / 7)
      const sky = new THREE.DataTexture(colours, 9, 5, THREE.RGBAFormat, THREE.FloatType)
      writeFileSync(file, await new EXRExporter().parse(sky, { type: THREE.FloatType }))
      const before = decodeExr(readFileSync(file))
      execFileSync(process.execPath, [path.join(REPO_ROOT, 'tools/assets/exr-to-half.mjs'), file, file], { windowsHide: true })
      const after = decodeExr(readFileSync(file))
      expect([before, after].map(({ header }) => (header as { compression: string }).compression)).toEqual(['ZIP_COMPRESSION', 'NO_COMPRESSION'])
      expect([after.width, after.height, after.data]).toEqual([9, 5, before.data])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is the form of the sky that ships with the app, the same file in each of its places', () => {
    const [sky, ...copies] = ['assets', 'mazes/Hallway02/assets', 'mazes/Hallway_fog/assets']
      .map(folder => readFileSync(path.join(REPO_ROOT, 'public', folder, 'evening_road_01_puresky_1k.exr')))
    for (const copy of copies) expect(copy.equals(sky)).toBe(true)
    expect(encodeHalfExr(decodeExr(sky)).equals(sky)).toBe(true)
  })
})
