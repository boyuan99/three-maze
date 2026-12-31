// Which lengths stand beside the selection: those of a single thing along its own axes, those of the
// space several things take together, the heading of a spawn. From the file by way of the geometry of
// the designer's core, so that they are the lengths the inspector shows.
import type { DesignerModel } from '../app/model.ts'
import { selectionBounds } from '../core/commands.ts'
import {
  boundsCenter, boundsSize, groupFrame, IDENTITY, shapeBox, worldPoint, yawMatrix, zoneBox,
} from '../core/geometry.ts'
import type { Bounds, OrientedBox } from '../core/geometry.ts'
import { idsOf, isPlaced, parseRef } from '../core/refs.ts'
import type { Ref } from '../core/refs.ts'
import { findNode } from '../core/tree.ts'
import type { Measured } from './lengths.ts'
import type { Layout } from './layout.ts'

/** The box of a thing along its own axes: of a spawn the animal's. Groups, lights and materials have none. */
export function boxOf({ doc: { scope: { world, unit } }, rig }: DesignerModel, ref: Ref): OrientedBox | null {
  const { kind, id } = parseRef(ref)
  if (kind === 'zone' && world.zones?.[id]) return zoneBox(world.zones[id], unit)
  if (kind === 'spawn' && world.spawns[id]) {
    const { position, heading = 0 } = world.spawns[id], [x, y, z] = worldPoint(position, unit)
    const { radius, bodyTop } = rig
    return {
      center: [x, y + bodyTop / 2, z], matrix: yawMatrix(heading), size: [2 * radius, bodyTop, 2 * radius],
    }
  }
  const visit = kind === 'object' ? findNode(world, id) : null
  return visit && shapeBox(visit.node, groupFrame(visit.ancestors, unit), unit)
}

/** Around a selection of several things or of a group; null for a single shape, which has a box of its own. */
export function frameOf({ doc: { selection, scope } }: DesignerModel): Bounds | null {
  const refs = selection.filter(isPlaced), [id] = idsOf(refs, 'object')
  const isGroup = id !== undefined && findNode(scope.world, id)?.node.type === 'group'
  return refs.length > 1 || isGroup ? selectionBounds(scope, refs) : null
}

/** Null: there is nothing to measure. */
export function measuredOf(model: DesignerModel, layout: Layout): Measured | null {
  const frame = frameOf(model)
  if (frame) {
    const box = { center: boundsCenter(frame), matrix: IDENTITY, size: boundsSize(frame) }
    return { key: 'frame', kind: 'frame', box }
  }
  const [key, ...more] = model.doc.selection.filter(isPlaced), box = key ? boxOf(model, key) : null
  if (!key || !box || more.length) return null
  const { kind, id } = parseRef(key), { world } = model.doc
  if (kind === 'spawn') return { key, kind: 'heading', degrees: world.spawns[id]!.heading ?? 0 }
  if (kind === 'zone') return { key, kind, box }
  const type = findNode(world, id)!.node.type, part = layout.parts.get(id)
  if (type === 'wall') {
    const [front, back] = part?.kind === 'wall' ? part.wall.inside : [false, false]
    return { key, kind: type, box, away: front === back ? 0 : front ? -1 : 1 }
  }
  return type === 'group' ? null : { key, kind: type === 'plane' ? 'panel' : type, box }
}
