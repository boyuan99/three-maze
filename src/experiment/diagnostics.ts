// Diagnostics about an experiment file (ADR-0005; plan items TS-03, TS-04): one form for everything
// that reads a file and has something to say about it (the parser, the schema and reference checks,
// the compiler, the scene designer's lints), so that one list can show them all and a click can go
// to the place.
//
// Codes are stable: a code never changes its meaning, and a retired one is not reused.
//
//   TM1xx  the text and the schema: not JSON, duplicate key, unknown or missing key, wrong value,
//          a name reserved for a later version (ADR-0005 F10), another version than the content needs.
//          An editor cannot open a file with an error of these, but for the last (./index.ts)
//   TM2xx  references and ids: an id that names nothing, or nothing in the world in which it is
//          needed; one that is used twice, or differs only in letter case; one that is too long (TM204)
//   TM3xx  the task: a state or a world nobody comes to, a timer never started, ...
//   TM4xx  geometry and collisions: ADR-0001 R5's limits, spawn inside a solid, thin zones, ...; and
//          values that are right one by one and do not fit each other, those of the task included (TM405)
//   TM5xx  the stimulus, and what is left over: lit materials without a light, materials and textures
//          that nothing shows (TM503), variables, guards, factors and spawns that nothing uses (TM504)
//   TM6xx  assets: missing, of an unsupported kind, outside the experiment's folder
//   TM7xx  units: sizes that look like another unit

export type Severity = 'error' | 'warning' | 'info'

/** An RFC 6902 operation on the experiment file. */
export type PatchOperation =
  | { op: 'add' | 'replace' | 'test', path: string, value: unknown }
  | { op: 'remove', path: string }
  | { op: 'move' | 'copy', from: string, path: string }

export interface Diagnostic {
  /** 'error': the file cannot run. 'warning': it runs, but probably not as meant. 'info': worth knowing. */
  severity: Severity
  /** 'TM' and three digits (above). */
  code: string
  /** JSON Pointer (RFC 6901) to the value in the experiment file; '' for the whole file. */
  pointer: string
  /** One plain sentence: what is wrong and, where it helps, what would be right. */
  message: string
  /** The name the author probably meant. */
  didYouMean?: string
  /** A repair the designer offers as one button, and what the button says. */
  fix?: { label: string, patch: PatchOperation[] }
  /** Other values involved, for example the second of two objects with one id. */
  related?: string[]
}

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 }

/** Errors first, then warnings and infos; each in the order they were found. */
export function sortDiagnostics(list: readonly Diagnostic[]): Diagnostic[] {
  return [...list].sort((a, b) => RANK[a.severity] - RANK[b.severity])
}

export const hasErrors = (list: readonly Diagnostic[]): boolean => list.some(d => d.severity === 'error')

/** One key or index as a JSON Pointer token (RFC 6901: '~' is '~0', '/' is '~1'). */
export const pointerToken = (key: string | number): string => String(key).replace(/~/g, '~0').replace(/\//g, '~1')

/** A JSON Pointer from its keys and indices: pointer('worlds', 'main', 'objects', 3). */
export const pointer = (...keys: Array<string | number>): string => keys.map(key => `/${pointerToken(key)}`).join('')

/** The keys of a JSON Pointer; array indices stay strings. */
export function pointerKeys(text: string): string[] {
  if (text === '') return []
  if (!text.startsWith('/')) throw new TypeError(`not a JSON Pointer: ${JSON.stringify(text)}`)
  return text.slice(1).split('/').map(token => token.replace(/~1/g, '/').replace(/~0/g, '~'))
}

/** The value a JSON Pointer names, or undefined if there is none. */
export function valueAt(root: unknown, text: string): unknown {
  let value: unknown = root
  for (const key of pointerKeys(text)) {
    if (value === null || typeof value !== 'object') return undefined
    if (Array.isArray(value) ? !/^(0|[1-9][0-9]*)$/.test(key) : !Object.hasOwn(value, key)) return undefined
    value = (value as Record<string, unknown>)[key]
  }
  return value
}
