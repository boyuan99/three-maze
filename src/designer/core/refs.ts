// Names for the things a person can select in the scene designer: 'object:stemLeft', 'zone:goalLeft',
// 'light:0', 'state:run'. They mean the things of one world, the one being edited; states belong to the
// task, which all worlds share. The same strings are the keys of the compiler's source table
// (src/compiler/ir.ts), so a reference leads to its JSON Pointer and, with refAtPointer(), a
// diagnostic's pointer leads back to the world and the thing it is about.
import { pointer, pointerKeys } from '../../experiment/diagnostics.ts'
import type { ExperimentFile, GroupNode, SceneNode, World } from '../../experiment/types.ts'
import { findNode } from './tree.ts'
import type { Scope } from './tree.ts'

const REF_KINDS = ['object', 'zone', 'spawn', 'light', 'material', 'texture', 'state', 'world'] as const
export type RefKind = (typeof REF_KINDS)[number]
export type Ref = `${RefKind}:${string}`

/** References to things that stand in the world and can be moved, hidden and locked. */
export type PlacedRef = `${'object' | 'zone' | 'spawn' | 'light'}:${string}`

export const ref = <K extends RefKind>(kind: K, id: string | number): `${K}:${string}` => `${kind}:${id}`

const FORM = new RegExp(`^(${REF_KINDS.join('|')}):`)
export const isRef = (value: unknown): value is Ref => typeof value === 'string' && FORM.test(value)

/** The kind and the id of a reference. */
export function parseRef(text: string): { kind: RefKind, id: string } {
  if (!isRef(text)) throw new TypeError(`not a reference: ${JSON.stringify(text)}`)
  const at = text.indexOf(':')
  return { kind: text.slice(0, at) as RefKind, id: text.slice(at + 1) }
}

/** The ids of those among some references that are of one kind. */
export const idsOf = (refs: readonly Ref[], kind: RefKind): string[] => refs.map(parseRef).filter(r => r.kind === kind).map(r => r.id)

export const isPlaced = (text: string): text is PlacedRef => /^(object|zone|spawn|light):/.test(text)

/** Whether the thing a reference names exists. */
export function refExists({ file, world, worldId }: Scope, text: Ref): boolean {
  const { kind, id } = parseRef(text)
  switch (kind) {
    case 'object': return findNode(world, id) !== null
    case 'light': return /^\d+$/.test(id) && Number(id) < (world.lights?.length ?? 0)
    case 'state': return Object.hasOwn(file.task?.stateMachine.states ?? {}, id)
    case 'world': return id === worldId
    default: return Object.hasOwn(world[`${kind}s`] ?? {}, id)
  }
}

/** The groups a thing is in, outermost first. */
export function groupsOf(world: World, target: Ref): readonly GroupNode[] {
  const { kind, id } = parseRef(target)
  return (kind === 'object' ? findNode(world, id)?.ancestors : null) ?? []
}

/** The JSON Pointer to the thing a reference names, or null if there is none. */
export function pointerOf(scope: Scope, text: Ref): string | null {
  if (!refExists(scope, text)) return null
  const { kind, id } = parseRef(text)
  const { worldId, world } = scope
  switch (kind) {
    case 'object': return pointer('worlds', worldId, 'objects') + findNode(world, id)!.path
    case 'light': return pointer('worlds', worldId, 'lights', id)
    case 'state': return pointer('task', 'stateMachine', 'states', id)
    case 'world': return pointer('worlds', worldId)
    default: return pointer('worlds', worldId, `${kind}s`, id)
  }
}

/** What a JSON Pointer is about: a thing, and the world it is in (null for the task and the file's own keys). */
export interface Place {
  world: string | null
  ref: Ref | null
}

/**
 * The thing a JSON Pointer is about: the innermost object, zone, spawn, light, material, texture or
 * state on its way, the world for the rest of a world, nothing for the file's own keys.
 */
export function refAtPointer(file: ExperimentFile, text: string): Place {
  const [first, second, third, fourth, ...rest] = pointerKeys(text)
  if (first === 'task') {
    return { world: null, ref: second === 'stateMachine' && third === 'states' && fourth !== undefined ? ref('state', fourth) : null }
  }
  const world = first === 'worlds' && second !== undefined ? file.worlds[second] as World | undefined : undefined
  if (!world || second === undefined) return { world: null, ref: null }
  const place = (r: Ref): Place => ({ world: second, ref: r })
  const kind = (['zone', 'spawn', 'light', 'material', 'texture'] as const).find(one => third === `${one}s`)
  if (kind && fourth !== undefined) return place(ref(kind, fourth))
  let node: SceneNode | undefined = third === 'objects' ? world.objects[Number(fourth)] : undefined
  for (let i = 0; node?.type === 'group' && rest[i] === 'children' && rest[i + 1] !== undefined; i += 2) {
    node = node.children[Number(rest[i + 1])] ?? node
  }
  return place(node ? ref('object', node.id) : ref('world', second))
}
