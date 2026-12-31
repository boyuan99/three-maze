// What somebody has typed into the field of a setting. Plain functions.
import type { SessionStatus } from '../../console/sessionLink.js'
import type { SeenSession } from '../../console/watch.ts'

export type Setting = SessionStatus['settings'][number]
/** What stands in the field: the value from the next trial on, or the one that holds */
export const standing = ({ value, waiting }: Setting): number => waiting ?? value

/** The number of the trial that comes next. Between two trials of v1 none runs, and the last one that did is on the list */
export const nextTrial = ({ trial, trials }: Pick<SeenSession, 'trial' | 'trials'>): number => (trial?.number ?? trials.at(-1)?.number ?? 0) + 1

/** From when on a change of some settings counts, in words. In v0.3 (`isV1` false) every one waits for the next trial */
export function countsFrom(settings: readonly Setting[], isV1: boolean): string {
  const later = settings.filter(({ applies }) => !isV1 || applies === 'nextTrial').length
  return later === settings.length ? 'a change counts from the next trial' : later ? 'a change counts at once or from the next trial' : 'a change counts at once'
}

/** Reads '50', '50 ms' and '12,5' */
export function readSetting({ unit, min, max }: Setting, text: string): { value: number } | { reason: string } {
  const plain = text.trim(), figure = (unit && plain.endsWith(unit) ? plain.slice(0, -unit.length) : plain).trim().replace(',', '.'), value = Number(figure)
  if (figure === '' || !Number.isFinite(value)) return { reason: 'not a number' }
  return value < min || value > max ? { reason: `${min} to ${max} ${unit}`.trim() } : { value }
}
