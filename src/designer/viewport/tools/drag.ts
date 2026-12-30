// A change made with the button held: a move, a pulled handle. What the change is, a plan says (see
// ./moving.ts, ./shaping.ts, ./turning.ts): from a place of the pointer, or from typed numbers, to a
// change of the document. This file runs it as one gesture of the document, one undo step in the end:
// it shows the figures beside the pointer, takes typed digits, and makes sure that the gesture ends,
// whatever happens, because the document takes no other change while one is open.
import type { Vec3 } from '../../../experiment/types.ts'
import type { Change } from '../../core/document.ts'
import type { Guide } from '../../core/snapping.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { createFigures } from './figures.ts'
import type { Measure } from './figures.ts'

interface Step {
  /** Steps with the same key are the same step: the document is not touched again. */
  key: string
  change: Change
  /** What it measures now; while a number is typed, that stands there with the plan's unit. */
  name?: string
  value: string
  /** Lengths drawn in the scene. */
  measures?: readonly Measure[]
  /** The undo step's name, where it differs from the plan's. */
  label?: string
  guides?: readonly Guide[]
  /** Where the handle that is held stands now, cm. */
  grip?: Vec3
  /** For a turn: the lines that show it (from the pivot, before and now). */
  dial?: Dial
}

/** An angle drawn on the floor: about a point, from one direction to another (rad, atan2(z, x)). */
export interface Dial {
  center: Vec3
  radius: number
  from: number
  to: number
  /** Where the line to the present direction begins, cm from the middle. */
  clear?: number
}

export interface Plan {
  /** The undo step's name. */
  label: string
  cursor: string
  hint: Hint
  /** What a typed number is; null where none is taken. */
  numbers: 'length' | 'angle' | null
  /** The step for a place of the pointer or a typed number (cm, degrees); null leaves everything as it is. */
  step(pointer: ToolPointer, typed: number | null): Step | null
}

export interface Drag {
  /** The last step made, or null before the first. */
  readonly step: Step | null
  move(pointer: ToolPointer): void
  /** Takes digits and Enter; 'ended' if the gesture is over. */
  key(event: KeyboardEvent): 'taken' | 'ended' | null
  commit(): void
  cancel(): void
}

/**
 * Whether the shell may have a key in the middle of a drag: snapping, the grid, moving the view. Shift, Ctrl
 * and Alt change how the pointer counts; ../input.ts sends that again.
 */
const isHarmless = ({ key, ctrlKey }: KeyboardEvent): boolean =>
  /^(Shift|Control|Alt)$/.test(key) || (/^[s[\] ]$/i.test(key) && !ctrlKey)

export function beginDrag(stage: Stage, plan: Plan, start: ToolPointer): Drag {
  const gesture = stage.model.doc.begin(plan.label)
  const figures = createFigures(stage, plan.numbers ? 1 : 0, plan.numbers ?? 'length')
  let last = start
  let step: Step | null = null

  function finish(end: () => void): void {
    figures.hush()
    figures.measure([])
    stage.setGuides([])
    if (gesture.active) end()
    stage.request()
  }

  function follow(): void {
    if (!gesture.active) return
    let next: Step | null
    try {
      next = plan.step(last, figures.entry.values[0] ?? null)
      if (next && next.key !== step?.key) gesture.update(next.change)
    } catch (error) {
      // Never leave a gesture open behind an error: nothing could be changed any more
      finish(() => gesture.cancel())
      throw error
    }
    if (next) {
      step = next
      stage.setGuides(next.guides ?? [])
      figures.measure(next.measures ?? [])
    }
    if (step) figures.write(last, step.value, step.name)
    stage.request()
  }

  const drag: Drag = {
    get step() {
      return step
    },
    move(pointer) {
      last = pointer
      follow()
    },
    key(event) {
      if (event.key === 'Enter') {
        // A number that cannot be read is not passed over in silence
        if (figures.refuse(last)) return 'taken'
        drag.commit()
        return 'ended'
      }
      if (figures.entry.key(event)) {
        follow()
        return 'taken'
      }
      return isHarmless(event) ? null : 'taken'
    },
    commit: () => finish(() => gesture.commit(step?.label)),
    cancel: () => finish(() => gesture.cancel()),
  }
  follow()
  return drag
}
