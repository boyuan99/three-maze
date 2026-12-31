// The numbers that tie a remark to its place: the first problem of the list is 1, and its number
// stands in the list of problems, in the row of the thing it is about, at its label in the 3D view and
// on its data sheet. All of them read this one numbering.
import type { Severity } from '../../experiment/diagnostics.ts'
import type { Id } from '../../experiment/types.ts'
import type { Ref } from '../core/refs.ts'
import type { Problem } from './model.ts'

export interface Mark {
  /** The number of the worst remark about the thing. */
  number: number
  severity: Severity
  /** All remarks about it, the worst first. */
  problems: Problem[]
}

/** The marks of the things of a world, and of what belongs to no world (states). The problems come worst first. */
export function marksOf(problems: readonly Problem[], world: Id): Map<Ref, Mark> {
  const marks = new Map<Ref, Mark>()
  problems.forEach((problem, index) => {
    if (!problem.ref || (problem.world !== null && problem.world !== world)) return
    const mark = marks.get(problem.ref)
    if (mark) mark.problems.push(problem)
    else marks.set(problem.ref, { number: index + 1, severity: problem.severity, problems: [problem] })
  })
  return marks
}
