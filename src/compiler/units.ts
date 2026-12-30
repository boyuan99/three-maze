// Lengths between an experiment file's unit and centimetres (ADR-0005 F3; plan item TS-04). The
// compiler and the scene designer convert with these functions only, so that a length means the same
// double wherever it is read.
//
// F3's rule: a length is the decimal number the file writes. Its shortest decimal text (JavaScript's
// number-to-string, which reads back as the same double) gets its decimal point moved, and the
// result is read as a double. So 1.005 m is the double nearest to 100.5, as 100.5 cm is; 1.005 * 100
// in double precision is 100.49999999999999.
import type { LengthUnit } from '../experiment/types.ts'

/** How many places the decimal point moves to the right from a unit to cm (1 m = 10^2 cm). */
const PLACES: Readonly<Record<LengthUnit, number>> = { cm: 0, mm: -1, m: 2 }

function placesOf(unit: LengthUnit): number {
  if (!Object.hasOwn(PLACES, unit)) {
    throw new TypeError(`unknown length unit '${String(unit)}' (supported: ${Object.keys(PLACES).join(', ')})`)
  }
  return PLACES[unit]
}

/**
 * value x 10^places by moving the decimal point of its shortest decimal text. -0 becomes 0: a length
 * has no sign of zero, and the compiled form holds no -0. A result too large for a double is
 * Infinity and one too small is 0; the caller checks (compileExperiment.ts does).
 */
function movePoint(value: number, places: number): number {
  if (value === 0) return 0
  if (places === 0 || !Number.isFinite(value)) return value
  const text = String(value)
  const e = text.indexOf('e')
  return e < 0
    ? Number(`${text}e${places}`)
    : Number(`${text.slice(0, e)}e${Number(text.slice(e + 1)) + places}`)
}

/** A length in the file's unit, in cm. Also for other quantities per one length, such as cm/s². */
export function toCm(value: number, unit: LengthUnit): number {
  return movePoint(value, placesOf(unit))
}

/** A length in cm, in the file's unit: the number to write for it. */
export function fromCm(value: number, unit: LengthUnit): number {
  return movePoint(value, -placesOf(unit))
}

/** A quantity per length unit (the density of exponential fog), per cm: 0.5 per m is 0.005 per cm. */
export function densityToCm(value: number, unit: LengthUnit): number {
  return movePoint(value, -placesOf(unit))
}

/** A quantity per cm, per length unit of the file. */
export function densityFromCm(value: number, unit: LengthUnit): number {
  return movePoint(value, placesOf(unit))
}
