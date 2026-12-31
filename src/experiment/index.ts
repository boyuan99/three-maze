// The experiment file, formats 1.0 and 1.1 (ADR-0005; plan item TS-03): reading, checking and writing files.
// docs/scene-designer.md lists the contract. Everything here is plain TypeScript that runs in Node, in a
// worker and in the renderer.
import { hasTheForm, inFileOrder, validateExperiment } from './validate.ts'
import { sortDiagnostics } from './diagnostics.ts'
import type { Diagnostic } from './diagnostics.ts'
import { parseExperimentText } from './parse.ts'
import type { TextPositions } from './parse.ts'
import type { ExperimentFile } from './types.ts'

export * from './diagnostics.ts'
export * from './types.ts'
export { formatExperiment } from './format.ts'
export { parseExperimentText } from './parse.ts'
export type { ParsedText, TextPositions, TextRange } from './parse.ts'
export { applyPatch } from './patch.ts'
export { breaksTheForm, validateExperiment, warmValidator } from './validate.ts'
export { isKnownVersion, neededVersion } from './version.ts'

export interface ReadResult {
  /**
   * Null if the text cannot be taken for an experiment file: any TM1xx error but one, a `version` that
   * is lower than what the file uses. With that one, or with errors of references (TM2xx), of the task
   * (TM3xx) or of the world (TM4xx) only, it is there, so that an editor can show and repair it.
   */
  file: ExperimentFile | null
  /** Errors first; otherwise in the order of the text. */
  diagnostics: Diagnostic[]
  positions: TextPositions
}

/** Parses and checks the text of an experiment file. */
export function readExperiment(text: string): ReadResult {
  const { value, diagnostics: syntax, positions } = parseExperimentText(text)
  if (value === undefined) return { file: null, diagnostics: syntax, positions }
  const found = validateExperiment(value)
  const diagnostics = syntax.length ? sortDiagnostics(inFileOrder(value, [...syntax, ...found])) : found
  return { file: hasTheForm(value, diagnostics) ? value : null, diagnostics, positions }
}
