// The world as the view sees it: the compiled shapes with how they are put together, the zones, spawns
// and lights, what is hidden and locked, and what the selection marks. Brought up to date from the model
// before a frame is drawn or something is picked. While the file has errors and does not compile, the
// last good state stays; of another world than that nothing is known then, and it is empty. No three.js
// and no DOM.
import type { CompiledExperiment, CompiledLight, CompiledSpawn, CompiledWorld, CompiledZone } from '../../compiler/ir.ts'
import type { Id, Vec3 } from '../../experiment/types.ts'
import type { ColliderManifest } from '../../motion/manifest.ts'
import type { DesignerModel } from '../app/model.ts'
import type { Bounds } from '../core/geometry.ts'
import { boundsCenter, mergeBounds } from '../core/geometry.ts'
import { idsOf, parseRef } from '../core/refs.ts'
import type { Ref, RefKind } from '../core/refs.ts'
import { createBodies, zoneBody } from './bodies.ts'
import type { Bodies, Body } from './bodies.ts'
import { layOut } from './layout.ts'
import type { Layout } from './layout.ts'

/** Things of the world by kind: what a list of references means on the plate. */
export interface Marked {
  /** Shapes that are meant themselves, or by a group they are in. */
  objects: ReadonlySet<Id>
  /** Shapes that wear a material or a texture that is meant. */
  wearers: ReadonlySet<Id>
  zones: ReadonlySet<Id>
  spawns: ReadonlySet<Id>
  lights: ReadonlySet<Id>
}

export interface PlacedSpawn { id: Id, spawn: CompiledSpawn }
/** A light that has a place; its id is its number in the list of lights. */
export interface PlacedLight { id: Id, light: Exclude<CompiledLight, { type: 'ambient' }> }

export interface SceneState {
  /** As it last compiled; null as long as it never has. */
  readonly ir: CompiledExperiment | null
  readonly manifest: ColliderManifest | null
  readonly bodies: Bodies
  readonly layout: Layout
  /** As far as they are drawn. */
  readonly zones: readonly Body[]
  readonly spawns: readonly PlacedSpawn[]
  readonly lights: readonly PlacedLight[]
  /** Around all shapes, zones and spawns that are not hidden. */
  readonly bounds: Bounds | null
  /** The middle of it all; the origin of an empty world. */
  readonly middle: Readonly<Vec3>
  /** Height of the lowest floor. */
  readonly ground: number
  readonly selected: Marked
  isHidden(ref: Ref): boolean
  isLocked(ref: Ref): boolean
  /** What references mean, for a hover or a selection. */
  mean(refs: readonly Ref[]): Marked
  /** Takes over the model's state; `live`: in the middle of a gesture. */
  sync(live: boolean): void
  /** The next sync is of another world, not of an edit of this one. */
  forget(): void
}

const NO_WORLD: Pick<CompiledWorld, 'primitives' | 'zones' | 'spawns' | 'lights'> = {
  primitives: [], zones: {}, spawns: {}, lights: [],
}

/** So much of a zone is drawn over and under all shapes, cm. */
const BEYOND = 30
/**
 * What is drawn of a zone. One can reach far down, to hold an animal that falls for seconds (hallway02 has one of 80 m):
 * all of it in the picture would leave next to nothing of the maze.
 */
function drawnOf(zone: CompiledZone, shapes: Bounds | null): CompiledZone {
  const { position: [x, y, z], size: [w, h, d] } = zone, low = y - h / 2, high = y + h / 2
  if (!shapes || (low >= shapes.min[1] - BEYOND && high <= shapes.max[1] + BEYOND)) return zone
  const from = Math.max(low, shapes.min[1] - BEYOND), to = Math.min(high, shapes.max[1] + BEYOND)
  return from < to ? { ...zone, position: [x, (from + to) / 2, z], size: [w, to - from, d] } : zone
}

export function createSceneState(model: DesignerModel): SceneState {
  const bodies = createBodies()
  /** The layout is that of the middle of a gesture. */
  let stale = false
  /** The spawns the layout was made from; null before there is one, and for another world. */
  let starts: string | null = null
  let hidden: ReadonlySet<Ref> = new Set(), locked: ReadonlySet<Ref> = new Set()

  const isOn = (list: ReadonlySet<Ref>, ref: Ref): boolean => {
    if (!list.size) return false
    if (list.has(ref)) return true
    const { kind, id } = parseRef(ref)
    return kind === 'object'
      && (bodies.byId.get(id)?.groups.some(group => list.has(`object:${group}`)) ?? false)
  }

  function mean(refs: readonly Ref[]): Marked {
    const those = (kind: RefKind) => new Set(idsOf(refs, kind))
    const [names, materials, textures] = [those('object'), those('material'), those('texture')]
    for (const [id, { texture }] of Object.entries(scene.ir?.world.materials ?? {})) {
      if (texture !== null && textures.has(texture)) materials.add(id)
    }
    const objects = new Set<Id>(), wearers = new Set<Id>()
    for (const { id, groups, material } of bodies.list) {
      if ([id, ...groups].some(name => names.has(name))) objects.add(id)
      else if (material !== null && materials.has(material)) wearers.add(id)
    }
    return { objects, wearers, zones: those('zone'), spawns: those('spawn'), lights: those('light') }
  }

  const scene: { -readonly [K in keyof SceneState]: SceneState[K] } = {
    ir: null, manifest: null, bodies, layout: layOut([]), zones: [], spawns: [], lights: [], bounds: null,
    middle: [0, 0, 0], ground: 0,
    selected: { objects: new Set(), wearers: new Set(), zones: new Set(), spawns: new Set(), lights: new Set() },
    isHidden: ref => isOn(hidden, ref),
    isLocked: ref => isOn(locked, ref),
    mean,
    sync(live) {
      const { ir, manifest } = model.scene
      if (ir || starts === null) {
        scene.ir = ir
        scene.manifest = ir && manifest
        const world = ir?.world ?? NO_WORLD
        const { changed, removed } = bodies.update(world), touched = changed.length + removed.length > 0
        const places = Object.values(world.spawns).map(spawn => spawn.position), now = JSON.stringify(places)
        if (starts === null || (!live && (touched || stale || now !== starts))) {
          scene.layout = layOut(bodies.list, places, starts === null ? null : scene.layout)
          stale = false
          starts = now
        } else if (touched) {
          scene.layout = scene.layout.touched(bodies.list, changed)
          stale = true
        }
        const around = mergeBounds(bodies.list.map(body => body.bounds))
        scene.zones = Object.entries(world.zones).map(([id, zone]) => zoneBody(id, drawnOf(zone, around)))
        scene.spawns = Object.entries(world.spawns).map(([id, spawn]) => ({ id, spawn }))
        scene.lights = world.lights.flatMap((light, i): PlacedLight[] =>
          light.type === 'ambient' ? [] : [{ id: String(i), light }])
      }
      hidden = new Set(model.notes.hidden)
      locked = new Set(model.notes.locked)
      scene.selected = mean(model.doc.selection)
      const shapes = bodies.list.filter(({ id }) => !scene.isHidden(`object:${id}`))
      const zones = scene.zones.filter(({ id }) => !scene.isHidden(`zone:${id}`))
      const spawns = scene.spawns.filter(({ id }) => !scene.isHidden(`spawn:${id}`))
      const bounds = mergeBounds([
        ...[...shapes, ...zones].map(body => body.bounds),
        ...spawns.map(({ spawn: { position } }) => ({ min: position, max: position })),
      ])
      const floors = shapes.filter(({ id }) => scene.layout.parts.get(id)?.kind === 'floor')
      scene.bounds = bounds
      scene.middle = bounds ? boundsCenter(bounds) : [0, 0, 0]
      scene.ground = floors.length
        ? Math.min(...floors.map(({ bounds: { max } }) => max[1])) : Math.min(0, bounds?.min[1] ?? 0)
    },
    forget() { starts = null },
  }
  return scene
}
