// Names as people type them. An id of the file has letters, digits and _ only (ADR-0005 F4); a person
// types 'left arm wall'. What is meant is clear, so it becomes leftArmWall without a question; what
// cannot be meant (an empty name, a digit first, one that is taken or too long) is answered with the reason.
import { rename, renameProblem } from '../core/commands.ts'
import { sharedWith } from '../core/mentions.ts'
import { parseRef } from '../core/refs.ts'
import type { Ref } from '../core/refs.ts'
import { isId, toId } from '../core/tree.ts'
import type { Scope } from '../core/tree.ts'
import type { CommandContext } from './commands.ts'
import type { DesignerModel } from './model.ts'

/** The id a typed name stands for; what has no sensible id is left as it was typed. */
export function idFrom(text: string): string {
  const typed = text.trim()
  if (isId(typed)) return typed
  return /^[A-Za-z]/.test(typed.normalize('NFKD')) ? toId(typed, typed, Infinity) : typed
}

/** Why a thing cannot have a typed name, for the person who typed it; null if it can. */
export const nameProblem = (scope: Scope, target: Ref, text: string): string | null => renameProblem(scope, target, idFrom(text))

/** Gives a thing the name that was typed, as one undo step; false if it cannot have it. */
export function applyName({ doc, carryNotes }: Pick<DesignerModel, 'doc' | 'carryNotes'>, target: Ref, text: string): boolean {
  if (nameProblem(doc.scope, target, text)) return false
  const { id } = parseRef(target), to = idFrom(text)
  if (to === id) return true
  // What the task names is renamed in every world that shares the name (core/mentions.ts)
  return doc.edit(`Rename ${id}`, (draft) => {
    // Before it has its new name: as soon as the old one is gone its notes are dropped, and the 3D view asks for those of a world
    for (const world of [draft.worldId, ...alsoRenamedIn(draft, target)]) carryNotes(world, target, to)
    return rename(draft, target, to)
  }, { whole: true })
}

/** The other worlds in which a zone or a spawn point gets a new name with this one, for a word about it. */
export function alsoRenamedIn({ file, worldId }: Scope, target: Ref): string[] {
  const { kind, id } = parseRef(target)
  return kind === 'zone' || kind === 'spawn' ? sharedWith(file, worldId, kind, id) : []
}

/** applyName(), with a word about the other worlds whose thing of that name has the new name as well. */
export function renameThing(ui: Pick<CommandContext, 'model' | 'notify'>, target: Ref, text: string): boolean {
  const also = alsoRenamedIn(ui.model.doc.scope, target)
  const done = applyName(ui.model, target, text)
  if (done && also.length) ui.notify(`Renamed in ${also.join(', ')} as well: the task means them together`, { undo: true })
  return done
}
