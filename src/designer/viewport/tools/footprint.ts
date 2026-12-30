// Drawing what has a footprint: a box, a floor, a zone. The footprint is dragged from corner to corner;
// that of a box can also be set with two clicks, and the box then rises from it as the pointer goes up,
// until a click ends it. A click alone puts down one of a usual size: a zone fills the corridor it is
// clicked in, from wall to wall. The numbers are worked out in ./solids.ts.
import type { SceneNode, Vec3 } from '../../../experiment/types.ts'
import { addNode, addZone } from '../../core/commands.ts'
import { filePoint, MIN_EXTENT } from '../../core/geometry.ts'
import type { OrientedBox } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { snapFace } from '../../core/snapping.ts'
import type { Stage, ToolFactory, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { drawingTool } from './drawing.ts'
import type { Drawing } from './drawing.ts'
import { BACK } from './pen.ts'
import type { Pen } from './pen.ts'
import { lengthWords, sizeWords } from './readout.ts'
import { CLICK, movedFrom, placeOnSheet, sheetAt } from './sheet.ts'
import type { Sheet } from './sheet.ts'
import { keepSurroundings, landOnSheet, reachAt, settingsFor } from './snaps.ts'
import { lengthsOf, solidBetween, usualSolid } from './solids.ts'
import type { FootprintKind } from './solids.ts'
import { onLine, turnOf, UP } from './vectors.ts'

interface Step {
  sheet: Sheet
  /** Where the button went down for this step; null before that. */
  press: ToolPointer | null
}
/** One corner is there and the other follows the pointer; `clicked`: until a second click. */
interface Corner extends Step {
  step: 'corner'
  from: Vec3
  clicked: boolean
}
/** The footprint of a box is there, and its height goes as far as the pointer goes. */
interface Height extends Step {
  step: 'height'
  solid: OrientedBox
  /** Where the pointer was when the box began to rise, and how high up the vertical line there, cm. */
  at: Vec3
  began: number
}

const BEGIN: Record<FootprintKind, Hint> = {
  box: { text: 'Drag the footprint of the box, or click two corners', keys: BACK },
  floor: {
    text: 'Drag the floor from corner to corner',
    keys: [{ key: 'Click', does: 'puts down a square' }, ...BACK],
  },
  zone: { text: 'Drag the zone over the floor', keys: [{ key: 'Click', does: 'fills the corridor' }, ...BACK] },
}
const cornerHint = (held: boolean): Hint => ({
  text: held ? 'Release at the opposite corner' : 'Click the opposite corner',
  keys: [
    { key: '0-9', does: 'exact size, 10x20' },
    { key: 'Alt', does: 'no snapping' },
    { key: 'Esc', does: 'stops' },
  ],
})
const HEIGHT: Hint = {
  text: 'Move up or down for the height, then click',
  keys: [
    { key: '0-9', does: 'exact height' },
    { key: 'Enter', does: 'keeps this one' },
    { key: 'Esc', does: 'stops' },
  ],
}
/** The footprint of a box before it rises, cm: something that can be seen on the floor. */
const FLAT = 0.02

function draw(kind: FootprintKind, stage: Stage, pen: Pen<Corner | Height>): Drawing {
  const around = keepSurroundings(stage)

  // ---- the shape for a place of the pointer ----

  function drawn({ sheet, from }: Corner, pointer: ToolPointer) {
    const to = placeOnSheet(stage, sheet, pointer)
    const settings = settingsFor(stage, pointer)
    return to && solidBetween(stage, kind, sheet, from, to, around(), settings, pen.entry.values)
  }
  const usual = ({ sheet, from }: Corner, pointer: ToolPointer) =>
    usualSolid(stage, kind, sheet, from, around(), settingsFor(stage, pointer))
  function raised({ sheet, solid, at, began }: Height, pointer: ToolPointer): OrientedBox | null {
    const [w, usual, d] = solid.size
    const [x, , z] = solid.center
    const [typed] = pen.entry.values
    const now = onLine(stage, pointer, at, UP)
    if (typed === null && now === null) return null
    const settings = settingsFor(stage, pointer)
    // Its top goes as far as the pointer has gone, onto the tops of other things and the grid
    const top = () => snapFace(sheet.at + usual + now! - began, around().lines.y, settings, reachAt(stage, at))
    const least = settings.enabled ? Math.min(1, settings.grid) : MIN_EXTENT
    const height = tidy(
      typed === null ? Math.max(least, top() - sheet.at) : Math.max(MIN_EXTENT, Math.abs(typed)),
    )
    return { ...solid, center: [x, tidy(sheet.at + height / 2), z], size: [w, height, d] }
  }

  // ---- from step to step ----

  function finish(solid: OrientedBox, pointer: ToolPointer): void {
    const { unit } = stage.model.doc.scope
    const yaw = tidy(turnOf(solid.matrix[0], solid.matrix[6]), 4)
    const size = filePoint(solid.size, unit)
    const position = filePoint(solid.center, unit)
    const turned = yaw === 0 ? {} : { yaw }
    if (kind === 'zone')
      return pen.finish('Draw a zone', draft => addZone(draft, { position, size, ...turned }), pointer, 'zones')
    const node: SceneNode = { type: 'box', id: kind, size, position, ...turned }
    pen.finish(`Draw a ${kind}`, draft => addNode(draft, node), pointer)
  }
  /** The second corner is there: a box rises from it, unless there is no height to be seen. Then it is done. */
  function next(begun: Corner | Height, pointer: ToolPointer): void {
    if (begun.step === 'height') return finish(raised(begun, pointer) ?? begun.solid, pointer)
    const { sheet, from } = begun
    const now = drawn(begun, pointer)
    // A second click on the same place, or a drag that came back to it: the usual size
    const nothing =
      !now
      || (pen.entry.text === ''
        && now.solid.size[sheet.u] <= MIN_EXTENT
        && (now.solid.size[sheet.v] <= MIN_EXTENT || !sheet.floor))
    const solid = nothing ? usual(begun, pointer) : now.solid
    const at = placeOnSheet(stage, sheet, pointer) ?? from
    const began = kind === 'box' && !stage.flat ? onLine(stage, pointer, at, UP) : null
    if (began === null) return finish(solid, pointer)
    pen.entry.clear()
    pen.begin({ step: 'height', sheet, solid, at, began, press: null })
    follow(pointer)
  }

  function follow(pointer: ToolPointer): void {
    const { begun } = pen
    if (!begun) {
      const landing = landOnSheet(stage, pointer, around())
      pen.hint(BEGIN[kind])
      pen.mark(landing && landing.at)
      stage.setGuides(landing?.guides ?? [])
    } else if (begun.step === 'corner') {
      pen.hint(cornerHint(begun.press !== null))
      const now = drawn(begun, pointer)
      if (!now) return
      const { sheet } = begun
      const { solid, guides } = now
      const { center: [x, , z], size: [w, , d] } = solid
      // Of a box only the footprint is there so far
      const isFlat = kind === 'box' && sheet.floor
      const shown: OrientedBox = isFlat ? { ...solid, center: [x, sheet.at, z], size: [w, FLAT, d] } : solid
      const lengths = lengthsOf(stage, sheet, shown)
      pen.ghost.show([{ kind: kind === 'zone' ? 'zone' : 'box', ...shown }])
      pen.measure(lengths)
      pen.mark(null)
      stage.setGuides(guides)
      pen.write(pointer, lengths.length ? '' : sizeWords(stage, [solid.size[sheet.u], solid.size[sheet.v]]))
    } else {
      pen.hint(HEIGHT)
      const solid = raised(begun, pointer)
      if (!solid) return
      pen.ghost.show([{ kind: 'box', ...solid }])
      pen.measure([])
      stage.setGuides([])
      pen.write(pointer, `Height ${lengthWords(stage, solid.size[1])}`)
    }
  }

  return {
    follow,
    rest() {
      const begun = pen.begun!
      // Of a box without a height the usual one
      pen.ghost.show(begun.step === 'height' ? [{ kind: 'box', ...begun.solid }] : [])
      pen.measure([])
      pen.rest(begun.step === 'corner' ? begun.from : null)
    },
    press(pointer) {
      if (pen.begun) pen.begun.press = pointer
      else {
        const sheet = sheetAt(stage, pointer)
        const from = placeOnSheet(stage, sheet, pointer)
        if (from) pen.begin({ step: 'corner', sheet, from, press: pointer, clicked: false })
      }
      return pen.begun !== null
    },
    release(pointer) {
      const begun = pen.begun!
      // The release of a drag that has been ended with Enter belongs to no step
      if (!begun.press) return
      const isClick = movedFrom(begun.press, pointer) < CLICK && pen.entry.text === ''
      if (begun.step === 'height' || begun.clicked || !isClick) next(begun, pointer)
      else if (kind === 'box') {
        pen.begin({ ...begun, press: null, clicked: true })
        follow(pointer)
      } else finish(usual(begun, pointer), pointer)
    },
    enter: pointer => next(pen.begun!, pointer),
  }
}

export const footprintTool = (kind: FootprintKind): ToolFactory =>
  drawingTool<Corner | Height>({ fields: 2 }, (stage, pen) => draw(kind, stage, pen))
