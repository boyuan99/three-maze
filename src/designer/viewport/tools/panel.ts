// The panel tool: over a wall a cue panel lies on the face under the pointer, looking out of it. A click
// leaves it there, a drag draws it from corner to corner. It becomes part of the group the wall is in,
// so that it goes along when an arm of the maze is moved. From above, where no face can be seen, the
// face beside the pointer counts, and the panel hangs in the middle of its height.
import type { PlaneNode, Vec2 } from '../../../experiment/types.ts'
import { addNode, reparent } from '../../core/commands.ts'
import { filePoint, MIN_EXTENT, setMatrix } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { parseRef } from '../../core/refs.ts'
import { findNode } from '../../core/tree.ts'
import type { Stage, ToolFactory, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { drawingTool } from './drawing.ts'
import type { Drawing } from './drawing.ts'
import { BACK, fileLength } from './pen.ts'
import type { Pen } from './pen.ts'
import { sizeWords } from './readout.ts'
import { CLICK, movedFrom } from './sheet.ts'
import { keepSurroundings, reachAt, settingsFor } from './snaps.ts'
import {
  BEFORE,
  beforeFace,
  faceBeside,
  faceUnder,
  facing,
  hangingLengths,
  onFace,
  placeOnFace,
} from './walls.ts'
import type { Face } from './walls.ts'
import { dot, onPlane, subtract, UP } from './vectors.ts'

/** The usual panel, cm; smaller on a low or a short wall. */
const USUAL = 8

/** A panel on a face: its middle, from the face's own, and its size, cm. */
interface Hung {
  face: Face
  at: Vec2
  size: Vec2
}

const BEGIN: Hint = { text: 'Point at a wall: a click hangs a panel there, a drag draws one', keys: BACK }
const NOWHERE: Hint = { text: 'Panels hang on walls and boxes: point at an upright face', keys: BACK.slice(-1) }
const DRAWING: Hint = {
  text: 'Release at the opposite corner',
  keys: [
    { key: '0-9', does: 'exact size, 8x6' },
    { key: 'Alt', does: 'no snapping' },
    { key: 'Esc', does: 'stops' },
  ],
}

/** The face a panel is being drawn on, and its first corner there. */
interface Begun {
  face: Face
  from: Vec2
  press: ToolPointer
}

function draw(stage: Stage, pen: Pen<Begun>): Drawing {
  const around = keepSurroundings(stage)

  const above = () => stage.flat?.axis === 1
  function placeOn(face: Face, pointer: ToolPointer): Vec2 | null {
    if (!above()) return onFace(stage, face, pointer)
    const at = onPlane(stage, pointer, face.center, UP)
    return at && [dot(subtract(at, face.center), face.right), 0]
  }
  const usualOn = ({ width, height }: Face): Vec2 => [
    tidy(Math.min(USUAL, 0.8 * width), 2),
    tidy(Math.min(USUAL, 0.8 * height), 2),
  ]

  /** The panel a click would leave under the pointer. */
  function hovering(pointer: ToolPointer): Hung | null {
    const face = above() ? faceBeside(stage, pointer) : faceUnder(stage, pointer)
    const at = face && placeOn(face, pointer)
    if (!face || !at) return null
    const size = usualOn(face)
    const settings = settingsFor(stage, pointer)
    const place = placeOnFace(face, size, at, settings, reachAt(stage, face.center), around().lines.y)
    return { face, size, at: place }
  }
  /** The panel between the first corner and the pointer. */
  function drawn({ face, from }: Begun, pointer: ToolPointer): Hung | null {
    const to = placeOn(face, pointer)
    if (!to) return null
    const settings = settingsFor(stage, pointer)
    const corner = (at: Vec2) => placeOnFace(face, [0, 0], at, settings, reachAt(stage, face.center))
    const [a, b] = [corner(from), corner(to)]
    pen.entry.values.forEach((typed, i) => {
      if (typed !== null) b[i] = a[i]! + (to[i]! < from[i]! ? -1 : 1) * Math.abs(typed)
    })
    const size = a.map((v, i) => tidy(Math.max(MIN_EXTENT, Math.abs(b[i]! - v)))) as Vec2
    const middle: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    if (above()) {
      // From there only its width is drawn, and it hangs in the middle of the height
      middle[1] = 0
      if (pen.entry.values[1] === null) size[1] = usualOn(face)[1]
    }
    return { face, at: middle, size }
  }

  function show({ face, at, size }: Hung, pointer: ToolPointer): void {
    pen.ghost.show([
      {
        kind: 'panel',
        center: beforeFace(face, at, BEFORE),
        matrix: facing(face),
        size: [size[0], size[1], 0],
      },
    ])
    pen.write(pointer, sizeWords(stage, size))
    pen.measure(above() ? [] : hangingLengths(stage, face, at, size, BEFORE))
  }
  function finish({ face, at, size }: Hung, pointer: ToolPointer): void {
    const node: PlaneNode = {
      type: 'plane',
      id: 'panel',
      size: [fileLength(stage, size[0]), fileLength(stage, size[1])],
      position: filePoint(beforeFace(face, at, BEFORE), stage.model.doc.scope.unit),
    }
    setMatrix(node, facing(face))
    const group = findNode(stage.model.doc.world, parseRef(face.ref).id)?.ancestors.at(-1)?.id
    pen.finish(
      'Hang a panel',
      draft => {
        const made = addNode(draft, node)
        if (group !== undefined) reparent(draft, parseRef(made[0]!).id, group)
        return made
      },
      pointer,
    )
  }
  /** A press that has not moved is still a click. */
  const isClick = ({ press }: Begun, pointer: ToolPointer) =>
    movedFrom(press, pointer) < CLICK && pen.entry.text === ''

  return {
    follow(pointer) {
      const drawing = pen.begun && !isClick(pen.begun, pointer) ? pen.begun : null
      const now = drawing ? drawn(drawing, pointer) : hovering(pointer)
      pen.hint(drawing ? DRAWING : now ? BEGIN : NOWHERE)
      if (now) show(now, pointer)
      else if (!drawing) pen.wipe()
    },
    press(pointer) {
      const now = hovering(pointer)
      const from = now && placeOn(now.face, pointer)
      if (now && from) pen.begin({ face: now.face, from, press: pointer })
      return pen.begun !== null
    },
    release(pointer) {
      const begun = pen.begun!
      const now = isClick(begun, pointer) ? hovering(begun.press) : drawn(begun, pointer)
      if (now) finish(now, pointer)
      else pen.end()
    },
    enter(pointer) {
      const now = drawn(pen.begun!, pointer)
      if (now) finish(now, pointer)
    },
  }
}

export const panelTool: ToolFactory = drawingTool({ fields: 2 }, draw)
