// How wide words are in the drawing of a task (src/designer/task/drawing.ts lays it out with this).
// Measured with a canvas, in the two faces and the size that DrawnWords.vue sets: names and figures in
// Geist Mono, everything else in Geist. Until the fonts are there the widths are those of a stand-in,
// so the measure is a new function once they have loaded, and what was laid out with it is laid out
// again.
import { shallowRef } from 'vue'
import type { Measure } from '../../task/drawing.ts'

/** px; DrawnWords.vue uses the same. */
const WORD_SIZE = 12
const NAME_SIZE = 11.5

const SANS = '\'Geist\', \'Segoe UI Variable Text\', \'Microsoft YaHei UI\', sans-serif'
const MONO = '\'Geist Mono\', \'Cascadia Mono\', \'Microsoft YaHei UI\', monospace'
const FONTS = {
  plain: `400 ${WORD_SIZE}px ${SANS}`,
  strong: `500 ${WORD_SIZE}px ${SANS}`,
  name: `400 ${NAME_SIZE}px ${MONO}`,
  strongName: `500 ${NAME_SIZE}px ${MONO}`,
}

/** Without a page (in tests) every letter is as wide as the next. */
const ROUGH: Measure = (text, kind) => text.length * (kind && kind !== 'strong' ? 6.9 : 6.1)

function createMeasure(): Measure {
  if (typeof document === 'undefined') return ROUGH
  const pen = document.createElement('canvas').getContext('2d')!
  const known = new Map<string, number>()
  return (text, kind, tone) => {
    const strong = tone === 'when'
    const font = kind && kind !== 'strong' ? (strong ? FONTS.strongName : FONTS.name) : strong ? FONTS.strong : FONTS.plain
    const key = `${font}|${text}`
    let width = known.get(key)
    if (width === undefined) {
      pen.font = font
      known.set(key, width = pen.measureText(text).width)
    }
    return width
  }
}

export const measure = shallowRef<Measure>(createMeasure())

// The faces are declared in ../tokens.css and loaded when something on the page first uses them, which
// may be long after this module has run
if (typeof document !== 'undefined') document.fonts.addEventListener('loadingdone', () => { measure.value = createMeasure() })
