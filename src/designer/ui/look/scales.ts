// The scale at which a pattern is drawn on paper: so large that its bars or dots can be judged, so
// small that a few of them fit, and a round number of pixels to a cm.
import { patternPeriod } from '../../generators/index.ts'
import type { PatternSpec } from '../../generators/index.ts'
import type { Look } from './patternEdit.ts'
import { barsOf } from './seen.ts'

const SCALES = [0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 64, 100, 160, 320]
const LENGTHS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500]
/** What one looks at is drawn about this large, px. */
const FEATURE = 62

/** The size of what one looks at in a pattern, cm: a period, two dots, two clouds. */
export function featureOf(spec: PatternSpec): number {
  return spec.kind === 'plain' ? 4 : spec.kind === 'dots' ? 2 * spec.diameter : spec.kind === 'noise' ? 2 * spec.grain : spec.period
}

/**
 * Places for marks on an axis of `width` pixels, given as shares of it: beside each other where they
 * stand apart, else above each other, at most `rows` high; -1 for one that finds no room.
 */
export function marksOn(shares: readonly number[], width: number, room: number, rows: number): Array<{ x: number, row: number }> {
  const ends = new Array<number>(rows).fill(-Infinity)
  const places = shares.map(share => ({ x: Math.max(room / 2, Math.min(width - room / 2, share * width)), row: -1 }))
  for (const place of [...places].sort((a, b) => a.x - b.x)) {
    place.row = ends.findIndex(end => place.x - room / 2 >= end - 1e-6)
    if (place.row >= 0) ends[place.row] = place.x + room / 2
  }
  return places
}

interface Scale {
  /** Pixels per cm. */
  perCm: number
  /** The length written over the picture, cm; 0 for none. */
  length: number
}

export function scaleOf(look: Look, width: number): Scale {
  const spec = look.kind === 'pattern' ? look.spec : null, bars = spec && barsOf(spec)
  const period = spec ? patternPeriod(spec) : 'period' in look ? look.period : null
  const seen = spec ? featureOf(spec) : period ? period[0] / 2 : 0
  if (!seen) return { perCm: 10, length: 0 }
  const perCm = SCALES.filter(scale => scale * seen <= Math.min(FEATURE, width / 2.4) * 1.05).at(-1) ?? SCALES[0]!
  // The period, where it lies across the picture and is what its field says; else a round length
  const across = bars === null || bars % 180 === 90 ? period?.[0] : null
  if (look.kind === 'pattern' && look.once) return { perCm, length: 0 }
  if (across && across * perCm <= width - 4) return { perCm, length: across }
  return { perCm, length: LENGTHS.filter(length => length * perCm <= width * 0.6).at(-1) ?? 0 }
}
