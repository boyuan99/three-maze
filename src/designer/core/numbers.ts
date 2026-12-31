// Lengths as people type and read them in the designer's fields: '1.2 m' in a file in cm. Numbers in general
// are src/ui/numbers.ts. What enters the file is rounded to 1e-6. Where lengths are only read, in drawings,
// lists and readouts, a tenth of a millimetre is enough, and it is that in every unit.
import { fromCm, toCm } from '../../compiler/units.ts'
import { LENGTH_UNITS } from '../../experiment/types.ts'
import type { LengthUnit } from '../../experiment/types.ts'
import { numberText } from '../../ui/numbers.ts'
import type { Units } from '../../ui/numbers.ts'

/**
 * The decimals with which a length is read, by how many centimetres one of its unit is. Two are enough
 * in centimetres; in metres a wall 5 mm thick would read 0.01 and one of 1 mm 0.
 */
export const decimalsFor = (cm: number): number => cm >= 100 ? 4 : cm >= 1 ? 2 : 1

/** Lengths side by side as one reads them, with a thin multiplication sign: '10x100'. */
export const sizeIn = (unit: LengthUnit, ...values: number[]): string =>
  values.map(value => numberText(value, decimalsFor(toCm(1, unit)))).join('\u00d7')

const into = (unit: LengthUnit): Units => Object.fromEntries(LENGTH_UNITS.map(typed => [typed, (value: number) => fromCm(toCm(value, typed), unit)]))
const LENGTHS: Readonly<Record<LengthUnit, Units>> = { mm: into('mm'), cm: into('cm'), m: into('m') }

/** What can be typed behind a length in a file with this unit; nothing for a value that is none. */
export const lengthsIn = (unit: LengthUnit | null | undefined): Units | undefined => unit ? LENGTHS[unit] : undefined
