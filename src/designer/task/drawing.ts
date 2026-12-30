// The drawing of a task: every state as a block with its name and what it does, every transition as a
// line with its words. This module decides what is written where, in px at natural size; the Task
// workspace only sets the type (src/designer/ui/task). Sizes are computed, not read back from the
// page, so the drawing is there at once, can be tested in Node, and never jumps while it is laid out.
// The numbers in BLOCK and WORDS are therefore the ones the style sheets of StateBlock.vue and
// DrawnWords.vue use too.
//
// A transition without a target does not leave its state, and one that leads to its own state comes back to it at
// once: both are written inside the block, not drawn.
import type { Id } from '../../experiment/types.ts'
import { ALWAYS, allFlows, flowsOf, placeKey } from './parts.ts'
import type { Flow, Tasked, TransitionAt } from './parts.ts'
import { freePlace, MAP_ZOOM } from './camera.ts'
import { placeStates } from './place.ts'
import type { Cell } from './place.ts'
import { around, CLEAR, crosses, GAP, meet } from './rects.ts'
import type { Point, Rect } from './rects.ts'
import { pairOf, placeWords, routeLines } from './route.ts'
import type { Box, Route, Wanted } from './route.ts'
import { actionWords, flowWords } from './words.ts'
import type { ActionWords, Phrase, Word, WordKind } from './words.ts'

/** px: a state's block. */
export const BLOCK = {
  width: 224, pad: 12, head: 36, worlds: 18, picture: 112, afterPicture: 8, row: 21, line: 17, heading: 20, foot: 12, least: 72,
  /** The height of a picture where the page is small: its middle, where the horizon is. */
  strip: 56,
  /** What a row's icon and its gap take of the line. */
  icon: 22,
} as const
/** px: the words of a transition. */
const WORDS = { width: 236, line: 17 } as const
/** States put by hand stand on this raster, px. */
export const RASTER = 8
/** Transitions written inside a state; of more than that only the first few stand there, and 'and 11 more'. */
const INSIDE = 4
const OF_MANY = 2
/** The room for a line of words inside a block, px: a hair less than there is, since widths are only measured. */
const ROOM = BLOCK.width - 2 * BLOCK.pad - BLOCK.icon - 1

/** The width of a text in the drawing, px: of a plain word, or of a name in the monospaced face. */
export type Measure = (text: string, kind: WordKind | undefined, tone: Tone) => number
export type Tone = 'when' | 'if' | 'do'

export interface TextLine {
  words: Word[]
  tone: Tone
}

export type BlockRow =
  | ({ kind: 'action', list: 'entry' | 'exit', index: number } & ActionWords)
  /** A transition inside the state; `again`: it leaves the state and enters it anew. */
  | { kind: 'flow', flow: Flow, lines: TextLine[], again: boolean }
  /** A transition inside the state that takes the animal into another world: from where to where, and when. */
  | { kind: 'switch', flow: Flow, from: Id | null, to: string, lines: TextLine[] }
  | { kind: 'heading', text: string }
  /** `flows`: the transitions that it stands for. */
  | { kind: 'note', text: string, flows?: readonly Flow[] }

export interface StateDrawing extends Box {
  rows: BlockRow[]
  /** The height of the picture of what the animal sees there, px; 0 without one. */
  picture: number
  /** Sessions begin here. */
  first: boolean
  worlds: readonly Id[] | null
  /** Put there by a person. */
  byHand: boolean
}

/** The line of a transition; `width`, `height`: the room of its words. */
export interface FlowDrawing extends Route, Wanted {
  flow: Flow
  at: TransitionAt
  lines: TextLine[]
  /** It leads into another world. */
  crossing: Crossing | null
}

/** Between which worlds a transition leads, and when, in words. */
export interface Crossing {
  from: Id | null
  /** The world, or those it can be: 'maze or cellar', 'one of 6 worlds'. */
  to: string
  when: Phrase
  /** Where the animal appears there and what is seen of the change; empty for the usual. */
  how: Phrase
}

export interface TaskDrawing {
  states: StateDrawing[]
  flows: FlowDrawing[]
  /** The line into the first state, from its mark. */
  start: { mark: Point, points: Point[] } | null
  bounds: Rect
  /** To draw it again without moving what is there. */
  memory: {
    grid: Grid
    cells: ReadonlyMap<Id, Cell>
    /** The height of the pictures. */
    pictures: number
  }
}

// ---- words in lines ----

/** Sets phrases in lines of a width; what does not fit into the lines there are ends in an ellipsis. */
export function setLines(
  phrases: ReadonlyArray<{ words: Phrase, tone: Tone }>, width: number, measure: Measure, most = 5
): TextLine[] {
  const lines: TextLine[] = []
  for (const { words, tone } of phrases) {
    const pieces = words.flatMap((w): Word[] => w.kind ? [w] : w.text.split(' ').filter(Boolean).map(
      (text, i): Word => i === 0 && w.tight ? { text, tight: true } : i === 0 && w.bound ? { text, bound: true } : { text }
    ))
    let line: Word[] = []
    let used = 0
    const space = measure(' ', undefined, tone)
    const widthOfOne = (piece: Word) => (piece.tight ? 0 : space) + measure(piece.text, piece.kind, tone)
    /** The width of what has to stay together from a piece on; a comma always stays with the word before it. */
    const glued = (from: number, bound: boolean): number => {
      let sum = 0
      for (let i = from + 1; pieces[i] && (pieces[i]!.tight || (bound && pieces[i]!.bound)); i++) sum += widthOfOne(pieces[i]!)
      return sum
    }
    for (const [i, piece] of pieces.entries()) {
      const own = measure(piece.text, piece.kind, tone)
      // Words that belong together go to the next line together, unless they are too long for any line
      const whole = own + glued(i, true)
      const behind = whole <= width ? whole - own : glued(i, false)
      const next = used + (line.length && !piece.tight ? space : 0) + own
      if (line.length && !piece.tight && next + behind > width) {
        lines.push({ words: line, tone })
        line = [piece]
        used = own
      } else {
        line.push(piece)
        used = next
      }
    }
    if (line.length) lines.push({ words: line, tone })
  }
  if (lines.length <= most) return lines
  const kept = lines.slice(0, most)
  const last = kept.at(-1)!
  kept[most - 1] = {
    ...last, words: [...last.words.slice(0, last.words.at(-1)!.text === ',' ? -1 : undefined), { text: '\u2026', tight: true }],
  }
  return kept
}

/** The width of the longest of these lines. */
const widthOf = (lines: readonly TextLine[], measure: Measure): number => Math.max(...lines.map(({ words, tone }) => words.reduce(
  (sum, w, i) => sum + measure(w.text, w.kind, tone) + (i && !w.tight ? measure(' ', undefined, tone) : 0), 0
)))

/** The words of a transition in lines of a width. */
function flowLines(file: Tasked, flow: Flow, worlds: readonly Id[] | null, width: number, measure: Measure): TextLine[] {
  const { when, where, condition, does } = flowWords(file, flow, worlds)
  return setLines([
    { words: when, tone: 'when' }, { words: where, tone: 'if' }, { words: condition ?? [], tone: 'if' }, { words: does, tone: 'do' },
  ], width, measure)
}

/** The words of a drawing that is shown small: px on the screen. */
export const SMALL_WORDS = { size: 10.5, line: 13, widths: [128, 66] } as const

export interface SmallWords {
  flow: FlowDrawing
  lines: TextLine[]
  /** In px of the drawing at its natural size, as everything in it. */
  label: Route['label']
}

/** The small words of a transition in lines of a width, and the room they take: px on the screen. */
function smallLines(
  file: Tasked, flow: Flow, worlds: readonly Id[] | null, width: number, measure: Measure
): { lines: TextLine[], width: number, height: number } {
  const small: Measure = (text, kind, tone) => SMALL_WORDS.size / 12 * measure(text, kind, tone)
  const { when, where, condition } = flowWords(file, flow, worlds)
  const lines = setLines(
    [{ words: when, tone: 'when' }, { words: where, tone: 'if' }, { words: condition ?? [], tone: 'if' }], width, small, 4
  )
  return { lines, width: widthOf(lines, small) + 2, height: lines.length * SMALL_WORDS.line }
}

/**
 * The words of the transitions for a drawing that is shown so small that its own cannot be read: what each waits for and
 * under which condition, in a size that can, as far as there is room between the states and the lines.
 */
export function smallWords(file: Tasked, drawing: TaskDrawing, zoom: number, measure: Measure): SmallWords[] {
  const worldsOf = (id: Id) => drawing.states.find(state => state.id === id)!.worlds
  const placed = new Map<string, SmallWords>()
  // What has no room in long lines may have some in short ones
  for (const most of SMALL_WORDS.widths) {
    const open = drawing.flows.filter(flow => !placed.has(flow.key))
      .map(flow => ({ flow, ...smallLines(file, flow.flow, worldsOf(flow.from), most, measure) }))
    const places = placeWords(drawing.states, drawing.flows, open.map(
      ({ flow, width, height }) => ({ ...flow, width: width / zoom, height: height / zoom })
    ), placed)
    for (const { flow, lines } of open) {
      const label = places.get(flow.key)
      if (label) placed.set(flow.key, { flow, lines, label })
    }
  }
  return [...placed.values()]
}

// ---- blocks ----

/** Whether a transition has a line of its own: it leads to another state. */
const isDrawn = ({ at, transition }: Flow) => transition.goto !== undefined && transition.goto !== at.state

/** What is written in a state's block: what it does when it is entered, inside it, and when it is left. */
function rowsOf(
  file: Tasked, id: Id, measure: Measure, crossing: (key: string) => Crossing | null, worlds: readonly Id[] | null
): BlockRow[] {
  const { task } = file
  const state = task.stateMachine.states[id]!
  const action = (list: 'entry' | 'exit') =>
    (state[list] ?? []).map((one, index): BlockRow => ({ kind: 'action', list, index, ...actionWords(file, one) }))
  const flows = flowsOf(task, id), inside: Flow[] = [], switches: BlockRow[] = []
  for (const flow of flows) {
    if (isDrawn(flow)) continue
    const to = crossing(placeKey(flow.at))
    if (!to) inside.push(flow)
    else {
      // However long the condition is, what is seen of the change has its line
      const when = setLines([{ words: to.when, tone: 'if' }], ROOM, measure, to.how.length ? 3 : 4)
      const how = setLines([{ words: to.how, tone: 'do' }], ROOM, measure, 2)
      switches.push({ kind: 'switch', flow, from: to.from, to: to.to, lines: [...when, ...how] })
    }
  }
  const shown = inside.length > INSIDE ? inside.slice(0, OF_MANY) : inside
  const rows: BlockRow[] = [
    ...action('entry'),
    ...shown.map((flow): BlockRow => ({
      kind: 'flow', flow, lines: flowLines(file, flow, worlds, ROOM, measure), again: flow.transition.goto === id,
    })),
    ...inside.length > shown.length
      ? [{ kind: 'note' as const, text: `and ${inside.length - shown.length} more`, flows: inside.slice(shown.length) }] : [],
    ...switches,
    ...state.exit?.length ? [{ kind: 'heading' as const, text: 'on exit' }, ...action('exit')] : [],
  ]
  if (rows.length) return rows
  const waits = flows.some(flow => flow.at.event !== ALWAYS)
  return [{ kind: 'note', text: waits ? 'waits' : flows.length ? 'decides at once' : 'nothing happens here yet' }]
}

const rowHeight = (row: BlockRow): number => {
  switch (row.kind) {
    case 'flow': return row.lines.length * BLOCK.line + 6
    case 'switch': return BLOCK.row + row.lines.length * BLOCK.line + 8
    case 'heading': return BLOCK.heading
    case 'action': return BLOCK.row + (row.more ? BLOCK.line : 0)
    case 'note': return BLOCK.row
  }
}

const blockHeight = (rows: readonly BlockRow[], picture: number, worlds: boolean): number => Math.max(BLOCK.least,
  BLOCK.head + (worlds ? BLOCK.worlds : 0) + (picture ? picture + BLOCK.afterPicture : 0)
    + rows.reduce((sum, row) => sum + rowHeight(row), 0) + BLOCK.foot)

// ---- the whole ----

export interface DrawOptions {
  measure: Measure
  /** The room there is for the drawing, px: a new one is laid out for it. */
  page?: { x: number, y: number }
  /** Where a person has put states. */
  places?: Readonly<Record<Id, readonly [number, number]>>
  /** The drawing before: nothing moves that need not, and only what has changed is worked out again. */
  before?: TaskDrawing | null
  /** Whether a state shows what the animal sees there. */
  picture?: (id: Id) => boolean
  /** The worlds a state can be in, for an experiment with several. */
  worlds?: (id: Id) => readonly Id[] | null
  /** What a transition that changes the world is, by its key (placeKey). */
  crossing?: (key: string) => Crossing | null
}

const onRaster = (value: number) => Math.ceil(value / RASTER) * RASTER

/** How large a drawing can be shown on a page, at most in its natural size. */
const zoomOn = ({ bounds }: TaskDrawing, page: { x: number, y: number }) =>
  Math.min(1, page.x / Math.max(1, bounds.width), page.y / Math.max(1, bounds.height))

/** Below this zoom words are hard to read, and low pictures make room for them. */
const SMALL = 0.8
/** What lies around the states, lines and the mark of the first one, takes about so much at each side, px. */
const AROUND = 40

export function drawTask(file: Tasked, options: DrawOptions): TaskDrawing {
  const { page = { x: 960, y: 640 }, before } = options
  if (before) return layOut(file, options, page, before.memory.pictures)
  const high = layOut(file, options, page, BLOCK.picture)
  const zoom = zoomOn(high, page)
  if (zoom >= SMALL || !high.states.some(state => state.picture)) return high
  // At best every row gets lower by as much as the pictures; where that does not save the words nothing else is tried
  const { bounds, memory: { grid } } = high
  const lower = bounds.height - grid.height.length * (BLOCK.picture - BLOCK.strip)
  if (Math.min(page.x / bounds.width, page.y / lower) < MAP_ZOOM && grid.height.length > 2) return high
  const low = layOut(file, options, page, BLOCK.strip)
  return zoomOn(low, page) >= Math.max(MAP_ZOOM, 1.04 * zoom) ? low : high
}

/** Draws a task with pictures of a height, in the best of several ways if it was not drawn before. */
function layOut(file: Tasked, options: DrawOptions, page: { x: number, y: number }, pictures: number): TaskDrawing {
  const { task } = file
  const { measure, places = {}, picture = () => false, worlds = () => null, crossing = () => null } = options
  const { states, initial } = task.stateMachine
  const ids = Object.keys(states)
  const before = options.before ? renamed(options.before, ids) : null
  const drawn = allFlows(task).filter(flow => isDrawn(flow) && Object.hasOwn(states, flow.transition.goto!))
    .map(flow => {
      const lines = flowLines(file, flow, worlds(flow.at.state), WORDS.width, measure)
      // A hair more than measured: the page rounds every word up, and a line that is too long by nothing is cut
      const width = Math.ceil(widthOf(lines, measure)) + 1
      return {
        flow, lines, key: placeKey(flow.at), from: flow.at.state, to: flow.transition.goto!, width,
        height: lines.length * WORDS.line,
      }
    })
  const blocks = new Map(ids.map((id) => {
    const where = worlds(id), rows = rowsOf(file, id, measure, crossing, where), high = picture(id) ? pictures : 0
    return [id, { rows, picture: high, worlds: where, natural: blockHeight(rows, high, where !== null) }]
  }))

  /**
   * The grid for some places of the states. A drawing that will be shown small has larger words (smallWords): where the page
   * has room to spare, the columns move apart for them, and the lines between two states.
   */
  function gridFor(cells: ReadonlyMap<Id, Cell>): Laid {
    const heightOf = (id: Id) => blocks.get(id)!.natural
    const plain = layGrid(cells, drawn, heightOf, before?.memory.grid)
    const zoomOf = ({ grid: { x, y, height } }: Laid) =>
      Math.min(page.x / (x.at(-1)! + BLOCK.width + 2 * AROUND), page.y / (y.at(-1)! + height.at(-1)! + 2 * AROUND))
    const zoom = zoomOf(plain)
    if (before || zoom >= MAP_ZOOM) return plain
    const small = drawn.map(({ flow, from, to }) => {
      const across = plain.grid.across[Math.min(cells.get(from)!.column, cells.get(to)!.column)]!
      const lines = SMALL_WORDS.widths.map(width => smallLines(file, flow, worlds(flow.at.state), width, measure))
      return lines.find(({ width }) => width / zoom + 2 * GAP <= across) ?? lines.at(-1)!
    })
    let laid = plain, sizes = drawn
    for (const side of ['height', 'width'] as const) {
      const larger = sizes.map((one, i) => ({ ...one, [side]: Math.max(one[side], small[i]![side] / zoom) }))
      const next = layGrid(cells, larger, heightOf)
      if (zoomOf(next) > 0.99 * zoom) [laid, sizes] = [next, larger]
    }
    return laid
  }

  function lay(cells: ReadonlyMap<Id, Cell>): TaskDrawing {
    const { grid, heights } = gridFor(cells)
    const boxes = ids.map((id): StateDrawing => {
      const { column, row } = cells.get(id)!
      const byHand = places[id]
      const { natural, ...block } = blocks.get(id)!
      return {
        ...block, id, x: byHand?.[0] ?? grid.x[column]!, y: byHand?.[1] ?? grid.y[row]!, width: BLOCK.width,
        height: onRaster(byHand ? natural : heights.get(id)!), first: id === initial, byHand: byHand !== undefined,
      }
    })
    // Where a person has put a state, the others make room; later on they stay where they are
    if (!before) for (const box of boxes) if (!box.byHand && boxes.some(other => other.byHand && meet(box, other, CLEAR))) {
      [box.x, box.y] = freePlace(box, boxes.filter(other => other !== box), RASTER, 40)
    }
    const first = boxes.find(box => box.first)
    const start = first ? {
      mark: [first.x + 20, first.y - 34] as Point, points: [[first.x + 20, first.y - 28], [first.x + 20, first.y - GAP]] as Point[],
    } : null
    const taken: Rect[] = first ? [{ x: first.x + 12, y: first.y - 40, width: 16, height: 20 }] : []
    const routes = routeLines(boxes, drawn, taken, before && { lines: before.flows, changed: changedLines(before, boxes, drawn) })
    const flows = drawn.map((one): FlowDrawing =>
      ({ ...routes.get(one.key)!, ...one, at: one.flow.at, crossing: crossing(one.key) }))
    return { states: boxes, flows, start, bounds: boundsOf(boxes, flows, start?.mark), memory: { grid, cells, pictures } }
  }

  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)
  const pitch = {
    x: BLOCK.width + Math.max(160, mean(drawn.map(one => one.width)) + 40), y: mean([...blocks.values()].map(b => b.natural)) + 100,
  }
  const placements = placeStates(
    ids, drawn, initial, { pitch, page }, before && { cells: before.memory.cells, covered: covered(places, blocks) }
  )
  // Which of the placements reads best shows only when the lines are drawn, with their words
  let best: TaskDrawing | null = null, least = Infinity
  for (const { cells, cost } of placements) {
    if (cost >= least) break
    const next = lay(cells), effort = cost + effortOf(next, page)
    if (!best || effort < least - 1e-6) [best, least] = [next, effort]
  }
  return best!
}

/** What makes a drawing hard to read besides the places of its states: small print, lines that cross and bend, words on words. */
function effortOf(drawing: TaskDrawing, page: { x: number, y: number }): number {
  const { states, flows } = drawing
  let effort = 14 * (1 / zoomOn(drawing, page) - 1)
  for (const [i, one] of flows.entries()) {
    effort += 0.3 * (one.points.length - 2)
    effort += 8 * states.filter(state => meet(one.label, state)).length
    effort += 1.5 * flows.filter(other => other !== one && other.segments.some(part => meet(part, one.label))).length
    for (const other of flows.slice(i + 1)) {
      if (meet(one.label, other.label)) effort += 8
      for (const part of one.segments) effort += 1.2 * other.segments.filter(near => crosses(part, near)).length
    }
  }
  return effort
}

/** The state that has another name now, if that is all that happened: it is gone, and a new one stands at its place in the file. */
export function renamedState(before: readonly Id[], now: readonly Id[]): { from: Id, to: Id } | null {
  const [from, ...more] = before.filter(id => !now.includes(id)), [to, ...others] = now.filter(id => !before.includes(id))
  return from !== undefined && to !== undefined && !more.length && !others.length && before.indexOf(from) === now.indexOf(to)
    ? { from, to }
    : null
}

/** The drawing before, with the name a state has now. */
function renamed(before: TaskDrawing, ids: readonly Id[]): TaskDrawing {
  const change = renamedState(before.states.map(state => state.id), ids)
  if (!change) return before
  const name = (id: Id) => id === change.from ? change.to : id
  const key = (text: string) => text.startsWith(`${change.from}/`) ? change.to + text.slice(change.from.length) : text
  return {
    ...before,
    states: before.states.map(state => ({ ...state, id: name(state.id) })),
    flows: before.flows.map(flow => ({ ...flow, key: key(flow.key), from: name(flow.from), to: name(flow.to) })),
    memory: { ...before.memory, cells: new Map([...before.memory.cells].map(([id, cell]) => [name(id), cell])) },
  }
}

/**
 * The lines that have to be drawn anew: they are new, their words or their states have changed, or something
 * stands in their way.
 */
function changedLines(before: TaskDrawing, boxes: readonly StateDrawing[], drawn: readonly Wanted[]): Set<string> {
  const moved = boxes.filter((box) => {
    const was = before.states.find(state => state.id === box.id)
    return !was || was.x !== box.x || was.y !== box.y || was.width !== box.width || was.height !== box.height
  })
  const isMoved = (id: Id) => moved.some(box => box.id === id)
  // The lines between two states share the side they face, so they change together
  const together = (list: readonly Wanted[]) => {
    const pairs = new Map<string, string>()
    for (const one of list) {
      pairs.set(pairOf(one), `${pairs.get(pairOf(one)) ?? ''}|${one.key} ${one.from} ${one.width} ${one.height}`)
    }
    return pairs
  }
  const [pairsBefore, pairsNow] = [together(before.flows), together(drawn)]
  return new Set(drawn.filter((one) => {
    const was = before.flows.find(flow => flow.key === one.key)
    return !was || isMoved(one.from) || isMoved(one.to) || pairsBefore.get(pairOf(one)) !== pairsNow.get(pairOf(one))
      || inTheWay(was, moved)
  }).map(one => one.key))
}

/** Whether a line or its words are where one of these states stands now. */
const inTheWay = ({ label, segments }: Route, boxes: readonly Rect[]): boolean => boxes.some(box =>
  meet(box, label, 4) || segments.some(segment => meet(box, segment, CLEAR - 2)))

interface Grid {
  /** Where the columns and the rows begin. */
  x: number[]
  y: number[]
  height: number[]
  /** The space behind each column and each row. */
  across: number[]
  down: number[]
}

interface Laid {
  grid: Grid
  /** The height of every block. */
  heights: Map<Id, number>
}

/**
 * The places of columns and rows, as far apart as the words between them need, and the height of every block: that
 * of what is written in it, or of the lines that have to end at its side. In a drawing that is there already
 * the rows only move apart, never together: nothing should jump because a word got shorter.
 */
function layGrid(
  cells: ReadonlyMap<Id, Cell>, links: readonly Wanted[], heightOf: (id: Id) => number, before?: Grid
): Laid {
  const columns = Math.max(0, ...[...cells.values()].map(c => c.column + 1))
  const rows = Math.max(0, ...[...cells.values()].map(c => c.row + 1))
  const across = Array.from({ length: columns }, (_, c) => before?.across[c] ?? 160)
  const down = Array.from({ length: rows }, (_, r) => before?.down[r] ?? 88)
  const height = Array.from({ length: rows }, (_, r) => before?.height[r] ?? BLOCK.least)
  const heights = new Map([...cells.keys()].map(id => [id, heightOf(id)]))
  const beside = new Map<string, number>()
  for (const { from, to, width, height: tall } of links) {
    const [p, q] = [cells.get(from)!, cells.get(to)!], c = Math.min(p.column, q.column), r = Math.min(p.row, q.row)
    const columnsApart = Math.abs(p.column - q.column), rowsApart = Math.abs(p.row - q.row)
    if (columnsApart === 1 && !rowsApart) {
      across[c] = Math.max(across[c]!, width + 2 * (GAP + 14))
      const key = `${c},${r}`
      beside.set(key, (beside.get(key) ?? 12) + tall + 17)
      for (const id of [from, to]) heights.set(id, Math.max(heights.get(id)!, beside.get(key)!))
    } else if (rowsApart === 1 && !columnsApart) {
      down[r] = Math.max(down[r]!, tall + 64)
    } else {
      // It will run between two rows, with its words
      if (r < rows - 1) down[r] = Math.max(down[r]!, tall + 72)
      if (columnsApart) across[c] = Math.max(across[c]!, 176)
    }
  }
  for (const [id, { row }] of cells) height[row] = Math.max(height[row]!, heights.get(id)!)
  const at = (sizes: number[], gaps: number[]) => {
    const places: number[] = []
    let next = 0
    sizes.forEach((size, i) => {
      places.push(next)
      next += onRaster(size) + onRaster(gaps[i]!)
    })
    return places
  }
  return {
    grid: {
      x: at(across.map(() => BLOCK.width), across), y: at(height, down), height: height.map(onRaster), across, down,
    },
    heights,
  }
}

/** The cells that states put by hand lie on, so that a new state does not come to stand under one. */
function covered(places: NonNullable<DrawOptions['places']>, blocks: ReadonlyMap<Id, { natural: number }>): Cell[] {
  const pitch = { x: BLOCK.width + 200, y: 320 }
  return Object.entries(places).flatMap(([id, [x, y]]) => {
    const height = blocks.get(id)?.natural
    if (height === undefined) return []
    const list: Cell[] = []
    for (let row = Math.floor(y / pitch.y); row <= Math.floor((y + height) / pitch.y); row++) {
      for (let column = Math.floor(x / pitch.x); column <= Math.floor((x + BLOCK.width) / pitch.x); column++) {
        list.push({ column, row })
      }
    }
    return list
  })
}

function boundsOf(boxes: readonly Rect[], flows: readonly FlowDrawing[], mark?: Point): Rect {
  if (!boxes.length) return { x: 0, y: 0, width: 0, height: 0 }
  return around([
    ...boxes, ...flows.flatMap(flow => [flow.label, ...flow.segments]),
    ...mark ? [{ x: mark[0] - 5, y: mark[1] - 5, width: 10, height: 10 }] : [],
  ])
}
