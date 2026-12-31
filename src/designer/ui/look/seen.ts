// What an animal can resolve of a pattern. A pattern has a size in cm; an eye sees an angle, and the
// angle shrinks with the distance and, on a wall that is passed, with the slant: far ahead the bars
// of a side wall crowd together. So a pattern that is plain beside the animal melts into grey further
// on, and the place where it does depends on the acuity of the species.
//
// The frequency at a point is that of the picture on the eye there: cycles per cm on the surface,
// times cm per degree of visual angle along it and across it, at eye level (on the floor: straight
// ahead). It is exact for stripes much finer than the distance, which is where the limit lies.
import type { PatternSpec } from '../../generators/index.ts'

export interface Species {
  id: 'mouse' | 'rat'
  name: string
  /** The finest full-contrast grating it tells from grey, cycles per degree. */
  acuity: number
  source: string
}

// Measured in a tank of water, where the animal swims to the one of two screens that shows a grating and not
// an even grey: Prusky, West & Douglas 2000, doi:10.1016/S0042-6989(00)00081-X. In mice, at full contrast,
// Prusky & Douglas 2004 found about 0.55 (doi:10.1016/j.visres.2004.09.001). Strains of rats differ: Dark
// Agouti and wild rats reach 1 as Long-Evans do, Fisher-Norway 1.5, the albino Wistar, Sprague-Dawley and
// Fisher-344 only 0.5 (Prusky et al. 2002, doi:10.1016/S0166-4328(02)00126-2)
const PAPER = 'Prusky, West & Douglas 2000, Vision Research 40, 2201-2209'
const upTo = (who: string, limit: string) => `${who} tell a grating from grey up to about ${limit} per degree (${PAPER}).`
export const SPECIES: readonly Species[] = [
  { id: 'mouse', name: 'mouse', acuity: 0.5, source: upTo('C57BL/6 mice', '0.5 cycles') },
  {
    id: 'rat', name: 'rat', acuity: 1,
    source: `${upTo('Long-Evans rats', '1 cycle')} Albino rats see half as fine (Prusky et al. 2002).`,
  },
]
export const speciesById = (id: Species['id']): Species => SPECIES.find(s => s.id === id)!

export interface Place {
  id: 'side' | 'front' | 'floor'
  name: string
  /** What is assumed about where the eye is. */
  hint: string
  /** From the eye to the surface at its nearest point, cm; 0 for a surface straight ahead. */
  near: number
}

export const PLACES: readonly Place[] = [
  { id: 'side', name: 'on a side wall', hint: '5 cm beside the eye: the middle of a 10 cm corridor', near: 5 },
  { id: 'front', name: 'straight ahead', hint: 'an end wall or a panel, seen head-on', near: 0 },
  { id: 'floor', name: 'on the floor', hint: '3.7 cm below the eye', near: 3.7 },
]
export const placeById = (id: Place['id']): Place => PLACES.find(p => p.id === id)!

/** Direction of a pattern's bars, degrees from level; null for one without bars. */
export const barsOf = (spec: PatternSpec): number | null =>
  spec.kind === 'grating' ? spec.orientation ?? 90 : spec.kind === 'stripes' ? spec.orientation ?? 0 : null

/** How fine a pattern is: cycles per cm along the surface and up it (on a floor: ahead). */
interface Fineness {
  across: number
  up: number
  /** The same in every direction (dots, clouds): then the direction that is squeezed most decides. */
  round: boolean
  /** What there is to resolve: 'bars'. */
  what: string
}

/** The cycles of a pattern that carry its contrast; null for a plain colour, which has none. */
export function finenessOf(spec: PatternSpec): Fineness | null {
  const round = (perCm: number, what: string): Fineness => ({ across: perCm, up: perCm, round: true, what })
  switch (spec.kind) {
    case 'plain': return null
    case 'grating': case 'stripes': {
      const angle = (barsOf(spec)! * Math.PI) / 180
      const share = (value: number) => Math.abs(value) < 1e-9 ? 0 : Math.abs(value)
      const [across, up] = [Math.sin(angle), Math.cos(angle)].map(value => share(value) / spec.period) as [number, number]
      return { across, up, round: false, what: spec.kind === 'grating' ? 'bars' : 'stripes' }
    }
    // The strongest wave of a checkerboard runs along its diagonals
    case 'checker': return { across: 1 / spec.period, up: 1 / spec.period, round: false, what: 'squares' }
    // A dot and a gap as wide as it make one cycle, and so for clouds
    case 'dots': return round(1 / (2 * spec.diameter), 'dots')
    case 'noise': return round(1 / (2 * spec.grain), 'clouds')
    // Disc, gaps and rings are equally wide and end at 0.46 of the period (patterns.ts, rings())
    case 'rings': return round((2 * (spec.rings ?? 2) + 1) / (0.92 * spec.period), 'rings')
    case 'triangles': return round(1 / spec.period, 'triangles')
  }
}

const DEGREE = Math.PI / 180

/** Cycles per degree of a pattern `ahead` cm in front of the eye, on a surface at a place. */
export function frequencyAt(fine: Fineness, place: Place, ahead: number): number {
  if (place.id === 'front') return (fine.round ? fine.across : Math.hypot(fine.across, fine.up)) * ahead * DEGREE
  const away = ahead * ahead + place.near * place.near
  // Along the way the surface is seen at a slant: one degree covers more of it than across the way
  const slant = away / place.near, plain = Math.sqrt(away)
  if (fine.round) return fine.across * slant * DEGREE
  const [slanted, level] = place.id === 'side' ? [fine.across, fine.up] : [fine.up, fine.across]
  return Math.hypot(slanted * slant, level * plain) * DEGREE
}

/** How far ahead a pattern stays below an acuity, cm; null if not even its nearest point does. */
export function resolvedUpTo(fine: Fineness, place: Place, acuity: number): number | null {
  const most = acuity / DEGREE
  if (place.id === 'front') return most / (fine.round ? fine.across : Math.hypot(fine.across, fine.up))
  const [slanted, plain] = fine.round ? [fine.across, 0] : place.id === 'side' ? [fine.across, fine.up] : [fine.up, fine.across]
  // (slanted R / near)^2 + plain^2 R = most^2, for R the squared distance to the eye
  const a = (slanted / place.near) ** 2, b = plain ** 2
  const away = a > 0 ? (Math.sqrt(b * b + 4 * a * most * most) - b) / (2 * a) : most * most / b
  const ahead2 = away - place.near ** 2
  return ahead2 < 0 ? null : Math.sqrt(ahead2)
}

/** A round length for the axis of a drawing that shows a limit and what comes after it. */
export function axisFor(limit: number | null): number {
  const wanted = Math.max(8, 1.6 * (limit ?? 0))
  return [10, 20, 40, 60, 100, 200, 400, 600, 1000, 2000, 4000].find(length => length >= wanted) ?? 10000
}

/** A distance in words, on one line: '23 cm', '1.2 m'. */
export function distance(cm: number): string {
  if (cm < 10) return `${Number(cm.toFixed(1))}\u00a0cm`
  if (cm < 100) return `${Math.round(cm)}\u00a0cm`
  return `${Number((cm / 100).toFixed(cm < 1000 ? 1 : 0))}\u00a0m`
}
