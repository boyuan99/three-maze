// What the lints (src/designer/analysis) say about the worlds of an experiment while it is being edited.
// They take longer than a frame, a fifth of a second for a world of a thousand objects, so the model asks
// for them when nothing has changed for a moment, for one world at a time, the one being edited first.
//
// What was found about a world is kept as long as it is there as the same object (the document shares what
// an edit leaves alone), so an experiment with ten worlds costs no more per edit than one. Until the lints
// have looked at a changed world, what they said of it before is shown.
//
// The switches that change the world around the animal are between two worlds (src/designer/task/stays.ts):
// they are looked at with the last of the worlds.
import type { CompileResult } from '../../compiler/ir.ts'
import { pointer } from '../../experiment/diagnostics.ts'
import type { Diagnostic } from '../../experiment/diagnostics.ts'
import type { ExperimentFile, Id, LengthUnit, World } from '../../experiment/types.ts'
import { DEFAULT_RIG, lintScene } from '../analysis/index.ts'
import { pointerOf, refAtPointer } from '../core/refs.ts'
import type { Ref } from '../core/refs.ts'
import { scopeOf } from '../core/tree.ts'
import { reasonOf } from '../core/words.ts'
import { lintStays, reachedLater } from '../task/stays.ts'
import { lintWaits } from '../task/waits.ts'

/** The worlds as the compiler made them. */
type Compiled = CompileResult['worlds']

export interface Checks {
  /** Looks at one world that has not been looked at, `first` before the others; whether more are waiting. */
  step(file: ExperimentFile, compiled: Compiled, first: Id): boolean
  /** Everything that is known about the worlds. */
  found(file: ExperimentFile, compiled: Compiled): Diagnostic[]
}

/** The lints of a world. That they could not be worked out is a finding, too: nobody must take it for none. */
function lintsOf(id: Id, scene: Compiled[Id]): Diagnostic[] {
  try {
    return lintScene(scene, DEFAULT_RIG)
  } catch (error) {
    console.error('Scene designer: the checks of a world failed:', error)
    return [{
      severity: 'error', code: 'TM400', pointer: pointer('worlds', id),
      message: `World '${id}' could not be checked (${reasonOf(error)}). Is one of its things very large or very far away?`,
    }]
  }
}

/** What the findings about the task in its worlds follow from: with the same things they are the same. */
const partsOf = ({ task, initialWorld, units, worlds }: ExperimentFile): unknown[] =>
  [task, initialWorld, units.length, ...Object.entries(worlds).flat()]

export function createChecks(): Checks {
  /** What was found about the worlds there are; not about the old versions in the history, which are hundreds. */
  const lints = new Map<World, Diagnostic[]>()
  /** With another unit for all lengths they look anew. */
  let lastUnit: LengthUnit | null = null
  /** What was found about the task in its worlds, and in what; `later`: the zones that the animal gets to as they change around it. */
  let stays: { of: unknown[], found: Diagnostic[], later: ReadonlySet<string> } = { of: [], found: [], later: new Set() }
  /** What was found about each world last, with the things it is about. */
  const last = new Map<Id, Array<{ found: Diagnostic, ref: Ref | null }>>()

  /** What was found about a world before it changed, as far as its things are there; their places may have moved. */
  function stillThere(file: ExperimentFile, id: Id, sources: Record<string, string>): Diagnostic[] {
    return (last.get(id) ?? []).flatMap(({ found, ref }) => {
      if (!ref) return [found]
      const pointer = sources[ref] ?? pointerOf(scopeOf(file, id), ref)
      // A repair was made for the places of then
      const { fix: _fix, ...rest } = found
      return pointer === null ? [] : [{ ...rest, pointer }]
    })
  }

  function lookAtStays(file: ExperimentFile, compiled: Compiled): void {
    const of = partsOf(file)
    if (of.length === stays.of.length && of.every((part, i) => part === stays.of[i])) return
    stays = { of, found: [], later: new Set() }
    try {
      stays.found = lintWaits(file)
      stays.found.push(...lintStays(file, compiled, DEFAULT_RIG))
      const missed = Object.values(file.worlds).flatMap(world => lints.get(world) ?? []).filter(({ code }) => code === 'TM413')
      stays.later = reachedLater(file, compiled, DEFAULT_RIG, new Set(missed.map(({ pointer }) => pointer)))
    } catch (error) {
      // A world that is too large for the search has a finding of its own
      console.error('Scene designer: the check of the switches failed:', error)
    }
  }

  return {
    step(file, compiled, first) {
      const { worlds, units: { length: unit } } = file
      if (unit !== lastUnit) lints.clear()
      lastUnit = unit
      const present = new Set(Object.values(worlds))
      for (const world of lints.keys()) if (!present.has(world)) lints.delete(world)
      const waiting = [...new Set([first, ...Object.keys(worlds)])].filter(id => !lints.has(worlds[id]!) && compiled[id]?.ir)
      const [next] = waiting
      if (next !== undefined) lints.set(worlds[next]!, lintsOf(next, compiled[next]!))
      if (waiting.length < 2) lookAtStays(file, compiled)
      for (const id of last.keys()) if (!Object.hasOwn(worlds, id)) last.delete(id)
      for (const [id, world] of Object.entries(worlds)) {
        const known = lints.get(world)
        if (known) last.set(id, known.map(found => ({ found, ref: refAtPointer(file, found.pointer).ref })))
      }
      return waiting.length > 1
    },
    found: (file, compiled) => [
      ...Object.entries(file.worlds).flatMap(([id, world]) => lints.get(world) ?? stillThere(file, id, compiled[id]?.sources ?? {}))
        .filter(({ code, pointer }) => code !== 'TM413' || !stays.later.has(pointer)),
      // Of another task the actions stand elsewhere
      ...stays.of[0] === file.task ? stays.found : [],
    ],
  }
}
