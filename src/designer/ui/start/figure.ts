// The plan of the maze form as a figure: the drawing of src/designer/analysis with the lengths its
// form asks for round it, drawn here so that the parts of a track stand in one row under their sum,
// as an architect writes them, and with a scale bar in a line of its own under everything. However
// small the picture is, no figure stands on a line, on a name or on another figure.
//
// planSvg() draws the maze, the names in it and lengths along slanted arms. It is given a frame that
// leaves room for the rows of lengths, so that the place of every point in the picture is known here
// too; the margins it adds itself are those of its layOut().
import type { Vec2 } from '../../../experiment/types.ts'
import { PLAN_LIGHT, planSvg } from '../../analysis/index.ts'
import type { PlanColors, PlanDimension, PlanDrawing } from '../../analysis/index.ts'
import { cornersOf } from '../../analysis/outline.ts'
import { formatNumber, tidy } from '../../../ui/numbers.ts'

/** px */
const TEXT = 11.5
/** Width of a figure in the mono face, per character. */
const CHAR = 0.6 * TEXT
/** From the maze to the first row of lengths, and from row to row; in a low picture the first one moves closer. */
const FIRST = 20
const CLOSE = 14
const ROW = 24
/** What a row needs outside its line, for its figures. */
const FIGURE = 18
const EDGE = 12
const CLOSE_EDGE = 5
const UNIT = ' cm'
/** From a line to a figure beside an upright one. */
const ASIDE = 7
/** Room a figure keeps from what else stands in its row. */
const CLEAR = 8
/** What a side without lengths leaves free. */
const BARE = 14
/** A picture narrower than this names its zones only if there are no more than that. */
const WIDE = 480
const MOST_NAMES = 8
/** The scale bar: the height of its line, and how far from the left edge it begins. */
const BAR = 34
const BAR_LEFT = 24
/** The least gain in scale for which a long maze is laid on its side. */
const TURN_GAIN = 1.25

const SIDES = ['top', 'bottom', 'left', 'right'] as const
type Side = (typeof SIDES)[number]
type BySide<T> = Record<Side, T>
const bySide = <T>(of: (side: Side) => T): BySide<T> =>
  ({ top: of('top'), bottom: of('bottom'), left: of('left'), right: of('right') })

/** One length beside the maze. */
interface Line {
  /** Along the side, from the maze's own edge, ascending. */
  a: number
  b: number
  /** Where the maze ends beside the two measured points, counted outwards from its edge: extension lines begin there. */
  fromA: number
  fromB: number
  text: string
  /** 0 next to the maze. */
  row: number
  /** How far out from the maze's edge its row lies, px. */
  off: number
}

/** What the names that reach out of the maze ask of a side, px. */
interface Outside {
  /** How far out they reach. */
  reach: number
  /** How much farther out the lengths go, so that a name in their way has its place. */
  push: number
}
const NOTHING = bySide((): Outside => ({ reach: 0, push: 0 }))

/** The maze in the middle of what the rows of lengths leave of the picture. */
interface Arrangement {
  /** -Z points to the right. */
  turn: boolean
  /** px per cm */
  scale: number
  /** Where the maze's upper left corner stands, px, and how far it reaches. */
  left: number
  top: number
  right: number
  bottom: number
  /** The height it takes together with its lengths, px. */
  need: number
  /** The rows above and below stand closer to it, or little would be left of a low picture for the maze. */
  isClose: boolean
  /** In px. */
  lines: BySide<Line[]>
}

const px = (value: number) => String(tidy(value, 1))
const isLevel = (side: Side) => side === 'top' || side === 'bottom'
/** Which way outwards is on the page. */
const signOf = (side: Side) => side === 'top' || side === 'left' ? -1 : 1
const widthOf = (text: string) => text.length * CHAR
/** Whether a figure is not longer than its line. */
const hasRoom = ({ a, b, text }: Line, scale = 1) => (b - a) * scale >= widthOf(text) + 4
/** Lengths at right angles to the page are drawn here; the others are left to planSvg(). */
const isStraight = ({ out: [x, z] }: PlanDimension) => Math.abs(x) > 0.999 || Math.abs(z) > 0.999

/** Puts lines that do not overlap into one row, short ones next to the maze. */
function intoRows(lines: Line[]): void {
  const rows: Line[][] = []
  for (const line of [...lines].sort((p, q) => (p.b - p.a) - (q.b - q.a) || p.a - q.a)) {
    let row = rows.findIndex(taken => taken.every(other => line.a >= other.b - 1e-6 || line.b <= other.a + 1e-6))
    if (row < 0) row = rows.push([]) - 1
    rows[row]!.push(line)
    line.row = row
  }
}

/** The lengths by the side they stand on, in cm from the maze's upper left corner on the page. */
function besideMaze({ bounds, shapes, dimensions }: PlanDrawing, turn: boolean): BySide<Line[]> {
  const { x0, x1, z0, z1 } = bounds
  const [w, h] = turn ? [z1 - z0, x1 - x0] : [x1 - x0, z1 - z0]
  const page = ([x, z]: Vec2): Vec2 => turn ? [z1 - z, x - x0] : [x - x0, z - z0]
  const outlines = shapes.filter(({ role }) => role !== 'above').map(({ outline }) => cornersOf(outline).map(page))
  const lines = bySide((): Line[] => [])
  for (const { from, to, out: [x, z], length } of dimensions.filter(isStraight)) {
    const [ox, oy] = turn ? [-z, x] : [x, z], [p, q] = [page(from), page(to)]
    const side: Side = Math.abs(ox) > Math.abs(oy) ? (ox > 0 ? 'right' : 'left') : oy > 0 ? 'bottom' : 'top'
    /** Which part of a point lies along the side; the other one goes outwards. */
    const along = isLevel(side) ? 0 : 1
    const outwards = ([px, py]: Vec2) => ({ top: -py, left: -px, bottom: py - h, right: px - w })[side]
    /** How far out the maze reaches where an extension line leaves it. */
    const reach = (point: Vec2) => {
      let most = outwards(point)
      for (const corners of outlines) {
        corners.forEach((c, i) => {
          const d = corners[(i + 1) % corners.length]!, [s, t] = [c[along], d[along]], at = point[along]
          if (Math.min(s, t) > at + 1e-6 || Math.max(s, t) < at - 1e-6) return
          const share = Math.abs(t - s) < 1e-9 ? 0 : (at - s) / (t - s)
          most = Math.max(most, outwards([c[0] + share * (d[0] - c[0]), c[1] + share * (d[1] - c[1])]))
        })
      }
      return most
    }
    const [first, last] = p[along] <= q[along] ? [p, q] : [q, p]
    const text = `${formatNumber(length, 2)}${UNIT}`
    lines[side].push({ a: first[along], b: last[along], fromA: reach(first), fromB: reach(last), text, row: 0, off: 0 })
  }
  for (const side of SIDES) intoRows(lines[side])
  return lines
}

const firstRow = (side: Side, isClose: boolean) => isClose && isLevel(side) ? CLOSE : FIRST

/**
 * How far out each row of a side lies, and what all of them need, px. A figure that is longer than its
 * upright line lies beside it and needs its whole width.
 */
function layRows(side: Side, lines: readonly Line[], scale: number, isClose: boolean): { offs: number[], depth: number } {
  const offs: number[] = []
  let next = firstRow(side, isClose), depth = 0
  for (let row = 0; lines.some(line => line.row === row); row++) {
    const lying = isLevel(side) ? [] : lines.filter(line => line.row === row && !hasRoom(line, scale))
    const needs = Math.max(FIGURE, ...lying.map(({ text }) => ASIDE + widthOf(text)))
    offs.push(next)
    depth = next + needs
    next += lying.length ? needs + CLEAR : ROW
  }
  return { offs, depth }
}

function arrange(
  drawing: PlanDrawing, width: number, height: number, turn: boolean, names: BySide<Outside> = NOTHING, isClose = false,
): Arrangement {
  const { x0, x1, z0, z1 } = drawing.bounds, [w, h] = turn ? [z1 - z0, x1 - x0] : [x1 - x0, z1 - z0]
  const beside = besideMaze(drawing, turn)
  const margin = (side: Side, scale: number) => {
    const { reach, push } = names[side]
    return (isClose && isLevel(side) ? CLOSE_EDGE : EDGE)
      + Math.max(reach, beside[side].length ? layRows(side, beside[side], scale, isClose).depth + push : BARE)
  }
  let scale = Infinity, left = 0, top = 0, need = 0
  // Which figures have room depends on the scale, and the scale on the room they need
  for (let round = 0; round < 2; round++) {
    const [l, r, t, b] = [margin('left', scale), margin('right', scale), margin('top', scale), margin('bottom', scale)]
    scale = Math.max(1e-3, Math.min((width - l - r) / w, (height - t - b) / h))
    need = t + scale * h + b
    left = l + (width - l - r - scale * w) / 2
    top = t + (height - need) / 2
  }
  // The height decides how large the maze is, and the lengths take more than half of it
  if (!isClose && need > height - 1 && scale * h < height / 2) return arrange(drawing, width, height, turn, names, true)
  const lines = bySide((side) => {
    const { offs } = layRows(side, beside[side], scale, isClose)
    return beside[side].map(({ a, b, fromA, fromB, ...line }): Line => ({
      ...line, a: a * scale, b: b * scale, fromA: fromA * scale, fromB: fromB * scale, off: offs[line.row]! + names[side].push,
    }))
  })
  return { turn, scale, left, top, right: left + scale * w, bottom: top + scale * h, need, isClose, lines }
}

/** Upright, or on its side where a long maze comes out larger so. */
function placed(drawing: PlanDrawing, width: number, height: number): Arrangement {
  const { x0, x1, z0, z1 } = drawing.bounds, share = (x1 - x0) / (z1 - z0), upright = arrange(drawing, width, height, false)
  if (Math.max(share, 1 / share) < 2) return upright
  const lying = arrange(drawing, width, height, true)
  return lying.scale >= TURN_GAIN * upright.scale ? lying : upright
}

/** The size of the picture, px, and its colours; they may be CSS variables. */
interface Sheet {
  width: number
  height: number
  colors: Readonly<PlanColors>
}

/** A text interrupts the lines behind it; the page it stands on says its colour in --paper. */
const HALO = 'stroke="var(--paper, var(--plate))" stroke-width="5" stroke-linejoin="round" paint-order="stroke"'

/** The maze itself with its names, drawn by planSvg() so that it comes out at the scale and place arranged. */
function drawMaze(drawing: PlanDrawing, place: Arrangement, { width, height, colors }: Sheet): string {
  const { bounds } = drawing, { turn, scale, left, top } = place, slanted = drawing.dimensions.filter(d => !isStraight(d))
  const text = Math.max(10.5, Math.min(17, 8.5 + Math.min(width, height) / 145))
  const margins = { left: 2.2 * text, right: 2.2 * text, top: 2.2 * text, bottom: 2.2 * text }
  for (const { out: [x, z] } of slanted) {
    const [dx, dy] = turn ? [-z, x] : [x, z]
    if (Math.abs(dx) > 0.4) margins[dx > 0 ? 'right' : 'left'] += 2.1 * text
    if (Math.abs(dy) > 0.4) margins[dy > 0 ? 'bottom' : 'top'] += 2.1 * text
  }
  const across = (width - margins.left - margins.right) / scale, down = (height - margins.top - margins.bottom) / scale
  const toLeft = (left - margins.left) / scale, toTop = (top - margins.top) / scale
  const { x0, z0, z1 } = bounds
  const frame = turn
    ? { z1: z1 + toLeft, z0: z1 + toLeft - across, x0: x0 - toTop, x1: x0 - toTop + down }
    : { x0: x0 - toLeft, x1: x0 - toLeft + across, z0: z0 - toTop, z1: z0 - toTop + down }
  const framed = { ...drawing, bounds: frame, dimensions: slanted }
  const labels = width >= WIDE || drawing.zones.length <= MOST_NAMES
  const svg = planSvg(framed, { style: 'preview', width, height, colors, turn, labels, scaleBar: false })
  return svg.slice(svg.indexOf('>') + 1, -'</svg>'.length)
    // A name that stands outside the maze interrupts the lines behind it
    .replace(/<text x="([\d.-]+)" y="([\d.-]+)"/g, (tag, x, y) =>
      Number(x) < left || Number(x) > place.right || Number(y) < top || Number(y) > place.bottom
        ? `${tag} ${HALO}` : tag)
    // Lengths along slanted arms in the letters of the others
    .replace(/<text ([^>]*)font-size="[\d.]+"([^>]*>[\d.]+ (?:cm|mm|m)<)/g,
      `<text $1font-size="${TEXT}" font-family="var(--mono)" font-weight="400"$2`)
}

/** Where a name was written: its middle, and half its width and height, px. */
interface Name { x: number, y: number, half: number, tall: number }

function namesIn(maze: string): Name[] {
  const texts = maze.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*? font-size="([\d.]+)"([^>]*)>([^<]*)</g)
  return [...texts].map(([, x, y, size, rest, name]) => {
    const long = 0.3 * Number(size) * name!.length, high = 0.7 * Number(size), upright = rest!.includes('rotate')
    return { x: Number(x), y: Number(y), half: upright ? high : long, tall: upright ? long : high }
  })
}

/** What the names ask of every side: they are nowhere else than where planSvg() has put them. */
function outside(names: readonly Name[], place: Arrangement): BySide<Outside> {
  return bySide((side) => {
    const lines = place.lines[side], level = isLevel(side), sign = signOf(side), start = level ? place.left : place.top
    let most = 0, push = 0
    for (const { x, y, half, tall } of names) {
      const [along, off, long, deep] = level ? [x, y, half, tall] : [y, x, tall, half], reach = sign * (off - place[side]) + deep
      const isInWay = lines.some(({ a, b, row }) => row === 0 && along + long > start + a && along - long < start + b)
      most = Math.max(most, reach)
      if (isInWay && reach > 0) push = Math.max(push, reach + 9 - firstRow(side, place.isClose))
    }
    return { reach: most, push }
  })
}

/** The maze at the largest scale that leaves room for its lengths and its names. */
function laidOut(drawing: PlanDrawing, sheet: Sheet): { place: Arrangement, maze: string, names: Name[] } {
  const { width, height } = sheet
  let place = placed(drawing, width, height), given = NOTHING
  for (let round = 0; ; round++) {
    const maze = drawMaze(drawing, place, sheet), names = namesIn(maze), now = outside(names, place), had = given
    const isMet = SIDES.every(side => now[side].push <= had[side].push + 0.5 && now[side].reach <= Math.max(BARE, had[side].reach))
    if (isMet || round === 3) return { place, maze, names }
    // At another scale a name may stand elsewhere: what was asked for once is kept
    given = bySide(side => ({ reach: Math.max(now[side].reach, had[side].reach), push: Math.max(now[side].push, had[side].push) }))
    place = arrange(drawing, width, height, place.turn, given)
  }
}

/** A side as SVG elements: its lines, and the figures that go over all lines. */
function drawLines(side: Side, place: Arrangement, names: readonly Name[], { width, colors }: Sheet): { lines: string[], figures: string[] } {
  const all = place.lines[side], level = isLevel(side), sign = signOf(side)
  const edge = place[side], start = level ? place.left : place.top, lines: string[] = [], figures: string[] = []
  /** A line between two places given along the side and across it. */
  const draw = (a: number, u: number, b: number, v: number, wide: number, color = colors.line) => {
    const [x1, y1, x2, y2] = level ? [a, u, b, v] : [u, a, v, b]
    lines.push(`<line x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}" stroke="${color}" stroke-width="${wide}"/>`)
  }
  for (const line of all) {
    const off = edge + sign * line.off, a = start + line.a, b = start + line.b, past = off + sign * 5
    draw(a, edge + sign * (line.fromA + 4), a, past, 0.5)
    draw(b, edge + sign * (line.fromB + 4), b, past, 0.5)
    draw(a, off, b, off, 0.75)
    for (const at of [a, b]) {
      const [x, y] = level ? [at, off] : [off, at]
      const tick = `M${px(x - 3.5)} ${px(y + 3.5)}L${px(x + 3.5)} ${px(y - 3.5)}`
      lines.push(`<path d="${tick}" stroke="${colors.text}" stroke-width="1.1"/>`)
    }
  }
  for (const row of new Set(all.map(line => line.row))) {
    const inRow = all.filter(line => line.row === row), off = edge + sign * inRow[0]!.off
    if (level) {
      const inWay = names.filter(({ y, tall }) => Math.abs(y - off) < tall + 7).map(({ x, half }): Span => [x - half, x + half])
      figures.push(...levelFigures(inRow, start, off, sign, width, inWay))
    } else figures.push(...uprightFigures(inRow, start, off, sign))
  }
  return { lines, figures }
}

const write = (x: number, y: number, anchor: 'start' | 'middle' | 'end', text: string, more = HALO) =>
  `<text x="${px(x)}" y="${px(y)}" text-anchor="${anchor}"${more && ` ${more}`}>${text}</text>`

type Span = [from: number, to: number]

/**
 * The figures of a level row. One stands over its line, as it is read; one that is longer than its line
 * stands beside it, where neither another line nor another figure nor a name is (`inWay`). A row of
 * short parts side by side has no such place: there the unit is left to their sum and the scale bar.
 */
function levelFigures(
  row: readonly Line[], start: number, off: number, sign: number, width: number, inWay: readonly Span[],
): string[] {
  const taken: Span[] = [...inWay], over = sign < 0 ? off - 6 : off + 14
  const put = ({ text }: Line, at: number, y: number) => {
    taken.push([at - widthOf(text) / 2, at + widthOf(text) / 2])
    return write(at, y, 'middle', text)
  }
  const middle = ({ a, b }: Line) => start + (a + b) / 2
  const figures = row.filter(line => hasRoom(line)).map(line => put(line, middle(line), over))
  for (const line of row.filter(line => !hasRoom(line)).sort((p, q) => p.a - q.a)) {
    const half = widthOf(line.text) / 2
    const others = row.filter(other => other !== line).map(({ a, b }): Span => [start + a, start + b])
    const isClear = (at: number, of: readonly Span[], by: number) =>
      at - half > 4 && at + half < width - 4 && of.every(([a, b]) => at + half + by <= a || at - half - by >= b)
    const beside = [start + line.b + 9 + half, start + line.a - 9 - half].find(at => isClear(at, [...taken, ...others], CLEAR))
    if (beside === undefined && !isClear(middle(line), taken, 4) && row.some(({ text }) => text.endsWith(UNIT))) {
      return levelFigures(row.map(({ text, ...rest }) => ({ ...rest, text: text.replace(UNIT, '') })), start, off, sign, width, inWay)
    }
    figures.push(beside === undefined ? put(line, middle(line), over) : put(line, beside, off + 4))
  }
  return figures
}

/** The figures of an upright row: along the line, or lying beside one that is too short, one under the other. */
function uprightFigures(row: readonly Line[], start: number, off: number, sign: number): string[] {
  const x = off + sign * ASIDE, along = sign < 0 ? x : x + 8, lying: number[] = []
  return [...row].sort((p, q) => p.a - q.a).map((line) => {
    const middle = start + (line.a + line.b) / 2
    if (hasRoom(line)) return write(along, middle, 'middle', line.text, `${HALO} transform="rotate(-90 ${px(along)} ${px(middle)})"`)
    lying.push(Math.max(middle, (lying.at(-1) ?? -Infinity) + 14))
    return write(x, lying.at(-1)! + 4, sign < 0 ? 'end' : 'start', line.text)
  })
}

function drawBar(scale: number, { width, height, colors }: Sheet): string {
  const cm = [500, 200, 100, 50, 20, 10, 5, 2, 1].find(length => length * scale <= width / 5) ?? 1
  const long = cm * scale, y = height - 13, end = BAR_LEFT + long
  const ticks = [1, 2, 3, 4].map(i => `M${px(BAR_LEFT + i * long / 5)} ${px(y - 3)}V${px(y)}`).join('')
  return `<path d="M${BAR_LEFT} ${px(y - 6)}V${px(y)}H${px(end)}V${px(y - 6)}${ticks}" fill="none" stroke="${colors.text}"/>`
    + write(end + 8, y, 'start', `${cm} cm`, '')
}

interface FigureOptions {
  /** With a scale bar under it. */
  bar?: boolean
}

/** The height a plan needs to fill a width, px, at most `most`: a track is flat, a square field is not. */
export function figureHeight(drawing: PlanDrawing, width: number, most: number, { bar = true }: FigureOptions = {}): number {
  const under = bar ? BAR : 0, { place } = laidOut(drawing, { width, height: most - under, colors: PLAN_LIGHT })
  return Math.min(most, Math.ceil(place.need) + under)
}

/** A plan with its lengths as SVG text of `width` x `height` px; colours may be CSS variables. */
export function planFigure(
  drawing: PlanDrawing, width: number, height: number, colors: Readonly<PlanColors>, { bar = true }: FigureOptions = {},
): string {
  const sheet = { width, height: height - (bar ? BAR : 0), colors }, { place, maze, names } = laidOut(drawing, sheet)
  const sides = SIDES.map(side => drawLines(side, place, names, sheet))
  const lengths = [...sides.flatMap(({ lines }) => lines), ...sides.flatMap(({ figures }) => figures)].join('')
  const below = bar ? drawBar(place.scale, { width, height, colors }) : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" `
    + `role="img" font-family="var(--sans)" font-weight="500"><g font-family="var(--mono)" font-weight="400" `
    + `font-size="${TEXT}" fill="${colors.text}">${lengths}${below}</g>${maze}</svg>`
}
