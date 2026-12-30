// What is written over the scene: names with leaders, the lengths of the selection, the figures of the
// tools, the signs of lights, and the axes where no view cube shows them (./viewCube.ts).
//
// Every frame works it out anew from the camera: first what has a fixed place (the cube or the axes, the
// tools' figures, the lengths), then the names around all that (./placement.ts). A name that takes another
// spot glides there. ./notes.ts puts the result on the page.
import type { LengthUnit, Vec2, Vec3 } from '../../experiment/types.ts'
import { numberText } from '../../ui/numbers.ts'
import type { Axes } from './framing.ts'
import { drawDimension, drawLengths, LINE } from './lengths.ts'
import type { Draft, Measured } from './lengths.ts'
import { spotsFor } from './names.ts'
import type { NameItem } from './names.ts'
import { createNotes } from './notes.ts'
import type { LightMark, LineKind, Run, Written } from './notes.ts'
import type { Lens } from './picking.ts'
import { around, clearOf, leaderTo, meets, placeNames } from './placement.ts'
import type { NameRequest, Rect, Stroke } from './placement.ts'
import { ARROW_TIP } from './spawns.ts'
import type { SpawnFigure } from './spawns.ts'
import type { DimensionLine, Label, LabelKind } from './stage.ts'

export interface LightSign {
  at: Vec3
  /** What it shines on; null: all around. */
  toward: Vec3 | null
  picked: boolean
}

export interface LabelsLook {
  names: readonly NameItem[]
  measured: Measured | null
  signs: readonly LightSign[]
  unit: LengthUnit
}

export interface LabelsView {
  lens: Lens
  axes: Axes
  flat: boolean
  /** The plate, CSS pixels. */
  width: number
  height: number
  now: number
  /** Where handles are: figures and names keep off them. */
  handles: readonly Rect[]
  /** The spawns as they are drawn now; the arrows change with the zoom. Names keep off them too. */
  spawns: readonly SpawnFigure[]
  /** What the view cube covers: nothing is written there. Null: there is none. */
  cube: Rect | null
  /** How far down the drawing goes on the plate in a view from the side, where it is a band; else -Infinity. */
  foot: number
}

export interface Labels {
  label(kind: LabelKind, at: Vec3, text: string): Label
  dimension(from: Vec3, to: Vec3, offset: Vec3, text: string): DimensionLine
  setFrame(frame: Rect | null): void
  show(look: LabelsLook): void
  /** Lets every name look for its best spot again: the view has jumped, or something was selected. */
  settle(): void
  /** Puts everything in its place; true while a name is still on its way to another spot. */
  place(view: LabelsView): boolean
  /** The theme or the fonts changed: texts have other widths. */
  remeasure(): void
  dispose(): void
}

/** The colour of what the tools write. */
const TOOL_TEXT: Record<LabelKind, string> = { dimension: 'vp-picked', warning: 'vp-warning' }
/** Free room at the edges, CSS pixels: the tool column at the left, the words for views and looks at the top. */
const EDGE = { left: 72, top: 44, other: 16 }
/** On a plate narrower than this the words for the looks stand on a line of their own, at the left. */
const NARROW = 416
const SECOND_LINE: Rect = { x0: 68, y0: 44, x1: 190, y1: 72 }
/** How long a name takes to another spot, ms. */
const SHIFT_MS = 140

/** Which spot a name has, where it is now, from its anchor, and from where it has been on its way since when. */
interface Shift { spot: number, at: Vec2, from: Vec2, began: number }
interface ToolLabel { kind: LabelKind, at: Vec3, text: string }
interface ToolLine { from: Vec3, to: Vec3, offset: Vec3, text: string }
/** A name, or without an item the heading of a selected spawn, which has no leader and does not glide. */
interface Asked extends NameRequest { runs: Run[], item: NameItem | null }

/** The body and the arrow of a spawn as lines on the plate: their edges and what runs through their middle. */
function linesOf(
  { body: { center: [x, y, z], half: [r, h] }, arrow, height }: SpawnFigure, lens: Lens,
): Stroke[] {
  const corners = arrow.map(([ax, az]) => lens.project([ax, height, az]))
  const foot = lens.project([x, y - h, z]), head = lens.project([x, y + h, z])
  const ends = [
    [foot, corners[ARROW_TIP]!], ...corners.map((corner, i) => [corner, corners[(i + 1) % corners.length]!]),
  ]
  const half = r / lens.pixelSize([x, y, z])
  return [
    ...ends.flatMap(([a, b]): Stroke[] => a && b ? [[a.x, a.y, b.x, b.y]] : []),
    ...foot && head ? [-half, 0, half].map((k): Stroke => [foot.x + k, foot.y, head.x + k, head.y]) : [],
  ]
}

/** Numbers with what belongs to them, a unit after one, and words, each with the space behind it. */
const PARTS = /([-+\u2212\u2300]?[\d.,][-+*/().,\d\u00d7\u00b0\u258f ]*)|((?:mm|cm|m)\b ?)|([^-+\u2212\u2300\d]+)|(.)/gu

/** What a tool writes: figures in the type of figures, units small, as beside a selected thing. */
export function runsOf(text: string, className: string): Run[] {
  const runs: Run[] = []
  let number = false
  for (const [part, figure, unit] of text.matchAll(PARTS)) {
    const last = runs.at(-1), ofNumber = Boolean(unit) && number
    const kind = figure ? ' vp-text--figure' : ofNumber ? ' vp-text--unit' : ''
    number = Boolean(figure)
    // The space before a unit is as narrow as the unit
    if (ofNumber) last!.text = last!.text.trimEnd()
    if (last && last.className === className + kind) last.text += part
    else runs.push({ text: ofNumber ? ` ${part}` : part, className: className + kind })
  }
  return runs
}

/** A spawn's arrow on the plate: its tip, and which way it runs from under the body. */
interface ArrowSeen { tip: { x: number, y: number }, way: [number, number] }
/** Null if the arrow is seen end-on: then it runs no way at all. */
function arrowOn({ body: { center: [x, , z] }, arrow, height }: SpawnFigure, lens: Lens): ArrowSeen | null {
  const [tx, tz] = arrow[ARROW_TIP]!
  const foot = lens.project([x, height, z]), tip = lens.project([tx, height, tz])
  if (!foot || !tip) return null
  const length = Math.hypot(tip.x - foot.x, tip.y - foot.y)
  return length > 1 ? { tip, way: [(tip.x - foot.x) / length, (tip.y - foot.y) / length] } : null
}

export function createLabels(host: HTMLElement, request: () => void): Labels {
  const notes = createNotes(host)
  let look: LabelsLook = { names: [], measured: null, signs: [], unit: 'cm' }
  const toolLabels = new Set<ToolLabel>(), toolLines = new Set<ToolLine>()
  /** The spot of every name, the edge of every dimension, and where the names are. */
  const spots = new Map<string, number>(), edges = new Map<string, string>()
  const shifts = new Map<string, Shift>()

  function place(view: LabelsView): boolean {
    const { lens, axes, width, height, handles, cube } = view
    const lines = new Map<LineKind, number[]>(), texts: Written[] = [], lights: LightMark[] = []
    const draft: Draft = {
      lens, plate: { x0: EDGE.left, y0: EDGE.top, x1: width - EDGE.other, y1: height - EDGE.other }, cube,
      taken: [...handles, ...cube ? [cube] : [], ...width < NARROW ? [SECOND_LINE] : []], strokes: [],
      stroke(kind, x0, y0, x1, y1) {
        // A level or upright line lies on whole pixels
        if (Math.abs(x0 - x1) < 0.5) x0 = x1 = Math.floor((x0 + x1) / 2) + 0.5
        if (Math.abs(y0 - y1) < 0.5) y0 = y1 = Math.floor((y0 + y1) / 2) + 0.5
        if (!lines.has(kind)) lines.set(kind, [])
        lines.get(kind)!.push(x0, y0, x1, y1)
      },
      write: (key, x, y, runs, mark = null) => { texts.push({ key, x, y, runs, mark }) },
      widthOf: notes.widthOf,
    }
    if (!cube) drawAxes(draft, view)
    // What stands at the very place a name points at, as handles, signs and a tool's figures often do: a
    // leader may begin under it
    const under = [...handles, ...drawToolNotes(draft, view)]
    for (const figure of view.spawns) draft.strokes.push(...linesOf(figure, lens))
    const isNamed = drawLengths(draft, { ...look, axes, handles }, edges)
    for (const { at, toward, picked } of look.signs) {
      const p = lens.project(at)
      if (!p) continue
      const q = toward && lens.project(toward), rect = around(p.x, p.y, 20, 20)
      lights.push({ x: p.x, y: p.y, angle: q ? Math.atan2(q.y - p.y, q.x - p.x) : null, picked })
      draft.taken.push(rect)
      under.push(rect)
    }
    const names = isNamed ? look.names.filter(({ key }) => key !== look.measured!.key) : look.names
    const moving = drawNames(draft, view, names, under)
    notes.show({ lines, texts, lights })
    return moving
  }

  /** Which way x, y and z run, at the lower left. */
  function drawAxes({ stroke, write, taken }: Draft, { axes: { right, up }, height }: LabelsView): void {
    const [ox, oy] = [44, height - 74]
    for (const [name, i] of [['x', 0], ['y', 1], ['z', 2]] as const) {
      const [x, y] = [right[i] * 24, -up[i] * 24], length = Math.hypot(x, y)
      if (length < 4) continue
      stroke('vp-axis', ox, oy, ox + x, oy + y)
      const beyond = 1 + 8 / length
      const runs = [{ text: name, className: 'vp-axis vp-text--axis' }]
      write(`axis ${name}`, ox + x * beyond, oy + y * beyond, runs)
    }
    taken.push(around(ox, oy, 72, 72))
  }

  /** What the tools write; gives back the places of their labels. */
  function drawToolNotes(draft: Draft, { lens, width, height, cube }: LabelsView): Rect[] {
    const places = [...toolLabels].flatMap(({ kind, at, text }, n): Rect[] => {
      const p = lens.project(at)
      if (!p) return []
      const colour = TOOL_TEXT[kind]
      const runs = kind === 'dimension' ? runsOf(text, colour) : [{ text, className: colour }]
      const w = draft.widthOf(runs)
      let x = Math.max(4 + w / 2, Math.min(width - 4 - w / 2, p.x))
      let y = Math.max(4 + LINE, Math.min(height - 4 - LINE, p.y))
      if (cube && meets(around(x, y, w, 2 * LINE), cube)) {
        // Beside the cube or below it, whichever is nearer
        const [left, below] = [cube.x0 - w / 2 - 4, cube.y1 + LINE + 4]
        if (x - left < below - y) x = left
        else y = below
      }
      draft.write(`tool ${n}`, x, y, runs)
      return [around(x, y, w, 2 * LINE)]
    })
    draft.taken.push(...places)
    ;[...toolLines].forEach(({ text, ...line }, n) =>
      drawDimension(draft, `tool line ${n}`, line, runsOf(text, TOOL_TEXT.dimension), { always: true }))
    return places
  }

  /** The names around everything that has a place already, and the heading of a selected spawn. */
  function drawNames(
    draft: Draft, { lens, spawns, now, flat, foot }: LabelsView, names: readonly NameItem[],
    under: readonly Rect[],
  ): boolean {
    const arrows = new Map(spawns.map(figure => [`spawn:${figure.id}`, arrowOn(figure, lens)])), { measured } = look
    const requests = names.flatMap((item): Asked[] => {
      const { key, rank, text, tone, mark } = item, runs = [{ text, className: `vp-${tone}` }]
      const width = draft.widthOf(runs, mark), place = spotsFor(item, width, lens, draft.plate, foot)
      const arrow = arrows.get(key)?.way ?? null
      return place ? [{ key, rank, width, height: 2 * LINE, ...place, arrow, runs, item }] : []
    })
    const heading = measured?.kind === 'heading' ? arrows.get(measured.key) : null
    if (measured?.kind === 'heading' && heading) {
      const { tip, way: [dx, dy] } = heading
      const runs = runsOf(`${numberText(measured.degrees, 1)}\u00b0`, TOOL_TEXT.dimension)
      const width = draft.widthOf(runs), reach = Math.abs(dx) * width / 2 + 14
      const beyond = [[reach, 0], [reach + 18, 0], [reach + 36, 0], [0, width / 2 + 22], [0, -width / 2 - 22]]
      requests.push({
        key: 'heading', rank: -1, width, height: 2 * LINE, x: tip.x, y: tip.y, runs, item: null,
        spots: beyond.map(([on, side]) => ({ dx: dx * on! - dy * side!, dy: dy * on! + dx * side! })),
      })
    }

    let moving = false
    const placed = placeNames(requests, draft.taken, draft.strokes, draft.plate, spots, under)
    for (const { request: { key, runs, item, ...asked }, spot, x, y } of placed) {
      if (!item) {
        draft.write(key, x, y, runs)
        continue
      }
      const target: Vec2 = [x - asked.x, y - asked.y], known = shifts.get(key)
      const { from, began } = known?.spot === spot ? known
        : { from: known?.at ?? target, began: known ? now : -Infinity }
      const t = Math.min(1, (now - began) / SHIFT_MS), k = 1 - (1 - t) ** 3
      const [dx, dy] = [0, 1].map(i => from[i]! + (target[i]! - from[i]!) * k) as Vec2
      shifts.set(key, { spot, at: [dx, dy], from, began })
      moving ||= t < 1
      const [cx, cy] = [asked.x + dx, asked.y + dy], { dx: aside, from: [ox, oy] = [0, 0] } = asked.spots[spot]!
      const whole = leaderTo(asked.x + ox, asked.y + oy, around(cx, cy, asked.width + 2, asked.height))
      const leader = clearOf(whole, under), [x0, y0, x1, y1] = leader
      const isStraight = Math.abs(aside) < 1
      if (Math.hypot(x1 - x0, y1 - y0) > 8 && item.kind !== 'light' && !(flat && isStraight)) {
        draft.stroke(`vp-${item.tone} vp-leader`, ...leader)
        const isWhole = x0 === whole[0] && y0 === whole[1]
        if (item.kind !== 'spawn' && isWhole) draft.stroke(`vp-${item.tone} vp-dot`, x0, y0, x0 + 0.01, y0)
      }
      draft.write(key, cx, cy, runs, item.mark)
    }
    for (const key of shifts.keys()) if (!spots.has(key)) shifts.delete(key)
    return moving
  }

  /** Something of a tool that stays until the tool takes it away. */
  function keep<T extends object>(list: Set<T>, item: T): { set(change: Partial<T>): void, remove(): void } {
    list.add(item)
    request()
    return {
      set(change) {
        Object.assign(item, change)
        request()
      },
      remove() {
        list.delete(item)
        request()
      },
    }
  }

  return {
    label: (kind, at, text) => keep(toolLabels, { kind, at, text }),
    dimension: (from, to, offset, text) => keep(toolLines, { from, to, offset, text }),
    setFrame: notes.setFrame,
    show(next) {
      if (next.measured?.key !== look.measured?.key) edges.clear()
      look = next
    },
    settle() {
      spots.clear()
      edges.clear()
    },
    place,
    remeasure: notes.remeasure,
    dispose: notes.dispose,
  }
}
