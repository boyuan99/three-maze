// The figures beside the pointer while something is dragged or drawn: what it measures now, or what is
// being typed for it. One label of the stage, held a little above and to the right of the pointer, and
// to its left near the right edge of the view.
import type { Vec3 } from '../../../experiment/types.ts'
import { numberText } from '../../../ui/numbers.ts'
import type { Label, Stage, ToolPointer } from '../stage.ts'
import { lengthText } from './entry.ts'

interface Readout {
  /** An empty text is as good as none. */
  show(pointer: ToolPointer, text: string, options?: { warning?: boolean }): void
  hide(): void
}

/** About how wide a character of a label is, CSS pixels; a label is placed by its middle. */
const CHARACTER = 6.4

export function createReadout(stage: Stage): Readout {
  let label: Label | null = null
  function hide(): void {
    label?.remove()
    label = null
  }
  return {
    show({ clientX, clientY }, text, { warning = false } = {}) {
      if (!text) return hide()
      const { plate, camera } = stage
      const half = (text.length * CHARACTER) / 2
      const right = clientX + 18 + 2 * half < plate.x1 - 8
      const x = right ? clientX + 18 + half : clientX - 14 - half
      const y = clientY - 20 > plate.y0 + 10 ? clientY - 20 : clientY + 30
      const { origin, direction } = stage.ray(x, y)
      const { near, far } = camera
      const at = origin
        .clone()
        .addScaledVector(direction, near + 0.2 * (far - near))
        .toArray() as Vec3
      const kind = warning ? 'warning' : 'dimension'
      if (label) label.set({ at, text, kind })
      else label = stage.label(kind, at, text)
    },
    hide,
  }
}

/** A length in the file's unit with its name: '25 cm'. */
export function lengthWords(stage: Stage, cm: number): string {
  const { unit } = stage.model.doc.scope
  return `${lengthText(cm, unit)} ${unit}`
}

/** Several lengths, as one says them: '18 \u00d7 22 cm'. */
export function sizeWords(stage: Stage, lengths: readonly number[]): string {
  const { unit } = stage.model.doc.scope
  return `${lengths.map(cm => lengthText(cm, unit)).join(' \u00d7 ')} ${unit}`
}

export const angleWords = (degrees: number): string => `${numberText(degrees, 1)}\u00b0`
