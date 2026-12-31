// Drawing a cylinder or a ball: the press sets its middle, the drag its radius. It stands on the floor
// under the pointer; a click alone puts down one of a usual size.
import type { SceneNode, Vec3 } from '../../../experiment/types.ts'
import { NEW_SHAPE } from '../../app/workbench.ts'
import { addNode } from '../../core/commands.ts'
import { filePoint, IDENTITY, MIN_EXTENT } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { snapTo } from '../../core/snapping.ts'
import type { Stage, ToolFactory, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { drawingTool } from './drawing.ts'
import type { Drawing } from './drawing.ts'
import { BACK, fileLength } from './pen.ts'
import type { Pen } from './pen.ts'
import { lengthWords } from './readout.ts'
import { CLICK, movedFrom, placeOnSheet } from './sheet.ts'
import type { Sheet } from './sheet.ts'
import { keepSurroundings, landOnSheet, settingsFor } from './snaps.ts'
import { along, distance, subtract, unit } from './vectors.ts'

type RoundKind = 'cylinder' | 'sphere'

/** The radius of what a click alone puts down, cm. */
const USUAL: Record<RoundKind, number> = { cylinder: 2, sphere: 3 }
const NOUNS: Record<RoundKind, string> = { cylinder: 'cylinder', sphere: 'ball' }

const HOLDING: Hint = {
  text: 'Release at the radius',
  keys: [
    { key: '0-9', does: 'exact radius' },
    { key: 'Alt', does: 'no snapping' },
    { key: 'Esc', does: 'stops' },
  ],
}

/** Its foot on the floor, and where the button went down. */
interface Begun {
  sheet: Sheet
  foot: Vec3
  press: ToolPointer
}

function draw(kind: RoundKind, stage: Stage, pen: Pen<Begun>): Drawing {
  const around = keepSurroundings(stage)
  const begin: Hint = {
    text: `Press where the middle of the ${NOUNS[kind]} goes, and drag its radius`,
    keys: [{ key: 'Click', does: 'puts down a usual one' }, ...BACK],
  }

  function radiusAt({ foot, press }: Begun, at: Vec3 | null, pointer: ToolPointer): number {
    const [typed] = pen.entry.values
    if (typed !== null) return Math.max(MIN_EXTENT / 2, Math.abs(typed))
    if (!at || movedFrom(press, pointer) < CLICK) return USUAL[kind]
    const { enabled, grid } = settingsFor(stage, pointer)
    const drawn = distance(at, foot)
    return enabled
      ? Math.max(Math.min(grid, 1), snapTo(drawn, grid))
      : Math.max(MIN_EXTENT / 2, tidy(drawn, 3))
  }
  /** What is drawn for a place of the pointer, cm, and that place on the sheet. */
  function drawn(begun: Begun, pointer: ToolPointer) {
    const [x, y, z] = begun.foot
    const at = placeOnSheet(stage, begun.sheet, pointer)
    const radius = radiusAt(begun, at, pointer)
    const height = kind === 'cylinder' ? NEW_SHAPE.boxHeight : 2 * radius
    const center: Vec3 = [x, y + height / 2, z]
    return { at, radius, height, center }
  }
  function finish(pointer: ToolPointer): void {
    const { radius, height, center } = drawn(pen.begun!, pointer)
    const size = { radius: fileLength(stage, radius) }
    const place = { position: filePoint(center, stage.model.doc.scope.unit) }
    const node: SceneNode = kind === 'cylinder'
      ? { type: 'cylinder', id: 'cylinder', ...size, height: fileLength(stage, height), ...place }
      : { type: 'sphere', id: 'ball', ...size, ...place }
    pen.finish(`Draw a ${NOUNS[kind]}`, draft => addNode(draft, node), pointer)
  }

  return {
    follow(pointer) {
      if (!pen.begun) {
        const landing = landOnSheet(stage, pointer, around())
        pen.hint(begin)
        pen.mark(landing && landing.at)
        stage.setGuides(landing?.guides ?? [])
        return
      }
      const { foot } = pen.begun
      const { at, radius, height, center } = drawn(pen.begun, pointer)
      pen.hint(HOLDING)
      pen.ghost.show([{ kind, center, matrix: IDENTITY, size: [2 * radius, height, 2 * radius] }])
      // The radius as what it is: from the middle toward the pointer
      const way: Vec3 = at && distance(at, foot) > 1e-6 ? unit(subtract(at, foot)) : [1, 0, 0]
      pen.signs.setLines([[foot, along(foot, way, radius)]])
      pen.mark(foot)
      stage.setGuides([])
      pen.write(pointer, `Radius ${lengthWords(stage, radius)}`)
    },
    press(pointer) {
      const landing = landOnSheet(stage, pointer, around())
      if (landing) pen.begin({ sheet: landing.sheet, foot: landing.at, press: pointer })
      return landing !== null
    },
    release: finish,
    enter: finish,
  }
}

export const roundTool = (kind: RoundKind): ToolFactory =>
  drawingTool<Begun>({}, (stage, pen) => draw(kind, stage, pen))
