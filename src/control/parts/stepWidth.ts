// How wide a step is (Step.vue), px, before it is there: for a line that has to know how many find room, and for the place of the pause, which
// does not change when two steps stand in it. The same sums as in the style of the step and in ../window.css (--step-text).
import { spaced } from '../../console/keys.ts'

/** Between two steps of the line (RuledLine.vue) */
export const STEP_GAP = 12

let ruler: CanvasRenderingContext2D | null = null
function widthOf(text: string, font: string): number {
  ruler ??= document.createElement('canvas').getContext('2d')!
  ruler.font = font
  return ruler.measureText(text).width
}
/** `windowWidth`: that of the window, with which the letters grow */
export function stepWidth(label: string, keys: string, windowWidth: number): number {
  const size = Math.max(15, Math.min(0.0118 * windowWidth, 21))
  const words = Math.max(widthOf(label, `500 ${size}px Geist`), widthOf(spaced(keys), `400 ${Math.max(11.5, 0.68 * size)}px "Geist Mono"`))
  return Math.ceil(words + 29 + 1.06 * size) // its two sides, its icon, and the gap between icon and word
}
