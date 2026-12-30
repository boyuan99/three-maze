// What somebody has typed into the field of a setting. Plain functions.
import type { SessionStatus } from '../../console/sessionLink.js'

export type Setting = SessionStatus['settings'][number]
/** What stands in the field: the value from the next trial on, or the one that holds */
export const standing = ({ value, waiting }: Setting): number => waiting ?? value

/** Reads '50', '50 ms' and '12,5' */
export function readSetting({ unit, min, max }: Setting, text: string): { value: number } | { reason: string } {
  const plain = text.trim(), figure = (unit && plain.endsWith(unit) ? plain.slice(0, -unit.length) : plain).trim().replace(',', '.'), value = Number(figure)
  if (figure === '' || !Number.isFinite(value)) return { reason: 'not a number' }
  return value < min || value > max ? { reason: `${min} to ${max} ${unit}`.trim() } : { value }
}
