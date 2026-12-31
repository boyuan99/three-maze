// The patterns of walls and floors: gratings, stripes, checkers, dots, noise and landmarks from a few
// numbers. Here is what a pattern is: its kinds with their fields and limits, its colours, its file name.
// ./tiles.ts draws it.
//
// Format 1.0 knows image textures only (ADR-0005; a texture has an `image` and the world length one tile
// covers, its `period`), so the designer draws one tile that repeats without a seam, ./png.ts writes it,
// and the experiment refers to an ordinary PNG file beside it.
//
// A pattern has two colours, the ground and the figure (bars, dots, squares), given as colours or as a
// mean with a Michelson contrast in linear light (./color.ts).
import type { AssetPath, Color, Vec2 } from '../../experiment/types.ts'
import { colorOf, isColor, lightOf, PERSON, weighed } from './color.ts'
import type { Rgb, Weights } from './color.ts'
import { MAX_SEED } from './random.ts'

/** The two colours of a pattern: `colors`, or `mean` with `contrast` (which win if both are given). */
interface TwoColors {
  /** [ground, figure], sRGB display values; default black and white. */
  colors?: [Color, Color]
  /** The light halfway between the two, as a display value. */
  mean?: Color
  /** Michelson contrast of the two in linear light, 0 to 1: (brighter - darker) / (brighter + darker). */
  contrast?: number
}

/** One colour, no image. */
export interface PlainPattern { kind: 'plain', color: Color }

/** Bars as wide as the gaps between them. */
export interface GratingPattern extends TwoColors {
  kind: 'grating'
  /** cm per cycle: one dark and one bright bar. */
  period: number
  /** Direction of the bars, degrees counter-clockwise from level: 90 (default) upright, 0 level. */
  orientation?: number
  /** Default 'square'. A sine grating is a sine in linear light. */
  waveform?: 'square' | 'sine'
}

/** Bars of the figure colour on the ground, their share of the period free to choose. */
export interface StripesPattern extends TwoColors {
  kind: 'stripes'
  period: number
  /** As a grating's; default 0, level stripes. */
  orientation?: number
  /** Share of the figure colour, 0.02 to 0.98; default 0.5. */
  duty?: number
}

/** Squares of half a period. */
export interface CheckerPattern extends TwoColors { kind: 'checker', period: number }

/** Discs scattered evenly but irregularly; none touches another. */
export interface DotsPattern extends TwoColors {
  kind: 'dots'
  /** cm after which the scatter repeats, across and up. */
  period: number
  /** cm */
  diameter: number
  /** Share of the area the dots cover, 0.02 to 0.5; default 0.35. */
  coverage?: number
  /** Another seed, another scatter; default 1. */
  seed?: number
}

/** Smooth clouds between the two colours. */
export interface NoisePattern extends TwoColors {
  kind: 'noise'
  /** cm after which the clouds repeat, across and up. */
  period: number
  /** Size of the clouds, cm. */
  grain: number
  seed?: number
}

/** A bull's eye per tile: a landmark. */
export interface RingsPattern extends TwoColors {
  kind: 'rings'
  period: number
  /** Rings around the central disc, 1 to 6; default 2. */
  rings?: number
}

/** An upright triangle per tile: a landmark. */
export interface TrianglesPattern extends TwoColors { kind: 'triangles', period: number }

export type PatternSpec =
  | PlainPattern | GratingPattern | StripesPattern | CheckerPattern | DotsPattern | NoisePattern
  | RingsPattern | TrianglesPattern
export type PatternName = PatternSpec['kind']

// ---- the kinds and their fields ----

/** A number or a choice of a pattern, enough to build a field from. Colours are common to all kinds. */
export type PatternField =
  | {
    type: 'length' | 'angle' | 'share' | 'integer'
    key: string, label: string, help: string, default: number, min: number, max: number, step: number
  }
  | { type: 'choice', key: string, label: string, help: string, default: string,
    options: Array<{ value: string, label: string }> }

export interface PatternKind {
  kind: PatternName
  title: string
  summary: string
  fields: readonly PatternField[]
}

const length = (
  key: string, label: string, help: string, value: number, min: number, max: number,
): PatternField => ({ type: 'length', key, label, help, default: value, min, max, step: 0.5 })
const orientation = (value: number): PatternField => ({
  type: 'angle', key: 'orientation', label: 'Orientation',
  help: 'Direction of the bars: 90 upright, 0 level, 45 rising to the right.',
  default: value, min: 0, max: 175, step: 5,
})
const repeat = length('period', 'Repeats after', 'Length after which the pattern repeats.', 20, 1, 100)
const seed: PatternField = {
  type: 'integer', key: 'seed', label: 'Seed', help: 'Another number, another arrangement.',
  default: 1, min: 0, max: MAX_SEED, step: 1,
}

export const PATTERNS: readonly PatternKind[] = [
  { kind: 'plain', title: 'Plain', summary: 'One colour.', fields: [] },
  {
    kind: 'grating', title: 'Grating', summary: 'Bars as wide as the gaps between them.',
    fields: [
      length('period', 'Period', 'Width of one dark and one bright bar together.', 4, 0.2, 100),
      orientation(90),
      {
        type: 'choice', key: 'waveform', label: 'Waveform', help: 'Sharp bars, or a sine of luminance.',
        default: 'square', options: [{ value: 'square', label: 'Square' }, { value: 'sine', label: 'Sine' }],
      },
    ],
  },
  {
    kind: 'stripes', title: 'Stripes', summary: 'Bars on a ground, as thin or thick as you like.',
    fields: [
      length('period', 'Period', 'Distance from one bar to the next.', 4, 0.2, 100),
      orientation(0),
      {
        type: 'share', key: 'duty', label: 'Bar share', help: 'Share of the period that the bar takes.',
        default: 0.5, min: 0.02, max: 0.98, step: 0.05,
      },
    ],
  },
  {
    kind: 'checker', title: 'Checker', summary: 'Squares in two colours.',
    fields: [length('period', 'Period', 'Two squares, one of each colour.', 10, 0.2, 100)],
  },
  {
    kind: 'dots', title: 'Dots', summary: 'Scattered discs that never touch.',
    fields: [
      repeat,
      length('diameter', 'Diameter', 'Diameter of a dot.', 2.5, 0.1, 50),
      {
        type: 'share', key: 'coverage', label: 'Coverage', help: 'Share of the area under the dots.',
        default: 0.35, min: 0.02, max: 0.5, step: 0.05,
      },
      seed,
    ],
  },
  {
    kind: 'noise', title: 'Noise', summary: 'Smooth clouds between two colours.',
    fields: [repeat, length('grain', 'Cloud size', 'Typical size of a cloud.', 2, 0.1, 50), seed],
  },
  {
    kind: 'rings', title: 'Rings', summary: "A bull's eye in every tile, a landmark.",
    fields: [
      length('period', 'Period', "Distance from one bull's eye to the next.", 10, 0.5, 100),
      {
        type: 'integer', key: 'rings', label: 'Rings', help: 'Rings around the central disc.',
        default: 2, min: 1, max: 6, step: 1,
      },
    ],
  },
  {
    kind: 'triangles', title: 'Triangles', summary: 'An upright triangle in every tile, a landmark.',
    fields: [length('period', 'Period', 'Distance from one triangle to the next.', 10, 0.5, 100)],
  },
]

const KINDS = new Map(PATTERNS.map(k => [k.kind, k]))
export const patternKind = (kind: PatternName): PatternKind => KINDS.get(kind)!

const BLACK: Color = '#000000'
const WHITE: Color = '#ffffff'
const GREY: Color = '#808080'

/** Bars this close to level or upright (degrees), but neither, would need a tile of many periods. */
const MIN_SLANT = 10

/** A length, share or angle of a pattern to a tenth of a micrometre, as its file name writes it. */
const tidy = (value: number) => Math.round(value * 1e4) / 1e4 + 0

type Say = (message: string) => void

/** More dots than this take over a second to scatter evenly. */
export const MOST_DOTS = 1000
/** Clouds finer than this share of a tile are smaller than its pixels. */
export const FINEST_CLOUDS = 24
/** The dots of a scatter on one tile, and the tile that holds a number of them. */
export const dotsOn = (period: number, diameter: number, coverage: number): number => coverage * period ** 2 / (Math.PI / 4 * diameter ** 2)
export const tileHolding = (dots: number, diameter: number, coverage: number): number => Math.sqrt(dots * Math.PI / 4 * diameter ** 2 / coverage)
const short = (value: number) => Math.floor(value * 10) / 10

/**
 * A pattern made of whatever a form or a sidecar holds: defaults for what is missing, limits kept,
 * and one sentence for everything that had to be changed.
 */
export function checkPattern(value: unknown): { spec: PatternSpec, messages: string[] } {
  const messages: string[] = [], say: Say = (message) => { messages.push(message) }
  const source = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const known = KINDS.get(source.kind as PatternName)
  if (!known || known.kind === 'plain') {
    if (!known) say(`There is no pattern ${JSON.stringify(source.kind)}; a plain colour is used.`)
    return { spec: { kind: 'plain', color: checkColor(source.color, GREY, 'The colour', say) }, messages }
  }
  const spec: Record<string, unknown> = { kind: known.kind }
  for (const field of known.fields) spec[field.key] = checkField(field, source[field.key], say)
  // What must fit into the tile
  if (known.kind === 'dots' && (spec.diameter as number) > 0.75 * (spec.period as number)) {
    spec.diameter = tidy(0.75 * (spec.period as number))
    say(`A dot must fit into its tile; a diameter of ${spec.diameter} is used.`)
  }
  if (known.kind === 'noise' && (spec.grain as number) > (spec.period as number) / 4) {
    spec.grain = tidy((spec.period as number) / 4)
    say(`A cloud can be at most a quarter of the tile; ${spec.grain} is used.`)
  }
  // What a tile can hold: many small dots or clouds repeat sooner
  if (known.kind === 'dots') {
    const [diameter, coverage] = [spec.diameter as number, spec.coverage as number]
    if (dotsOn(spec.period as number, diameter, coverage) > MOST_DOTS) {
      spec.period = Math.max(1, short(tileHolding(MOST_DOTS, diameter, coverage)))
      say(`One tile holds at most ${MOST_DOTS} dots; the scatter repeats after ${String(spec.period)} cm.`)
    }
  }
  if (known.kind === 'noise' && (spec.period as number) / (spec.grain as number) > FINEST_CLOUDS) {
    spec.period = Math.max(1, short((spec.grain as number) * FINEST_CLOUDS))
    say(`Clouds of ${String(spec.grain)} cm fill a tile of ${String(spec.period)} cm; the pattern repeats after that.`)
    spec.grain = Math.min(spec.grain as number, (spec.period as number) / 4)
  }
  return { spec: { ...spec, ...checkColors(source, say) } as unknown as PatternSpec, messages }
}

function checkField(field: PatternField, given: unknown, say: Say): string | number {
  if (field.type === 'choice') {
    if (field.options.some(o => o.value === given)) return given as string
    if (given !== undefined) {
      say(`${field.label} has no choice ${JSON.stringify(given)}; '${field.default}' is used.`)
    }
    return field.default
  }
  if (typeof given !== 'number' || !Number.isFinite(given)) {
    if (given !== undefined) say(`${field.label} must be a number; ${field.default} is used.`)
    return field.default
  }
  if (field.type === 'angle') {
    const number = tidy(((given % 180) + 180) % 180), slant = number % 90
    if (slant === 0 || Math.min(slant, 90 - slant) >= MIN_SLANT) return number
    const axis = (Math.round(number / 90) * 90) % 180
    say(`Bars closer than ${MIN_SLANT}° to level or upright need too large a tile; ${axis}° is used.`)
    return axis
  }
  const number = field.type === 'integer' ? Math.round(given) : tidy(given)
  if (number >= field.min && number <= field.max) return number
  const nearest = Math.min(field.max, Math.max(field.min, number))
  say(`${field.label} must be ${field.min} to ${field.max}; ${nearest} is used.`)
  return nearest
}

function checkColor(given: unknown, fallback: Color, what: string, say: Say): Color {
  if (isColor(given)) return given.toLowerCase()
  if (given !== undefined) say(`${what} must be "#rrggbb"; ${fallback} is used.`)
  return fallback
}

function checkColors(source: Record<string, unknown>, say: Say): TwoColors {
  if (source.contrast === undefined && source.mean === undefined) {
    const given = Array.isArray(source.colors) ? source.colors as unknown[] : []
    const ground = checkColor(given[0], BLACK, 'The ground colour', say)
    return { colors: [ground, checkColor(given[1], WHITE, 'The figure colour', say)] }
  }
  const mean = checkColor(source.mean, GREY, 'The mean', say)
  const given = source.contrast ?? 1
  const contrast = typeof given === 'number' && Number.isFinite(given) ? Math.min(1, Math.max(0, given)) : 1
  if (contrast !== given) say(`Contrast must be 0 to 1; ${contrast} is used.`)
  // The brighter of the two must not be brighter than the screen can be
  const most = 1 / Math.max(...lightOf(mean)) - 1
  if (contrast <= most + 1e-9) return { mean, contrast: tidy(contrast) }
  const least = Math.floor(most * 1000) / 1000
  say(`A mean of ${mean} leaves room for a contrast of at most ${least}; that is used.`)
  return { mean, contrast: least }
}

/** A pattern's two colours, ground and figure; a plain one has the same twice. */
export function patternColors(spec: PatternSpec): [Color, Color] {
  if (spec.kind === 'plain') return [spec.color.toLowerCase(), spec.color.toLowerCase()]
  if (spec.contrast === undefined && spec.mean === undefined) {
    const [ground, figure] = spec.colors ?? [BLACK, WHITE]
    return [ground.toLowerCase(), figure.toLowerCase()]
  }
  const mean = lightOf(spec.mean ?? GREY), contrast = spec.contrast ?? 1
  const scaled = (factor: number) => colorOf(mean.map(l => l * factor) as Rgb)
  return [scaled(1 - contrast), scaled(1 + contrast)]
}

/** A pattern as checkPattern() leaves it: every value but the choice of colours written out. */
export type Full<T extends PatternSpec = PatternSpec> =
  T extends TwoColors ? Required<Omit<T, keyof TwoColors>> & TwoColors : T

export const full = (pattern: PatternSpec): Full => checkPattern(pattern).spec as Full

// ---- names ----

/**
 * The file a pattern is written to: 'assets/grating-v-4cm.png'. The name holds every value the image
 * depends on, so two different images never share one, and the same pattern is always the same file.
 */
export function patternName(pattern: PatternSpec): AssetPath {
  const p = full(pattern), [ground, figure] = patternColors(p)
  if (p.kind === 'plain') return `assets/plain-${ground.slice(1)}.png`
  const colors = ground === BLACK && figure === WHITE ? [] : [ground.slice(1), figure.slice(1)]
  return `assets/${[...nameParts(p), ...colors].join('-')}.png`
}

function nameParts(p: Exclude<Full, PlainPattern>): string[] {
  const period = `${p.period}cm`, percent = (share: number) => `${tidy(100 * share)}pct`
  const direction = (degrees: number) => (degrees === 90 ? 'v' : degrees === 0 ? 'h' : `${degrees}deg`)
  switch (p.kind) {
    case 'grating': {
      const waveform = p.waveform === 'sine' ? ['sine'] : []
      return ['grating', ...waveform, direction(p.orientation), period]
    }
    case 'stripes': return ['stripes', direction(p.orientation), period, percent(p.duty)]
    case 'dots': return ['dots', `${p.diameter}cm`, percent(p.coverage), `every-${period}`, `seed-${p.seed}`]
    case 'noise': return ['noise', `${p.grain}cm`, `every-${period}`, `seed-${p.seed}`]
    case 'rings': return ['rings', String(p.rings), period]
    case 'checker': case 'triangles': return [p.kind, period]
  }
}

/** The pattern in words: 'Vertical grating, 4 cm'. */
export function patternTitle(pattern: PatternSpec): string {
  const p = full(pattern)
  switch (p.kind) {
    case 'plain': return p.color
    case 'grating': case 'stripes': {
      const direction = { 0: 'Horizontal', 90: 'Vertical' }[p.orientation] ?? `${p.orientation}°`
      const bars = p.kind === 'grating' && p.waveform === 'sine' ? 'sine grating' : p.kind
      return `${direction} ${bars}, ${p.period} cm`
    }
    case 'dots': return `Dots, ${p.diameter} cm`
    case 'noise': return `Noise, ${p.grain} cm`
    default: return `${patternKind(p.kind).title}, ${p.period} cm`
  }
}

// ---- numbers about a pattern ----

/** The unit vector across bars of a direction, right and up; exact for upright and level bars. */
export function across(orientation: number): Vec2 {
  if (orientation % 90 === 0) return orientation === 90 ? [1, 0] : [0, 1]
  const angle = (orientation * Math.PI) / 180
  return [Math.sin(angle), -Math.cos(angle)]
}

/** What one tile covers: slanted bars repeat after different lengths across and up. */
export function tileSize(p: Exclude<Full, PlainPattern>): Vec2 {
  if ((p.kind !== 'grating' && p.kind !== 'stripes') || p.orientation % 90 === 0) return [p.period, p.period]
  const [nx, ny] = across(p.orientation)
  return [p.period / Math.abs(nx), p.period / Math.abs(ny)]
}

/** What one tile of a pattern covers in the world, cm [across, up]; null for a plain colour. */
export function patternPeriod(pattern: PatternSpec): Vec2 | null {
  const p = full(pattern)
  return p.kind === 'plain' ? null : tileSize(p)
}

/** Michelson contrast of the two colours in linear light, 0 to 1; to a person, unless another eye's weights are given. */
export function contrastOf(spec: PatternSpec, weights: Weights = PERSON): number {
  const [a, b] = patternColors(spec).map(color => weighed(lightOf(color), weights))
  return a === b ? 0 : Math.abs(a! - b!) / (a! + b!)
}

/**
 * Spatial frequency of a grating seen head-on, cycles per degree of visual angle, from its period and
 * the eye's distance (same unit). A mouse resolves about 0.5 (Prusky, West & Douglas 2000,
 * doi:10.1016/S0042-6989(00)00081-X), a person 50 to 60 (Williams 1985, doi:10.1016/0042-6989(85)90113-0).
 */
export function cyclesPerDegree(period: number, distance: number): number {
  return Math.PI / (360 * Math.atan(period / (2 * distance)))
}
