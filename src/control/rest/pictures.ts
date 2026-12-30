// The still pictures beside the cells: a maze, or a world of an experiment of v1, as the animal sees it at the start, and a scene in code as it opens.
// Each is drawn once and kept on the disk (src/thumbnails.ts). None is drawn while the window of any scene is open: the process that would draw it draws the stimulus.
import { computed, onScopeDispose, ref, shallowReactive, watch } from 'vue'
import type { Design } from '../../console/design.ts'
import type { Maze } from '../../console/entries.ts'
import { storageService } from '../../storage.js'
import { generatePreviews } from '../../thumbnails.ts'
import type { ThumbnailScene } from '../../thumbnails.ts'

export interface Drawable {
  id: string
  /** Another one as soon as it looks otherwise; '' for a scene in code, which changes with the program */
  version: string
  draw: ThumbnailScene['previewGenerator']
}
/** null for a maze that cannot be shown. Its hash covers its images, too */
export const drawableOf = ({ id, hash, config, problem }: Maze): Drawable | null => !config || problem ? null : {
  id, version: hash, draw: async (renderer, width, height) => (await import('../../console/preview.ts')).previewMaze(config, renderer, width, height)
}
/** An experiment of v1 as those that draw it take it (src/console/design.ts), with its id in the list, and another `look` as soon as it looks otherwise */
export interface Drawing extends Design { id: string, look: string }
/** `eyeHeight`: that of the rig file, cm; undefined as long as nobody knows it */
export const drawableOfWorld = (drawing: Drawing, world: string, eyeHeight?: number): Drawable => ({
  id: `${drawing.id} ${world}`, version: [drawing.look, eyeHeight ?? ''].join(' '),
  draw: async (renderer, width, height) => (await import('../../console/preview.ts')).previewDesign(drawing, renderer, width, height, { world, ...eyeHeight && { eyeHeight } })
})
const keyOf = ({ id, version }: Drawable): string => `${id} ${version}`

export function createPictures() {
  /** null: it could not be drawn */
  const drawn = shallowReactive(new Map<string, string | null>())
  /** Those that failed, or lack an image of their maze, which may be there by now: a folder in the network can be slow */
  const torn = new Set<string>()
  const isHeld = ref(false)
  const ends = window.electron?.onSceneWindowsChanged?.((isOpen) => { isHeld.value = isOpen })
  void window.electron?.getSceneWindowState?.().then(({ open }) => { isHeld.value = open })
  onScopeDispose(() => ends?.())

  let wanted: Drawable | null = null, isAtWork = false
  /** One after the other, and of those that somebody has only passed on the way along the list none */
  async function work(): Promise<void> {
    if (isAtWork) return
    isAtWork = true
    while (wanted) {
      const one: Drawable = wanted, { id, version, draw } = one, key = keyOf(one)
      wanted = null
      torn.delete(key)
      const previewGenerator: Drawable['draw'] = async (...how) => {
        const picture = await draw(...how)
        if (typeof picture === 'object' && !picture.keep) torn.add(key)
        return picture
      }
      const { previews, skipped } = await generatePreviews([{ id, config: version ? { version } : undefined, previewGenerator }], storageService)
      if (skipped.length) continue
      if (!previews[id]) torn.add(key)
      drawn.set(key, previews[id] ?? null)
    }
    isAtWork = false
  }
  return {
    /** A PNG as a data URL; null if there is none, undefined as long as it has not been drawn */
    of: (one: Drawable): string | null | undefined => drawn.get(keyOf(one)),
    /** Nothing can be drawn now */
    isHeld,
    /** Draws it, if that has not been done. Who wants it asks again when isHeld has changed */
    want(one: Drawable): void {
      if (isHeld.value || (drawn.has(keyOf(one)) && !torn.has(keyOf(one)))) return
      wanted = one
      void work()
    }
  }
}
export type Pictures = ReturnType<typeof createPictures>

/** For a component: the picture of something that can change, drawn as soon as that is possible. null if there is none */
export function usePicture(pictures: Pictures, what: () => Drawable | null) {
  watch([what, pictures.isHeld], ([one]) => { if (one) pictures.want(one) }, { immediate: true })
  const picture = computed(() => {
    const one = what()
    return one && pictures.of(one)
  })
  return { picture, isDrawing: computed(() => picture.value === undefined && !pictures.isHeld.value) }
}
