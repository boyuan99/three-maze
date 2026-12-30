// Draws a plan (./plan.ts) as an SVG that stands on its own: filled ink walls on paper, floors a shade
// darker, zones as pale fields with a fine line, the start as a small arrow, and, where there is
// room, dimension lines with oblique ticks as an architect draws them, names and a scale bar.
//
//   thumbnail  the start screen and the list of recent files: no text, readable from about 30 px up
//   preview    the maze generators: dimensions, names, a scale bar
//   figure     a methods section: black on white, hatched zones, no colour needed to read it
//
// Everything is laid out in pixels of the picture, so that lines and letters keep their size however
// large the maze is; in a small picture all of them are finer. A text is placed only where it covers
// no wall, no line and no other text; if there is no such place it is left out, and the figure loses a
// word rather than a wall. Colours are passed through as they are given, so they may be CSS variables.
// No DOM and no fonts to load: the widths of words come from the table below.
import type { Vec2, Vec3 } from '../../compiler/ir.ts'
import { fromCm } from '../../compiler/units.ts'
import type { Color, LengthUnit } from '../../experiment/types.ts'
import {
  areaOf, boundsMeet, boundsOfPoints, clipLine, clipPolygon, cornersOf, distanceTo, segmentDistance, thicknessOf,
} from './outline.ts'
import type { Bounds, Outline, Polygon } from './outline.ts'
import type { PlanDrawing, PlanShape, PlanSpawn, PlanZone } from './plan.ts'

export type PlanStyleName = 'thumbnail' | 'preview' | 'figure'

/** CSS colours; 'none' leaves a thing out. */
export interface PlanColors {
  paper: string
  floor: string
  /** The edge of a floor: seen where no wall stands on it. */
  floorLine: string
  /** A low block, and its line. */
  block: string
  blockLine: string
  wall: string
  zone: string
  zoneLine: string
  spawn: string
  /** Cues: panels and shapes without a collider. */
  cue: string
  cueLine: string
  /** Dimension lines, and what hangs above the cut. */
  line: string
  text: string
}

export const PLAN_LIGHT: Readonly<PlanColors> = {
  paper: '#F7F6F3', floor: '#EFEDE8', floorLine: '#A29E94', block: '#DEDBD3', blockLine: '#8F8C84',
  wall: '#2F3437', zone: '#EDF3EC', zoneLine: '#346538', spawn: '#956400',
  cue: '#E1F3FE', cueLine: '#1F6C9F', line: '#8F8C84', text: '#55544F',
}
export const PLAN_DARK: Readonly<PlanColors> = {
  paper: '#1A1917', floor: '#272622', floorLine: '#6B685F', block: '#3A3833', blockLine: '#7C7970',
  wall: '#D9D6CE', zone: '#24332A', zoneLine: '#8DBB90', spawn: '#D9A441',
  cue: '#1C303D', cueLine: '#7DB8DE', line: '#7C7970', text: '#B4B1A8',
}
export const PLAN_PRINT: Readonly<PlanColors> = {
  paper: '#FFFFFF', floor: '#FFFFFF', floorLine: '#555555', block: '#E3E3E3', blockLine: '#555555',
  wall: '#111111', zone: 'none', zoneLine: '#555555', spawn: '#111111',
  cue: '#FFFFFF', cueLine: '#111111', line: '#555555', text: '#111111',
}

export interface PlanStyle {
  /** Default 'preview'. */
  style?: PlanStyleName
  /** Size of the picture, px; default 320 x 200 for a thumbnail, 720 x 540 otherwise. */
  width?: number
  height?: number
  /** Replaces single colours of the style's own (PLAN_LIGHT, or PLAN_PRINT for a figure). */
  colors?: Partial<PlanColors>
  /**
   * Whether the plan is turned by a quarter, so that -Z points to the right; default: a long track is,
   * if it can then be drawn at least a quarter larger.
   */
  turn?: boolean
  /** Leave these out, or draw them where the style would not. */
  labels?: boolean
  scaleBar?: boolean
}

/** The least gain in scale for which a plan is turned, and how many times as long as wide it must be. */
const TURN_GAIN = 1.25
const TURN_LENGTH = 2
const FONT = "Geist, ui-sans-serif, system-ui, 'Segoe UI', Helvetica, Arial, sans-serif"

/** Sizes in px, in proportion to the picture. */
interface Sizes {
  margin: number
  /** The least thickness of a wall, and of fine lines. */
  wall: number
  line: number
  panel: number
  arrow: number
  text: number
  /** From one row of dimension lines to the next; 0 in a picture that has none. */
  row: number
}

const clamp = (least: number, value: number, most: number) => Math.max(least, Math.min(value, most))

function sizesOf(style: PlanStyleName, width: number, height: number): Sizes {
  const side = Math.min(width, height)
  if (style === 'thumbnail') {
    return {
      margin: 0.07 * side, wall: clamp(0.8, side / 130, 1.5), line: clamp(0.5, side / 240, 0.9),
      panel: clamp(1, side / 100, 2), arrow: 0.055 * side, text: clamp(8, side / 18, 11), row: 0,
    }
  }
  const text = clamp(10.5, 8.5 + side / 145, 17)
  return {
    margin: 2.2 * text, wall: 0.16 * text, line: text / 13, panel: text / 4.5, arrow: 1.3 * text, text,
    row: 2.1 * text,
  }
}

/** Advance widths of Geist Medium for the characters from space to ~, thousandths of the size. */
const ADVANCE = [
  243, 228, 361, 515, 643, 810, 649, 186, 290, 290, 427, 562, 213, 418, 213, 494, 673, 406, 630, 625, 629, 641,
  604, 531, 624, 606, 302, 302, 546, 544, 546, 570, 925, 689, 688, 713, 701, 609, 595, 713, 716, 280, 607, 656,
  583, 890, 745, 751, 657, 745, 680, 654, 568, 694, 688, 968, 633, 594, 561, 361, 470, 361, 438, 558, 258, 565,
  608, 563, 608, 576, 412, 607, 591, 256, 284, 609, 282, 885, 591, 588, 608, 608, 394, 537, 410, 586, 560, 829,
  607, 553, 552, 395, 274, 395, 523,
]
/** Width of a text, px; a character the table lacks counts as a wide one. */
const widthOf = (text: string, size: number): number =>
  ([...text].reduce((sum, ch) => sum + (ADVANCE[ch.charCodeAt(0) - 32] ?? 900), 0) * size) / 1000

/** A length as a dimension states it: to a millimetre from 10 cm up, finer below. */
function lengthText(cm: number, unit: LengthUnit): string {
  return `${fromCm(Number(cm.toFixed(cm >= 10 ? 1 : cm >= 1 ? 2 : 3)), unit)} ${unit}`
}

const px = (value: number): string => String(Number(value.toFixed(2)) + 0)
const pair = ([x, y]: Vec2): string => `${px(x)} ${px(y)}`
const pathOf = (points: readonly Vec2[]): string => `M${points.map(pair).join('L')}Z`

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
/** A text as XML holds it; a control character, which a title may have and XML may not, is left out. */
const escape = (text: string): string =>
  text.replace(/[&<>"\p{Cc}]/gu, ch => ENTITIES[ch] ?? (/\s/.test(ch) ? ' ' : ''))

/** A polygon in the picture as one of the plan's outlines, which all go round one way. */
const polygonOf = (points: readonly Vec2[]): Polygon =>
  ({ kind: 'polygon', points: areaOf(points) < 0 ? [...points].reverse() : [...points] })

/** From the floor plan, cm, to the picture, px. */
interface Page {
  width: number
  height: number
  scale: number
  at: (p: readonly [number, number]) => Vec2
  /** A direction in the plan as a direction in the picture. */
  way: (d: readonly [number, number]) => Vec2
}

/** An outline as path data in the picture. */
function outlinePath(page: Page, outline: Outline): string {
  if (outline.kind !== 'disc') return pathOf(cornersOf(outline).map(page.at))
  const [x, y] = page.at([outline.x, outline.z]), r = px(outline.r * page.scale)
  const left = px(x - outline.r * page.scale), wide = 2 * outline.r * page.scale
  // The same way round as the polygons: by the non-zero rule, overlapping walls then add up
  return `M${left} ${px(y)}a${r} ${r} 0 1 1 ${px(wide)} 0a${r} ${r} 0 1 1 ${px(-wide)} 0Z`
}

type Attributes = Record<string, string | number>

/** Collects the elements of the picture. */
interface Pen {
  draw(tag: string, attributes: Attributes, content?: string): void
  line(from: Vec2, to: Vec2, stroke: string, width: number, more?: Attributes): void
  /** Writes a text round its middle; `halo` clears what lies under the letters. */
  write(text: Text, fill: string, halo?: string): void
  toString(): string
}

function createPen(): Pen {
  const parts: string[] = []
  const pen: Pen = {
    draw(tag, attributes, content) {
      const list = Object.entries(attributes)
        .map(([key, value]) => ` ${key}="${typeof value === 'number' ? px(value) : value}"`).join('')
      parts.push(content === undefined ? `<${tag}${list}/>` : `<${tag}${list}>${content}</${tag}>`)
    },
    line(from, to, stroke, width, more = {}) {
      pen.draw('line', { x1: from[0], y1: from[1], x2: to[0], y2: to[1], stroke, 'stroke-width': width, ...more })
    },
    write({ text, x, y, size, upright }, fill, halo) {
      const round = { 'stroke-width': 0.4 * size, 'stroke-linejoin': 'round', 'paint-order': 'stroke' }
      pen.draw('text', {
        // Capitals are 0.71 of the size high
        x, y: y + 0.355 * size, 'font-size': size, 'text-anchor': 'middle', fill,
        ...upright ? { transform: `rotate(-90 ${pair([x, y])})` } : {}, ...halo ? { stroke: halo, ...round } : {},
      }, escape(text))
    },
    toString: () => parts.join(''),
  }
  return pen
}

/** What every part of the picture is drawn with, and on. */
interface Sheet {
  page: Page
  colors: PlanColors
  sizes: Sizes
  style: PlanStyleName
  pen: Pen
  board: Board
}

/** The plan as the text of an SVG document. */
export function planSvg(drawing: PlanDrawing, options: PlanStyle = {}): string {
  // The scale bar goes into a corner the maze leaves free; if there is none, under everything
  return compose(drawing, options, false) ?? compose(drawing, options, true)!
}

/**
 * The picture, or null if the scale bar is wanted and has no room; `below` keeps a row for it at the
 * bottom.
 */
function compose(drawing: PlanDrawing, options: PlanStyle, below: boolean): string | null {
  const style = options.style ?? 'preview', small = style === 'thumbnail'
  const { width = small ? 320 : 720, height = small ? 200 : 540, labels = !small, scaleBar = !small } = options
  const colors: PlanColors = { ...style === 'figure' ? PLAN_PRINT : PLAN_LIGHT, ...options.colors }
  const sizes = sizesOf(style, width, height)
  const page = layOut(drawing, options.turn, width, height, sizes, scaleBar && below)
  const pen = createPen(), sheet = { page, colors, sizes, style, pen, board: createBoard(page, drawing.shapes) }

  if (colors.paper !== 'none') pen.draw('rect', { width, height, fill: colors.paper })
  drawMaze(drawing, sheet)
  const arrow = arrowSize(drawing, page, sizes.arrow)
  if (arrow >= 4.5) for (const spawn of drawing.spawns) drawArrow(spawn, arrow, sheet)
  if (!small) drawDimensions(drawing, sheet)
  if (scaleBar && !drawScaleBar(drawing.unit, sheet) && !below) return null
  if (labels) {
    for (const zone of drawing.zones) labelZone(zone, sheet)
    for (const spawn of drawing.spawns) labelSpawn(spawn, arrow, sheet)
  }

  const { bounds, unit, title } = drawing
  const size = [bounds.x1 - bounds.x0, bounds.z1 - bounds.z0].map(cm => lengthText(cm, unit)).join(' by ')
  const name = `${escape(title ? `Plan of ${title}` : 'Plan')}, ${size}`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px(width)}" height="${px(height)}" `
    + `viewBox="0 0 ${px(width)} ${px(height)}" role="img" aria-label="${name}" `
    + `font-family="${FONT}" font-weight="500">${pen}</svg>`
}

/** Scale, turn and place of the plan in the picture. */
function layOut(
  { bounds, dimensions }: PlanDrawing, turn: boolean | undefined, width: number, height: number,
  { margin, row, text }: Sizes, barBelow: boolean,
): Page {
  const w = Math.max(bounds.x1 - bounds.x0, 1e-3), h = Math.max(bounds.z1 - bounds.z0, 1e-3)
  const fit = (turned: boolean) => {
    // Rows of dimension lines stand outside the maze, on the sides they face
    const sides = { left: margin, right: margin, top: margin, bottom: margin }
    for (const { out } of dimensions) {
      const [dx, dy] = turned ? [-out[1], out[0]] as const : out
      if (Math.abs(dx) > 0.4) sides[dx > 0 ? 'right' : 'left'] += row
      if (Math.abs(dy) > 0.4) sides[dy > 0 ? 'bottom' : 'top'] += row
    }
    if (barBelow) sides.bottom += 2.6 * text
    const [across, down] = turned ? [h, w] : [w, h]
    const wide = Math.max(1, width - sides.left - sides.right)
    const high = Math.max(1, height - sides.top - sides.bottom)
    const scale = Math.min(wide / across, high / down)
    return { scale, left: sides.left + (wide - scale * across) / 2, top: sides.top + (high - scale * down) / 2 }
  }
  const plain = fit(false), quarter = fit(true)
  const turned = turn ?? (Math.max(w / h, h / w) >= TURN_LENGTH && quarter.scale >= TURN_GAIN * plain.scale)
  const { scale, left, top } = turned ? quarter : plain
  return {
    width, height, scale,
    at: turned
      ? ([x, z]) => [left + scale * (bounds.z1 - z), top + scale * (x - bounds.x0)]
      : ([x, z]) => [left + scale * (x - bounds.x0), top + scale * (z - bounds.z0)],
    way: turned ? ([x, z]) => [-z, x] : ([x, z]) => [x, z],
  }
}

// ---- the maze ----

const isLow = ({ role }: PlanShape): boolean => role === 'floor' || role === 'block'

/**
 * The maze from the ground up, as the plan has it: the floors, the zones on them, then what stands on them. On a hill
 * there are floors over the walls below them, with zones and walls of their own.
 */
function drawMaze(drawing: PlanDrawing, sheet: Sheet): void {
  const { shapes, zones } = drawing, { page, colors, sizes, pen } = sheet
  const at = shapes.findIndex(({ role }) => role === 'wall'), first = at < 0 ? shapes.length : at
  /** Draws the zones that lie on one of some floors, by their places in the list: a zone comes after its floor. */
  const drawZones = (from: number, to: number) => {
    for (const { floor, outline } of zones) {
      const place = shapes.reduce((last, { role, top }, i) => (role === 'floor' && top <= floor + 1e-3 ? i : last), -1)
      if (place >= from && place < to) drawZone(cornersOf(outline).map(page.at), sheet)
    }
  }
  drawFloors(shapes.slice(0, first).filter(isLow), drawing, sheet)
  drawEdges(drawing, sheet)
  drawZones(-1, first)
  const pathOfAll = (list: readonly PlanShape[]) => list.map(shape => outlinePath(page, shape.outline)).join('')
  const cues = shapes.filter(({ role }) => role === 'cue')
  if (cues.length) {
    pen.draw('path', { d: pathOfAll(cues), fill: colors.cue, stroke: colors.cueLine, 'stroke-width': sizes.line })
  }
  const widths = shapes.filter(({ role }) => role === 'wall').map(({ outline }) => thicknessOf(outline))
  // A board thinner than a millimetre is the face of a wall (../generators/bends.ts), and no wall by itself
  const thick = widths.filter(width => width >= 0.1)
  const thinnest = page.scale * Math.min(...thick.length ? thick : widths)
  const rest = shapes.slice(first).filter(({ role }) => role !== 'above')
  for (let i = 0; i < rest.length;) {
    let end = i
    while (end < rest.length && isLow(rest[end]!) === isLow(rest[i]!)) end++
    const run = rest.slice(i, end)
    if (isLow(run[0]!)) {
      drawFloors(run, drawing, sheet)
      drawZones(first + i, first + end)
    } else {
      // All walls are one shape, so that no seam shows where they meet; a line round them keeps thin ones visible
      pen.draw('path', {
        d: pathOfAll(run), fill: colors.wall, stroke: colors.wall, 'stroke-width': Math.max(0.3, sizes.wall - thinnest),
        'stroke-linejoin': 'miter',
      })
    }
    i = end
  }
  drawPanels(drawing, sheet)
  const above = shapes.filter(({ role }) => role === 'above')
  if (above.length && sheet.style !== 'thumbnail') {
    pen.draw('path', {
      d: pathOfAll(above), fill: 'none', stroke: colors.line, 'stroke-width': sizes.line,
      'stroke-dasharray': pair([0.45 * sizes.text, 0.3 * sizes.text]),
    })
  }
}

/**
 * Floors and what else is seen from above, from the lowest up: each height as one shape, so that a
 * floor of three boxes shows no seams. The floor the animal starts on has a line only where it is
 * open; every other height has one all round, so that steps and platforms show their edges.
 */
function drawFloors(low: readonly PlanShape[], { ground }: PlanDrawing, { page, colors, sizes, style, pen }: Sheet): void {
  const dataOf = ({ parts, outline }: PlanShape) =>
    parts ? parts.map(ring => pathOf(ring.map(page.at))).join('') : outlinePath(page, outline)
  for (let i = 0; i < low.length;) {
    const { role, top } = low[i]!
    let end = i
    while (end < low.length && low[end]!.role === role && Math.abs(low[end]!.top - top) < 1e-3) end++
    const group = low.slice(i, end), d = group.map(dataOf).join('')
    const [fill, stroke] = role === 'floor' ? [colors.floor, colors.floorLine] : [colors.block, colors.blockLine]
    // The line first, twice as wide; the fill over it leaves only its outer half, and none inside
    if (Math.abs(top - ground) > 1e-3 || group.some(({ parts }) => !parts)) {
      const wide = 2 * sizes.line + 0.6
      pen.draw('path', { d, fill: 'none', stroke, 'stroke-width': wide, 'stroke-linejoin': 'miter' })
    }
    pen.draw('path', { d, fill, stroke: fill, 'stroke-width': 0.6 })
    for (const shape of group) {
      if (shape.tint) pen.draw('path', { d: dataOf(shape), ...toneOf(shape.tint, style) })
    }
    i = end
  }
}

/** Where a floor ends with nothing beside it. */
function drawEdges({ edges }: PlanDrawing, { page, colors, sizes, pen }: Sheet): void {
  if (!edges.length) return
  const d = edges.map(({ from, to }) => `M${pair(page.at(from))}L${pair(page.at(to))}`).join('')
  pen.draw('path', {
    d, fill: 'none', stroke: colors.floorLine, 'stroke-width': sizes.line, 'stroke-linecap': 'square',
  })
}

function drawZone(points: Vec2[], { colors, sizes, style, pen }: Sheet): void {
  const stroke = colors.zoneLine
  pen.draw('path', {
    d: pathOf(points), fill: colors.zone, stroke, 'stroke-width': sizes.line, 'stroke-linejoin': 'round',
  })
  if (style !== 'figure') return
  pen.draw('path', { d: hatch(points, 0.55 * sizes.text), stroke, 'stroke-width': 0.5 * sizes.line })
}

/** Cue panels, on the side of the wall from which they are seen; in black, a little off it. */
function drawPanels({ panels }: PlanDrawing, { page, colors, sizes, style, pen }: Sheet): void {
  const off = sizes.panel * (style === 'figure' ? 1.2 : 0.5)
  for (const { from, to, facing } of panels) {
    const [dx, dy] = page.way(facing), [ax, ay] = page.at(from), [bx, by] = page.at(to)
    pen.line([ax + off * dx, ay + off * dy], [bx + off * dx, by + off * dy], colors.cueLine, sizes.panel)
  }
}

/** Red, green and blue, 0 to 1. */
const channelsOf = (color: Color) => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255) as Vec3

/** A material's colour laid over the floor: a quiet tone of it; in a figure a grey, darker for a darker one. */
function toneOf(color: Color, style: PlanStyleName): Attributes {
  if (style !== 'figure') return { fill: quiet(color), 'fill-opacity': '0.24' }
  const [r, g, b] = channelsOf(color)
  return { fill: '#000000', 'fill-opacity': px(0.04 + 0.12 * (1 - (0.3 * r + 0.59 * g + 0.11 * b))) }
}

/**
 * A colour's hue at one lightness and little strength, in OKLab (Ottosson 2020,
 * bottosson.github.io/posts/oklab), so that a pure blue and a pure red floor come out equally quiet.
 */
function quiet(color: Color): string {
  const [r, g, b] = channelsOf(color).map(v => v ** 2.2) as Vec3
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b)
  const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b)
  const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b)
  const greenRed = 1.978 * l - 2.4286 * m + 0.4506 * s, blueYellow = 0.026 * l + 0.7828 * m - 0.8087 * s
  const chroma = Math.hypot(greenRed, blueYellow), less = Math.min(chroma, 0.1) / Math.max(chroma, 1e-9)
  // A grey keeps its lightness in part, so that a black floor is told from a white one
  const light = chroma > 0.03 ? 0.6 : 0.3 + 0.45 * (0.2105 * l + 0.7936 * m - 0.0041 * s)
  const p = less * greenRed, q = less * blueYellow
  const x = (light + 0.3963 * p + 0.2158 * q) ** 3
  const y = (light - 0.1056 * p - 0.0639 * q) ** 3
  const z = (light - 0.0895 * p - 1.2915 * q) ** 3
  const red = 4.0767 * x - 3.3077 * y + 0.231 * z
  const green = -1.2685 * x + 2.6098 * y - 0.3413 * z
  const blue = -0.0042 * x - 0.7034 * y + 1.7076 * z
  const hex = (v: number) => Math.round(255 * clamp(0, v, 1) ** (1 / 2.2)).toString(16).padStart(2, '0')
  return `#${hex(red)}${hex(green)}${hex(blue)}`
}

/** Lines at 45 degrees across a convex polygon, `gap` px apart, as path data. */
function hatch(points: readonly Vec2[], gap: number): string {
  const shape = polygonOf(points), s = Math.SQRT1_2, offs = points.map(([x, y]) => (x + y) * s)
  let d = ''
  for (let off = Math.ceil(Math.min(...offs) / gap) * gap; off < Math.max(...offs); off += gap) {
    const cut = clipLine(shape, off * s, off * s, s, -s)
    if (!cut || cut[1] - cut[0] <= 1) continue
    d += `M${pair([(off + cut[0]) * s, (off - cut[0]) * s])}L${pair([(off + cut[1]) * s, (off - cut[1]) * s])}`
  }
  return d
}

/** The size of the spawns' arrows: smaller in a narrow corridor. */
function arrowSize({ spawns: [start], shapes }: PlanDrawing, page: Page, most: number): number {
  if (!start) return most
  const room = shapes.filter(shape => shape.role === 'wall')
    .reduce((least, { outline }) => Math.min(least, distanceTo(outline, ...start.position)), Infinity)
  return Math.min(most, Math.max(0, 1.5 * room * page.scale))
}

/** A slim arrowhead with a notch, its middle on the spot, pointing where the animal looks. */
function drawArrow(
  { id, position, forward }: PlanSpawn, size: number, { page, colors, sizes, pen, board }: Sheet,
): void {
  const [x, y] = page.at(position), [dx, dy] = page.way(forward), stroke = colors.spawn
  const at = (along: number, across: number): Vec2 =>
    [x + size * (along * dx - across * dy), y + size * (along * dy + across * dx)]
  pen.draw('path', {
    d: pathOf([at(0.55, 0), at(-0.45, 0.38), at(-0.24, 0), at(-0.45, -0.38)]),
    fill: id === 'start' ? stroke : 'none', stroke, 'stroke-width': sizes.line, 'stroke-linejoin': 'round',
  })
  board.take(boxAround(x, y, 0.55 * size, 0.55 * size))
}

// ---- texts and where they go ----

interface Text {
  text: string
  x: number
  y: number
  size: number
  /** Reads from the bottom to the top. */
  upright: boolean
  /** The corners of its box, with a little air round it. */
  box: Vec2[]
}

/** Half the width and half the height of a text's box. */
const halfOf = (text: string, size: number): Vec2 => [widthOf(text, size) / 2 + 0.25 * size, 0.62 * size]

const boxAround = (x: number, y: number, w: number, h: number): Vec2[] =>
  [[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h]]

/** The corners of a thin box round a line. */
function boxOfLine([ax, ay]: Vec2, [bx, by]: Vec2, half = 1): Vec2[] {
  const length = Math.hypot(bx - ax, by - ay) || 1
  const dx = half * (bx - ax) / length, dy = half * (by - ay) / length
  return [
    [ax - dx + dy, ay - dy - dx], [bx + dx + dy, by + dy - dx],
    [bx + dx - dy, by + dy + dx], [ax - dx - dy, ay - dy + dx],
  ]
}

function textAt(text: string, x: number, y: number, size: number, upright = false): Text {
  const [w, h] = halfOf(text, size)
  return { text, x, y, size, upright, box: upright ? boxAround(x, y, h, w) : boxAround(x, y, w, h) }
}

/** The picture as far as it is taken: by walls and other solid things, and by what has been written. */
interface Board {
  /** Whether a convex shape, given by its corners, covers nothing yet; `bare`: nor a floor. */
  isFree(points: Vec2[], bare?: boolean): boolean
  /** `faint`: for texts, but a leader line may cross it. */
  take(points: Vec2[], faint?: boolean): void
  /** Whether a line from one point to another crosses nothing written and at most one solid thing. */
  isClear(from: Vec2, to: Vec2): boolean
}

function createBoard(page: Page, shapes: readonly PlanShape[]): Board {
  interface Thing { shape: Polygon, bounds: Bounds, faint: boolean }
  const thing = (points: Vec2[], faint = false): Thing =>
    ({ shape: polygonOf(points), bounds: boundsOfPoints(points), faint })
  const floors = shapes.flatMap(({ role, parts, outline }, place) => role !== 'floor' ? []
    : (parts ?? [cornersOf(outline, 24)]).map(ring => ({ place, ring: ring.map(page.at) })))
  const solid = shapes.flatMap(({ role, outline }, place) => role === 'floor' || role === 'above' ? []
    : [{ place, ...thing(cornersOf(outline, 24).map(page.at)) }])
  const written: Thing[] = []
  const crosses = (shape: Outline, from: Vec2, to: Vec2) => segmentDistance(shape, ...from, ...to) <= 0
  /** How much of a shape another covers, px²; for a ring round a hole, less than nothing. */
  const shared = (points: Vec2[], shape: Polygon) => areaOf(clipPolygon(points, shape.points))
  /** The same for the floors that are drawn after a place in the list. */
  const floored = (shape: Polygon, after: number) =>
    floors.reduce((area, { place, ring }) => (place > after ? area + shared(ring, shape) : area), 0)
  return {
    isFree(points, bare = false) {
      const { shape, bounds: { x0, x1, z0, z1 }, bounds } = thing(points)
      if (x0 < 2 || z0 < 2 || x1 > page.width - 2 || z1 > page.height - 2) return false
      if (bare && floored(shape, -1) > 0.2) return false
      const isUnder = (other: Thing) => boundsMeet(bounds, other.bounds) && shared(other.shape.points, shape) > 0.2
      // What a floor lies over, as on a hill, is not seen there
      return !written.some(isUnder)
        && !solid.some(other => isUnder(other) && floored(shape, other.place) < areaOf(shape.points) - 0.2)
    },
    take: (points, faint) => void written.push(thing(points, faint)),
    isClear: (from, to) => !written.some(({ shape, faint }) => !faint && crosses(shape, from, to))
      && solid.filter(({ shape }) => crosses(shape, from, to)).length <= 1,
  }
}

/** Where a name may stand in its zone: how far off the middle, in widths and heights of the zone. */
const SPOTS: readonly Vec2[] = [
  [0, 0], [0, 0.2], [0, -0.2], [0.2, 0], [-0.2, 0], [0, 0.36], [0, -0.36], [0.36, 0], [-0.36, 0],
]

/** A zone's name inside it, lying or standing; or outside the walls on a leader line; or not at all. */
function labelZone({ id, outline }: PlanZone, { page, colors, sizes, style, pen, board }: Sheet): void {
  const points = cornersOf(outline).map(page.at)
  const size = sizes.text, zone = polygonOf(points), box = boundsOfPoints(points), color = colors.zoneLine
  const wide = box.x1 - box.x0, high = box.z1 - box.z0, cx = (box.x0 + box.x1) / 2, cy = (box.z0 + box.z1) / 2
  for (const upright of [false, true]) {
    for (const [dx, dy] of SPOTS) {
      const text = textAt(id, cx + dx * wide, cy + dy * high, size, upright)
      if (!text.box.every(([x, y]) => distanceTo(zone, x, y) <= 0) || !board.isFree(text.box)) continue
      board.take(text.box)
      pen.write(text, color, style === 'figure' ? colors.paper : undefined)
      return
    }
  }
  // Outside, at the nearest spot that is free and that a line from the zone gets to
  const [halfWide, halfHigh] = halfOf(id, size)
  let best: { text: Text, from: Vec2, to: Vec2, gap: number } | null = null
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) {
    const edge = dx === 0 ? high / 2 : wide / 2
    const out = (off: number): Vec2 => [cx + dx * off, cy + dy * off]
    // Over the end of an upright line the text may also stand to one side
    for (const shift of dx === 0 ? [0, 0.8, -0.8] : [0]) {
      for (let gap = 1.2 * size; gap <= 8 * size && gap < (best?.gap ?? Infinity) - 1; gap += 0.3 * size) {
        const [x] = out(edge + gap + halfWide), [, y] = out(edge + gap + halfHigh)
        const text = textAt(id, x + shift * halfWide, y, size)
        if (!board.isFree(text.box)) continue
        const from = out(0.6 * edge), to = out(edge + gap - 1)
        if (board.isClear(from, to)) best = { text, from, to, gap }
        break
      }
    }
  }
  if (!best) return
  const { text, from, to } = best
  pen.line(from, to, color, 0.8 * sizes.line)
  pen.draw('circle', { cx: from[0], cy: from[1], r: 0.14 * size, fill: color })
  board.take(text.box)
  board.take(boxOfLine(from, to))
  pen.write(text, color)
}

/** The name of a spawn: behind its arrow, else beside it, else before it; left out if there is no room. */
function labelSpawn(
  { id, position, forward }: PlanSpawn, arrow: number, { page, colors, sizes, pen, board }: Sheet,
): void {
  const [x, y] = page.at(position), [dx, dy] = page.way(forward), size = sizes.text
  const [halfWide, halfHigh] = halfOf(id, size), off = 0.55 * arrow + 1
  for (const [ax, ay] of [[-dx, -dy], [1, 0], [-1, 0], [0, 1], [0, -1], [dx, dy]] as const) {
    const text = textAt(id, x + ax * (off + halfWide), y + ay * (off + halfHigh), size)
    if (!board.isFree(text.box)) continue
    board.take(text.box)
    pen.write(text, colors.spawn)
    return
  }
}

// ---- dimension lines and the scale bar ----

/** Dimension lines: thin, an oblique tick at either end, the length over the middle. */
function drawDimensions(
  { dimensions, shapes, unit }: PlanDrawing, { page, colors, sizes, pen, board }: Sheet,
): void {
  const { text: size, line, row } = sizes
  const things = shapes.filter(shape => shape.role !== 'above')
    .flatMap(({ parts, outline }) => (parts ?? [cornersOf(outline)]).map(ring => ring.map(page.at)))
  // The width of a corridor close to it, the overall size outside
  for (const { from, to, out, length } of [...dimensions].sort((p, q) => Number(p.overall) - Number(q.overall))) {
    // In the line's own frame: along it, from a to b, and off the maze
    const n = page.way(out), d: Vec2 = [-n[1], n[0]]
    const along = (p: Vec2) => p[0] * d[0] + p[1] * d[1], deep = (p: Vec2) => p[0] * n[0] + p[1] * n[1]
    const at = (t: number, s: number): Vec2 => [t * d[0] + s * n[0], t * d[1] + s * n[1]]
    const [p, q] = [page.at(from), page.at(to)].sort((s, t) => along(s) - along(t)) as [Vec2, Vec2]
    const a = along(p), b = along(q)
    // The text stands over the line as it is read, from the left or from the bottom, so on two sides of
    // the maze it stands between the two and needs more room there; beside a line that is too short
    const label = lengthText(length, unit), [halfWide, halfHigh] = halfOf(label, size)
    const long = b - a >= 2 * halfWide
    const upright = Math.abs(n[0]) > 0.99, slanted = !upright && Math.abs(n[1]) <= 0.99
    const outside = slanted || (upright ? n[0] < 0 : n[1] < 0)
    const lift = 0.1 * size + (slanted ? Math.abs(n[0]) * halfWide + Math.abs(n[1]) * halfHigh : halfHigh)
    // Clear of everything the maze has between its ends; and if something is written there, a row
    // farther out
    const between = things.flatMap(points => within(points, d, a - 4, b + 4))
    const least = Math.max(...between.map(deep), deep(p), deep(q)) + (outside || !long ? 1.15 : 2) * size
    const place = (off: number) => {
      const [x, y] = long ? at((a + b) / 2, off + (outside ? lift : -lift))
        : at(b + 0.6 * size + (slanted ? halfHigh : halfWide), off)
      return { off, text: textAt(label, x, y, size, upright), ruled: boxOfLine(at(a, off), at(b, off)) }
    }
    const spot = [0, 1, 2].map(rows => place(least + rows * row))
      .find(({ text, ruled }) => board.isFree(text.box) && board.isFree(ruled))
    if (!spot) continue
    const { off, text, ruled } = spot
    board.take(text.box)
    board.take(ruled)
    // Extension lines from just off the point that is measured to just past the dimension line
    for (const [t, end] of [[a, p], [b, q]] as const) {
      const near = at(t, deep(end) + 0.35 * size), far = at(t, off + 0.4 * size)
      pen.line(near, far, colors.line, 0.6 * line, { 'stroke-opacity': '0.55' })
      board.take(boxOfLine(near, far), true)
    }
    pen.line(at(a, off), at(b, off), colors.line, 0.8 * line)
    const tick = 0.29 * size
    for (const [tx, ty] of [at(a, off), at(b, off)]) {
      pen.line([tx - tick, ty + tick], [tx + tick, ty - tick], colors.text, 1.3 * line)
    }
    pen.write(text, colors.text)
  }
}

/** The corners of a convex shape's part between two lines across `d`. */
function within(points: Vec2[], d: Vec2, a: number, b: number): Vec2[] {
  const FAR = 1e5, n: Vec2 = [-d[1], d[0]]
  const at = (t: number, s: number): Vec2 => [t * d[0] + s * n[0], t * d[1] + s * n[1]]
  return clipPolygon(polygonOf(points).points, [at(a, -FAR), at(b, -FAR), at(b, FAR), at(a, FAR)])
}

/**
 * A bar of a round length, up to a sixth of the picture's width, in the first corner that is free;
 * false if none is.
 */
function drawScaleBar(unit: LengthUnit, { page, colors, sizes, pen, board }: Sheet): boolean {
  const { text: size, line, margin } = sizes
  const most = Math.max(4 * size, page.width / 6) / page.scale, tens = 10 ** Math.floor(Math.log10(most))
  const cm = [5, 2, 1].map(step => step * tens).find(length => length <= most) ?? tens
  const wide = cm * page.scale, label = lengthText(cm, unit), w = Math.max(wide, widthOf(label, size))
  for (const right of [false, true]) {
    const x = right ? page.width - margin - w : margin, y = page.height - margin, up = px(y - 0.4 * size)
    const box = boxAround(x + w / 2, y - 0.85 * size, w / 2 + 0.8 * size, 1.3 * size)
    if (!board.isFree(box, true)) continue
    board.take(box)
    pen.draw('path', {
      d: `M${px(x)} ${up}V${px(y)}H${px(x + wide)}V${up}`,
      fill: 'none', stroke: colors.text, 'stroke-width': 1.3 * line,
    })
    pen.write(textAt(label, x + wide / 2, y - 1.05 * size, size), colors.text)
    return true
  }
  return false
}
