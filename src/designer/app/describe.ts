// What a thing is called and how large it is, in the few characters a line of a list has: 'Floor',
// '10 x 100'. The object list, the status bar, the data sheets and the lists of the task all say it
// the same way. Lengths are in the file's own unit.
import type { ExperimentFile, Id, LengthUnit, SceneNode, World } from '../../experiment/types.ts'
import { fromCm, toCm } from '../../compiler/units.ts'
import { belongs } from '../analysis/index.ts'
import { boundsSize, boxBounds, groupFrame, mergeBounds, nodeBounds, pointBounds, worldPoint, zoneBox } from '../core/geometry.ts'
import type { Bounds } from '../core/geometry.ts'
import { sizeIn } from '../core/numbers.ts'
import { numberText, tidy } from '../../ui/numbers.ts'
import { parseRef } from '../core/refs.ts'
import type { Ref } from '../core/refs.ts'
import { findNode, scopeOf, walkNodes } from '../core/tree.ts'
import type { Scope } from '../core/tree.ts'

export interface Description {
  /** A Phosphor icon (src/ui/icons.ts). */
  icon: string
  /** 'Wall', 'Zone', ... */
  kind: string
  name: string
  /** Its size, count or angle; '' if it has none worth a line. */
  figure: string
}

const n = (value: number) => numberText(value, 2)

/** A box that is flat and lies: a floor, however it is called. */
export const isFloor = (node: SceneNode): boolean =>
  node.type === 'box' && node.size[1] * 3 <= Math.min(node.size[0], node.size[2]) && !node.rotation

/** What is said of an object, by its node: of two with one name, which a file by hand can have, each says its own. */
export function describeNode(node: SceneNode, unit: LengthUnit): Omit<Description, 'name'> {
  const across = (...lengths: number[]) => sizeIn(unit, ...lengths)
  switch (node.type) {
    case 'box': return isFloor(node)
      ? { icon: 'parallelogram', kind: 'Floor', figure: across(node.size[0], node.size[2]) }
      : { icon: 'cube', kind: 'Box', figure: across(node.size[0], node.size[1], node.size[2]) }
    case 'wall': return { icon: 'wall', kind: 'Wall', figure: across(Math.hypot(node.to[0] - node.from[0], node.to[1] - node.from[1])) }
    case 'cylinder': return { icon: 'cylinder', kind: 'Cylinder', figure: `\u00f8${across(2 * node.radius, node.height)}` }
    case 'sphere': return { icon: 'sphere', kind: 'Ball', figure: `\u00f8${across(2 * node.radius)}` }
    case 'plane': return { icon: 'image-square', kind: 'Panel', figure: across(...node.size) }
    case 'group': return { icon: 'stack', kind: 'Group', figure: String(node.children.length) }
  }
}

/**
 * World bounds of the maze: of what the animal can run into, and of the scenery that stands at it. The meadow round a
 * track is no part of it, as it is none of its plan.
 */
function mazeBounds({ world, unit }: Scope): Bounds | null {
  const solid: Bounds[] = [], scenery: Bounds[] = []
  for (const { node, ancestors } of walkNodes(world.objects)) {
    if (node.type === 'group') continue
    const bounds = nodeBounds(node, groupFrame(ancestors, unit), unit)
    if (bounds) (node.type === 'plane' || node.collider === 'none' ? scenery : solid).push(bounds)
  }
  const maze = mergeBounds([
    ...solid, ...Object.values(world.zones ?? {}).map(zone => boxBounds(zoneBox(zone, unit))),
    ...Object.values(world.spawns).map(({ position }) => pointBounds(worldPoint(position, unit))),
  ])
  const plan = ({ min, max }: Bounds) => ({ x0: min[0], x1: max[0], z0: min[2], z1: max[2] })
  // Where nothing is solid yet, the scenery is all there is
  return mergeBounds([maze, ...maze && solid.length ? scenery.filter(bounds => belongs(plan(bounds), plan(maze))) : scenery])
}

const sizes = new WeakMap<World, { unit: LengthUnit, text: string }>()

/**
 * How large a world is from above, '92 x 112', or 'empty' if nothing but spawn points is in it: said
 * once for each version of a world, as the list of worlds asks for it at every change.
 */
export function worldSize(file: ExperimentFile, id: Id): string {
  const world = file.worlds[id]!, unit = file.units.length
  const known = sizes.get(world)
  if (known?.unit === unit) return known.text
  const bounds = world.objects.length || Object.keys(world.zones ?? {}).length ? mazeBounds(scopeOf(file, id)) : null
  const [x, , z] = bounds ? boundsSize(bounds) : [0, 0, 0]
  const text = bounds ? sizeIn(unit, fromCm(tidy(x), unit), fromCm(tidy(z), unit)) : 'empty'
  sizes.set(world, { unit, text })
  return text
}

/** Lights have no names of their own. */
const LIGHTS = {
  ambient: { icon: 'circle-half', name: 'Ambient light' }, directional: { icon: 'sun', name: 'Sunlight' }, point: { icon: 'lightbulb', name: 'Lamp' },
}

export function describe({ world, file, unit }: Scope, target: Ref): Description | null {
  const { kind, id } = parseRef(target)
  switch (kind) {
    case 'object': {
      const visit = findNode(world, id)
      return visit && { ...describeNode(visit.node, unit), name: id }
    }
    case 'zone': {
      const zone = world.zones?.[id]
      return zone ? { icon: 'selection', kind: 'Zone', name: id, figure: sizeIn(unit, zone.size[0], zone.size[2]) } : null
    }
    case 'spawn': {
      const spawn = world.spawns[id]
      return spawn ? { icon: 'navigation-arrow', kind: 'Spawn point', name: id, figure: `${n(spawn.heading ?? 0)}\u00b0` } : null
    }
    case 'light': {
      const light = world.lights?.[Number(id)]
      return light ? { ...LIGHTS[light.type], kind: 'Light', figure: n(light.intensity ?? 1) } : null
    }
    case 'material': return world.materials?.[id] ? { icon: 'paint-bucket', kind: 'Material', name: id, figure: '' } : null
    case 'texture': return world.textures?.[id] ? { icon: 'image', kind: 'Texture', name: id, figure: '' } : null
    case 'state': return file.task?.stateMachine.states[id] ? { icon: 'circle', kind: 'State', name: id, figure: '' } : null
    case 'world': return file.worlds[id] ? { icon: 'globe-simple', kind: 'World', name: id, figure: worldSize(file, id) } : null
  }
}

/** A point on the floor in the file's unit, one decimal: for the pointer's place in the status bar. */
export const place = (cm: number, scope: Scope): string => {
  const value = fromCm(cm, scope.unit)
  const digits = toCm(1, scope.unit) >= 100 ? 3 : 1
  return tidy(value, digits).toFixed(digits).replace('-', '\u2212')
}
