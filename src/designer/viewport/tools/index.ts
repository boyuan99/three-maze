// The tools of the 3D view by name. Each is made when it is first used (../index.ts); what they share
// is in the other files of this folder:
//
//   vectors, signs                  small mathematics; the squares, knobs and arrows of the handles
//   sheet, snaps, corridor, walls   where the pointer is, what attracts there, what is free there
//   entry, readout, figures, hints  typed numbers, the text at the pointer, both with lengths, the status line
//
//   subject, board, handles, gizmo  what is selected, where there is room for its handles, their drawing
//   holding, drag                   which drag a press begins; one gesture, from the press to the undo step
//   moving, hanging, shaping, ends, turning   what each of those drags does
//   stack                           everything under the pointer, for the click that goes through things
//
//   drawing, pen, ghost             what all drawing tools do alike, what they have at hand, the shape itself
//   solids, chain                   the numbers of the shapes, and of walls from corner to corner
import type { Tool } from '../../app/workbench.ts'
import type { ToolFactory } from '../stage.ts'
import { footprintTool } from './footprint.ts'
import { lightTool } from './light.ts'
import { measureTool } from './measure.ts'
import { panelTool } from './panel.ts'
import { roundTool } from './round.ts'
import { selectTool } from './select.ts'
import { spawnTool } from './spawn.ts'
import { wallTool } from './wall.ts'

export const TOOL_FACTORIES: Record<Tool, ToolFactory> = {
  select: selectTool,
  box: footprintTool('box'),
  floor: footprintTool('floor'),
  wall: wallTool,
  cylinder: roundTool('cylinder'),
  sphere: roundTool('sphere'),
  panel: panelTool,
  zone: footprintTool('zone'),
  spawn: spawnTool,
  light: lightTool,
  measure: measureTool,
}
