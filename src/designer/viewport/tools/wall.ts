// The wall tool: corner after corner, each click one more piece of wall, until Enter or a double-click
// ends the chain or a click on its first corner closes it. Backspace takes the last corner back, typed
// digits make it exactly that far to the next one. The walls are one change of the experiment in the
// end and are selected then; the tool stays for the next chain. Where corners land, and how the walls
// meet in them, is worked out in ./chain.ts.
import type { Vec2, Vec3, WallNode } from '../../../experiment/types.ts'
import { NEW_SHAPE } from '../../app/workbench.ts'
import { addNode } from '../../core/commands.ts'
import { MIN_EXTENT, planPoint, shapeBox, WORLD_FRAME } from '../../core/geometry.ts'
import type { Bounds } from '../../core/geometry.ts'
import { snapFace } from '../../core/snapping.ts'
import { STAND_OFF } from '../dimensions.ts'
import type { Stage, ToolFactory, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { besideFloors, cornerAngle, land, outsideOf, piecesOf, wallsOf } from './chain.ts'
import type { Ground, Landing, Piece } from './chain.ts'
import { drawingTool } from './drawing.ts'
import type { Drawing } from './drawing.ts'
import { wallAngle } from './ends.ts'
import type { Measure } from './figures.ts'
import { BACK, fileLength } from './pen.ts'
import type { Pen } from './pen.ts'
import { angleWords, lengthWords } from './readout.ts'
import { CLICK, movedFrom, placeOnSheet, sheetAt } from './sheet.ts'
import type { Sheet } from './sheet.ts'
import { keepSurroundings, reachAt, settingsFor } from './snaps.ts'
import { cameraAxes, dot, planDistance } from './vectors.ts'

interface Chain {
  sheet: Sheet
  /** Height of the walls' lower edge, cm. */
  base: number
  corners: Vec2[]
  /** Where the last corner was clicked: a second click there is a double-click, not a corner. */
  clicked: ToolPointer
  /** The button is still down from the press that set the first corner. */
  fresh: boolean
}

/** What lies no lower than this under the lower edge of a wall is the floor it stands on, cm. */
const STEP = 0.3
/** A piece's length is written beside it if it is at least this long on the screen, CSS pixels. */
const WRITTEN = 44

const BEGIN: Hint = {
  text: 'Click where the first wall begins',
  keys: BACK.filter(({ key }) => key !== 'Shift'),
}
const hintFor = (pieces: number): Hint => ({
  text: pieces < 2 ? 'Click the next corner' : 'Click the next corner, or the first one to close the walls',
  keys: [
    { key: '0-9', does: 'exact length' },
    ...(pieces ? [{ key: 'Enter', does: 'ends' }] : []),
    { key: 'Backspace', does: 'takes a corner back' },
    { key: 'Alt', does: 'any angle' },
    { key: 'Esc', does: pieces ? 'drops the walls' : 'stops' },
  ],
})

function draw(stage: Stage, pen: Pen<Chain>): Drawing {
  const around = keepSurroundings(stage)
  /** Stands on the first corner as soon as the chain can be closed there. */
  const first = pen.signs.sign('ring')

  /** What attracts a corner at a height: floors by their outside, the corners drawn so far by their lines. */
  function attracting(base: number, corners: readonly Vec2[]): Ground {
    const { lines, walls, square } = around()
    const { wallThickness } = NEW_SHAPE
    const floors = [...square].filter(
      ({ min, max }) =>
        max[1] <= base + 0.05 && Math.min(max[0] - min[0], max[2] - min[2]) > 2 * wallThickness,
    )
    const beside = besideFloors(lines, new Set(floors), wallThickness / 2)
    const own = corners.map(([x, z]): Bounds => ({ min: [x, base, z], max: [x, base, z] }))
    return {
      walls,
      // The walls stand on these, not on what lies far below
      floors: { bounds: floors.filter(({ max }) => max[1] > base - STEP), half: wallThickness / 2 },
      lines: {
        x: [...beside.x, ...own.map(bounds => ({ at: bounds.min[0], bounds }))],
        z: [...beside.z, ...own.map(bounds => ({ at: bounds.min[2], bounds }))],
        y: lines.y,
      },
    }
  }
  /** Where the corner under the pointer lands, and how high its wall begins. */
  function landing(pointer: ToolPointer): (Landing & { sheet: Sheet, base: number }) | null {
    const { begun } = pen
    const sheet = begun?.sheet ?? sheetAt(stage, pointer)
    const place = placeOnSheet(stage, sheet, pointer)
    if (!place) return null
    const settings = settingsFor(stage, pointer)
    const reach = reachAt(stage, place)
    const base = begun?.base ?? (sheet.floor ? sheet.at : snapFace(place[1], around().lines.y, settings, reach))
    const corners = begun?.corners ?? []
    const [typed] = pen.entry.values
    const found = land([place[0], place[2]], corners, attracting(base, corners), settings, reach, typed)
    return { ...found, sheet, base }
  }

  /**
   * The lengths of the pieces that stand, from corner to corner, on the floor: on the side toward the
   * viewer, where no wall hides them; from above outside the chain, and below or to the right of a
   * straight one.
   */
  function lengths(pieces: readonly Piece[], corners: readonly Vec2[], base: number): Measure[] {
    if (stage.flat && stage.flat.axis !== 1) return []
    const { right, up, back } = cameraAxes(stage)
    const outside = outsideOf(corners)
    const sideOf = (across: Vec3): number => {
      if (!stage.flat) return dot(across, back) < 0 ? -1 : 1
      // Which way it is in the picture, however the plan is turned
      const down = -dot(across, up)
      return outside || (down > 1e-9 || (down > -1e-9 && dot(across, right) > 0) ? 1 : -1)
    }
    return pieces.flatMap(({ from, to }): Measure[] => {
      const pixel = stage.pixelSize([(from[0] + to[0]) / 2, base, (from[1] + to[1]) / 2])
      const size = planDistance(from, to)
      if (size / pixel < WRITTEN) return []
      // Square to the piece, to the right of its way
      const across: Vec3 = [(from[1] - to[1]) / size, 0, (to[0] - from[0]) / size]
      const off = sideOf(across) * (NEW_SHAPE.wallThickness / 2 + STAND_OFF * pixel)
      return [
        {
          from: [from[0], base, from[1]],
          to: [to[0], base, to[1]],
          offset: [across[0] * off, 0, across[2] * off],
          text: lengthWords(stage, size),
        },
      ]
    })
  }
  /** The walls from corner to corner, with the lengths of those that stand. */
  function show(corners: readonly Vec2[], standing: readonly Piece[], base: number): void {
    const { wallHeight, wallThickness } = NEW_SHAPE
    pen.ghost.show(
      wallsOf(corners, wallThickness).map(({ from, to }) => ({
        kind: 'box',
        ...shapeBox(
          { type: 'wall', id: '', from, to, base, height: wallHeight, thickness: wallThickness },
          WORLD_FRAME,
          'cm',
        )!,
      })),
    )
    pen.measure(lengths(standing, corners, base))
  }
  function follow(pointer: ToolPointer): void {
    const { begun } = pen
    pen.hint(begun ? hintFor(begun.corners.length - 1) : BEGIN)
    const now = landing(pointer)
    if (!now) return
    const corners = begun ? [...begun.corners, now.at] : []
    pen.mark([now.at[0], now.base, now.at[1]], now.on ? 'end' : 'point')
    stage.setGuides(now.guides)
    if (corners.length > 3) first.show([corners[0]![0], now.base, corners[0]![1]])
    else first.hide()
    const from = begun?.corners.at(-1)
    const before = begun?.corners.at(-2)
    const size = from ? planDistance(from, now.at) : 0
    const drawn = size >= MIN_EXTENT
    // The last piece has its length beside the pointer
    const pieces = piecesOf(corners)
    show(corners, drawn ? pieces.slice(0, -1) : pieces, now.base)
    if (!from || !drawn) return pen.write(pointer, '')
    // The first piece against the x axis, every other one against the piece before it
    const angle = before ? cornerAngle(before, from, now.at) : wallAngle(from, now.at)
    pen.write(pointer, `${lengthWords(stage, size)}  ${angleWords(angle)}`)
  }

  function add(pointer: ToolPointer): void {
    const chain = pen.begun!
    const now = landing(pointer)
    if (!now || planDistance(chain.corners.at(-1)!, now.at) < MIN_EXTENT) return
    chain.corners.push(now.at)
    chain.clicked = pointer
    pen.entry.clear()
    if (now.on === 'first') finish(pointer)
    else follow(pointer)
  }
  function finish(pointer: ToolPointer): void {
    const { corners, base } = pen.begun!
    const { wallHeight, wallThickness } = NEW_SHAPE
    const { unit } = stage.model.doc.scope
    const walls = wallsOf(corners, wallThickness).map(({ from, to }): WallNode => ({
      type: 'wall',
      id: 'wall',
      from: planPoint(...from, unit),
      to: planPoint(...to, unit),
      height: fileLength(stage, wallHeight),
      // What has its default, as the thickness of 1 cm, is left out
      ...(Math.abs(base) < 1e-9 ? {} : { base: fileLength(stage, base) }),
    }))
    if (walls.length) {
      const label = walls.length === 1 ? 'Draw a wall' : `Draw ${walls.length} walls`
      pen.finish(label, draft => walls.flatMap(wall => addNode(draft, wall)), pointer)
    } else {
      pen.end()
      pen.wipe()
    }
    pen.hint(BEGIN)
  }

  return {
    follow,
    rest() {
      const { corners, base } = pen.begun!
      const [x, z] = corners.at(-1)!
      show(corners, piecesOf(corners), base)
      // The next piece begins there
      pen.rest([x, base, z])
    },
    press(pointer) {
      if (pen.begun) return true
      const now = landing(pointer)
      if (now) pen.begin({ sheet: now.sheet, base: now.base, corners: [now.at], clicked: pointer, fresh: true })
      return now !== null
    },
    release(pointer) {
      const chain = pen.begun!
      const { clicked, fresh } = chain
      chain.fresh = false
      const isClick = movedFrom(clicked, pointer) < CLICK
      // From the press that set the first corner a piece can be dragged, too; a click there sets no other. Nor
      // does the second click of a double-click, unless a number was typed: doubleClick() ends the chain
      if (!isClick || (pen.entry.text && !fresh)) add(pointer)
    },
    doubleClick(pointer) {
      if (pen.begun!.corners.length > 1) finish(pointer)
    },
    enter(pointer) {
      if (pen.entry.text) add(pointer)
      else finish(pointer)
    },
    key({ key, ctrlKey, metaKey, shiftKey }, pointer) {
      // Undo means the last corner as long as there is one
      const undo = key.toLowerCase() === 'z' && (ctrlKey || metaKey) && !shiftKey
      if (key !== 'Backspace' && !undo) return false
      const { corners } = pen.begun!
      corners.pop()
      if (!corners.length) {
        pen.end()
        pen.wipe()
      }
      follow(pointer)
      return true
    },
  }
}

export const wallTool: ToolFactory = drawingTool({ stays: true }, draw)
