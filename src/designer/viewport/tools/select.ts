// The select tool: clicks and frames choose things, a drag moves them, the handles change their shape.
//
//   click               selects; on nothing, selects nothing
//   Shift-click         adds or takes away
//   Ctrl-click          takes the thing behind the selected one
//   double-click        selects the group a thing is in, then the group around that
//   drag on a thing     moves it, and with it everything selected
//   drag from nothing   draws a frame; to the right it takes what lies wholly in it, to the left also
//                       what it touches
//   arrow keys          move what is selected by a step of the grid, the way they point in the picture
//
// What a drag does is written in other files (./holding.ts leads there); this one decides which it is
// and follows it from the press to the release.
import { refExists } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import type { Hit, Stage, ToolFactory, ToolHandler, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { beginDrag } from './drag.ts'
import type { Drag } from './drag.ts'
import { createGizmo } from './gizmo.ts'
import type { Gizmo } from './gizmo.ts'
import { handleAt, layHandles } from './handles.ts'
import type { Handle } from './handles.ts'
import { createHints } from './hints.ts'
import { cursorOver, hintOver, measureOver, MOVE_KEYS, planByHand, planByHandle } from './holding.ts'
import { createReadout } from './readout.ts'
import { CLICK, groupRefsOf, movedFrom } from './sheet.ts'
import { thingBehind } from './stack.ts'
import { movable, subjectOf } from './subject.ts'

type Phase =
  | { kind: 'idle' }
  /** The button is down and has not moved: a click so far. */
  | { kind: 'pressed', start: ToolPointer, hit: Hit | null, handle: Handle | null }
  | { kind: 'dragging', drag: Drag, handle: Handle | null }
  | { kind: 'framing', start: ToolPointer, before: readonly Ref[] }
  /** The drag has ended with the button still down. */
  | { kind: 'spent' }
type PhaseOf<K extends Phase['kind']> = Extract<Phase, { kind: K }>

const NOTHING: Hint = {
  text: 'Click a thing to select it, or drag a frame',
  keys: [
    { key: 'Shift', does: 'adds' },
    { key: 'Ctrl', does: 'takes the thing behind' },
    { key: 'Double-click', does: 'takes the group' },
  ],
}
const CHOSEN: Hint = { text: 'Drag to move it, pull a handle to change its shape', keys: MOVE_KEYS }
const FRAME: Hint = {
  text: 'To the right the frame takes what is wholly in it, to the left also what it touches',
  keys: [
    { key: 'Shift', does: 'adds' },
    { key: 'Esc', does: 'stops' },
  ],
}

export const selectTool: ToolFactory = (stage: Stage) => {
  const { doc } = stage.model
  const tell = createHints(stage)
  const readout = createReadout(stage)
  /** New with every use of the tool: nothing below is called before enter() or after leave(). */
  let gizmo: Gizmo
  let handles: Handle[] = []
  /** The handle and the thing under the pointer. */
  let lit: string | null = null
  let hovered: Ref | null = null
  let phase: Phase = { kind: 'idle' }
  /** The selections before the last two presses: a double-click asks what was selected before the first. */
  let earlier: Array<readonly Ref[]> = []

  // ---- what is shown ----

  /** Works the handles out anew; they are not shown while something is dragged. */
  function lay(): void {
    const subject = subjectOf(stage)
    handles = subject ? layHandles(stage, subject) : []
    if (phase.kind === 'framing') gizmo.hide()
    else if (phase.kind !== 'dragging') gizmo.show(handles, lit)
  }
  const pick = ({ clientX, clientY }: ToolPointer) => stage.pick(clientX, clientY)
  /** What is under the pointer: a handle, else a thing. */
  function under(pointer: ToolPointer): { handle: Handle | null, hit: Hit | null } {
    const handle = handleAt(handles, pointer)
    return { handle, hit: handle ? null : pick(pointer) }
  }
  function hover(target: Ref | null): void {
    if (target === hovered) return
    hovered = target
    stage.setHover(target)
  }
  /** Lights the handle under the pointer, or none. */
  function light(handle: Handle | null): void {
    const id = handle?.id ?? null
    if (id !== lit) gizmo.show(handles, (lit = id))
  }
  const tellIdle = () => tell(movable(stage).length ? CHOSEN : NOTHING)
  /** Draws the handle that is held where the drag has taken it. */
  function follow(): void {
    if (phase.kind !== 'dragging') return
    const {
      drag: { step },
      handle,
    } = phase
    if (step?.dial) gizmo.dial(step.dial)
    else if (handle && step?.grip) gizmo.hold(handle, step.grip)
    else gizmo.hide()
  }
  /** Back to where nothing is held. */
  function rest(): void {
    if (phase.kind === 'framing') stage.setFrame(null)
    phase = { kind: 'idle' }
    lit = null
    lay()
  }

  // ---- what is chosen ----

  /** Whether a thing or a group it is in is selected. */
  const within = (target: Ref) => [target, ...groupRefsOf(doc.world, target)].some(thing => doc.isSelected(thing))
  function click(hit: Hit | null, pointer: ToolPointer): void {
    const target = pointer.ctrl ? thingBehind(stage, pointer) : (hit?.ref ?? null)
    if (target) doc.select([target], pointer.shift ? 'toggle' : 'set')
    else if (!pointer.shift) doc.select([])
  }
  /** Draws the frame up to the pointer and takes what is in it. */
  function frame({ start, before }: PhaseOf<'framing'>, pointer: ToolPointer): void {
    const [x0, y0, x1, y1] = [start.clientX, start.clientY, pointer.clientX, pointer.clientY]
    stage.setFrame({ x0, y0, x1, y1 })
    const found = stage.pickFrame(x0, y0, x1, y1, x1 >= x0)
    doc.select(pointer.shift ? [...before, ...found] : found)
  }

  /** The press has moved: it was no click. */
  function begin({ start, hit, handle }: PhaseOf<'pressed'>, pointer: ToolPointer): void {
    readout.hide()
    if (!hit && !handle) {
      phase = { kind: 'framing', start, before: doc.selection }
      tell(FRAME)
      gizmo.hide()
      return frame(phase, pointer)
    }
    if (hit && !within(hit.ref)) doc.select([hit.ref], start.shift ? 'add' : 'set')
    // Laid out anew: the file or the selection may have changed since the last picture
    const now = subjectOf(stage)
    const plan = !now
      ? null
      : handle
        ? planByHandle(stage, now, handle, start)
        : planByHand(stage, now, hit!.point, start)
    if (!plan) {
      phase = { kind: 'spent' }
      return
    }
    hover(null)
    stage.setCursor(plan.cursor)
    tell(plan.hint)
    phase = { kind: 'dragging', drag: beginDrag(stage, plan, pointer), handle }
    follow()
  }

  const tool: ToolHandler = {
    enter() {
      gizmo = createGizmo(stage)
      earlier = []
      stage.setCursor('default')
      tellIdle()
      rest()
    },
    leave() {
      if (phase.kind === 'dragging') phase.drag.cancel()
      stage.setFrame(null)
      readout.hide()
      hover(null)
      tell(null)
      gizmo.clear()
      phase = { kind: 'idle' }
    },
    move(pointer) {
      switch (phase.kind) {
        case 'idle': {
          const { handle, hit } = under(pointer)
          light(handle)
          readout.show(pointer, handle ? measureOver(stage, handle) : '')
          hover(hit?.ref ?? null)
          stage.setCursor(
            handle
              ? cursorOver(stage, handle)
              : hit && within(hit.ref) && movable(stage).length
                ? 'move'
                : 'default',
          )
          if (handle) tell(hintOver(handle))
          else tellIdle()
          break
        }
        case 'pressed':
          if (movedFrom(phase.start, pointer) >= CLICK) begin(phase, pointer)
          break
        case 'dragging':
          phase.drag.move(pointer)
          follow()
          break
        case 'framing':
          frame(phase, pointer)
          break
        case 'spent':
          break
      }
    },
    down(pointer) {
      if (phase.kind !== 'idle') return true
      earlier = [...earlier.slice(-1), doc.selection]
      const { handle, hit } = under(pointer)
      phase = { kind: 'pressed', start: pointer, hit, handle }
      // What is pressed is chosen at once, unless that would break up what is about to be dragged
      if (hit && !within(hit.ref) && !pointer.shift && !pointer.ctrl) doc.select([hit.ref])
      return true
    },
    up(pointer) {
      if (phase.kind === 'pressed') {
        // A click on a handle means nothing by itself; with Shift or Ctrl it means what lies under it
        if (!phase.handle) click(phase.hit, pointer)
        else if (pointer.shift || pointer.ctrl) click(pick(pointer), pointer)
      } else if (phase.kind === 'framing') frame(phase, pointer)
      else if (phase.kind === 'dragging') {
        const { drag } = phase
        drag.move(pointer)
        drag.commit()
      }
      rest()
      tool.move(pointer)
    },
    doubleClick(pointer) {
      // The first click has brought handles, and one of them may lie under the pointer now: what it
      // belongs to is meant, not what is behind it
      const [held, more] = handleAt(handles, pointer) ? movable(stage) : []
      const target = held && !more ? held : pick(pointer)?.ref
      const groups = target ? groupRefsOf(doc.world, target) : []
      if (!groups.length) return
      // On a group that was selected before the first of the two clicks: the one around it
      const was = groups.findIndex(group => earlier[0]?.includes(group))
      doc.select([was < 0 ? groups.at(-1)! : groups[Math.max(0, was - 1)]!])
      earlier = []
    },
    key(event) {
      if (event.key === 'Escape') return tool.cancel()
      if (phase.kind !== 'dragging') return false
      const outcome = phase.drag.key(event)
      if (outcome === 'ended') {
        phase = { kind: 'spent' }
        lay()
      } else follow()
      return outcome !== null
    },
    cancel() {
      if (phase.kind === 'idle') {
        if (!doc.selection.length) return false
        doc.select([])
        return true
      }
      if (phase.kind === 'dragging') phase.drag.cancel()
      if (phase.kind === 'framing') {
        stage.setFrame(null)
        doc.select(phase.before)
      }
      // The button is still down: nothing more happens until it is released
      phase = { kind: 'spent' }
      lay()
      return true
    },
    refresh() {
      if (hovered && !refExists(doc.scope, hovered)) hover(null)
      lay()
      follow()
      if (phase.kind === 'idle' && lit === null) tellIdle()
    },
    away() {
      if (phase.kind !== 'idle') return
      hover(null)
      light(null)
      readout.hide()
    },
  }
  return tool
}
