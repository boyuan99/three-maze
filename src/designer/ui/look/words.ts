// The few words a list has for how a surface looks, and what a sheet writes about it.
import type { Color } from '../../../experiment/types.ts'
import { capital } from '../../../experiment/words.ts'
import { patternTitle } from '../../generators/index.ts'
import { lightOfLook } from './patternEdit.ts'
import type { Look } from './patternEdit.ts'
import { percent } from './patternValues.ts'

/** One short line: the contrast of a pattern, the light of anything else. `tint`: the material's own colour. */
export function describeLook(look: Look, tint?: Color): string {
  const light = lightOfLook(look, tint, true)
  if (!light) return look.kind === 'reading' ? 'reading the image' : 'image not found'
  return look.kind === 'pattern' ? `contrast ${percent(light.contrast)}` : `light ${percent(light.mean)}`
}

/** How an image lies on a face. */
export const ON_A_FACE = [
  { value: true, label: 'Repeats' }, { value: false, label: 'Once', tip: 'Stretched to fit every face it is on' },
]

/** What a sample is, for the one who rests on it: 'Dots, 2.5 cm. Mean light 59 %, contrast 100 %'. */
export function detailsOf(look: Look, tint?: Color): string {
  const title = titleOf(look), light = lightOfLook(look, tint, true)
  if (!light) return title
  return look.kind === 'plain' ? `${title}, light ${percent(light.mean)}`
    : `${title}. Mean light ${percent(light.mean)}, contrast ${percent(light.contrast)}`
}

/** Why an image is not there and what to do about it, without the words of the file system. */
export function whyMissing(look: Extract<Look, { kind: 'missing' }>): string {
  if (look.image === null) return `${capital(look.reason)}.`
  const name = look.image.split('/').at(-1)
  if (/ENOENT|no such file|is not there|HTTP 404/i.test(look.reason)) {
    return `The image ${name} is not beside the experiment. Put it back there, or use another one.`
  }
  if (/decode|not an image/i.test(look.reason)) return `${name} is not an image that can be read. Use another one.`
  return `The image ${name} cannot be read: ${look.reason.replace(/[A-Z]:[\\/][^'"]*[\\/]/g, '')}.`
}

/** The whole look in words, for a tooltip or a heading. */
export function titleOf(look: Look): string {
  switch (look.kind) {
    case 'plain': return `Plain ${look.spec.color}`
    case 'pattern': return patternTitle(look.spec)
    case 'image': return `Image, ${look.width}\u2009\u00d7\u2009${look.height} px`
    case 'reading': return 'Reading the image'
    case 'missing': return whyMissing(look)
  }
}
