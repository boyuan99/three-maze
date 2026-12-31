// The note in a drawn sky (src/designer/skies/note.ts): every sky the designer draws can be opened again and
// changed, and its picture is the one it would be without the note.
import { describe, expect, it } from 'vitest'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { CUE_SKIES, cueSkyExr, drawSky, encodeExr, exrSize, readSkyNote } from '../../../../src/designer/skies/index.ts'
import type { CueSky } from '../../../../src/designer/skies/index.ts'

const [w, h] = [64, 32]
const plainExr = (sky: CueSky, note?: unknown) =>
  encodeExr(w, h, drawSky(sky, w, h), note === undefined ? {} : { 'three-maze sky': JSON.stringify(note) })

describe('the note in a drawn sky', () => {
  it('is read back, and the picture is the same', () => {
    for (const { sky } of CUE_SKIES) {
      const noted = cueSkyExr(sky, w, h)
      expect(readSkyNote(noted)).toEqual(sky)
      expect(exrSize(noted)).toEqual({ width: w, height: h })
      const load = (bytes: Uint8Array) => (new EXRLoader().parse(bytes.slice().buffer) as unknown as { data: Uint16Array }).data
      expect(load(noted)).toEqual(load(plainExr(sky)))
    }
  })

  it('is missing from any other file, and one that is no sky is none', () => {
    const { sky } = CUE_SKIES[0]!
    expect([readSkyNote(plainExr(sky, sky)), readSkyNote(plainExr(sky)), readSkyNote(plainExr(sky, { ...sky, zenith: 'blue' }))]).toEqual([sky, null, null])
    expect([readSkyNote(new Uint8Array(40)), exrSize(new Uint8Array(40)), readSkyNote(new Uint8Array(2))]).toEqual([null, null, null])
  })

  it('is not looked for behind the end of a file that is cut off in its header', () => {
    const file = cueSkyExr(CUE_SKIES[1]!.sky, w, h)
    for (let length = 0; length < 700; length++) {
      const cut = file.slice(0, length)
      expect([null, { width: w, height: h }], `${length} bytes`).toContainEqual(exrSize(cut))
      expect([null, CUE_SKIES[1]!.sky], `${length} bytes`).toContainEqual(readSkyNote(cut))
    }
  })
})
