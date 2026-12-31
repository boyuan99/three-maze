// The spawn tool: the press says where the animal is put down, the drag where it looks. A click alone
// looks along the corridor it is in, or toward the middle of the maze (./corridor.ts); the arrow under
// the pointer shows which way that is before one clicks.
import type { Spawn, Vec2, Vec3 } from '../../../experiment/types.ts'
import { addSpawn } from '../../core/commands.ts'
import { filePoint, wrapDegrees } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { snapTo } from '../../core/snapping.ts'
import { ARROW_TRIANGLES } from '../spawns.ts'
import type { Stage, ToolFactory, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { headingOf, sensibleHeading } from './corridor.ts'
import { drawingTool } from './drawing.ts'
import type { Drawing } from './drawing.ts'
import { BACK } from './pen.ts'
import type { Pen } from './pen.ts'
import { angleWords } from './readout.ts'
import { CLICK, movedFrom } from './sheet.ts'
import type { Sheet } from './sheet.ts'
import { keepSurroundings, landOnSheet, settingsFor } from './snaps.ts'
import { arrowAt } from './subject.ts'
import { AXES, onPlane } from './vectors.ts'

const BEGIN: Hint = {
  text: 'Press where the animal is put down, and drag to where it looks',
  keys: [{ key: 'Click', does: 'looks along the corridor' }, ...BACK],
}
const AIMING: Hint = {
  text: 'Release in the direction it looks',
  keys: [
    { key: '0-9', does: 'exact heading' },
    { key: 'Alt', does: 'any angle' },
    { key: 'Esc', does: 'stops' },
  ],
}
/** How far above the floor the arrow is drawn, cm. */
const LIFT = 0.05

/** Where the animal is put down, and where the button went down. */
interface Begun {
  sheet: Sheet
  at: Vec3
  press: ToolPointer
}

function draw(stage: Stage, pen: Pen<Begun>): Drawing {
  const around = keepSurroundings(stage)

  const usualHeading = ([x, y, z]: Vec3) => sensibleHeading(stage, [x, z], y)
  /** The heading for a place of the pointer: the drag's direction, or a sensible one for a click. */
  function headingAt({ sheet, at, press }: Begun, pointer: ToolPointer): number {
    const [typed] = pen.entry.values
    if (typed !== null) return wrapDegrees(typed)
    if (movedFrom(press, pointer) < CLICK) return usualHeading(at)
    // On the floor itself, also where a wall stands before it: a direction goes on behind walls
    const to = onPlane(stage, pointer, at, AXES[sheet.n]!)
    // In a flat view from a side one can only say left or right
    const way: Vec2 | null = to && [to[0] - at[0], to[2] - at[2]]
    if (!way || Math.hypot(...way) < 1e-6) return usualHeading(at)
    const { enabled, angle } = settingsFor(stage, pointer)
    return wrapDegrees(enabled ? snapTo(headingOf(way), angle) : tidy(headingOf(way), 1))
  }
  function show(at: Vec3, degrees: number): void {
    const outline = arrowAt(stage, at, degrees).map(([x, z]): Vec3 => [x, at[1] + LIFT, z])
    pen.ghost.show([], { outline, triangles: ARROW_TRIANGLES.map(i => outline[i]!) })
    pen.mark(at)
  }
  function finish(pointer: ToolPointer): void {
    const heading = headingAt(pen.begun!, pointer)
    const spawn: Spawn = {
      position: filePoint(pen.begun!.at, stage.model.doc.scope.unit),
      ...(heading === 0 ? {} : { heading }),
    }
    pen.finish('Place a spawn', draft => addSpawn(draft, spawn), pointer, 'spawns')
  }

  return {
    follow(pointer) {
      pen.hint(pen.begun ? AIMING : BEGIN)
      if (pen.begun) {
        const degrees = headingAt(pen.begun, pointer)
        show(pen.begun.at, degrees)
        stage.setGuides([])
        return pen.write(pointer, angleWords(degrees), 'Heading')
      }
      const landing = landOnSheet(stage, pointer, around())
      if (!landing) return pen.wipe()
      show(landing.at, usualHeading(landing.at))
      stage.setGuides(landing.guides)
    },
    press(pointer) {
      const landing = landOnSheet(stage, pointer, around())
      if (landing) pen.begin({ sheet: landing.sheet, at: landing.at, press: pointer })
      return landing !== null
    },
    release: finish,
    enter: finish,
  }
}

export const spawnTool: ToolFactory = drawingTool({ numbers: 'angle' }, draw)
