// The scene designer's commands: every change a person can make to a world, as functions on a draft
// of the experiment file and the world being edited (Scope, ./tree.ts; ./document.ts makes the
// draft). Buttons, shortcuts, handles and the command list all call these; each returns the references
// that should be selected afterwards where that differs from before. Distances are world cm, angles
// degrees; the file keeps its own unit and nesting.
//
// A command leaves the file well-formed: names stay valid and unique, references follow a renamed
// thing, defaults are left out rather than written. It does not judge: a scene that breaks a limit is
// the lints' business, so that a person can pass through a broken state on the way to a good one.
import { fromCm } from '../../compiler/units.ts'
import type {
  GroupNode, Id, Light, Material, SceneNode, Spawn, Texture, Vec3, World, Zone,
} from '../../experiment/types.ts'
import type { After } from './document.ts'
import {
  boundsCenter, boxBounds, changeFrame, groupFrame, mergeBounds, mirrorLight, mirrorNode, mirrorSpawn, mirrorZone, moveBy,
  moveLight, moveNode, moveSpawn, moveZone, multiply, nodeBounds, nodeMatrix, pointBounds, shapeBox, stretch, transpose, turn, turnAbout,
  WORLD_FRAME, worldPoint, yawMatrix, zoneBox,
} from './geometry.ts'
import type { Bounds, Frame, Matrix3, MirrorAxis, Motion } from './geometry.ts'
import { rekey, renameMentions, renameWorldMentions, sharedWith, transitions } from './mentions.ts'
import { tidy } from '../../ui/numbers.ts'
import { idsOf, parseRef, ref } from './refs.ts'
import type { Ref, RefKind } from './refs.ts'
import { findNode, freeId, idProblem, nodeIds, shapesOf, topNodes } from './tree.ts'
import type { NodeVisit, Scope } from './tree.ts'

/** The placed things among some references, resolved in the draft; a node inside a selected group is left out. */
interface Placed {
  nodes: NodeVisit[]
  zones: Array<[Id, Zone]>
  spawns: Array<[Id, Spawn]>
  lights: Array<[string, Light]>
}

function placed({ world }: Scope, refs: readonly Ref[]): Placed {
  const those = <T>(kind: RefKind, find: (id: string) => T | undefined) => idsOf(refs, kind).flatMap((id): Array<[string, T]> => {
    const thing = find(id)
    return thing ? [[id, thing]] : []
  })
  return {
    nodes: topNodes(world, idsOf(refs, 'object')),
    zones: those('zone', id => world.zones?.[id]),
    spawns: those('spawn', id => world.spawns[id]),
    lights: those('light', id => world.lights?.[Number(id)]),
  }
}

// ---- where things are ----

/** World bounds of one placed thing, cm; a spawn and a light are points. */
export function refBounds(scope: Scope, target: Ref): Bounds | null {
  const { unit } = scope
  const found = placed(scope, [target])
  const [visit] = found.nodes
  if (visit) return nodeBounds(visit.node, groupFrame(visit.ancestors, unit), unit)
  if (found.zones[0]) return boxBounds(zoneBox(found.zones[0][1], unit))
  const light = found.lights[0]?.[1]
  const point = found.spawns[0]?.[1].position ?? (light && light.type !== 'ambient' ? light.position : undefined)
  return point ? pointBounds(worldPoint(point, unit)) : null
}

export const selectionBounds = (scope: Scope, refs: readonly Ref[]): Bounds | null =>
  mergeBounds(refs.map(r => refBounds(scope, r)))

/** World bounds of everything that is drawn. */
export function sceneBounds({ world, unit }: Scope): Bounds | null {
  return mergeBounds([
    ...world.objects.map(node => nodeBounds(node, WORLD_FRAME, unit)),
    ...Object.values(world.zones ?? {}).map(zone => boxBounds(zoneBox(zone, unit))),
    ...Object.values(world.spawns).map(({ position }) => pointBounds(worldPoint(position, unit))),
  ])
}

/**
 * The point things are turned about, cm: the middle of the box around them along the axes of the first
 * of them. The middle of the box along the world's axes would change with the turn, and what is turned
 * by 37 degrees and back would not stand where it stood. An empty group is turned where it is.
 */
export function pivotOf(scope: Scope, refs: readonly Ref[]): Vec3 | null {
  const { unit } = scope
  const found = placed(scope, refs)
  const [first] = found.nodes
  const axes = first ? axesOf(first, unit) : yawMatrix(found.zones[0]?.[1].yaw ?? found.spawns[0]?.[1].heading ?? 0)
  const across = transpose(axes)
  const along = (frame: Frame): Frame => ({ origin: turn(across, frame.origin), matrix: multiply(across, frame.matrix) })
  const at = (point: Readonly<Vec3>): Bounds => pointBounds(turn(across, point))
  const all = mergeBounds([
    ...found.nodes.map(({ node, ancestors }) => nodeBounds(node, along(groupFrame(ancestors, unit)), unit)
      ?? at(groupFrame([...ancestors, node as GroupNode], unit).origin)),
    ...found.zones.map(([, zone]) => {
      const box = zoneBox(zone, unit)
      return boxBounds({ ...box, center: turn(across, box.center), matrix: multiply(across, box.matrix) })
    }),
    ...found.spawns.map(([, { position }]) => at(worldPoint(position, unit))),
    ...found.lights.map(([, light]) => light.type === 'ambient' ? null : at(worldPoint(light.position, unit))),
  ])
  return all && turn(axes, boundsCenter(all))
}

/** The axes of a node in the world. */
function axesOf({ node, ancestors }: NodeVisit, unit: Scope['unit']): Matrix3 {
  const frame = groupFrame(ancestors, unit)
  return node.type === 'group' ? multiply(frame.matrix, nodeMatrix(node)) : shapeBox(node, frame, unit)!.matrix
}

// ---- moving ----

function apply(draft: Scope, refs: readonly Ref[], motion: Motion): void {
  const unit = draft.unit
  const found = placed(draft, refs)
  for (const { node, ancestors } of found.nodes) moveNode(node, groupFrame(ancestors, unit), unit, motion)
  for (const [, zone] of found.zones) moveZone(zone, unit, motion)
  for (const [, spawn] of found.spawns) moveSpawn(spawn, unit, motion)
  for (const [, light] of found.lights) moveLight(light, unit, motion)
}

export const move = (draft: Scope, refs: readonly Ref[], offset: Readonly<Vec3>): void => apply(draft, refs, moveBy(offset))

/** Turns the selection about the vertical axis through `pivot` (default: its middle, pivotOf()). */
export function rotate(draft: Scope, refs: readonly Ref[], degrees: number, pivot?: Readonly<Vec3>): void {
  apply(draft, refs, turnAbout(pivot ?? pivotOf(draft, refs) ?? [0, 0, 0], degrees))
}

/** Puts the lowest point of each thing at height 0. */
export function putOnFloor(draft: Scope, refs: readonly Ref[]): void {
  for (const target of refs) {
    const bounds = refBounds(draft, target)
    if (bounds) move(draft, [target], [0, -bounds.min[1], 0])
  }
}

export type Edge = 'min' | 'center' | 'max'

/** Lines things up with the edge or the middle of the selection's bounds along one world axis. */
export function align(draft: Scope, refs: readonly Ref[], axis: 0 | 1 | 2, edge: Edge): void {
  const all = selectionBounds(draft, refs)
  if (!all) return
  const at = (b: Bounds) => edge === 'min' ? b.min[axis]! : edge === 'max' ? b.max[axis]! : (b.min[axis]! + b.max[axis]!) / 2
  for (const target of refs) {
    const bounds = refBounds(draft, target)
    if (!bounds) continue
    const offset: Vec3 = [0, 0, 0]
    offset[axis] = at(all) - at(bounds)
    if (offset[axis] !== 0) move(draft, [target], offset)
  }
}

/** Makes the gaps between neighbours equal along one world axis; the outer two stay. */
export function distribute(draft: Scope, refs: readonly Ref[], axis: 0 | 1 | 2): void {
  const items = refs.flatMap(r => { const b = refBounds(draft, r); return b ? [{ r, b }] : [] })
    .sort((a, b) => a.b.min[axis]! + a.b.max[axis]! - b.b.min[axis]! - b.b.max[axis]!)
  if (items.length < 3) return
  const size = (b: Bounds) => b.max[axis]! - b.min[axis]!
  const span = items.at(-1)!.b.max[axis]! - items[0]!.b.min[axis]!
  const gap = (span - items.reduce((sum, item) => sum + size(item.b), 0)) / (items.length - 1)
  let at = items[0]!.b.max[axis]! + gap
  for (const item of items.slice(1, -1)) {
    const offset: Vec3 = [0, 0, 0]
    offset[axis] = at - item.b.min[axis]!
    move(draft, [item.r], offset)
    at += size(item.b) + gap
  }
}

/** Stretches one shape or zone along its own axis to `extent` cm; side says which face moves. */
export function resize(draft: Scope, target: Ref, axis: 0 | 1 | 2, side: -1 | 0 | 1, extent: number): boolean {
  const { nodes: [visit], zones: [zone] } = placed(draft, [target])
  const thing = visit?.node ?? zone?.[1]
  return thing !== undefined && stretch(thing, draft.unit, axis, side, extent)
}

// ---- names ----

/** Free names in the world the draft holds, for new nodes; each call takes one. */
export function namer(world: World): (wanted: Id) => Id {
  const taken = nodeIds(world)
  return (wanted) => {
    const id = freeId(wanted, taken)
    taken.add(id)
    return id
  }
}

const OPPOSITES: Array<[string, string]> = [['left', 'right'], ['Left', 'Right'], ['LEFT', 'RIGHT'], ['west', 'east'], ['West', 'East'],
  ['north', 'south'], ['North', 'South']]

/** The name of a mirrored copy: leftArmWall -> rightArmWall; other names are kept. */
export function mirroredName(id: Id): Id {
  for (const [a, b] of OPPOSITES) {
    if (id.includes(a)) return id.replace(a, b)
    if (id.includes(b)) return id.replace(b, a)
  }
  return id
}

export function renameNodeTree(node: SceneNode, name: (id: Id) => Id): void {
  node.id = name(node.id)
  if (node.type === 'group') for (const child of node.children) renameNodeTree(child, name)
}

/** Why the name of a thing never changes, or null if it can. */
export function fixedName(target: Ref): string | null {
  if (target === 'spawn:start') return 'Every session starts here, so its name is fixed'
  return target.startsWith('light:') ? 'Lights have no names of their own' : null
}

/** The names there are for things of this kind, in all the worlds in which this one is renamed (rename). */
function namesBeside({ file, world, worldId }: Scope, kind: RefKind, id: Id): Id[] {
  switch (kind) {
    case 'object': return [...nodeIds(world)]
    case 'zone': case 'spawn':
      return [worldId, ...sharedWith(file, worldId, kind, id)].flatMap(other => Object.keys(file.worlds[other]![`${kind}s`] ?? {}))
    case 'material': case 'texture': return Object.keys(world[`${kind}s`] ?? {})
    case 'state': return Object.keys(file.task?.stateMachine.states ?? {})
    case 'world': return Object.keys(file.worlds)
    case 'light': return []
  }
}

/** Why a thing cannot have a name, for the person who typed it; null if it can. */
export function renameProblem(scope: Scope, target: Ref, to: string): string | null {
  const problem = fixedName(target) ?? idProblem(to)
  if (problem) return problem
  const { kind, id } = parseRef(target)
  if (!namesBeside(scope, kind, id).some(name => name !== id && name.toLowerCase() === to.toLowerCase())) return null
  return `There is ${kind === 'object' ? 'an' : 'a'} ${kind === 'spawn' ? 'spawn point' : kind} ${to} already`
}

/**
 * Renames a thing and everything in the file that refers to it. A zone or a spawn point that the task
 * names is renamed in every world that has one of that name (./mentions.ts), so the edit has to take
 * the whole file.
 */
export function rename(draft: Scope, target: Ref, to: Id): readonly Ref[] | After | void {
  const { kind, id } = parseRef(target)
  if (id === to) return
  const problem = renameProblem(draft, target, to)
  if (problem) throw new Error(`${target} cannot be named ${JSON.stringify(to)}: ${problem}`)
  const { file, world, worldId } = draft
  switch (kind) {
    case 'object':
      findNode(world, id)!.node.id = to
      break
    case 'material':
      rekey(world.materials!, id, to)
      for (const shape of world.objects.flatMap(shapesOf)) if (shape.material === id) shape.material = to
      break
    case 'texture':
      rekey(world.textures!, id, to)
      for (const material of Object.values(world.materials ?? {})) if (material.texture === id) material.texture = to
      break
    case 'zone':
    case 'spawn':
      for (const other of [worldId, ...sharedWith(file, worldId, kind, id)]) rekey(file.worlds[other]![`${kind}s`]!, id, to)
      renameMentions(file, kind, id, to)
      break
    case 'state': {
      const machine = file.task!.stateMachine
      rekey(machine.states, id, to)
      if (machine.initial === id) machine.initial = to
      for (const transition of transitions(file.task)) if (transition.goto === id) transition.goto = to
      break
    }
    case 'world':
      renameWorldMentions(file, id, to)
      rekey(file.worlds, id, to)
      if (file.initialWorld === id) file.initialWorld = to
      // The world being edited stays the one being edited, under its new name
      return id === worldId ? { world: to, select: [] } : undefined
  }
  return [ref(kind, to)]
}

// ---- adding and removing ----

/** Adds a node at the top of the tree, under a free name. */
export function addNode({ world }: Scope, node: SceneNode): readonly Ref[] {
  const copy = structuredClone(node)
  renameNodeTree(copy, namer(world))
  world.objects.push(copy)
  return [ref('object', copy.id)]
}

/** Puts a copy of a thing under a free name among its kind; gives the name. */
function putNamed<T>(things: Record<Id, T>, thing: T, wanted: Id): Id {
  const id = freeId(wanted, Object.keys(things))
  things[id] = structuredClone(thing)
  return id
}
export const addZone = ({ world }: Scope, zone: Zone, wanted: Id = 'zone'): readonly Ref[] => [ref('zone', putNamed(world.zones ??= {}, zone, wanted))]
export const addSpawn = ({ world }: Scope, spawn: Spawn, wanted: Id = 'spawn'): readonly Ref[] => [ref('spawn', putNamed(world.spawns, spawn, wanted))]
export const addMaterial = ({ world }: Scope, material: Material, wanted: Id = 'material'): Id => putNamed(world.materials ??= {}, material, wanted)
export const addTexture = ({ world }: Scope, texture: Texture, wanted: Id = 'texture'): Id => putNamed(world.textures ??= {}, texture, wanted)

export function addLight({ world }: Scope, light: Light): readonly Ref[] {
  world.lights ??= []
  world.lights.push(structuredClone(light))
  return [ref('light', world.lights.length - 1)]
}

/**
 * Removes things of the world and what cannot stand without them; the spawn `start` and the world stay, and so do states,
 * which belong to the task (src/designer/task/edit.ts removes them with the transitions that lead to them).
 */
export function remove(draft: Scope, refs: readonly Ref[]): readonly Ref[] {
  const { world } = draft
  const found = placed(draft, refs)
  for (const { node, siblings } of found.nodes) siblings.splice(siblings.indexOf(node), 1)
  for (const [id] of found.zones) delete world.zones![id]
  if (world.zones && !Object.keys(world.zones).length) delete world.zones
  for (const [id] of found.spawns) if (id !== 'start') delete world.spawns[id]
  for (const [, light] of found.lights) world.lights!.splice(world.lights!.indexOf(light), 1)
  for (const { kind, id } of refs.map(parseRef)) {
    if (kind === 'material' && world.materials?.[id]) {
      // A texture that only this material showed goes with it
      const { texture } = world.materials[id]
      delete world.materials[id]
      if (texture !== undefined && !Object.values(world.materials).some(m => m.texture === texture)) delete world.textures?.[texture]
      for (const shape of world.objects.flatMap(shapesOf)) if (shape.material === id) delete shape.material
    } else if (kind === 'texture' && world.textures?.[id]) {
      delete world.textures[id]
      for (const material of Object.values(world.materials ?? {})) if (material.texture === id) delete material.texture
    }
  }
  return []
}

/**
 * Copies in place, next to the originals in the tree; the copies are selected. `behind` holds what each
 * copy of a node comes after, for several copies of the same things in a row: they stand in the order
 * they are made.
 */
export function duplicate(
  draft: Scope, refs: readonly Ref[], name: (id: Id) => Id = id => id, behind: Map<Id, SceneNode> = new Map(),
): readonly Ref[] {
  const { world } = draft
  const found = placed(draft, refs)
  const free = namer(world)
  const made: Ref[] = []
  for (const { node, siblings } of found.nodes) {
    const copy = structuredClone(node)
    renameNodeTree(copy, id => free(name(id)))
    siblings.splice(siblings.indexOf(behind.get(node.id) ?? node) + 1, 0, copy)
    behind.set(node.id, copy)
    made.push(ref('object', copy.id))
  }
  for (const [id, zone] of found.zones) made.push(...addZone(draft, zone, name(id)))
  for (const [id, spawn] of found.spawns) made.push(...addSpawn(draft, spawn, id === 'start' ? 'spawn' : name(id)))
  for (const [, light] of found.lights) made.push(...addLight(draft, light))
  return made
}

/** Copies the selection mirrored in the plane x = 0 or z = 0: one arm of a maze gives the other. */
export function mirror(draft: Scope, refs: readonly Ref[], axis: MirrorAxis): readonly Ref[] {
  const copies = duplicate(draft, refs, mirroredName)
  const unit = draft.unit
  const found = placed(draft, copies)
  for (const { node, ancestors } of found.nodes) mirrorNode(node, groupFrame(ancestors, unit), unit, axis)
  for (const [, zone] of found.zones) mirrorZone(zone, unit, axis)
  for (const [, spawn] of found.spawns) mirrorSpawn(spawn, unit, axis)
  for (const [, light] of found.lights) mirrorLight(light, unit, axis)
  return copies
}

export type ArraySpec =
  /** `count` in all, each `offset` cm from the one before. */
  | { kind: 'line', count: number, offset: Vec3 }
  /** `count` in all, turned about `center` by `step` degrees each. */
  | { kind: 'ring', count: number, center: Vec3, step: number }

/** Repeats the selection in a line or a ring; originals and copies are selected. */
export function array(draft: Scope, refs: readonly Ref[], spec: ArraySpec): readonly Ref[] {
  const all: Ref[] = [...refs]
  const behind = new Map<Id, SceneNode>()
  for (let i = 1; i < spec.count; i++) {
    const copies = duplicate(draft, refs, id => id, behind)
    if (spec.kind === 'line') move(draft, copies, spec.offset.map(v => v * i) as Vec3)
    else rotate(draft, copies, spec.step * i, spec.center)
    all.push(...copies)
  }
  return all
}

// ---- tree ----

/** Puts nodes into a new group where the first of them is; nothing moves in the world. */
export function group(draft: Scope, refs: readonly Ref[], wanted: Id = 'group'): readonly Ref[] {
  const { world } = draft
  const found = placed(draft, refs).nodes
  if (!found.length) return refs
  const id = freeId(wanted, nodeIds(world))
  const first = found[0]!
  const holder: GroupNode = { type: 'group', id, children: [] }
  first.siblings.splice(first.siblings.indexOf(first.node), 0, holder)
  for (const visit of found) reparent(draft, visit.node.id, id)
  return [ref('object', id)]
}

/** Takes groups apart; their children keep their places in the world and are selected. */
export function ungroup(draft: Scope, refs: readonly Ref[]): readonly Ref[] {
  const made: Ref[] = []
  for (const { node, ancestors, siblings } of placed(draft, refs).nodes) {
    if (node.type !== 'group') {
      made.push(ref('object', node.id))
      continue
    }
    for (const child of [...node.children]) {
      reparent(draft, child.id, ancestors.at(-1)?.id ?? null, siblings.indexOf(node))
      made.push(ref('object', child.id))
    }
    siblings.splice(siblings.indexOf(node), 1)
  }
  return made
}

/**
 * Moves a node to another place in the tree (a group, or null for the top; before `index`, default
 * last) and keeps it where it is in the world. False if that would put a group into itself, or a
 * wall into a group that is not upright.
 */
export function reparent(draft: Scope, id: Id, parent: Id | null, index?: number): boolean {
  const { world, unit } = draft
  const visit = findNode(world, id)
  const target = parent === null ? null : findNode(world, parent)
  if (!visit || (parent !== null && target?.node.type !== 'group')) return false
  if (target && (target.node.id === id || target.ancestors.some(g => g.id === id))) return false
  const list = target ? (target.node as GroupNode).children : world.objects
  const from = groupFrame(visit.ancestors, unit)
  const to = target ? groupFrame([...target.ancestors, target.node as GroupNode], unit) : WORLD_FRAME
  if (shapesOf(visit.node).some(({ type }) => type === 'wall') && Math.abs(to.matrix[4] - 1) > 1e-9) return false
  let at = index ?? list.length
  if (list === visit.siblings && visit.index < at) at--
  visit.siblings.splice(visit.index, 1)
  list.splice(Math.max(0, Math.min(at, list.length)), 0, visit.node)
  moveNode(visit.node, WORLD_FRAME, unit, changeFrame(from, to))
  return true
}

// ---- properties ----

/** Sets the label of nodes, or the material or the collider of every shape in them that can have one; undefined removes it. */
export function setOnNodes({ world }: Scope, refs: readonly Ref[], key: 'material' | 'collider' | 'label', value: string | undefined): void {
  const isDefault = value === undefined || (key === 'collider' && value === 'auto') || (key === 'label' && value === '')
  for (const id of idsOf(refs, 'object')) {
    const node = findNode(world, id)?.node
    if (!node) continue
    for (const target of key === 'label' ? [node] : shapesOf(node)) {
      if (key === 'collider' && target.type === 'plane') continue
      if (isDefault) delete (target as Partial<Record<typeof key, unknown>>)[key]
      else Object.assign(target, { [key]: value })
    }
  }
}

/** How often each material and texture is used, by reference. */
export function usage(world: World): Map<Ref, number> {
  const count = new Map<Ref, number>()
  const add = (r: Ref) => count.set(r, (count.get(r) ?? 0) + 1)
  for (const { material } of world.objects.flatMap(shapesOf)) if (material) add(ref('material', material))
  for (const material of Object.values(world.materials ?? {})) if (material.texture) add(ref('texture', material.texture))
  return count
}

/** Turns walls into boxes of the same shape (which can then be tilted), and upright boxes into walls. */
export function convert(draft: Scope, refs: readonly Ref[], to: 'box' | 'wall'): readonly Ref[] {
  const unit = draft.unit
  for (const { node, siblings, index } of placed(draft, refs).nodes) {
    if (to === 'box' && node.type === 'wall') {
      const [x0, z0] = node.from
      const [x1, z1] = node.to
      const base = node.base ?? 0
      const thickness = node.thickness ?? fromCm(1, unit)
      const angle = tidy(Math.atan2(-(z1 - z0), x1 - x0) * 180 / Math.PI)
      const { type: _t, from: _f, to: _o, height, thickness: _h, base: _b, ...rest } = node
      siblings[index] = {
        ...rest, type: 'box', size: [tidy(Math.hypot(x1 - x0, z1 - z0)), height, thickness],
        position: [tidy((x0 + x1) / 2), tidy(base + height / 2), tidy((z0 + z1) / 2)], ...(angle ? { yaw: angle } : {}),
      }
    } else if (to === 'wall' && node.type === 'box' && !node.rotation) {
      const [sx, sy, sz] = node.size
      const [x, y, z] = node.position ?? [0, 0, 0]
      const alongX = sx >= sz
      const angle = ((node.yaw ?? 0) + (alongX ? 0 : 90)) * Math.PI / 180
      const half = Math.max(sx, sz) / 2
      const [dx, dz] = [Math.cos(angle) * half, -Math.sin(angle) * half]
      const base = tidy(y - sy / 2)
      const { type: _t, size: _s, position: _p, yaw: _y, ...rest } = node
      siblings[index] = {
        ...rest, type: 'wall', from: [tidy(x - dx), tidy(z - dz)], to: [tidy(x + dx), tidy(z + dz)], height: sy,
        thickness: Math.min(sx, sz), ...(base ? { base } : {}),
      }
    }
  }
  return refs
}
