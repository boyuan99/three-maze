// The measure tool: the distance between two points, with its parts along x and z (in a flat view from a
// side along the floor and up). Points land on corners and ends of walls, on faces and middles,
// else on the grid. What was measured stays until the next one is begun. Nothing is changed.
import type { Vec2, Vec3 } from '../../../experiment/types.ts'
import type { Guide } from '../../core/snapping.ts'
import type { Stage, ToolFactory, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { drawingTool } from './drawing.ts'
import type { Drawing } from './drawing.ts'
import type { Measure } from './figures.ts'
import { BACK } from './pen.ts'
import type { Pen } from './pen.ts'
import { lengthWords } from './readout.ts'
import { CLICK, movedFrom, placeOnSheet, pointOf, sheetAt, shownThings } from './sheet.ts'
import type { Sheet } from './sheet.ts'
import { keepSurroundings, landOnSheet, nearestEnd, reachAt, settingsFor, wallEnds } from './snaps.ts'
import { distance, inBox, middle } from './vectors.ts'

const NAMES = ['x', 'y', 'z'] as const
/** A distance is written on its line if that is at least this long on the screen, CSS pixels. */
const WRITTEN = 44

const FIRST: Hint = { text: 'Click the first point', keys: BACK.filter(({ key }) => key !== 'Shift') }
const SECOND: Hint = {
  text: 'Click the second point',
  keys: [
    { key: 'Alt', does: 'no snapping' },
    { key: 'Esc', does: 'stops' },
  ],
}
const DONE: Hint = {
  text: 'Click to measure the next distance',
  keys: [{ key: 'Esc', does: 'takes this one away' }],
}

/** The corners of upright things on the plan. */
const cornersOf = (stage: Stage): Vec2[] =>
  shownThings(stage).flatMap(({ ref }): Vec2[] => {
    const box = stage.box(ref)
    if (!box || box.matrix[4] < 0.999) return []
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, k]) => {
      const [x, , z] = inBox(box, i!, 0, k!)
      return [x, z]
    })
  })

/** `to` is null while the second point follows the pointer; `press`: where the button went down last. */
interface Measured {
  sheet: Sheet
  from: Vec3
  to: Vec3 | null
  press: ToolPointer
}

function draw(stage: Stage, pen: Pen<Measured>): Drawing {
  const around = keepSurroundings(stage)

  function land(sheet: Sheet, pointer: ToolPointer): { at: Vec3, corner: boolean, guides: Guide[] } | null {
    const place = placeOnSheet(stage, sheet, pointer)
    const settings = settingsFor(stage, pointer)
    if (place && sheet.floor && settings.enabled && settings.objects) {
      const ends = [...cornersOf(stage), ...wallEnds(around().walls)]
      const corner = nearestEnd([place[0], place[2]], ends, reachAt(stage, place))
      if (corner) return { at: pointOf(sheet, ...corner), corner: true, guides: [] }
    }
    const landing = landOnSheet(stage, pointer, around(), sheet)
    return landing && { ...landing, corner: false }
  }
  /** The distance as a dimension line, its parts as two more with a square corner; true if it is written. */
  function show(sheet: Sheet, from: Vec3, to: Vec3): boolean {
    const bend: Vec3 = [...from]
    bend[sheet.u] = to[sheet.u]
    const line = (a: Vec3, b: Vec3, name: string): Measure[] =>
      distance(a, b) / stage.pixelSize(middle(a, b)) < WRITTEN
        ? []
        : [{ from: a, to: b, offset: [0, 0, 0], text: `${name}${lengthWords(stage, distance(a, b))}` }]
    const slanted = Math.min(distance(from, bend), distance(bend, to)) > 1e-6
    const whole = line(from, to, '')
    pen.measure([
      ...whole,
      ...(slanted ? [...line(from, bend, `${NAMES[sheet.u]} `), ...line(bend, to, `${NAMES[sheet.v]} `)] : []),
    ])
    return whole.length > 0
  }
  function follow(pointer: ToolPointer): void {
    const { begun } = pen
    const open = begun && !begun.to ? begun : null
    const landing = land(open?.sheet ?? sheetAt(stage, pointer), pointer)
    pen.hint(open ? SECOND : begun ? DONE : FIRST)
    pen.mark(landing && landing.at, landing?.corner ? 'end' : 'point')
    stage.setGuides(landing?.guides ?? [])
    if (begun?.to) show(begun.sheet, begun.from, begun.to)
    // Too short for a line, the distance stands beside the pointer
    const written = !open || !landing || show(open.sheet, open.from, landing.at)
    pen.write(pointer, written ? '' : lengthWords(stage, distance(open!.from, landing!.at)))
  }

  return {
    follow,
    rest() {
      const { sheet, from, to } = pen.begun!
      if (to) show(sheet, from, to)
      else pen.measure([])
      pen.rest(to ? null : from)
    },
    press(pointer) {
      const { begun } = pen
      if (begun && !begun.to) {
        begun.press = pointer
        return true
      }
      const sheet = sheetAt(stage, pointer)
      const landing = land(sheet, pointer)
      if (landing) pen.begin({ sheet, from: landing.at, to: null, press: pointer })
      return landing !== null
    },
    release(pointer) {
      const begun = pen.begun!
      const landing = land(begun.sheet, pointer)
      const dragged = movedFrom(begun.press, pointer) >= CLICK
      // After the first click the second point follows the pointer; a drag sets both
      if (landing && (dragged || distance(landing.at, begun.from) > 1e-6)) begun.to = landing.at
      follow(pointer)
    },
  }
}

export const measureTool: ToolFactory = drawingTool({ fields: 0, looks: true }, draw)
