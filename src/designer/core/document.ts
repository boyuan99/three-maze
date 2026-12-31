// The scene designer's document: the experiment file being edited, which of its worlds is being
// edited, what is selected, and the undo history. Every change of the file goes through it, as a
// function on a draft:
//
//   doc.edit('Move wall', draft => move(draft, ['object:stemLeft'], [1, 0, 0]))
//
// Snapshots never change: an edit works on a copy and replaces the whole file, so whoever holds a
// snapshot (the compiler's result, the undo history, a view being drawn) keeps a consistent one, and
// undo is putting an old one back. They are frozen, so that a change past this rule throws where it
// is made. What an edit leaves as it was, a world, an object or the task, stays the same object
// (./versions.ts): what was worked out about it (compiled, checked, drawn) stays valid.
//
// The world being edited is part of a snapshot, because undoing a change in another world has to show
// that world.
//
// A drag is one gesture: each mouse move starts again from the snapshot the gesture began with, so
// nothing accumulates, and only its end makes an undo step.
//
// Plain TypeScript without Vue or the DOM: the interface subscribes to it (src/designer/ui).
import { isKnownVersion, neededVersion } from '../../experiment/version.ts'
import type { ExperimentFile, Id, World } from '../../experiment/types.ts'
import { refExists } from './refs.ts'
import type { Ref } from './refs.ts'
import { scopeOf } from './tree.ts'
import type { Scope } from './tree.ts'
import { copyOf, freeze, isSame, share } from './versions.ts'

/** What an edit wants to be seen afterwards. */
export interface After {
  select?: readonly Ref[]
  /** The world to edit from now on. */
  world?: Id
}
/** Changes the draft in place; the references it returns, if any, become the selection. */
export type Change = (draft: Scope) => readonly Ref[] | After | void

export interface EditOptions {
  /**
   * Edits in a row with the same key make one undo step (typing in a field, nudging with the arrow
   * keys), as long as nothing else happens in between and each comes within COALESCE_MS of the last.
   */
  coalesce?: string | null
  /** The change reaches beyond the world being edited (and the task): all worlds are copied. */
  whole?: boolean
}

/** What a subscriber is told: what changed, and whether a gesture is still going on. */
export interface DocumentEvent {
  file: boolean
  selection: boolean
  /** Another world is being edited now. */
  world: boolean
  live: boolean
}

/** A change that is still being made, such as a drag. */
export interface Gesture {
  /** Replaces the gesture's change: applied to the snapshot the gesture began with. */
  update(change: Change): void
  /** Ends it as one undo step (none if nothing changed). */
  commit(label?: string): void
  /** Puts back what was there before. */
  cancel(): void
  readonly active: boolean
}

export interface DesignerDocument {
  readonly file: ExperimentFile
  /** The world being edited. */
  readonly worldId: Id
  readonly world: World
  /** The file and the world being edited, to read from. */
  readonly scope: Scope
  readonly selection: readonly Ref[]
  /** Goes up with every change of the file, gestures included. */
  readonly revision: number
  /** Whether a gesture is going on: until it ends nothing else can change the file. */
  readonly busy: boolean
  /** The version that was opened. */
  readonly first: ExperimentFile
  /** The version on the disk; null while it is on none. */
  readonly saved: ExperimentFile | null
  /** Whether the file differs from that version, or is on no disk. */
  readonly dirty: boolean
  /** What undo and redo would do, or null. */
  readonly undoLabel: string | null
  readonly redoLabel: string | null
  /** Applies one change as one undo step; false if it changed nothing. */
  edit(label: string, change: Change, options?: EditOptions): boolean
  /** Puts a whole new file in its place, as one undo step (the File workspace, a generator). */
  replace(label: string, file: ExperimentFile, options?: Pick<EditOptions, 'coalesce'>): boolean
  begin(label: string): Gesture
  undo(): boolean
  redo(): boolean
  select(refs: readonly Ref[], mode?: 'set' | 'add' | 'toggle'): void
  isSelected(ref: Ref): boolean
  /** Edits another world of the file from now on; no undo step. */
  enter(world: Id): void
  /** A version, by default the one now, is what is on the disk. */
  markSaved(version?: ExperimentFile): void
  /** Starts over with another file: no history, nothing selected, in its initial world. */
  open(file: ExperimentFile, options?: { dirty?: boolean }): void
  subscribe(listener: (event: DocumentEvent) => void): () => void
}

export const HISTORY_LIMIT = 300
export const COALESCE_MS = 1200

interface Snapshot {
  file: ExperimentFile
  worldId: Id
  selection: readonly Ref[]
}

interface Step {
  label: string
  before: Snapshot
  after: Snapshot
  coalesce: string | null
  at: number
}

/** A copy to change of everything but the other worlds: they are frozen, so a change of one throws. */
const draftOf = ({ file, worldId }: Snapshot): ExperimentFile =>
  ({ ...copyOf({ ...file, worlds: {} }), worlds: { ...file.worlds, [worldId]: copyOf(file.worlds[worldId]!) } })

export function createDocument(initial: ExperimentFile): DesignerDocument {
  const listeners = new Set<(event: DocumentEvent) => void>()
  let file = freeze(copyOf(initial)), first = file
  /** What is on the disk; null for what is on none. */
  let saved: ExperimentFile | null = file
  let worldId = scopeOf(file).worldId
  let selection: readonly Ref[] = []
  let revision = 0
  let undoStack: Step[] = []
  let redoStack: Step[] = []
  /** The gesture that is going on. One that is overtaken, by another file that was opened, moves nothing any more. */
  let gesture: { isOvertaken: boolean } | null = null

  const emit = (event: Partial<DocumentEvent>) => {
    const full: DocumentEvent = { file: false, selection: false, world: false, live: gesture !== null, ...event }
    for (const listener of [...listeners]) listener(full)
  }
  const snapshot = (): Snapshot => ({ file, worldId, selection })
  const sameRefs = (a: readonly Ref[], b: readonly Ref[]) => a.length === b.length && a.every((r, i) => r === b[i])

  /** Puts a snapshot in place and tells the subscribers what changed. */
  function show(next: Snapshot): void {
    // What no longer exists cannot stay selected, nor a world that is gone be edited
    const scope = scopeOf(next.file, next.worldId)
    const kept = next.selection.filter(r => refExists(scope, r))
    const nextSelection = kept.length === next.selection.length ? next.selection : kept
    const event = { file: next.file !== file, world: scope.worldId !== worldId, selection: !sameRefs(nextSelection, selection) }
    if (event.file) {
      file = next.file
      revision++
    }
    worldId = scope.worldId
    if (event.selection) selection = nextSelection
    if (event.file || event.selection || event.world) emit(event)
  }

  /** The snapshot a change makes of another, or null if nothing would be different. */
  function apply(base: Snapshot, change: Change, whole: boolean): Snapshot | null {
    const draft = whole ? copyOf(base.file) : draftOf(base)
    const outcome = change(scopeOf(draft, base.worldId))
    // What a change adds or takes away may belong to another version of the format
    if (isKnownVersion(draft.version)) draft.version = neededVersion(draft)
    const after: After = Array.isArray(outcome) ? { select: outcome as readonly Ref[] } : (outcome as After | undefined) ?? {}
    const next = freeze(share(base.file, draft))
    if (next === base.file && !after.select && after.world === undefined) return null
    const world = after.world ?? base.worldId
    return { file: next, worldId: world, selection: after.select ?? (world === base.worldId ? base.selection : []) }
  }

  function record(step: Step): void {
    const last = undoStack.at(-1)
    if (last && step.coalesce !== null && last.coalesce === step.coalesce && step.at - last.at <= COALESCE_MS
      && last.after.file === step.before.file) {
      last.after = step.after
      last.at = step.at
    } else {
      undoStack.push(step)
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift()
    }
    redoStack = []
  }

  const refuseInGesture = () => {
    if (gesture) throw new Error('the document is being changed by a gesture that has not ended')
  }

  function edit(label: string, change: Change, { coalesce = null, whole = false }: EditOptions = {}): boolean {
    refuseInGesture()
    const before = snapshot()
    const after = apply(before, change, whole)
    if (!after) return false
    if (after.file !== before.file) record({ label, before, after, coalesce, at: performance.now() })
    show(after)
    return after.file !== before.file
  }

  function begin(label: string): Gesture {
    refuseInGesture()
    const base = snapshot()
    let latest = base
    /** Something was drawn live: whoever drew it has to hear that it is over, also where nothing came of it. */
    let isDrawn = false
    const own = gesture = { isOvertaken: false }
    const goesOn = (): boolean => {
      if (gesture !== own && !own.isOvertaken) throw new Error(`the gesture "${label}" has ended`)
      return gesture === own
    }
    return {
      get active() { return gesture === own },
      update(change) {
        if (!goesOn()) return
        latest = apply(base, change, false) ?? base
        isDrawn ||= latest.file !== file
        show(latest)
      },
      commit(finalLabel = label) {
        if (!goesOn()) return
        gesture = null
        if (latest.file !== base.file) record({ label: finalLabel, before: base, after: snapshot(), coalesce: null, at: performance.now() })
        if (isDrawn) emit({ file: true })
      },
      cancel() {
        if (!goesOn()) return
        gesture = null
        if (isDrawn && file === base.file) emit({ file: true })
        show(base)
      },
    }
  }

  function step(from: Step[], to: Step[], side: 'before' | 'after'): boolean {
    refuseInGesture()
    const taken = from.pop()
    if (!taken) return false
    to.push(taken)
    taken.coalesce = null // a later edit must not join a step that was undone and redone
    show(taken[side])
    return true
  }

  return {
    get file() { return file },
    get worldId() { return worldId },
    get world() { return file.worlds[worldId]! },
    get scope() { return scopeOf(file, worldId) },
    get selection() { return selection },
    get revision() { return revision },
    get busy() { return gesture !== null },
    get first() { return first },
    get saved() { return saved },
    get dirty() { return !saved || !isSame(saved, file) },
    get undoLabel() { return undoStack.at(-1)?.label ?? null },
    get redoLabel() { return redoStack.at(-1)?.label ?? null },
    edit,
    replace: (label, next, options) => edit(label, ({ file: draft }) => {
      for (const key of Object.keys(draft)) delete (draft as unknown as Record<string, unknown>)[key]
      Object.assign(draft, copyOf(next))
      return Object.hasOwn(next.worlds, worldId) ? undefined : { world: next.initialWorld }
    }, { ...options, whole: true }),
    begin,
    undo: () => step(undoStack, redoStack, 'before'),
    redo: () => step(redoStack, undoStack, 'after'),
    select(refs, mode = 'set') {
      const unique = [...new Set(refs)]
      const next = mode === 'set' ? unique
        : mode === 'add' ? [...selection, ...unique.filter(r => !selection.includes(r))]
          : [...selection.filter(r => !unique.includes(r)), ...unique.filter(r => !selection.includes(r))]
      show({ file, worldId, selection: next })
    },
    isSelected: r => selection.includes(r),
    enter(world) {
      refuseInGesture()
      if (!Object.hasOwn(file.worlds, world)) throw new Error(`the experiment has no world ${JSON.stringify(world)}`)
      // States belong to the task, which all worlds share: they stay selected
      if (world !== worldId) show({ file, worldId: world, selection: selection.filter(r => r.startsWith('state:')) })
    },
    markSaved(version = file) {
      // Read from the disk it has nothing in common with this one yet, and every comparison would take long
      saved = freeze(share(file, version))
      emit({})
    },
    open(next, { dirty = false } = {}) {
      if (gesture) gesture.isOvertaken = true
      gesture = null
      undoStack = []
      redoStack = []
      file = first = freeze(copyOf(next))
      saved = dirty ? null : file
      worldId = scopeOf(file).worldId
      selection = []
      revision++
      emit({ file: true, selection: true, world: true })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
