// The figures of a gesture while something is dragged (./drag.ts) or drawn (./pen.ts): beside the pointer
// what it measures now, or what is being typed for it, and lengths as dimension lines of the stage. They
// are given anew with every step.
import type { Vec3 } from '../../../experiment/types.ts'
import type { DimensionLine, Stage, ToolPointer } from '../stage.ts'
import { createEntry } from './entry.ts'
import type { Entry } from './entry.ts'
import { createReadout } from './readout.ts'

export interface Measure {
  from: Vec3
  to: Vec3
  /** Which way and how far the line stands off, cm. */
  offset: Vec3
  text: string
}

export interface Figures {
  /** The numbers that are typed. */
  readonly entry: Entry
  /** Writes beside the pointer, after a name; while a number is typed, that stands there. */
  write(pointer: ToolPointer, text: string, name?: string): void
  /** Says why a typed number cannot be used; false if it can. */
  refuse(pointer: ToolPointer): boolean
  /** Takes what is written beside the pointer away. */
  hush(): void
  /** Shows these lengths, in place of those before. */
  measure(lengths: readonly Measure[]): void
}

/** `fields`: how many numbers can be typed at a time; `numbers`: what they are. */
export function createFigures(stage: Stage, fields: number, numbers: 'length' | 'angle'): Figures {
  const entry = createEntry({ fields, unit: () => (numbers === 'length' ? stage.model.doc.scope.unit : null) })
  const readout = createReadout(stage)
  const lines: DimensionLine[] = []
  return {
    entry,
    write(pointer, text, name) {
      const figure = entry.text ? entry.shown : text
      readout.show(pointer, figure && name ? `${name} ${figure}` : figure)
    },
    refuse(pointer) {
      if (!entry.problem) return false
      readout.show(pointer, entry.problem, { warning: true })
      return true
    },
    hush: readout.hide,
    measure(lengths) {
      lengths.forEach((length, i) => {
        if (lines[i]) lines[i].set(length)
        else lines.push(stage.dimension(length.from, length.to, length.offset, length.text))
      })
      for (const line of lines.splice(lengths.length)) line.remove()
    },
  }
}
