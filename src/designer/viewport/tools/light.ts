// The light tool: a click puts a point light over the floor, a little higher than the walls. In a flat
// view from a side, where one sees the height, it goes where the pointer is.
import type { PointLight, Vec3 } from '../../../experiment/types.ts'
import { NEW_SHAPE } from '../../app/workbench.ts'
import { addLight } from '../../core/commands.ts'
import { filePoint } from '../../core/geometry.ts'
import type { Stage, ToolFactory, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { drawingTool } from './drawing.ts'
import type { Drawing } from './drawing.ts'
import { BACK } from './pen.ts'
import type { Pen } from './pen.ts'
import { lengthWords } from './readout.ts'
import { keepSurroundings, landOnSheet } from './snaps.ts'

/** How far above the walls it hangs, cm. */
const ABOVE = 10

const BEGIN: Hint = { text: 'Click where the light hangs, over the floor', keys: BACK }
const HOLDING: Hint = {
  text: 'Release to hang it here',
  keys: [
    { key: '0-9', does: 'exact height' },
    { key: 'Esc', does: 'stops' },
  ],
}

/**
 * How strong a light has to be to light a matt surface below it fully, by three.js's law: intensity
 * over pi and over the distance squared, in cm. With its default of 1 nothing of it could be seen.
 */
const strengthAt = (height: number): number => Math.max(1, Math.round((Math.PI * height * height) / 100) * 100)

function draw(stage: Stage, pen: Pen<true>): Drawing {
  const around = keepSurroundings(stage)

  /** Where the light would hang, and the place on the floor under it. */
  function hanging(pointer: ToolPointer): { at: Vec3, foot: Vec3 } | null {
    const landing = landOnSheet(stage, pointer, around())
    if (!landing) return null
    const [x, y, z] = landing.at
    const [typed] = pen.entry.values
    if (!landing.sheet.floor) return { at: [x, typed ?? y, z], foot: [x, 0, z] }
    return { at: [x, y + (typed ?? NEW_SHAPE.wallHeight + ABOVE), z], foot: [x, y, z] }
  }

  return {
    follow(pointer) {
      const now = hanging(pointer)
      pen.hint(pen.begun ? HOLDING : BEGIN)
      if (!now) return pen.wipe()
      const { at, foot } = now
      const [x, y, z] = foot
      const arm = 9 * stage.pixelSize(foot)
      // A plumb line to the floor, with a cross where it meets it
      pen.signs.setLines([
        [foot, at],
        [[x - arm, y, z], [x + arm, y, z]],
        [[x, y, z - arm], [x, y, z + arm]],
      ])
      pen.mark(at, 'end')
      pen.write(pointer, lengthWords(stage, at[1] - y))
    },
    press(pointer) {
      const now = hanging(pointer)
      if (now) pen.begin(true)
      return now !== null
    },
    release(pointer) {
      const now = pen.refuse(pointer) ? null : hanging(pointer)
      pen.end()
      if (!now) return
      const light: PointLight = {
        type: 'point',
        position: filePoint(now.at, stage.model.doc.scope.unit),
        intensity: strengthAt(now.at[1] - now.foot[1]),
      }
      pen.finish('Place a light', draft => addLight(draft, light), pointer, 'lights')
    },
  }
}

export const lightTool: ToolFactory = drawingTool({}, draw)
