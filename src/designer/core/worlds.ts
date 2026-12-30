// The worlds of an experiment: adding, copying, removing, ordering, and which one a session starts
// in. An experiment with several worlds switches between them while it runs, when its task says so
// (the action switchWorld; ADR-0005, amendment of 2026-12-24). These commands change the whole
// file: give them to DesignerDocument.edit with { whole: true }.
import type { ExperimentFile, Id, World } from '../../experiment/types.ts'
import type { After } from './document.ts'
import { ownNames } from './mentions.ts'
import { freeId } from './tree.ts'

/** An empty world with a floor to stand on. */
export const emptyWorld = (): World => ({
  fall: 'none',
  objects: [{ type: 'box', id: 'floor', size: [100, 1, 100], position: [0, -0.5, 0] }],
  spawns: { start: { position: [0, 0, 0] } },
})

/** An experiment to draw everything in oneself; it also stands in for one that cannot be read yet. */
export const emptyExperiment = (): ExperimentFile => ({
  format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' }, worlds: { world: emptyWorld() }, initialWorld: 'world',
})

/** Gives a world that comes in its own name wherever the others have theirs: the task tells them apart by it. */
function introduce(file: ExperimentFile, id: Id, world: World): World {
  for (const name of ownNames(file)) (world.taskParams ??= {})[name] = id
  return world
}

/** Adds a world under a free name, after the others; it is the one to edit from now on. */
export function addWorld(file: ExperimentFile, world: World, wanted: Id = 'world'): { world: Id } {
  const id = freeId(wanted, Object.keys(file.worlds))
  file.worlds[id] = introduce(file, id, structuredClone(world))
  return { world: id }
}

/** Copies a world: the usual start of a second context that differs in its look only. */
export function duplicateWorld(file: ExperimentFile, id: Id): After {
  const copy = addWorld(file, file.worlds[id]!, id)
  moveWorld(file, copy.world, Object.keys(file.worlds).indexOf(id) + 1)
  return copy
}

/** Removes a world, never the last one; what switched to it in the task is left for the checks to show. */
export function removeWorld(file: ExperimentFile, id: Id): After | void {
  const names = Object.keys(file.worlds)
  if (names.length < 2 || !names.includes(id)) return
  const at = names.indexOf(id)
  delete file.worlds[id]
  const next = names[at + 1] ?? names[at - 1]!
  if (file.initialWorld === id) file.initialWorld = names.find(name => name !== id)!
  return { world: next }
}

/** Puts a world at another place in the list (it is shown in this order; nothing else depends on it). */
export function moveWorld(file: ExperimentFile, id: Id, index: number): void {
  const entries = Object.entries(file.worlds)
  const at = entries.findIndex(([key]) => key === id)
  if (at < 0) return
  const [entry] = entries.splice(at, 1)
  entries.splice(Math.max(0, Math.min(index, entries.length)), 0, entry!)
  file.worlds = Object.fromEntries(entries)
}
