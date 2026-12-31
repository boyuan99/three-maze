// Repairing many problems at once: those whose repair is certain, in one undo step. A repair that
// takes something away that may be wanted, or that changes what an object does or what the numbers
// mean, is left to a person who looks at it.
import { applyPatch, pointerKeys } from '../../../experiment/index.ts'
import type { Diagnostic, ExperimentFile, Severity } from '../../../experiment/index.ts'

/**
 * Codes whose repair is a decision: a shape that is given up as a wall or taken out (TM401 to TM404),
 * when a session ends (TM306), what nothing uses yet, because it was only just made (TM503, TM504), all
 * numbers read in another unit (TM701).
 */
const DECISIONS = new Set(['TM306', 'TM401', 'TM402', 'TM403', 'TM404', 'TM503', 'TM504', 'TM701'])

export const isSure = ({ code, fix }: Pick<Diagnostic, 'code' | 'fix'>): boolean => !!fix && !DECISIONS.has(code)

/** Whether a repair takes an entry out of a list, which moves the ones after it. */
const shifts = ({ fix }: Diagnostic) => fix!.patch.some(step => step.op === 'remove' && /\/\d+$/.test(step.path))

/** Later places first, so that taking one out does not move the next one. */
function backwards(a: Diagnostic, b: Diagnostic): number {
  const [p, q] = [a, b].map(({ fix }) => pointerKeys(fix!.patch[0]!.path)) as [string[], string[]]
  for (let i = 0; i < Math.min(p.length, q.length); i++) {
    if (p[i] === q[i]) continue
    return /^\d+$/.test(p[i]!) && /^\d+$/.test(q[i]!) ? Number(q[i]) - Number(p[i]) : p[i]! < q[i]! ? 1 : -1
  }
  return q.length - p.length
}

/** The file with every certain repair made, and which problems that were. */
export function repairAll<T extends Diagnostic>(file: ExperimentFile, problems: readonly T[]): { file: ExperimentFile, done: T[] } {
  const sure = problems.filter(isSure)
  const done: T[] = []
  let next = file
  for (const problem of [...sure.filter(p => !shifts(p)), ...sure.filter(shifts).sort(backwards)]) {
    try {
      next = applyPatch(next, problem.fix!.patch)
      done.push(problem)
    } catch {
      // Another repair has already changed that place; the checks look again afterwards
    }
  }
  return { file: next, done }
}

export type Filter = 'all' | Severity

export const FILTERS: ReadonlyArray<{ value: Filter, label: string }> = [
  { value: 'all', label: 'All' }, { value: 'error', label: 'Errors' }, { value: 'warning', label: 'Warnings' },
  { value: 'info', label: 'Notes' },
]

export interface Numbered<T> { problem: T, number: number }

/** The problems a filter lets through, with their numbers in the whole list. */
export const filtered = <T extends { severity: Severity }>(problems: readonly T[], filter: Filter): Array<Numbered<T>> =>
  problems.map((problem, index) => ({ problem, number: index + 1 }))
    .filter(({ problem }) => filter === 'all' || problem.severity === filter)
