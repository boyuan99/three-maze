// The drawings on the data sheets: a wall from its side with the end and the plan beside it, a floor,
// a pillar, a panel, a zone, with their lengths as an architect writes them. This works out what goes
// where, in whole pixels so that lines are sharp; Drawing.vue draws it in the colours of the page.
//
// Lengths come in the unit of the file; a wall is drawn the same size whether that says 0.99 m or 990 mm.
// What is long lies, whichever way it stands in the world: the key plan beside the name shows that. A
// thing so long that nothing of its height would be left is drawn with a break, its ends true and its
// middle left out.
import type { Vec2 } from '../../../compiler/ir.ts'
import { fromCm, toCm } from '../../../compiler/units.ts'
import type { LengthUnit } from '../../../experiment/types.ts'
import { decimalsFor } from '../../core/numbers.ts'
import { formatNumber, tidy } from '../../../ui/numbers.ts'
import { boundsOfAll, pathOf } from './footprints.ts'
import type { Footprint } from './footprints.ts'

export type Item =
  | { kind: 'rect', x: number, y: number, width: number, height: number, look: 'body' | 'zone' | 'outline' }
  /**
   * The surface of the thing: its material, `scale` px per unit of length, from the lower left corner of the whole
   * `face`, of which `left` px were passed over. `upright`: it stands on its side on the page.
   */
  | {
    kind: 'face', x: number, y: number, width: number, height: number, scale: number, left: number, face: Vec2
    upright?: boolean, round?: boolean
  }
  | { kind: 'circle', x: number, y: number, r: number, look: 'body' | 'outline' | 'spot' }
  | { kind: 'path', d: string, look: 'body' | 'floor' | 'zone' | 'break' | 'panel' }
  | { kind: 'line', x1: number, y1: number, x2: number, y2: number, look: 'dimension' | 'extension' | 'tick' | 'middle' }
  | { kind: 'text', x: number, y: number, text: string, anchor: 'start' | 'middle' | 'end', look: 'figure' | 'word' }

export interface Drawing {
  width: number
  height: number
  items: Item[]
  /** Said to those who cannot see it. */
  title: string
}

const writerFor = (unit: LengthUnit) => (value: number): string => formatNumber(value, decimalsFor(toCm(1, unit)))
/** Geist Mono at 11.5 px. */
const widthOf = (text: string) => text.length * 6.9
const line = (x1: number, y1: number, x2: number, y2: number, look: Extract<Item, { kind: 'line' }>['look']): Item =>
  ({ kind: 'line', x1, y1, x2, y2, look })
const text = (x: number, y: number, words: string, anchor: 'start' | 'middle' | 'end' = 'start', look: 'figure' | 'word' = 'figure'): Item =>
  ({ kind: 'text', x, y, text: words, anchor, look })
const tick = (x: number, y: number) => line(x - 3, y + 3, x + 3, y - 3, 'tick')
/** A surface with its outline. */
function surface(face: Omit<Extract<Item, { kind: 'face' }>, 'kind'>): Item[] {
  const { x, y, width, height } = face
  return [{ kind: 'face', ...face }, { kind: 'rect', x, y, width, height, look: 'outline' }]
}

/** Room for the dimension over a drawing. */
const TOP = 18
/** Room beside a drawing for a dimension with one of these figures. */
const sideFor = (...figures: string[]) => 22 + Math.max(...figures.map(widthOf))

/** A length from x0 to x1 at height y; `from`: where the lines to the thing itself begin. */
function across(x0: number, x1: number, y: number, words: string, from: number): Item[] {
  const w = widthOf(words) + 8, middle = (x0 + x1) / 2
  const items = [line(x0, from, x0, y - 4, 'extension'), line(x1, from, x1, y - 4, 'extension')]
  if (x1 - x0 > w + 14) {
    items.push(line(x0, y, middle - w / 2, y, 'dimension'), line(middle + w / 2, y, x1, y, 'dimension'), text(middle, y + 4, words, 'middle'))
  } else items.push(line(x0 - 6, y, x1 + 6, y, 'dimension'), text(x1 + 11, y + 4, words))
  return [...items, tick(x0, y), tick(x1, y)]
}
/** The same from y0 to y1 at x, the figure to its right. */
function down(x: number, y0: number, y1: number, words: string, from: number): Item[] {
  const items = [line(from, y0, x + 4, y0, 'extension'), line(from, y1, x + 4, y1, 'extension')]
  // Too thin for two ticks: a line to the figure is enough
  if (y1 - y0 < 9) return [line(from, (y0 + y1) / 2, x + 4, (y0 + y1) / 2, 'extension'), text(x + 9, (y0 + y1) / 2 + 4, words)]
  return [...items, line(x, y0, x, y1, 'dimension'), tick(x, y0), tick(x, y1), text(x + 9, (y0 + y1) / 2 + 4, words)]
}

/** A length on the page: how long it is drawn, and whether its middle is left out. */
interface Run { px: number, scale: number, broken: boolean }

/** The scale for something `long` and `high`: as large as fits, but its height never under a readable least. */
function runOf(long: number, high: number, unit: LengthUnit, room: number, most: number, least = 14): Run {
  const limit = largest(Math.max(long, high), unit), scale = Math.min(limit, room / long, most / high)
  if (high * scale >= least || long * scale < room - 1) return { px: Math.max(2, Math.round(long * scale)), scale, broken: false }
  return { px: Math.round(room), scale: Math.min(least / high, limit), broken: true }
}
/** Pixels for one of the unit at most: 8 for a centimetre, so that small things look small, but never less than 32 for the thing. */
const largest = (size: number, unit: LengthUnit) => Math.max(8 * toCm(1, unit), 32 / Math.max(size, 1e-9))

/** The two halves of a broken thing, or the one of a whole: [x, width, how far into the thing, px]. */
function piecesOf({ px, scale, broken }: Run, x: number, long: number): Array<[x: number, width: number, left: number]> {
  if (!broken) return [[x, px, 0]]
  const half = Math.floor((px - 9) / 2)
  return [[x, half, 0], [x + px - half, half, long * scale - half]]
}
/** The sign for a part left out: two lines with a kink. */
const breakAt = (x: number, y0: number, y1: number): Item => {
  const m = (y0 + y1) / 2, k = Math.min(4, (y1 - y0) / 5)
  const one = (at: number) => `M${at} ${y0 - 3}V${m - k}l${k * 0.9} ${k * 0.6}l${-k * 1.8} ${k * 0.8}l${k * 0.9} ${k * 0.6}V${y1 + 3}`
  return { kind: 'path', d: one(x - 2) + one(x + 2), look: 'break' }
}

export interface WallSizes { length: number, height: number, thickness: number }

/** A wall: its face with the pattern on it, its end, and its plan underneath. */
export function wallDrawing({ length, height, thickness }: WallSizes, width: number, unit: LengthUnit): Drawing {
  const [long, tall, deep] = [length, height, thickness].map(writerFor(unit)) as [string, string, string]
  const guess = Math.min(8 * toCm(1, unit), width / length), thick = Math.max(2, Math.min(14, thickness * guess))
  const run = runOf(length, height, unit, width - sideFor(tall, deep) - 11 - thick, 92)
  const t = Math.max(2, Math.min(14, Math.round(thickness * run.scale))), h = Math.max(4, Math.round(height * run.scale))
  const x0 = 0.5, y0 = TOP + 0.5, x1 = x0 + run.px, under = y0 + h + 12, end = x1 + 10
  const items: Item[] = [...across(x0, x1, 6.5, long, y0 - 3)]
  for (const [x, w, left] of piecesOf(run, x0, length)) {
    items.push(...surface({ x, y: y0, width: w, height: h, scale: run.scale, left, face: [length, height] }))
    items.push({ kind: 'rect', x, y: under, width: w, height: t, look: 'body' })
  }
  if (run.broken) items.push(breakAt(x0 + run.px / 2, y0, y0 + h))
  items.push(line(x0, y0 + h + 3, x0, under - 3, 'extension'), line(x1, y0 + h + 3, x1, under - 3, 'extension'))
  items.push({ kind: 'rect', x: end, y: y0, width: t, height: h, look: 'body' }, ...down(end + t + 8, y0, y0 + h, tall, end + t + 3))
  const beside = end + t + 17
  const middle = under + t / 2
  if (beside + widthOf(deep) <= width) {
    items.push(line(x1 + 4, middle, end + t + 12, middle, 'extension'), text(beside, middle + 4, deep))
  }
  const title = `The wall from its side: ${long} long, ${tall} high, ${deep} thick`
  return { width, height: Math.ceil(under + t + 5), items, title }
}

/** One view of a thing: a rectangle with its two lengths and, in words, from where it is seen. */
interface View { x: number, y: number, w: number, h: number, across: string, down: string, words: string }
const viewOf = ({ x, y, w, h, across: a, down: d, words }: View, body: Item[]): Item[] =>
  [...across(x, x + w, y - 12, a, y - 3), ...body, ...down(x + w + 9, y, y + h, d, x + w + 3.5), text(x - 0.5, y + h + 16, words, 'start', 'word')]

/**
 * A box, or a zone, which has no surface, from above and from the front: one over the other for something
 * long, side by side for something compact, whichever shows it larger.
 */
export function boxDrawing(
  [sx, sy, sz]: readonly [number, number, number], width: number, unit: LengthUnit, kind: 'box' | 'zone' = 'box',
): Drawing {
  const figure = writerFor(unit)
  const turned = sz > 1.5 * sx
  const [a, d] = turned ? [sz, sx] : [sx, sz]
  const [wide, tall, far] = [a, sy, d].map(figure) as [string, string, string]
  const title = `From above and from the front: ${figure(sx)} by ${figure(sz)}, ${tall} high`
  const side = sideFor(far, tall)
  const facing = turned ? 'from the side' : 'from the front'
  const stacked = Math.min((width - side) / a, 76 / d, 110 / (d + sy))
  const beside = Math.min((width - 2 * side - 6) / (2 * a), 72 / Math.max(d, sy))
  const sideOf = (face: Vec2, upright: boolean) => (x: number, y: number, width: number, height: number, scale: number, left = 0): Item[] =>
    kind === 'zone' ? [{ kind: 'rect', x, y, width, height, look: 'zone' }] : surface({ x, y, width, height, scale, left, face, upright })
  const above = sideOf([sx, sz], turned), front = sideOf([a, sy], false)
  if (beside > stacked && a < 6 * Math.max(d, sy)) {
    const s = Math.min(beside, largest(Math.max(a, d, sy), unit))
    const [w, deep, high] = [a, d, sy].map(v => Math.max(3, Math.round(v * s))) as [number, number, number]
    const base = TOP + 0.5 + Math.max(deep, high), second = Math.max(w + side + 14, 96) + 0.5
    return {
      width, height: Math.ceil(base + 20), title, items: [
        ...viewOf({ x: 0.5, y: base - deep, w, h: deep, across: wide, down: far, words: 'from above' }, above(0.5, base - deep, w, deep, s)),
        ...viewOf({ x: second, y: base - high, w, h: high, across: wide, down: tall, words: facing }, front(second, base - high, w, high, s)),
      ],
    }
  }
  // Its depth gets its share of the height there is, so that something tall stays on the page
  const share = Math.min(76, 110 * d / (d + sy))
  const run = runOf(a, d, unit, width - side, share, Math.min(12, share))
  const s = run.scale, [deep, high] = [d, sy].map(v => Math.max(2, Math.round(v * s))) as [number, number]
  const x0 = 0.5, x1 = x0 + run.px, y0 = TOP + 0.5, y1 = y0 + deep + 12
  const items = [...across(x0, x1, 6.5, wide, y0 - 3)]
  for (const [x, w, left] of piecesOf(run, x0, a)) items.push(...above(x, y0, w, deep, s, left), ...front(x, y1, w, high, s, left))
  if (run.broken) items.push(breakAt(x0 + run.px / 2, y0, y1 + high))
  items.push(...down(x1 + 9, y0, y0 + deep, far, x1 + 3), ...down(x1 + 9, y1, y1 + high, tall, x1 + 3))
  for (const x of [x0, x1]) items.push(line(x, y0 + deep + 3, x, y1 - 3, 'extension'))
  // In words from where it is seen, where there is room for them
  if (high > 9 && x1 + side + 80 < width) {
    const x = x1 + side + 8
    items.push(text(x, y0 + deep / 2 + 4, 'from above', 'start', 'word'), text(x, y1 + high / 2 + 4, facing, 'start', 'word'))
  }
  return { width, height: Math.ceil(y1 + Math.max(high, 6) + 5), items, title }
}

/** A pillar from above and from the side. */
export function cylinderDrawing(diameter: number, height: number, width: number, unit: LengthUnit): Drawing {
  const [thick, tall] = [diameter, height].map(writerFor(unit)) as [string, string]
  const side = sideFor(tall)
  const s = Math.min(largest(Math.max(diameter, height), unit), (width - 2 * side - 6) / (2 * diameter), 76 / Math.max(diameter, height))
  const [w, h] = [diameter, height].map(v => Math.max(4, Math.round(v * s))) as [number, number]
  const base = TOP + 0.5 + Math.max(w, h), second = Math.max(w + 44, 96) + 0.5
  const [cx, cy, r] = [0.5 + w / 2, base - w / 2, w / 2]
  const items: Item[] = [
    ...across(0.5, 0.5 + w, base - w - 12, thick, base - w - 3), { kind: 'circle', x: cx, y: cy, r, look: 'body' }, ...cross(cx, cy),
    text(0, base + 16, 'from above', 'start', 'word'),
    ...surface({ x: second, y: base - h, width: w, height: h, scale: s, left: 0, face: [Math.PI * diameter, height] }),
    ...down(second + w + 9, base - h, base, tall, second + w + 3.5), text(second - 0.5, base + 16, 'from the side', 'start', 'word'),
  ]
  return { width, height: Math.ceil(base + 20), items, title: `The cylinder: ${thick} across, ${tall} high` }
}
const cross = (x: number, y: number): Item[] => [line(x - 3, y, x + 3, y, 'middle'), line(x, y - 3, x, y + 3, 'middle')]

export function ballDrawing(diameter: number, width: number, unit: LengthUnit): Drawing {
  const w = Math.max(6, Math.round(diameter * Math.min(largest(diameter, unit), 72 / diameter)))
  const y = TOP + 0.5, scale = w / diameter, thick = writerFor(unit)(diameter)
  const items: Item[] = [
    ...across(0.5, 0.5 + w, 6.5, thick, y + w / 2 - 4),
    { kind: 'face', x: 0.5, y, width: w, height: w, scale, left: 0, face: [diameter, diameter], round: true },
    { kind: 'circle', x: 0.5 + w / 2, y: y + w / 2, r: w / 2, look: 'outline' },
  ]
  return { width, height: Math.ceil(TOP + w + 5), items, title: `The ball: ${thick} across` }
}

/** A panel as it is seen, with its picture. */
export function panelDrawing([w, h]: readonly [number, number], width: number, unit: LengthUnit): Drawing {
  const [wide, tall] = [w, h].map(writerFor(unit)) as [string, string]
  const run = runOf(w, h, unit, width - sideFor(tall), 96, 10)
  const high = Math.max(4, Math.round(h * run.scale)), x1 = 0.5 + run.px, y0 = TOP + 0.5
  const items: Item[] = [...across(0.5, x1, 6.5, wide, y0 - 3)]
  for (const [x, width, left] of piecesOf(run, 0.5, w)) items.push(...surface({ x, y: y0, width, height: high, scale: run.scale, left, face: [w, h] }))
  if (run.broken) items.push(breakAt(0.5 + run.px / 2, y0, y0 + high))
  items.push(...down(x1 + 9, y0, y0 + high, tall, x1 + 3))
  return { width, height: Math.ceil(y0 + high + 5), items, title: `The panel from its front: ${wide} wide, ${tall} high` }
}

/**
 * Several things from above, where they stand to one another; what is long along z lies, its near
 * end at the left, as in the drawing of a wall.
 */
export function planOf(list: readonly Footprint[], width: number, unit: LengthUnit): Drawing | null {
  const bounds = boundsOfAll(list)
  if (!bounds) return null
  const figure = (cm: number) => writerFor(unit)(fromCm(tidy(cm), unit))
  const [w, h] = [bounds.x1 - bounds.x0, bounds.z1 - bounds.z0]
  const lies = h > 1.5 * w
  const [a, d] = lies ? [h, w] : [w, h]
  if (a < 1e-6) return null
  const scale = Math.min(8, (width - sideFor(figure(d))) / a, 120 / Math.max(d, 1e-6))
  const [px, deep] = [Math.max(2, Math.round(a * scale)), Math.max(1, Math.round(d * scale))]
  const [sx, sy] = [px / a, d > 1e-6 ? deep / d : 1]
  const at = ([x, z]: Vec2): Vec2 => {
    const [along, deepIn] = lies ? [bounds.z1 - z, x - bounds.x0] : [x - bounds.x0, z - bounds.z0]
    return [0.5 + along * sx, TOP + 0.5 + deepIn * sy]
  }
  const items: Item[] = [...across(0.5, 0.5 + px, 6.5, figure(a), TOP - 3)]
  for (const look of ['floor', 'zone', 'body', 'panel'] as const) {
    const d = pathOf(list, at, look)
    if (d) items.push({ kind: 'path', d, look })
  }
  for (const { points: [p] } of list.filter(f => f.kind === 'point')) items.push({ kind: 'circle', x: at(p!)[0], y: at(p!)[1], r: 3, look: 'spot' })
  if (deep > 1) items.push(...down(px + 9.5, TOP + 0.5, TOP + 0.5 + deep, figure(d), px + 4))
  return { width, height: TOP + deep + 8, items, title: `From above: ${figure(w)} by ${figure(h)}` }
}
