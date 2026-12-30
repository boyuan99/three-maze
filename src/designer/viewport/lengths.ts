// The dimension lines on the plate: beside the selection its lengths along its own axes, and those that
// a tool asks for. A line stands off what it measures, with extension lines from both ends, oblique
// ticks, and the figure where the line can be seen. A length whose line is too short for its figure is
// left out; which edges are measured is chosen in ./dimensions.ts.
import { fromCm } from '../../compiler/units.ts'
import type { LengthUnit, Vec2 } from '../../experiment/types.ts'
import { add } from '../core/geometry.ts'
import type { OrientedBox } from '../core/geometry.ts'
import { sizeIn } from '../core/numbers.ts'
import { pointOf } from './bodies.ts'
import { dimensionsOf, roundDimensions } from './dimensions.ts'
import type { Blocked, Dimension, MeasuredKind } from './dimensions.ts'
import type { Axes } from './framing.ts'
import { without } from './intervals.ts'
import type { Interval } from './intervals.ts'
import type { NameItem } from './names.ts'
import type { LineKind, MarkSign, Run } from './notes.ts'
import type { Lens } from './picking.ts'
import { around, cross, crosses, meets, partIn } from './placement.ts'
import type { Rect, Stroke } from './placement.ts'

/** The thing whose lengths stand beside it. */
export type Measured =
  | { key: string, kind: MeasuredKind, box: OrientedBox, away?: -1 | 0 | 1 }
  /** The heading of a spawn, written beyond the tip of its arrow. */
  | { key: string, kind: 'heading', degrees: number }

/** The sheet of one frame while it is filled: what is on it so far, and how more is put there. */
export interface Draft {
  lens: Lens
  /** The part of the plate that is free for text, and what the view cube covers of it. */
  plate: Rect
  cube: Rect | null
  /** Places that are taken: texts, handles, signs. */
  taken: Rect[]
  /** Lines that no text may lie on. */
  strokes: Stroke[]
  stroke(kind: LineKind, x0: number, y0: number, x1: number, y1: number): void
  /** Text around a middle; runs of different type stand in a row. */
  write(key: string, x: number, y: number, runs: readonly Run[], mark?: MarkSign | null): void
  widthOf(runs: readonly Run[], mark?: MarkSign | null): number
}

/** Half the height of a line of text, CSS pixels. */
export const LINE = 7
/** Room on a dimension line beside its figure, CSS pixels: with less the line would be mostly gap. */
const BESIDE = 24

const FIGURE = 'vp-picked vp-text--figure'
/** The name of a selected thing, as words on one of its lines. */
const nameRuns = ({ text }: NameItem): Run[] => [{ text, className: 'vp-picked' }]

/** What a dimension line measures, which way it stands off, and where along it the figure had best stand. */
type MeasuredLine = Pick<Dimension, 'from' | 'to' | 'offset'> & { at?: number }

/** The longest piece of a line that can be seen, as shares of it: on the plate and not behind the view cube. */
function seenPiece(line: Stroke, plate: Rect, cube: Rect | null): Interval | null {
  const seen = partIn(line, plate), covered = cube && partIn(line, cube)
  if (!seen || !covered) return seen
  const [longest] = without(seen, [covered]).sort((p, q) => q[1] - q[0] - (p[1] - p[0]))
  return longest ?? null
}

/**
 * Draws one dimension line. Null if there is no room for the figure, unless it is wanted in any case
 * (`always`): then it stands beyond the end. `name`: the thing's name, written on the same line if
 * there is room for both.
 */
export function drawDimension(
  draft: Draft, key: string, { from, to, offset, at = 0.5 }: MeasuredLine, runs: readonly Run[],
  { always = false, name = null }: { always?: boolean, name?: NameItem | null } = {},
): { line: Stroke, named: boolean } | null {
  const { lens, taken, strokes, stroke, plate, cube } = draft
  const [pa, pb, a, b] = [from, to, add(from, offset), add(to, offset)].map(p => lens.project(p))
  if (!pa || !pb || !a || !b) return null
  const line: Stroke = [a.x, a.y, b.x, b.y], length = Math.hypot(b.x - a.x, b.y - a.y)
  const width = draft.widthOf(runs), fits = length >= width + BESIDE
  const [s0, s1] = seenPiece(line, plate, cube)?.map(share => share * length) ?? [0, -1]
  if (s1! < s0! || (fits ? s1! - s0! < width + BESIDE : !always)) return null

  // Places on the line are CSS pixels from its start
  const [ux, uy]: Vec2 = length > 1e-6 ? [(b.x - a.x) / length, (b.y - a.y) / length] : [1, 0]
  const place = (t: number): Vec2 => [a.x + ux * t, a.y + uy * t]
  const textAt = (t: number, w: number) => around(...place(t), w, 2 * LINE)
  /** How much of the line a text of that width covers to either side. */
  const coverOf = (w: number) => Math.min(
    Math.abs(ux) > 1e-6 ? (w / 2 + 5) / Math.abs(ux) : Infinity,
    Math.abs(uy) > 1e-6 ? (LINE + 3) / Math.abs(uy) : Infinity,
  )
  /** The first of these shares of the visible part at which a text of that width is free. */
  const free = (w: number, shares: readonly number[], others: readonly Rect[], lines = strokes): number | null => {
    const reach = coverOf(w) + 7
    for (const share of shares) {
      const t = Math.max(s0! + reach, Math.min(s1! - reach, s0! + share * (s1! - s0!))), rect = textAt(t, w)
      if (!others.some(other => meets(rect, other, 3)) && !lines.some(other => crosses(other, rect))) return t
    }
    return null
  }

  const texts: Array<{ t: number, cover: number }> = []
  let middle: number | null
  if (fits) {
    const shares = [at, 0.5, 0.36, 0.64, 0.25, 0.75]
    middle = free(width, shares, taken)
    // One that must be there stands rather on a line than on another figure
    if (middle === null && always) middle = free(width, shares, taken, []) ?? (s0! + s1!) / 2
    if (middle === null) return null
    texts.push({ t: middle, cover: coverOf(width) })
  } else {
    // Beyond the end, or before the beginning where the end is at the cube
    const outside = 14 + Math.abs(ux) * (width / 2) + Math.abs(uy) * LINE
    middle = cube && meets(textAt(length + outside, width), cube) ? -outside : length + outside
  }
  const text = textAt(middle, width)
  if (fits && name) {
    const words = nameRuns(name), w = draft.widthOf(words, name.mark)
    const hasRoom = s1! - s0! > 2 * (coverOf(width) + coverOf(w)) + 80
    const apart = { ...text, x0: text.x0 - 20, x1: text.x1 + 20 }
    const t = hasRoom ? free(w, [0.3, 0.2, 0.4, 0.85], [...taken, apart]) : null
    if (t !== null) {
      texts.push({ t, cover: coverOf(w) })
      taken.push(textAt(t, w))
      draft.write(name.key, ...place(t), words, name.mark)
    }
  }
  taken.push(text)
  draft.write(key, ...place(middle), runs)

  for (const [p, q] of [[pa, a], [pb, b]] as const) {
    const l = Math.hypot(q.x - p.x, q.y - p.y)
    if (l < 1) continue
    const [dx, dy] = [(q.x - p.x) / l, (q.y - p.y) / l], gap = Math.min(4, 0.4 * l)
    stroke('vp-picked vp-extension', p.x + dx * gap, p.y + dy * gap, q.x + dx * 5, q.y + dy * 5)
  }
  // The line between its texts; where the figure stands outside, it runs past both ticks a little
  const past = fits ? 0 : 9
  let start = -past
  for (const { t, cover } of [...texts.sort((p, q) => p.t - q.t), { t: length + past, cover: 0 }]) {
    if (t - cover > start) stroke('vp-picked vp-line', ...place(start), ...place(t - cover))
    start = t + cover
  }
  // Oblique ticks, always leaning the same way on the plate
  const lean = ux < 0 || (ux === 0 && uy < 0) ? -1 : 1, s = Math.SQRT1_2 * 4.5 * lean
  const [tx, ty] = [(ux + uy) * s, (uy - ux) * s]
  for (const { x, y } of [a, b]) stroke('vp-picked vp-tick', x - tx, y - ty, x + tx, y + ty)
  strokes.push(line)
  return { line, named: texts.length > 1 }
}

/** A length in the file's unit, which is written with the first figure only. */
function figureOf(cm: number, unit: LengthUnit, first: boolean, sign = ''): Run[] {
  const runs = [{ text: `${sign}${sizeIn(unit, fromCm(cm, unit))}`, className: FIGURE }]
  return first ? [...runs, { text: ` ${unit}`, className: 'vp-picked vp-text--unit' }] : runs
}

export interface LengthsLook {
  measured: Measured | null
  names: readonly NameItem[]
  unit: LengthUnit
  axes: Axes
  handles: readonly Rect[]
}

/**
 * The lengths of the selection; true if its name found a place on one of their lines. `edges` remembers
 * which edge of the thing each length is measured at, so that it does not change with every move of the
 * camera.
 */
export function drawLengths(
  draft: Draft, { measured, names, unit, axes, handles }: LengthsLook, edges: Map<string, string>,
): boolean {
  if (!measured || measured.kind === 'heading') return false
  const { lens, cube } = draft, { kind, box, away = 0 } = measured
  // The strokes so far are those of the spawns
  const figures = [...draft.strokes], solid = cube ? [...handles, cube] : handles
  const blocked: Blocked = line =>
    solid.some(thing => crosses(line, thing)) ? 5 : figures.some(figure => cross(line, figure)) ? 1.6 : 0
  /** The name goes on the line over a wall. */
  const nameOn = (key: string) =>
    kind === 'wall' && key === 'length' ? names.find(name => name.key === measured.key) ?? null : null
  const width = (key: string, length: number) => {
    const name = nameOn(key), figure = figureOf(length, unit, key === 'length' || key === 'width')
    return Math.max(draft.widthOf(figure), name ? draft.widthOf(nameRuns(name)) : 0)
  }
  const list = kind === 'cylinder' || kind === 'sphere'
    ? roundDimensions(kind, box, axes.right, axes.forward, lens)
    : dimensionsOf(kind, box, lens, edges, { away, blocked, width })
  let first = true, named = false, height: Stroke | null = null
  for (const item of list) {
    const { key, length, sign } = item, name = nameOn(key)
    const drawn = drawDimension(draft, `size ${key}`, item, figureOf(length, unit, first, sign), { name })
    if (!drawn) continue
    first = false
    named ||= drawn.named
    if (key === 'height') height = drawn.line
  }
  if (kind === 'wall') drawThickness(draft, box, figureOf(box.size[2], unit, false), height)
  return named
}

/**
 * The thickness of a wall is seldom as wide as its figure: it stands at a leader to the upper face, at
 * the end where the height is (`height`: its line), so that the lengths of one end are together.
 */
function drawThickness(
  { lens, plate, taken, strokes, stroke, write, widthOf }: Draft, box: OrientedBox, runs: readonly Run[],
  height: Stroke | null,
): void {
  const [long, high] = box.size, end = long / 2 - Math.min(1.6, 0.12 * long)
  const [a, b] = [-end, end].map(x => lens.project(pointOf(box, x, high / 2, 0)))
  if (!a || !b) return
  const width = widthOf(runs)
  for (const { x: ex, y: ey } of a.y > b.y ? [a, b] : [b, a]) {
    const left = height ? (height[0] + height[2]) / 2 < ex : ex < (a.x + b.x) / 2
    for (const side of left ? [-1, 1] : [1, -1]) {
      const x = ex + side * (26 + width / 2), y = ey - 13, rect = around(x, y, width, 2 * LINE)
      if (rect.x0 < plate.x0 || rect.x1 > plate.x1 || rect.y0 < plate.y0) continue
      if (taken.some(other => meets(rect, other, 3)) || strokes.some(line => crosses(line, rect))) continue
      stroke('vp-picked vp-line', ex, ey, ex + side * 13, ey - 13)
      stroke('vp-picked vp-line', ex + side * 13, ey - 13, ex + side * 21, ey - 13)
      stroke('vp-picked vp-dot', ex, ey, ex + 0.01, ey)
      taken.push(rect)
      write('size thickness', x, y, runs)
      return
    }
  }
}
