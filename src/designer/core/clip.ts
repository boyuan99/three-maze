// Copy and paste as plain JSON text: what is copied here can be pasted into a text editor, a chat
// with an agent or another experiment, and what comes from there can be pasted here. A clip has the
// shape of a world, with the length unit it is written in, so a clip from a file in metres pastes at
// the right size into one in centimetres.
//
// Pasting also takes a single object, a list of objects, a world or a whole experiment file.
// Materials and textures come along: one that is already there under the same name and with the same
// content is used again, a different one gets a free name.
import type {
  ExperimentFile, Id, LengthUnit, Light, Material, SceneNode, Spawn, Texture, Vec3, World, Zone,
} from '../../experiment/types.ts'
import { LENGTH_UNITS, NODE_TYPES } from '../../experiment/types.ts'
import { densityFromCm, densityToCm, fromCm, toCm } from '../../compiler/units.ts'
import { addLight, addSpawn, addZone, namer, renameNodeTree } from './commands.ts'
import { isRecord } from '../../experiment/mend.ts'
import { followSettings, heldAt } from './edges.ts'
import { changeFrame, groupFrame, moveBy, moveNode, WORLD_FRAME } from './geometry.ts'
import { tidy } from '../../ui/numbers.ts'
import { idsOf, ref } from './refs.ts'
import type { Ref, RefKind } from './refs.ts'
import { freeId, shapesOf, topNodes, walkNodes } from './tree.ts'
import type { Scope } from './tree.ts'

export const CLIP_FORMAT = 'three-maze-clip'

export interface Clip {
  format: typeof CLIP_FORMAT
  units: { length: LengthUnit }
  objects?: SceneNode[]
  zones?: Record<Id, Zone>
  spawns?: Record<Id, Spawn>
  lights?: Light[]
  materials?: Record<Id, Material>
  textures?: Record<Id, Texture>
}

/** The selection as a clip, or null if nothing of it can be copied. */
export function copy({ world, unit }: Scope, refs: readonly Ref[]): Clip | null {
  const of = (kind: RefKind) => idsOf(refs, kind)
  const objects = topNodes(world, of('object')).map(({ node, ancestors }) => {
    // Out of its groups the copy stands where the original is in the world
    const free = structuredClone(node)
    if (ancestors.length) moveNode(free, WORLD_FRAME, unit, changeFrame(groupFrame(ancestors, unit), WORLD_FRAME))
    return free
  })
  const pick = <T>(record: Record<Id, T> | undefined, ids: string[]) =>
    Object.fromEntries(ids.flatMap(id => record && Object.hasOwn(record, id) ? [[id, structuredClone(record[id]!)]] : []))
  const zones = pick(world.zones, of('zone'))
  const spawns = pick(world.spawns, of('spawn'))
  const lights = of('light').flatMap(i => world.lights?.[Number(i)] ? [structuredClone(world.lights[Number(i)]!)] : [])
  const materials = pick(world.materials, [...objects.flatMap(shapesOf).flatMap(shape => shape.material ?? []), ...of('material')])
  const textures = pick(world.textures, [...Object.values(materials).flatMap(material => material.texture ?? []), ...of('texture')])
  const parts = Object.entries({ objects, zones, spawns, materials, textures, lights }).filter(([, part]) => Object.keys(part).length)
  return parts.length ? { format: CLIP_FORMAT, units: { length: unit }, ...Object.fromEntries(parts) } : null
}

const isNode = (v: unknown): v is SceneNode =>
  isRecord(v) && typeof v.id === 'string' && (NODE_TYPES as readonly unknown[]).includes(v.type)

/**
 * A clip from pasted text: a clip, an object, a list of objects, a world or an experiment file. Null
 * if the text is something else. `unit` is assumed where the text names none.
 */
export function readClip(text: string, unit: LengthUnit): Clip | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  const clip: Clip = { format: CLIP_FORMAT, units: { length: unit } }
  if (isNode(value)) return { ...clip, objects: [value] }
  if (Array.isArray(value)) return value.length && value.every(isNode) ? { ...clip, objects: value } : null
  if (!isRecord(value)) return null
  const units = isRecord(value.units) ? value.units.length : undefined
  if ((LENGTH_UNITS as readonly unknown[]).includes(units)) clip.units.length = units as LengthUnit
  const worlds = isRecord(value.worlds) ? value.worlds : null
  const source = worlds ? worlds[String(value.initialWorld)] ?? Object.values(worlds)[0] : value
  if (!isRecord(source)) return null
  const world = source as Partial<World>
  if (Array.isArray(world.objects) && world.objects.every(isNode)) clip.objects = world.objects
  for (const key of ['zones', 'spawns', 'materials', 'textures'] as const) {
    if (isRecord(world[key])) Object.assign(clip, { [key]: world[key] })
  }
  if (Array.isArray(world.lights)) clip.lights = world.lights
  return Object.keys(clip).length > 2 ? clip : null
}

/** Rewrites every length in a clip or a world from one unit to another; sizes stay the same. */
export function convertLengths(target: Omit<Clip, 'format' | 'units'> & Pick<Partial<World>, 'environment' | 'gravity'>, from: LengthUnit, to: LengthUnit): void {
  if (from === to) return
  const length = (v: number) => tidy(fromCm(toCm(v, from), to), 9)
  const each = (record: object, keys: readonly string[]) => {
    const values = record as Record<string, unknown>
    for (const key of keys) {
      const v = values[key]
      if (typeof v === 'number') values[key] = length(v)
      else if (Array.isArray(v)) values[key] = v.map(length)
    }
  }
  for (const { node } of walkNodes(target.objects ?? [])) each(node, ['position', 'size', 'radius', 'height', 'from', 'to', 'thickness', 'base'])
  // A wall without a thickness is 1 cm thick in every unit, so nothing is written for it
  for (const zone of Object.values(target.zones ?? {})) {
    each(zone, ['position', 'size'])
    // A side stands at a number of the task times this: the task keeps its unit
    for (const place of Object.values(zone.edges ?? {})) {
      const times = length(place.times ?? 1)
      if (times === 1) delete place.times
      else place.times = times
    }
  }
  for (const spawn of Object.values(target.spawns ?? {})) each(spawn, ['position'])
  for (const light of target.lights ?? []) each(light, ['position', 'target', 'distance'])
  for (const texture of Object.values(target.textures ?? {})) each(texture, ['period'])
  each(target, ['gravity'])
  const fog = target.environment?.fog
  if (fog?.type === 'linear') each(fog, ['near', 'far'])
  else if (fog) fog.density = tidy(densityFromCm(densityToCm(fog.density, from), to), 12)
}

/** Changes the file's length unit in every world; everything keeps its real size. */
export function changeUnit(file: ExperimentFile, to: LengthUnit): void {
  for (const world of Object.values(file.worlds)) convertLengths(world, file.units.length, to)
  file.units.length = to
}

/** Adds a clip to the world, moved by `offset` cm; what was added is selected. */
export function paste(draft: Scope, clip: Clip, offset: Readonly<Vec3> = [0, 0, 0]): readonly Ref[] {
  const { world, unit } = draft
  const parts = structuredClone(clip)
  convertLengths(parts, clip.units.length, unit)
  const made: Ref[] = []

  /** Adds the things of one kind that others refer to, but for those that are there already; gives the name each has now. */
  function bring(key: 'textures' | 'materials'): Map<Id, Id> {
    const names = new Map<Id, Id>()
    for (const [id, value] of Object.entries(parts[key] ?? {})) {
      const there: Record<Id, unknown> = world[key] ??= {}
      const isThere = Object.hasOwn(there, id) && JSON.stringify(there[id]) === JSON.stringify(value)
      const name = isThere ? id : freeId(id, Object.keys(there))
      if (!isThere) there[name] = value
      names.set(id, name)
    }
    return names
  }
  const textures = bring('textures')
  for (const material of Object.values(parts.materials ?? {})) if (material.texture) material.texture = textures.get(material.texture) ?? material.texture
  const materials = bring('materials')

  const free = namer(world)
  for (const node of parts.objects ?? []) {
    renameNodeTree(node, free)
    for (const shape of shapesOf(node)) if (shape.material) shape.material = materials.get(shape.material) ?? shape.material
    moveNode(node, WORLD_FRAME, unit, moveBy(offset))
    world.objects.push(node)
    made.push(ref('object', node.id))
  }
  const shift = (p: Vec3) => p.map((v, i) => tidy(v + fromCm(offset[i]!, unit))) as Vec3
  for (const [id, zone] of Object.entries(parts.zones ?? {})) made.push(...addZone(draft, { ...zone, position: heldAt(zone, shift(zone.position)) }, id))
  // The setting of this experiment may start elsewhere than that of the one it comes from
  followSettings(draft.file)
  for (const [id, spawn] of Object.entries(parts.spawns ?? {})) {
    made.push(...addSpawn(draft, { ...spawn, position: shift(spawn.position) }, id === 'start' && world.spawns.start ? 'spawn' : id))
  }
  for (const light of parts.lights ?? []) made.push(...addLight(draft, light.type === 'ambient' ? light : { ...light, position: shift(light.position) }))
  return made.length ? made : [...materials.values()].map(id => ref('material', id))
}
