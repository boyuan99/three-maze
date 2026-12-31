// The world being edited, its node tree and the names in it: finding nodes, walking them, and making
// ids that are valid and free (ADR-0005 F4). Plain functions on the experiment file's own objects.
import { LONGEST_NAME } from '../../experiment/types.ts'
import type { ExperimentFile, GroupNode, Id, LengthUnit, SceneNode, World } from '../../experiment/types.ts'

/**
 * What an edit works on: the file and one of its worlds, the one being edited. Commands change
 * `world` in place; the rest of the file they reach through `file`.
 */
export interface Scope {
  file: ExperimentFile
  worldId: Id
  world: World
  /** The file's length unit. */
  unit: LengthUnit
}

/** The scope of one world, by default the one the experiment starts in. */
export function scopeOf(file: ExperimentFile, worldId: Id = file.initialWorld): Scope {
  const id = Object.hasOwn(file.worlds, worldId) ? worldId : Object.keys(file.worlds)[0]
  const world = id === undefined ? undefined : file.worlds[id]
  if (id === undefined || !world) throw new Error('the experiment has no world')
  return { file, worldId: id, world, unit: file.units.length }
}

export interface NodeVisit {
  node: SceneNode
  /** The groups it is in, outermost first. */
  ancestors: GroupNode[]
  /** The list that holds it, and its place in that list. */
  siblings: SceneNode[]
  index: number
  /** JSON Pointer from the world's `objects`: '/3/children/0'. */
  path: string
}

/** Every node of the tree, depth first, a group before its children. */
export function* walkNodes(nodes: SceneNode[], ancestors: GroupNode[] = [], path = ''): Generator<NodeVisit> {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]!
    const here = `${path}/${index}`
    yield { node, ancestors, siblings: nodes, index, path: here }
    if (node.type === 'group') yield* walkNodes(node.children, [...ancestors, node], `${here}/children`)
  }
}

/**
 * Where each node of a world is. A world in a snapshot is frozen and never changes (./document.ts), so this
 * is worked out once for it: lists, sheets and the view ask for hundreds of things at a time. It is kept for
 * the worlds that were asked about last and for no others. The history holds hundreds of old ones, which
 * share almost everything; what is worked out about them shares nothing, and would fill the memory.
 */
const placesIn = new Map<SceneNode[], ReadonlyMap<Id, NodeVisit>>()
const MOST_WORLDS = 16

export function findNode({ objects }: World, id: Id): NodeVisit | null {
  if (!Object.isFrozen(objects)) {
    for (const visit of walkNodes(objects)) if (visit.node.id === id) return visit
    return null
  }
  let places = placesIn.get(objects)
  if (!places) {
    // Of two with the same id the first, as in a draft: later entries of a Map win
    places = new Map([...walkNodes(objects)].reverse().map(visit => [visit.node.id, visit]))
    placesIn.set(objects, places)
    if (placesIn.size > MOST_WORLDS) placesIn.delete(placesIn.keys().next().value!) // the first is the oldest
  }
  return places.get(id) ?? null
}

/** The nodes with these ids, without those whose group is in the list too, in tree order. */
export function topNodes(world: World, ids: Iterable<Id>): NodeVisit[] {
  const wanted = new Set(ids)
  // One thing is found without going through all of them
  if (wanted.size < 2) return [...wanted].flatMap(id => findNode(world, id) ?? [])
  return [...walkNodes(world.objects)].filter(visit =>
    wanted.has(visit.node.id) && !visit.ancestors.some(group => wanted.has(group.id)))
}

/** The shapes of a node: itself, or every shape inside a group. */
export function shapesOf(node: SceneNode): Exclude<SceneNode, GroupNode>[] {
  return node.type === 'group' ? node.children.flatMap(shapesOf) : [node]
}

export const nodeIds = (world: World): Set<Id> => new Set([...walkNodes(world.objects)].map(visit => visit.node.id))

/** Why a text cannot be a name, for the person who typed it; null if it can. */
export function idProblem(text: string): string | null {
  if (!text) return 'Enter a name'
  if (/^[0-9_]/.test(text)) return 'A name starts with a letter'
  if (!/^[A-Za-z0-9_]+$/.test(text)) return 'Use only the letters a to z, digits and _'
  return text.length > LONGEST_NAME ? `A name has at most ${LONGEST_NAME} characters` : null
}
export const isId = (text: string): boolean => idProblem(text) === null

/** A valid id from what a person typed, cut to `most` characters: 'left arm wall' -> 'leftArmWall', '2nd cue' -> 'n2ndCue'. */
export function toId(text: string, fallback = 'item', most = LONGEST_NAME): Id {
  const words = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z0-9_]+/).filter(Boolean)
  const joined = words.map((word, i) => i === 0 ? word : word[0]!.toUpperCase() + word.slice(1)).join('')
  if (!joined) return fallback
  return (/^[A-Za-z]/.test(joined) ? joined : `n${joined}`).slice(0, most)
}

/**
 * `wanted` if it is free, else with the next free number: 'wall' -> 'wall2', 'pillar3' -> 'pillar4'.
 * Two ids that differ only in letter case count as the same (F4). What is too long loses its end.
 */
export function freeId(wanted: Id, taken: Iterable<Id>): Id {
  const used = new Set([...taken].map(id => id.toLowerCase()))
  const name = wanted.slice(0, LONGEST_NAME)
  if (!used.has(name.toLowerCase())) return name
  // Of a very long number the last digits count
  const [, stem = '', digits] = /^(.*?)(\d{0,9})$/.exec(name)!
  for (let n = digits ? Number(digits) + 1 : 2; ; n++) {
    const id = `${stem.slice(0, LONGEST_NAME - String(n).length)}${n}`
    if (!used.has(id.toLowerCase())) return id
  }
}
