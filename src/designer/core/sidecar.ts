// What the scene designer remembers about an experiment that is not part of it: for each world which
// objects are hidden or locked while editing, where the camera stood and the parameters a maze was
// generated from, and where the task's states stand in their drawing. It is kept in
// <name>.designer.json beside the experiment file and never enters the experiment, its hash or a
// session record (ADR-0005 F2, F9). Losing it loses no part of the experiment, so an unreadable
// sidecar is ignored rather than reported as an error.
import { isRecord } from '../../experiment/mend.ts'
import type { ExperimentFile, Id } from '../../experiment/types.ts'
import { isRef, refExists } from './refs.ts'
import type { Ref } from './refs.ts'
import { scopeOf } from './tree.ts'
import type { Scope } from './tree.ts'

const SIDECAR_FORMAT = 'three-maze-designer'
const SIDECAR_VERSION = 1

export interface SavedView {
  kind: 'perspective' | 'top' | 'front' | 'back' | 'left' | 'right'
  /** Camera position and the point it looks at, cm. */
  position: [number, number, number]
  target: [number, number, number]
  zoom: number
  /** How far the plan is turned, degrees, whichever view is in use; without it north (-Z) is up. */
  turn?: 90 | 180 | 270
}

/** What is remembered about one world. */
export interface WorldNotes {
  hidden: Ref[]
  locked: Ref[]
  view: SavedView | null
  /**
   * The generator the maze came from and its parameters, with the SHA-256 of the world it made: while
   * the world still has that hash, the parameters can be changed and the maze made again.
   */
  generated: { generator: string, values: Record<string, unknown>, world: string } | null
}

export interface Sidecar {
  format: typeof SIDECAR_FORMAT
  version: typeof SIDECAR_VERSION
  worlds: Record<Id, WorldNotes>
  /** Where a person put the states in the drawing of the task; the others are laid out by the program. */
  states: Record<Id, [number, number]>
}

/**
 * What the views are called in the file. For a time the one from the right was the only one from a side, and
 * it keeps the name it had: a program of that time opens it still. One that a program does not know, as that
 * one does not know those from the back and from the left, is left out, and the world is seen as at first.
 */
const KINDS: Readonly<Record<SavedView['kind'], string>> = {
  perspective: 'perspective', top: 'top', front: 'front', back: 'back', left: 'left', right: 'side',
}
const VIEWS = Object.keys(KINDS) as Array<SavedView['kind']>

export const emptyNotes = (): WorldNotes => ({ hidden: [], locked: [], view: null, generated: null })
export const emptySidecar = (): Sidecar => ({ format: SIDECAR_FORMAT, version: SIDECAR_VERSION, worlds: {}, states: {} })

const vector = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)

function readNotes(value: Record<string, unknown>, scope: Scope): WorldNotes {
  const notes = emptyNotes()
  const refs = (list: unknown) => Array.isArray(list) ? list.filter((r): r is Ref => isRef(r) && refExists(scope, r)) : []
  notes.hidden = refs(value.hidden)
  notes.locked = refs(value.locked)
  const view = value.view
  const kind = isRecord(view) && VIEWS.find(name => KINDS[name] === view.kind)
  if (kind && vector(view.position) && vector(view.target) && typeof view.zoom === 'number' && view.zoom > 0) {
    notes.view = { kind, position: view.position, target: view.target, zoom: view.zoom }
    const turn = ([90, 180, 270] as const).find(degrees => degrees === view.turn)
    if (turn) notes.view.turn = turn
  }
  const made = value.generated
  if (isRecord(made) && typeof made.generator === 'string' && isRecord(made.values) && typeof made.world === 'string') {
    notes.generated = { generator: made.generator, values: made.values, world: made.world }
  }
  return notes
}

/** Reads a sidecar's text; whatever is missing or wrong is left at its default. */
export function readSidecar(text: string | null, file: ExperimentFile): Sidecar {
  const result = emptySidecar()
  let value: unknown
  try {
    value = JSON.parse(text ?? 'null')
  } catch {
    return result
  }
  if (!isRecord(value) || value.format !== SIDECAR_FORMAT || value.version !== SIDECAR_VERSION) return result
  for (const id of Object.keys(file.worlds)) {
    const notes = isRecord(value.worlds) && Object.hasOwn(value.worlds, id) ? value.worlds[id] : null
    if (isRecord(notes)) result.worlds[id] = readNotes(notes, scopeOf(file, id))
  }
  for (const [id, at] of Object.entries(isRecord(value.states) ? value.states : {})) {
    if (file.task && Object.hasOwn(file.task.stateMachine.states, id) && Array.isArray(at) && at.length === 2 && at.every(Number.isFinite)) {
      result.states[id] = [at[0], at[1]]
    }
  }
  return result
}

export function writeSidecar(sidecar: Sidecar): string {
  const worlds = Object.fromEntries(Object.entries(sidecar.worlds).map(([id, { view, ...notes }]) =>
    [id, { ...notes, view: view && { ...view, kind: KINDS[view.kind] } }]))
  return `${JSON.stringify({ ...sidecar, worlds }, null, 2)}\n`
}
