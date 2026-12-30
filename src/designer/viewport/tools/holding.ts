// What it means to take hold of something with the select tool: which drag a handle or a thing itself
// begins, and what the pointer says before that, while it is over a handle (its cursor, the hint, the
// name of what it changes with its present length).
import type { Vec3 } from '../../../experiment/types.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import type { Plan } from './drag.ts'
import { endPlan } from './ends.ts'
import type { Handle, HandleRole } from './handles.ts'
import { panelPlan } from './hanging.ts'
import { liftPlan, movePlan } from './moving.ts'
import { lengthWords } from './readout.ts'
import { aimPlan, cursorAlong, facePlan, radiusPlan } from './shaping.ts'
import type { Subject } from './subject.ts'
import { headingPlan, turnPlan } from './turning.ts'

/** The drag of the selection itself, taken at a point of it or by the disc. */
export function planByHand(stage: Stage, subject: Subject, held: Vec3, start: ToolPointer): Plan | null {
  if (subject.kind === 'panel' && subject.on) return panelPlan(stage, subject.refs[0], subject.on, start)
  return movePlan(stage, subject.refs, held, start)
}

/** The drag a handle begins. */
export function planByHandle(stage: Stage, subject: Subject, handle: Handle, start: ToolPointer): Plan | null {
  const [first] = subject.refs
  if (!first) return null
  switch (handle.role) {
    case 'move':
      return planByHand(stage, subject, handle.at, start)
    case 'lift':
      return liftPlan(stage, subject.refs, handle.at, start)
    case 'turn':
      return turnPlan(stage, subject, handle, start)
    case 'heading':
      return subject.kind === 'spawn' ? headingPlan(stage, subject, handle) : null
    case 'aim':
      return aimPlan(stage, first, handle, start)
    case 'end':
      return endPlan(stage, first, handle, start)
    case 'radius':
      return 'box' in subject ? radiusPlan(stage, first, subject, handle, start) : null
    case 'face':
      return 'box' in subject ? facePlan(stage, first, subject.box, handle, start) : null
  }
}

/** The keys that work in every move, for the status line. */
export const MOVE_KEYS: Hint['keys'] = [
  { key: 'Ctrl', does: 'drags a copy' },
  { key: 'Shift', does: 'one axis' },
  { key: 'Alt', does: 'no snapping' },
]

const WORDS: Partial<Record<HandleRole, string>> = {
  move: 'Drag to move it over the floor',
  lift: 'Drag up or down to lift it',
  turn: 'Drag to turn it',
  heading: 'Drag to turn the heading',
  aim: 'Drag to where the light points',
  end: 'Drag the end of the wall',
}

export const hintOver = ({ role, length }: Handle): Hint => ({
  text: WORDS[role] ?? `Drag to change the ${length!.name.toLowerCase()}`,
  keys: role === 'move' ? MOVE_KEYS : MOVE_KEYS.slice(-1),
})

export function cursorOver(stage: Stage, { role, at, way }: Handle): string {
  if (role === 'turn' || role === 'heading') return 'grab'
  return way ? cursorAlong(stage, at, way) : 'move'
}

/** What a handle changes, with its present length: 'Height 10 cm'; '' where its sign says enough. */
export const measureOver = (stage: Stage, { length }: Handle): string =>
  length ? `${length.name} ${lengthWords(stage, length.now)}` : ''
