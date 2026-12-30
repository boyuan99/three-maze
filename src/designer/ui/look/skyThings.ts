// What stands in a drawn sky, as its editor lists and changes it: landmarks, mountains, stars. A sky
// keeps directions as headings of the world; people think of them from the start ("behind, to the
// left"), so everything here is seen from there, with the sky turned as it is. The functions give new
// descriptions and never change the one they get.
import type { CueShape, CueSky, SkyCue } from '../../skies/index.ts'
import { CUE_SKIES, wrapAngle } from '../../skies/index.ts'
import { tidy } from '../../../ui/numbers.ts'
import { bandSeen, cueReach, cueSeen, directionWord, liftOver } from './panorama.ts'
import type { Cover, Seen } from './panorama.ts'

export type SkyThing = { kind: 'cue', index: number } | { kind: 'skyline' } | { kind: 'stars' }

/** From where a sky is looked at. */
export interface SkyView {
  /** The heading at the start, degrees. */
  ahead: number
  /** How far the sky is turned, degrees to the left. */
  turned: number
  /** What the maze hides; null while it is not known. */
  cover: readonly Cover[] | null
}

export const SHAPE_NAMES: Readonly<Record<CueShape, string>> = {
  card: 'Card', disc: 'Disc', ring: 'Ring', cross: 'Cross', triangle: 'Triangle', bars: 'Bars', steps: 'Steps',
}

/** Direction of a landmark from straight ahead at the start, degrees to the left. */
export const directionFromStart = (cue: Pick<SkyCue, 'azimuth'>, view: SkyView): number =>
  tidy(wrapAngle(cue.azimuth + view.turned - view.ahead), 1)
/** The other way round: the sky's own direction for one that is seen from the start. */
export const azimuthFor = (direction: number, view: SkyView): number => tidy(wrapAngle(direction + view.ahead - view.turned), 1)

interface Listed {
  key: string
  thing: SkyThing
  glyph: CueShape | 'skyline' | 'stars'
  name: string
  /** Where it is, in words. */
  place: string
  seen: Seen
}

export const seenFrom = (cue: SkyCue, { cover, ahead, turned }: SkyView): Seen => cover ? cueSeen(cover, cue, ahead, turned) : 'whole'

/** The list: landmarks in their order, then what goes all around. */
export function thingsIn(sky: CueSky, view: SkyView): Listed[] {
  const list = sky.cues.map((cue, index): Listed => ({
    key: `cue${index}`, thing: { kind: 'cue', index }, glyph: cue.shape, name: SHAPE_NAMES[cue.shape],
    place: directionWord(directionFromStart(cue, view)), seen: seenFrom(cue, view),
  }))
  if (sky.skyline) {
    const seen = view.cover ? bandSeen(view.cover, sky.skyline.height) : 'whole'
    list.push({ key: 'skyline', thing: { kind: 'skyline' }, glyph: 'skyline', name: 'Mountains', place: 'all around', seen })
  }
  if (sky.stars) {
    const place = sky.stars.everywhere ? 'everywhere' : 'over the horizon'
    list.push({ key: 'stars', thing: { kind: 'stars' }, glyph: 'stars', name: 'Stars', place, seen: 'whole' })
  }
  return list
}

export const sameThing = (a: SkyThing | null, b: SkyThing): boolean =>
  a?.kind === b.kind && (a.kind !== 'cue' || a.index === (b as { index: number }).index)

/** Directions from the start in the order in which new landmarks take them. */
const DIRECTIONS = [0, 90, -90, 180, 45, -45, 135, -135]

/** The sky with one more landmark, where nothing stands yet, made like the last one. */
export function withLandmark(sky: CueSky, shape: CueShape, view: SkyView): CueSky {
  const taken = sky.cues.map(cue => directionFromStart(cue, view)), last = sky.cues.at(-1)
  const direction = DIRECTIONS.find(d => taken.every(t => Math.abs(wrapAngle(t - d)) > 20)) ?? 0
  const [width, height] = shape === 'card' ? [40, 30] : last && last.shape !== 'card' ? [last.width, last.height] : [26, 26]
  const { elevation, color } = last ?? { elevation: 25, color: '#141413' }
  return { ...sky, cues: [...sky.cues, { shape, azimuth: azimuthFor(direction, view), elevation, width, height, color }] }
}

export const withCue = (sky: CueSky, index: number, change: Partial<SkyCue>): CueSky =>
  ({ ...sky, cues: sky.cues.map((cue, i) => i === index ? { ...cue, ...change } : cue) })

export const withMountains = (sky: CueSky): CueSky => ({ ...sky, skyline: { seed: 4, height: 15, color: '#4a5a55', far: '#93a5ab' } })
export const withStars = (sky: CueSky): CueSky =>
  ({ ...sky, stars: { seed: 5, count: 420, size: 0.9, color: '#ffffff', everywhere: false } })

export const without = (sky: CueSky, thing: SkyThing): CueSky =>
  thing.kind === 'cue' ? { ...sky, cues: sky.cues.filter((_, i) => i !== thing.index) } : { ...sky, [thing.kind]: null }

/** The sky with the landmarks that walls hide set just over them; null if there is none to lift. */
export function lifted(sky: CueSky, view: SkyView): CueSky | null {
  const { cover, ahead, turned } = view
  if (!cover) return null
  const cues = sky.cues.map((cue) => {
    const elevation = seenFrom(cue, view) === 'whole' ? null : liftOver(cover, cue, ahead, turned)
    return elevation === null ? cue : { ...cue, elevation }
  })
  return cues.some((cue, i) => cue.elevation !== sky.cues[i]!.elevation) ? { ...sky, cues } : null
}

/** A preset as it stands around a start: its "ahead" is where the animal looks first. */
export function presetAt(id: string, ahead: number): CueSky {
  const { sky } = CUE_SKIES.find(preset => preset.id === id)!
  return { ...sky, cues: sky.cues.map(cue => ({ ...cue, azimuth: tidy(wrapAngle(cue.azimuth + ahead), 1) })) }
}

/** The preset a sky was drawn from and is still equal to, whichever way it is turned; or null. */
export function presetOf(sky: CueSky): string | null {
  // Directions from the first landmark on
  const normal = ({ skyline, stars, cues, ...colours }: CueSky) => {
    const from = cues[0]?.azimuth ?? 0
    const placed = cues.map(cue => ({ ...cue, azimuth: ((Math.round(cue.azimuth - from) % 360) + 360) % 360 }))
    return JSON.stringify({ ...colours, cues: placed, skyline: skyline ?? null, stars: stars ?? null })
  }
  const wanted = normal(sky)
  return CUE_SKIES.find(preset => normal(preset.sky) === wanted)?.id ?? null
}

// ---- landmarks moved in the panorama ----

/** What of a landmark's frame is held: all of it, or one of its edges. */
export type CueHandle = 'move' | 'left' | 'right' | 'top'

/** The sizes and heights a landmark can have, degrees (cueSky.ts draws up to 150). */
export const CUE_LIMITS = { size: [2, 148], elevation: [-60, 80] } as const
const within = (value: number, [low, high]: readonly [number, number]) => Math.max(low, Math.min(high, value))

/** A landmark after the mouse went `right` and `up` degrees with it, to whole degrees (`fine`: tenths). */
export function draggedCue(cue: SkyCue, handle: CueHandle, right: number, up: number, fine = false): SkyCue {
  const round = (value: number) => tidy(value, fine ? 1 : 0)
  switch (handle) {
    case 'move': return {
      ...cue, azimuth: wrapAngle(round(cue.azimuth - right)), elevation: within(round(cue.elevation + up), CUE_LIMITS.elevation),
    }
    // Its middle stays, so both edges move
    case 'left': return { ...cue, width: within(round(cue.width - 2 * right), CUE_LIMITS.size) }
    case 'right': return { ...cue, width: within(round(cue.width + 2 * right), CUE_LIMITS.size) }
    case 'top': return { ...cue, height: within(round(cue.height + 2 * up), CUE_LIMITS.size) }
  }
}

/** Degrees: directions from straight ahead at the start, positive to the left; heights over the horizon. */
interface Frame {
  left: number
  right: number
  low: number
  high: number
}

/** The frame of a landmark on the panorama. */
export function frameOf(cue: SkyCue, view: Pick<SkyView, 'ahead' | 'turned'>): Frame {
  const middle = wrapAngle(cue.azimuth + view.turned - view.ahead)
  return { left: middle + cue.width / 2, right: middle - cue.width / 2, ...cueReach(cue) }
}
