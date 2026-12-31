// The pieces that the checks in this folder make their diagnostics of (./diagnostics.ts).
import type { Diagnostic, PatchOperation } from './diagnostics.ts'

export type Fix = NonNullable<Diagnostic['fix']>
type More = Partial<Pick<Diagnostic, 'didYouMean' | 'fix' | 'related'>>

function diagnostic(
  severity: Diagnostic['severity'], code: string, pointer: string, message: string, more: More,
): Diagnostic {
  const result: Diagnostic = { severity, code, pointer, message }
  if (more.didYouMean !== undefined) result.didYouMean = more.didYouMean
  if (more.fix) result.fix = more.fix
  if (more.related?.length) result.related = more.related
  return result
}

/** An error; what is undefined or empty in `more` is left out. */
export const problem = (code: string, pointer: string, message: string, more: More = {}): Diagnostic =>
  diagnostic('error', code, pointer, message, more)

/** Something that runs, but probably not as it was meant. */
export const warning = (code: string, pointer: string, message: string, more: More = {}): Diagnostic =>
  diagnostic('warning', code, pointer, message, more)

const oneStep = (label: string, operation: PatchOperation): Fix => ({ label, patch: [operation] })

/** A fix that writes one value in several places. */
export const writes = (label: string, value: unknown, ...pointers: string[]): Fix =>
  ({ label, patch: pointers.map((path): PatchOperation => ({ op: 'replace', path, value })) })

export const adds = (label: string, path: string, value: unknown): Fix =>
  oneStep(label, { op: 'add', path, value })

export const removes = (label: string, path: string): Fix => oneStep(label, { op: 'remove', path })

/** Gives a key another name in the object it is in. */
export const moves = (label: string, from: string, path: string): Fix =>
  oneStep(label, { op: 'move', from, path })
