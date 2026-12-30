// How the checks' messages write lengths (./lints.ts), as the compiler's do: in cm, and behind it in
// the unit of the file where that is another; and the numbers their repairs put into the file.
import { fromCm } from '../../compiler/units.ts'
import type { LengthUnit } from '../../experiment/types.ts'
import { enumerated, quoted } from '../../experiment/words.ts'

/** At most four significant digits: 0.28, 7.05, 480. */
export const shown = (value: number): string => String(Number(value.toPrecision(4)))

export type LengthWriter = (cm: number) => string

export const lengthWriter = (unit: LengthUnit): LengthWriter => cm =>
  unit === 'cm' ? `${shown(cm)} cm` : `${shown(cm)} cm (${shown(fromCm(Number(cm.toPrecision(4)), unit))} ${unit})`

/** A length for the file: rounded to 1e-6 cm, so that no residue of the arithmetic gets into it. */
export const fileLength = (cm: number, unit: LengthUnit): number => fromCm(Number(cm.toFixed(6)) + 0, unit)

/** "a", "b" and "c", or "a", "b" and 2 more. */
export const names = (ids: readonly string[]): string =>
  enumerated(ids.length > 3 ? [...ids.slice(0, 2).map(quoted), `${ids.length - 2} more`] : ids.map(quoted))
