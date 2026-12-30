// Dragging a cue panel that hangs on a wall: it slides over the face and on to another wall when the
// pointer gets there, turning to face out of it, and keeps its distance from the wall.
import type { Vec2 } from '../../../experiment/types.ts'
import { duplicate, move, rotate } from '../../core/commands.ts'
import type { Ref } from '../../core/refs.ts'
import type { Scope } from '../../core/tree.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import type { Plan } from './drag.ts'
import { reachAt, settingsFor, surroundings } from './snaps.ts'
import {
  beforeFace,
  faceOf,
  faceUnder,
  hangingLengths,
  isSameFace,
  onFace,
  openPart,
  placeOnFace,
  yawOut,
} from './walls.ts'
import type { Face } from './walls.ts'
import { column, dot, subtract } from './vectors.ts'

export function panelPlan(stage: Stage, panel: Ref, wall: Ref, start: ToolPointer): Plan | null {
  const box = stage.box(panel)
  const whole = box && faceOf(stage, wall, column(box.matrix, 2))
  const first = whole && openPart(stage, whole, box.center)
  const from = first && onFace(stage, first, start)
  if (!box || !first || !from) return null
  const size: Vec2 = [box.size[0], box.size[1]]
  const centre = subtract(box.center, first.center)
  const [a0, b0] = [dot(centre, first.right), dot(centre, first.up)]
  const distance = dot(centre, first.out)
  const { lines } = surroundings(stage, [panel])
  let face: Face = first
  return {
    label: 'Move',
    cursor: 'move',
    numbers: 'length',
    hint: {
      text: 'Slide it over this wall or on to another',
      keys: [
        { key: 'Ctrl', does: 'moves a copy' },
        { key: 'Shift', does: 'one direction' },
        { key: 'Alt', does: 'no snapping' },
        { key: '0-9', does: 'exact distance' },
        { key: 'Esc', does: 'puts it back' },
      ],
    },
    step(pointer, typed) {
      const under = faceUnder(stage, pointer)
      // Over itself or over nothing it stays on the plane of its wall; the rim of a floor is no wall
      if (under && Math.min(under.width, under.height) > 1) face = under
      const now = onFace(stage, face, pointer)
      if (!now) return null
      const by: Vec2 = [now[0] - from[0], now[1] - from[1]]
      if (typed !== null || (pointer.shift && isSameFace(face, first))) {
        // Along the wall, or up it, whichever way it is dragged
        const i = Math.abs(by[0]) >= Math.abs(by[1]) ? 0 : 1
        by[1 - i] = 0
        if (typed !== null) by[i] = (by[i] < 0 ? -1 : 1) * typed
      }
      const settings = settingsFor(stage, pointer)
      if (typed !== null) settings.enabled = false
      const wanted: Vec2 = [a0 + by[0], b0 + by[1]]
      const place = placeOnFace(face, size, wanted, settings, reachAt(stage, face.center), lines.y)
      const center = beforeFace(face, place, distance)
      const offset = subtract(center, box.center)
      const turn = yawOut(face.out) - yawOut(first.out)
      return {
        key: `${pointer.ctrl} ${center} ${turn}`,
        change: (draft: Scope) => {
          const refs = pointer.ctrl ? duplicate(draft, [panel]) : [panel]
          if (turn !== 0) rotate(draft, refs, turn, box.center)
          move(draft, refs, offset)
          return pointer.ctrl ? refs : undefined
        },
        label: pointer.ctrl ? 'Move a copy' : 'Move',
        value: '',
        measures: hangingLengths(stage, face, place, size, distance),
        grip: center,
      }
    },
  }
}
