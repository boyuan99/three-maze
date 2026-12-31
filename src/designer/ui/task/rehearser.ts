// Rehearsals (src/designer/task/rehearse.ts) on the floors of the experiment's worlds. The first one after a
// change of a world has to search the ways through it, which takes a second for a few large arenas. All of it is
// done in slices, so that the page stays alive. After a change of the task it is there within a moment.
import { shallowRef, watch } from 'vue'
import type { ShallowRef } from 'vue'
import type { CompiledTask } from '../../../compiler/ir.ts'
import { compileTask } from '../../../compiler/task.ts'
import type { ExperimentFile, Id } from '../../../experiment/types.ts'
import type { Grounds } from '../../task/grounds.ts'
import { beginRehearsal } from '../../task/rehearse.ts'
import type { Rehearsal, RehearsalOptions } from '../../task/rehearse.ts'
import type { DesignerUi } from '../context.ts'
import { floorsOf } from './floors.ts'

/** So long the page may stand still, ms. */
const SLICE = 12
/** So long nothing has to change before a rehearsal begins, ms. */
const REST = 250

type Animal = Pick<RehearsalOptions, 'speed' | 'knows'>

interface Rehearser {
  /**
   * Runs the task of a file and says what came of it: null if it cannot run. `task`: compiled already, or null to
   * compile it. Gives a function that calls it off.
   */
  run(file: ExperimentFile, task: CompiledTask | null, animal: Animal, done: (rehearsal: Rehearsal | null) => void): () => void
}

export function createRehearser(ui: DesignerUi): Rehearser {
  /** The rehearsal piece by piece; between two of them the page can have its turn. */
  function* rehearse(file: ExperimentFile, compiled: CompiledTask | null, animal: Animal): Generator<undefined, Rehearsal | null> {
    if (!file.task) return null
    const grounds: Record<Id, Grounds> = {}
    for (const id of Object.keys(file.worlds)) {
      const floors = floorsOf(ui.model, id)
      if (!floors) return null
      while (!floors.prepare(SLICE)) yield
      grounds[id] = floors
      yield
    }
    try {
      const task = compiled ?? compileTask(file.task, { worlds: file.worlds, initialWorld: file.initialWorld }).task
      const goOn = beginRehearsal(task, { grounds, ...animal })
      for (;;) {
        const rehearsal = goOn(SLICE)
        if (rehearsal) return rehearsal
        yield
      }
    } catch {
      // A task that refers to nothing cannot run: the checks say what is wrong with it
      return null
    }
  }

  return {
    run(file, task, animal, done) {
      const pieces = rehearse(file, task, animal)
      let waiting: ReturnType<typeof setTimeout> | undefined
      function go(): void {
        const until = performance.now() + SLICE
        do {
          const piece = pieces.next()
          if (piece.done) return done(piece.value)
        } while (performance.now() < until)
        waiting = setTimeout(go, 0)
      }
      go()
      return () => clearTimeout(waiting)
    },
  }
}

/**
 * Rehearses the task being edited anew whenever it, a world or the speed of the model animal has changed, as long as a part
 * of the page shows what comes of it.
 */
export function keepRehearsed(ui: DesignerUi, speed: ShallowRef<number>) {
  /** As it was last time while it is worked out anew: figures of a task that is being changed are out of date, not wrong. */
  const rehearsal = shallowRef<Rehearsal | null>(null)
  /** The task was tried and cannot run. */
  const cannotRun = shallowRef(false)
  const rehearser = createRehearser(ui)
  /** How many parts of the page show it. */
  let audience = 0
  /** What it was made of last: the same again would give the same. */
  let madeOf: readonly unknown[] = []
  let waiting: ReturnType<typeof setTimeout> | undefined
  let callOff = () => {}

  function stop(): void {
    clearTimeout(waiting)
    callOff()
  }
  function begin(): void {
    stop()
    const file = ui.file.value, result = ui.result.value
    const now = [result, speed.value, ui.model.rig]
    if (!audience || now.every((part, i) => part === madeOf[i])) return
    waiting = setTimeout(() => {
      callOff = rehearser.run(file, result.ir?.task ?? null, { speed: speed.value }, (next) => {
        madeOf = now
        rehearsal.value = next
        cannotRun.value = next === null && file.task !== undefined
      })
    }, REST)
  }
  watch([ui.result, speed], begin)
  return {
    rehearsal, cannotRun,
    /** For a part of the page that shows it; gives a function that ends it. */
    rehearse(): () => void {
      audience++
      begin()
      return () => { if (!--audience) stop() }
    },
    /** Another experiment is there. */
    forget(): void {
      madeOf = []
      rehearsal.value = null
      cannotRun.value = false
    },
  }
}
