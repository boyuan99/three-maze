// The file of a drawn sky remembers how it was drawn: its description is a note in the header of the
// image, so that the picture can be opened again and changed, as a pattern can
// (src/designer/generators/index.ts, patternFile).
import { CUE_SHAPES, drawSky } from './cueSky.ts'
import type { CueSky } from './cueSky.ts'
import { encodeExr, exrAttribute } from './exr.ts'

const NOTE = 'three-maze sky'

/** The image file of a drawn sky. */
export const cueSkyExr = (sky: CueSky, width = 2048, height = 1024): Uint8Array =>
  encodeExr(width, height, drawSky(sky, width, height), { [NOTE]: JSON.stringify(sky) })

/** How a sky was drawn, or null for any other picture. */
export function readSkyNote(bytes: Uint8Array): CueSky | null {
  const note = exrAttribute(bytes, NOTE)
  if (!note) return null
  try {
    const sky: unknown = JSON.parse(new TextDecoder().decode(note))
    return isSky(sky) ? sky : null
  } catch {
    return null // damaged
  }
}

type Values = Record<string, unknown>
const isColor = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const fits = (value: unknown, colours: readonly string[], numbers: readonly string[]) => {
  if (typeof value !== 'object' || value === null) return false
  return colours.every(key => isColor((value as Values)[key])) && numbers.every(key => Number.isFinite((value as Values)[key]))
}

/** Whether a value describes a sky that can be drawn. */
function isSky(value: unknown): value is CueSky {
  if (!fits(value, ['zenith', 'horizon', 'ground', 'nadir'], [])) return false
  const { cues, skyline, stars } = value as Values
  const isCue = (cue: Values) =>
    fits(cue, ['color'], ['azimuth', 'elevation', 'width', 'height']) && (CUE_SHAPES as readonly unknown[]).includes(cue.shape)
  return Array.isArray(cues) && cues.every(isCue)
    && (!skyline || fits(skyline, (skyline as Values).far === undefined ? ['color'] : ['color', 'far'], ['seed', 'height']))
    && (!stars || fits(stars, ['color'], ['seed', 'count', 'size']))
}
