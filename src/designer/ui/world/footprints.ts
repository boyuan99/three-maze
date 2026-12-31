// What the things of a world cover seen from above, for the small drawings of the data sheets: the key
// plan beside a name, a group, several things at once. Lighter than the plan of an experiment
// (src/designer/analysis/plan.ts), which first finds out where the animal can walk: this one is drawn
// again with every step of a drag.
import type { CompiledPrimitive, CompiledWorld, Vec2, Vec3 } from '../../../compiler/ir.ts'
import type { Id } from '../../../experiment/types.ts'
import { boundsOfPoints, cornersOf, unite } from '../../analysis/outline.ts'
import type { Bounds } from '../../analysis/outline.ts'
import { axesOf, solidOf } from '../../analysis/solids.ts'
import { zoneShape } from '../../analysis/zoneAccess.ts'
import { idsOf } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'

export interface Footprint {
  ref: Ref
  /** The groups it is in, outermost first. */
  groups: readonly Id[]
  /** Its corners [x, z], cm; two for a panel that stands upright. */
  points: Vec2[]
  /** Something flat that lies, something that stands, or a panel. */
  kind: 'floor' | 'body' | 'panel' | 'zone' | 'point'
  bounds: Bounds
}

const print = (ref: Ref, kind: Footprint['kind'], points: Vec2[], groups: readonly Id[] = []): Footprint =>
  ({ ref, kind, points, groups, bounds: boundsOfPoints(points) })

function footprintOf(primitive: CompiledPrimitive): Footprint | null {
  const { id, shape, position: [x, , z], rotation, groups } = primitive
  if (shape.kind === 'plane') {
    const [u, v] = axesOf(rotation)
    const [w, h] = [shape.size[0] / 2, shape.size[1] / 2]
    const corner = (a: number, b: number): Vec2 => [x + a * w * u[0] + b * h * v[0], z + a * w * u[2] + b * h * v[2]]
    const upright = Math.abs(v[1]) > 0.999
    const corners = upright ? [corner(-1, 0), corner(1, 0)] : [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
    return print(`object:${id}`, 'panel', corners, groups)
  }
  const solid = solidOf(primitive)
  if (!solid) return null
  const lies = shape.kind === 'box' && solid.upright && 3 * (solid.top - solid.bottom) <= Math.min(...shape.size.filter((_, i) => i !== 1))
  return print(`object:${id}`, lies ? 'floor' : 'body', cornersOf(solid.outline, 20), groups)
}

/** While something is dragged three drawings ask for them with every step; of a thousand shapes they take 5 ms. */
const known = new WeakMap<CompiledWorld, Footprint[]>()

/** Everything of a world seen from above. */
export function footprintsOf(world: CompiledWorld): Footprint[] {
  let list = known.get(world)
  if (list) return list
  const point = (ref: Ref, [x, , z]: Vec3) => print(ref, 'point', [[x, z]])
  list = [
    ...world.primitives.flatMap(primitive => footprintOf(primitive) ?? []),
    ...Object.entries(world.zones).map(([id, zone]) => print(`zone:${id}`, 'zone', cornersOf(zoneShape(zone).outline))),
    ...Object.entries(world.spawns).map(([id, { position }]) => point(`spawn:${id}`, position)),
    ...world.lights.flatMap((light, i) => light.type === 'ambient' ? [] : point(`light:${i}`, light.position)),
  ]
  known.set(world, list)
  return list
}

/** The footprints of some things; of a group, of everything in it. */
export function footprintsAmong(world: CompiledWorld, refs: readonly Ref[]): Footprint[] {
  const wanted = new Set(refs)
  const groups = new Set(idsOf(refs, 'object'))
  return footprintsOf(world).filter(({ ref, groups: within }) => wanted.has(ref) || within.some(group => groups.has(group)))
}

export const boundsOfAll = (list: readonly Footprint[]): Bounds | null => list.length ? list.map(f => f.bounds).reduce(unite) : null

/** Two decimals, and never '-0'; no toFixed(), which would take most of the time a drawing of 1000 things needs. */
const n = (value: number) => String(Math.round(value * 100) / 100 + 0)

/** Path data of the footprints of some kinds, each corner put through `at`; '' if there are none. */
export const pathOf = (list: readonly Footprint[], at: (p: Vec2) => Vec2, ...kinds: Array<Footprint['kind']>): string =>
  list.filter(({ kind }) => kinds.includes(kind))
    .map(({ points }) => `M${points.map(p => at(p).map(n).join(' ')).join('L')}${points.length > 2 ? 'Z' : ''}`).join('')

/** Whether a thing is hardly to be seen where `at` puts it: under three pixels across and deep. */
export function isSpeck({ bounds: { x0, x1, z0, z1 } }: Footprint, at: (p: Vec2) => Vec2): boolean {
  const [a, b] = [at([x0, z0]), at([x1, z1])]
  return Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) < 3
}

export interface KeyPlan {
  width: number
  height: number
  floors: string
  bodies: string
  at(p: Vec2): Vec2
}

const KEY_WIDTH = 76
const KEY_HEIGHT = 48

/** The whole world very small; null while there is nothing in it. */
export function keyPlan(world: CompiledWorld): KeyPlan | null {
  const list = footprintsOf(world), things = list.filter(f => f.kind === 'floor' || f.kind === 'body')
  const bounds = boundsOfAll(things.length ? things : list)
  if (!bounds) return null
  const [w, h] = [Math.max(bounds.x1 - bounds.x0, 1), Math.max(bounds.z1 - bounds.z0, 1)]
  const scale = Math.min((KEY_WIDTH - 2) / w, (KEY_HEIGHT - 2) / h)
  // At least as wide as a mark on it
  const [width, height] = [Math.max(8, Math.ceil(w * scale) + 2), Math.max(8, Math.ceil(h * scale) + 2)]
  const [left, top] = [(width - w * scale) / 2, (height - h * scale) / 2]
  const at = ([x, z]: Vec2): Vec2 => [left + (x - bounds.x0) * scale, top + (z - bounds.z0) * scale]
  return { width, height, at, floors: pathOf(list, at, 'floor'), bodies: pathOf(list, at, 'body', 'panel') }
}
