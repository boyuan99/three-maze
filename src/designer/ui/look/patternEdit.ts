// Changing a material's pattern: each new value makes a new image file and changes the texture that
// names it, wherever the material is worn. While a field is dragged the image is a small one drawn in
// a millisecond (or the same one at another size, if nothing but its size changes), so that the walls
// keep up with the mouse; when the field is let go the real one takes its place, in the same undo step.
//
// Not useEdit().field(): that ends a gesture with the last value it was given, here the small image.
import { onBeforeUnmount, ref } from 'vue'
import type { Ref as VueRef } from 'vue'
import type { Color, Id, Vec2 } from '../../../experiment/types.ts'
import type { Gesture } from '../../core/document.ts'
import { luminance } from '../../generators/color.ts'
import { checkPattern, contrastOf, encodePng, patternFile, patternName, patternPeriod, textureName } from '../../generators/index.ts'
import type { PatternSpec } from '../../generators/index.ts'
import { useDesigner } from '../context.ts'
import type { FieldListeners } from '../edit.ts'
import { usePictures } from './pictures.ts'
import type { Picture } from './pictures.ts'
import { atSize, tinted } from './patternValues.ts'
import { periodCm, setSkin } from './surfaces.ts'
import type { Skin } from './surfaces.ts'
import { keepLast, lightOfPattern, quickPattern, sameTile } from './tiles.ts'
import type { ImageLight } from './tiles.ts'

/** What a form of a pattern tells: a finished pattern, or one that is being dragged. */
export type PatternListeners = FieldListeners<PatternSpec>

/** What a material shows, as far as it is known, at its size on the wall. */
export type Look =
  | { kind: 'plain', spec: Extract<PatternSpec, { kind: 'plain' }> }
  /**
   * Its size is that of the pattern, but for two: `once`: the tile fills each face; `stretched`: what the tile
   * covers, cm, where that is not as wide as high.
   */
  | { kind: 'pattern', spec: PatternSpec, image: string, once: boolean, stretched: Vec2 | null }
  /** `period`: what it covers before it repeats, cm; null: each face. */
  | { kind: 'image', image: string, period: Vec2 | null, width: number, height: number, light: ImageLight }
  | { kind: 'reading', period: Vec2 | null }
  | { kind: 'missing', image: string | null, reason: string }

/** Whether it is a colour or a pattern of this program: then it can be changed as one. */
export const isDrawn = (look: Look | null): look is Extract<Look, { kind: 'plain' | 'pattern' }> =>
  look?.kind === 'plain' || look?.kind === 'pattern'

export interface Looks {
  /** What a material of the world being edited shows. */
  of(material: Id | null): Look
  /**
   * The image file of a pattern, added to the experiment's images; a plain pattern has none. `was`:
   * the pattern it takes the place of. `quick`: a small image for the moment.
   */
  skinOf(spec: PatternSpec, options?: { once?: boolean, was?: Look | null, quick?: boolean }): Skin
}

/** The images drawn while a field is dragged; the number makes each name its own. */
const PASSING = 'assets/while-changing-'
let quickNumber = 0
/** Whether a pattern is being dragged right now, so that its image is a stand-in. */
export const isChanging = (look: Look): boolean => look.kind === 'pattern' && look.image.startsWith(PASSING)

/** What a pattern looks like that is no image yet. */
export const lookOfPattern = (spec: PatternSpec): Look => spec.kind === 'plain' ? { kind: 'plain', spec }
  : { kind: 'pattern', spec, image: '', once: false, stretched: null }

/** What a picture looks like at a size on the wall. */
export function lookOf(picture: Picture, image: string, period: Vec2 | null): Look {
  switch (picture.state) {
    case 'reading': return { kind: 'reading', period }
    case 'missing': return { kind: 'missing', image, reason: picture.reason }
    case 'image': return { kind: 'image', image, period, width: picture.width, height: picture.height, light: picture.light }
    case 'pattern': return { kind: 'pattern', image, once: !period, ...atSize(picture.spec, period) }
  }
}

/**
 * The mean light of what a material shows, and its contrast, under a colour that multiplies them (the
 * material's own); null as long as its image is not known. `quick`: as exact as a stand-in is.
 */
export function lightOfLook(look: Look, tint: Color = '#ffffff', quick = false): ImageLight | null {
  switch (look.kind) {
    case 'plain': return { mean: luminance(look.spec.color), contrast: 0 }
    case 'pattern': return { mean: lightOfPattern(look.spec, quick, tint), contrast: contrastOf(tinted(look.spec, tint)) }
    case 'image': return { mean: look.light.mean * luminance(tint), contrast: look.light.contrast }
    default: return null
  }
}

/**
 * The same look is the same object as long as nothing about it changes: whoever draws it need not
 * draw again when another material does.
 */
const keepLooks = () => keepLast<Look>(500)
const plain = keepLooks()
const looked = new WeakMap<Picture, typeof plain>()

export function useLooks(): Looks {
  const { model, file, world } = useDesigner()
  const pictures = usePictures()
  return {
    of(material) {
      const { materials, textures } = world.value
      const it = material === null ? undefined : materials?.[material]
      if (!it || it.texture === undefined) {
        const color = it?.color ?? '#ffffff'
        return plain(color, () => ({ kind: 'plain', spec: { kind: 'plain', color } }))
      }
      const texture = textures?.[it.texture]
      if (!texture) {
        const reason = `there is no texture ${it.texture}`
        return plain(reason, () => ({ kind: 'missing', image: null, reason }))
      }
      const { image } = texture, period = periodCm(texture.period, file.value.units.length)
      const picture = pictures.of(image)
      let sizes = looked.get(picture)
      if (!sizes) looked.set(picture, sizes = keepLooks())
      return sizes(`${image} ${period?.join() ?? 'once'}`, () => lookOf(picture, image, period))
    },
    skinOf(spec, { once = false, was = null, quick = false } = {}) {
      if (spec.kind === 'plain') return { color: spec.color }
      const name = textureName(spec)
      const add = (wanted: string, bytes: Uint8Array): string => {
        const path = model.assets.add(wanted, { bytes, type: 'image/png' })
        pictures.remember(path, spec)
        return path
      }
      if (quick) {
        // A name of its own each time: two small images may share a value that the name would hold
        const small = quickPattern(spec)
        return { image: add(`${PASSING}${++quickNumber}.png`, encodePng(small)), period: once ? null : small.period, name }
      }
      // An image that is on the disk already stays that one: added again, it would get another name
      const path = patternName(spec), image = pictures.holds(path, spec) ? path : add(path, patternFile(spec).bytes)
      const before = was?.kind === 'pattern' && was.spec.kind !== 'plain' ? { was: textureName(was.spec) } : {}
      return { image, period: once ? null : patternPeriod(spec), name, ...before }
    },
  }
}

export interface PatternEdit {
  listeners: PatternListeners
  /** What had to be changed about the last pattern, one sentence each. */
  messages: VueRef<readonly string[]>
}

/** Edits the pattern of a material of the world being edited, everywhere it is worn. */
export function usePatternEdit(material: () => Id): PatternEdit {
  const { model } = useDesigner()
  const looks = useLooks()
  const messages = ref<readonly string[]>([])
  /** The drag that is going on: of which material, how it looked when it began, and the last pattern it came to. */
  let drag: { gesture: Gesture, id: Id, look: Look, latest: PatternSpec | null } | null = null

  const once = (look: Look) => look.kind === 'pattern' && look.once
  const fit = (wanted: PatternSpec): PatternSpec => {
    const { spec, messages: said } = checkPattern(wanted)
    messages.value = said
    return spec
  }
  function finish(keep: boolean): void {
    if (!drag) return
    const { gesture, id, look, latest } = drag
    drag = null
    const passing = [...model.assets.pending.keys()].filter(path => path.startsWith(PASSING))
    if (keep && latest) {
      const skin = looks.skinOf(latest, { once: once(look), was: look })
      gesture.update(draft => setSkin(draft, id, skin))
      gesture.commit()
    } else gesture.cancel()
    // The stand-ins are done with. The view may still be drawing the last one: it goes a moment later
    setTimeout(() => passing.forEach(path => model.assets.drop(path)), 2000)
  }
  onBeforeUnmount(() => finish(true))
  return {
    messages,
    listeners: {
      change(wanted, step = false) {
        const id = material(), look = looks.of(id), skin = looks.skinOf(fit(wanted), { once: once(look), was: look })
        model.doc.edit(`Change ${id}`, draft => setSkin(draft, id, skin), step ? { coalesce: `pattern:${id}` } : {})
      },
      start() {
        finish(true)
        const id = material()
        drag = { gesture: model.doc.begin(`Change ${id}`), id, look: looks.of(id), latest: null }
      },
      move(wanted) {
        if (!drag) return
        const { gesture, id, look } = drag, spec = drag.latest = fit(wanted)
        const skin: Skin = look.kind === 'pattern' && !look.once && !look.stretched && sameTile(look.spec, spec)
          ? { image: look.image, period: patternPeriod(spec) } : looks.skinOf(spec, { once: once(look), quick: true })
        gesture.update(draft => setSkin(draft, id, skin))
      },
      end: () => finish(true),
      cancel: () => finish(false),
    },
  }
}
