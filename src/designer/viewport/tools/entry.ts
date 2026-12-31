// Numbers typed in the middle of a gesture: while a wall's end is dragged, '25' makes the wall 25 long.
// The digits stand beside the pointer as they are typed; Backspace takes the last one back. Where a
// step has several lengths (a footprint, a box) 'x' or Tab goes on to the next: '10x100'. A number may
// be a small sum ('10+2') and counts in the file's own length unit unless it names another
// (src/ui/numbers.ts).
import { fromCm, toCm } from '../../../compiler/units.ts'
import type { LengthUnit } from '../../../experiment/types.ts'
import { lengthsIn, sizeIn } from '../../core/numbers.ts'
import { parseNumber } from '../../../ui/numbers.ts'

/** The parts of a keyboard event that count here. */
type Press = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>

interface EntryOptions {
  /** How many numbers can be typed; 0 takes none. */
  fields: number
  /** The file's length unit; null for angles, which are typed in degrees. */
  unit: () => LengthUnit | null
}

export interface Entry {
  /** What has been typed; empty while the pointer rules. */
  readonly text: string
  /** The same as the readout shows it, with a caret and the unit: '10 \u00d7 100\u258f cm'. */
  readonly shown: string
  /** One for each field: the typed number (cm or degrees), or null while there is none that can be read. */
  readonly values: ReadonlyArray<number | null>
  /** Why what was typed is no number, or null. */
  readonly problem: string | null
  /** Takes a key that belongs to a number; false if it does not. */
  key(event: Press): boolean
  clear(): void
}

const SEPARATOR = /[x\u00d7]/i

export function createEntry({ fields, unit }: EntryOptions): Entry {
  let text = ''
  const read = () =>
    text
      .split(SEPARATOR)
      .slice(0, fields)
      .map(part => {
        if (part.trim() === '') return null
        return parseNumber(part, { units: lengthsIn(unit()) })
      })
  return {
    get text() {
      return text
    },
    get shown() {
      const length = unit()
      return `${text.split(SEPARATOR).join(' \u00d7 ')}\u258f${length ? ` ${length}` : '\u00b0'}`
    },
    get values() {
      const parts = read()
      const length = unit()
      return Array.from({ length: fields }, (_, i) => {
        const part = parts[i]
        if (!part?.ok) return null
        return length ? toCm(part.value, length) : part.value
      })
    },
    get problem() {
      for (const part of read()) if (part && !part.ok) return part.reason
      return null
    },
    key({ key, ctrlKey, metaKey, altKey }) {
      if (!fields || ctrlKey || metaKey || altKey) return false
      if (key === 'Backspace') {
        if (text === '') return false
        text = text.slice(0, -1)
        return true
      }
      const next = key === 'Tab' ? 'x' : key
      if (SEPARATOR.test(next) && next.length === 1) {
        if (text !== '' && text.split(SEPARATOR).length < fields) {
          text += 'x'
          return true
        }
        // With no next number x means nothing, but Tab must not leave the view
        return key === 'Tab' && (text !== '' || fields > 1)
      }
      // A unit follows a number, so 'm' and 'c' are only taken there; anywhere else they are shortcuts
      const letter = unit() !== null && /^[cm]$/.test(next) && /[\d.,cm ]$/.test(text)
      if (!letter && !/^[\d.,+\-*/()]$/.test(next)) return false
      text += next
      return true
    },
    clear() {
      text = ''
    },
  }
}

/** A length in the file's unit as people read it, to a tenth of a millimetre: '25', '12.35'. */
export const lengthText = (cm: number, unit: LengthUnit): string => sizeIn(unit, fromCm(cm, unit))
