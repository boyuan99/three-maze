// A pattern as the values of a form: reading one field, and the pattern that results from another
// value in it. A pattern belongs to an image file that holds its recipe (patternOfFile() in
// src/designer/generators), and the texture beside it says how large a tile is on the wall; where the
// two disagree, the wall counts (atSize).
import type { Color, Vec2 } from '../../../experiment/types.ts'
import { colorOf, DISPLAYS, lightOf, parseColor, PERSON } from '../../generators/color.ts'
import type { Rgb, Weights } from '../../generators/color.ts'
import { averageColor, checkPattern, contrastOf, patternColors, patternKind, patternPeriod } from '../../generators/index.ts'
import type { PatternField, PatternName, PatternSpec } from '../../generators/index.ts'
import { tidy } from '../../../ui/numbers.ts'
import { lightOfPattern } from './tiles.ts'

/** What the two colours of a kind belong to: the ground, and what lies on it. */
export const FIGURES: Readonly<Record<PatternName, string>> = {
  plain: '', grating: 'Bars', stripes: 'Stripes', checker: 'Squares', dots: 'Dots', noise: 'Clouds', rings: 'Ring colour',
  triangles: 'Triangles',
}

export const valueOf = (spec: PatternSpec, field: PatternField): number | string =>
  (spec as unknown as Record<string, number | string | undefined>)[field.key] ?? field.default

export const withValue = (spec: PatternSpec, key: string, value: number | string): PatternSpec =>
  ({ ...spec, [key]: value }) as PatternSpec

/** Both colours, [ground, figure]; the recipe's other form (a mean with a contrast) is given up for them. */
export function withColours(spec: PatternSpec, colours: readonly [Color, Color]): PatternSpec {
  if (spec.kind === 'plain') return { kind: 'plain', color: colours[0] }
  const { mean: _mean, contrast: _contrast, ...rest } = spec
  return { ...rest, colors: [colours[0], colours[1]] }
}

/** The pattern as it looks under a colour that multiplies it, such as a material's own. */
export function tinted(spec: PatternSpec, tint: Color = '#ffffff'): PatternSpec {
  if (tint === '#ffffff') return spec
  const by = lightOf(tint)
  const under = (color: Color) => colorOf(lightOf(color).map((v, i) => v * by[i]!) as Rgb)
  const [ground, figure] = patternColors(spec)
  return withColours(spec, [under(ground), under(figure)])
}

export const swapped = (spec: PatternSpec): PatternSpec => {
  const [ground, figure] = patternColors(spec)
  return withColours(spec, [figure, ground])
}

/**
 * The pattern with another contrast and the same mean light: both colours move towards their mean, or
 * away from it as far as the screen goes. `most` is the contrast that is possible with this mean.
 */
export function withContrast(spec: PatternSpec, contrast: number): { spec: PatternSpec, most: number } {
  if (spec.kind === 'plain') return { spec, most: 0 }
  const [ground, figure] = patternColors(spec).map(lightOf) as [Rgb, Rgb]
  const mean = ground.map((v, i) => (v + figure[i]!) / 2) as Rgb
  const now = contrastOf(spec)
  // Two equal colours have lost their direction: then the figure becomes the brighter one
  const away = (now > 1e-6 ? figure.map((v, i) => v - mean[i]!) : mean.map(v => v)) as Rgb
  const unit = now > 1e-6 ? now : 1
  let reach = Infinity
  mean.forEach((m, i) => { if (Math.abs(away[i]!) > 1e-9) reach = Math.min(reach, Math.min(m, 1 - m) / Math.abs(away[i]!)) })
  const most = Number.isFinite(reach) ? Math.min(1, reach * unit) : 0
  const share = Math.min(contrast, most) / unit
  const at = (sign: number) => colorOf(mean.map((m, i) => Math.max(0, Math.min(1, m + sign * share * away[i]!))) as Rgb)
  return { spec: withColours(spec, [at(-1), at(1)]), most }
}

/**
 * The pattern with another mean light and the same contrast: both colours are scaled together, in
 * light, until the brighter one is as bright as the screen gets. `most`: the mean light at that point.
 * Two cues of the same mean light cannot be told apart by their brightness.
 */
export function withMeanLight(spec: PatternSpec, light: number, tint: Color = '#ffffff'): { spec: PatternSpec, most: number } {
  const now = lightOfPattern(spec, false, tint)
  if (now < 1e-6) {
    const grey = colorOf([light, light, light])
    return { spec: withColours(spec, [grey, grey]), most: 1 }
  }
  const colours = patternColors(spec).map(lightOf) as [Rgb, Rgb]
  const room = 1 / Math.max(...colours.flat())
  const factor = Math.min(room, light / now)
  const [ground, figure] = colours.map(rgb => colorOf(rgb.map(v => Math.min(1, v * factor)) as Rgb)) as [Color, Color]
  return { spec: withColours(spec, [ground, figure]), most: now * room }
}

/** Whether one of a pattern's colours is more than a grey. */
export const isColoured = (spec: PatternSpec): boolean =>
  patternColors(spec).some((color) => { const rgb = parseColor(color); return Math.max(...rgb) - Math.min(...rgb) > 12 })

/**
 * Contrast and mean light to a mouse or a rat, for which red is next to nothing: two colours that a person tells apart at
 * once can be one to them. Null where both are what they are to a person, to two hundredths, as they are for greys.
 */
export function toRodent(
  spec: PatternSpec, quick = false, tint: Color = '#ffffff',
): { contrast: string, light: string } | null {
  if (!isColoured(spec) && !isColoured({ kind: 'plain', color: tint })) return null
  const seen = tinted(spec, tint)
  const both = (weights: Weights) => [contrastOf(seen, weights), lightOfPattern(spec, quick, tint, weights)] as const
  const [contrast, light] = both(PERSON), ways = Object.values(DISPLAYS).map(both)
  if (ways.every(way => Math.abs(way[0] - contrast) < 0.02 && Math.abs(way[1] - light) < 0.02)) return null
  return { contrast: between(...ways.map(way => way[0])), light: between(...ways.map(way => way[1])) }
}

/** The same colours and, where it means the same, the same period in another kind of pattern. */
export function withKind(spec: PatternSpec, kind: PatternName): PatternSpec {
  if (spec.kind === kind) return spec
  if (kind === 'plain') return { kind: 'plain', color: averageColor(spec) }
  const colours = spec.kind === 'plain' ? {} : { colors: patternColors(spec) }
  const cycles = (name: PatternName) => patternKind(name).fields.some(f => f.key === 'period' && f.label === 'Period')
  const period = spec.kind !== 'plain' && cycles(spec.kind) && cycles(kind) ? { period: spec.period } : {}
  return checkPattern({ kind, ...period, ...colours }).spec
}

/** A recipe at the size its tile has on the wall, cm; the recipe itself, and that size, if the wall stretches it. */
export function atSize(recipe: PatternSpec, period: Vec2 | null): { spec: PatternSpec, stretched: Vec2 | null } {
  const own = patternPeriod(recipe)
  if (!own || !period || recipe.kind === 'plain') return { spec: recipe, stretched: null }
  const [x, y] = [period[0] / own[0], period[1] / own[1]]
  if (Math.abs(x - 1) < 1e-4 && Math.abs(y - 1) < 1e-4) return { spec: recipe, stretched: null }
  if (Math.abs(x / y - 1) > 1e-3) return { spec: recipe, stretched: period }
  const spec: PatternSpec = { ...recipe, period: tidy(recipe.period * x, 4) }
  if (spec.kind === 'dots') spec.diameter = tidy(spec.diameter * x, 4)
  if (spec.kind === 'noise') spec.grain = tidy(spec.grain * x, 4)
  return { spec, stretched: null }
}

/** A share in per cent as people read it, without the sign: '21', '0.5'. */
export function hundredths(share: number): string {
  const value = 100 * share
  return String(value > 0 && value < 9.95 ? Number(value.toFixed(1)) : Math.round(value))
}
/** What it is to a mouse or a rat, from the least to the most on usual displays: '13', '12\u201318'. */
const between = (...shares: number[]): string =>
  [...new Set([Math.min(...shares), Math.max(...shares)].map(hundredths))].join('\u2013')
/** The same with its sign, for a sentence: '21 %'. */
export const percent = (share: number): string => `${hundredths(share)}\u2009%`
