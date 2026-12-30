// What the handles are about: the one selected thing with its shape, or several things as one. Hidden
// and locked things are left out, and so is an ambient light, which stands nowhere.
import type { SceneNode, Vec2, Vec3 } from '../../../experiment/types.ts'
import { selectionBounds } from '../../core/commands.ts'
import { worldPoint } from '../../core/geometry.ts'
import type { Bounds, OrientedBox } from '../../core/geometry.ts'
import { isPlaced, parseRef } from '../../core/refs.ts'
import type { Ref, RefKind } from '../../core/refs.ts'
import { findNode } from '../../core/tree.ts'
import type { Overlay } from '../../app/workbench.ts'
import { bodyOf } from '../bodies.ts'
import { ARROW_TIP, arrowScale, spawnFigure } from '../spawns.ts'
import type { Stage } from '../stage.ts'
import { groupRefsOf } from './sheet.ts'
import { wallBehind } from './walls.ts'

export type ShapeKind = 'wall' | 'box' | 'zone' | 'cylinder' | 'sphere' | 'panel'

/** One thing with a shape; `on`: what a panel hangs on. */
export interface ShapeSubject {
  kind: ShapeKind
  refs: [Ref]
  box: OrientedBox
  on: Ref | null
}
/** `heading` in degrees; `tip`: of the arrow that is drawn for it. */
export interface SpawnSubject {
  kind: 'spawn'
  refs: [Ref]
  at: Vec3
  heading: number
  tip: Vec3
}
/** `target`: where a directional light points. */
export interface LightSubject {
  kind: 'light'
  refs: [Ref]
  at: Vec3
  target: Vec3 | null
}
export interface SeveralSubject {
  kind: 'several'
  refs: Ref[]
  bounds: Bounds
}
export type Subject = ShapeSubject | SpawnSubject | LightSubject | SeveralSubject

const KINDS: Record<Exclude<SceneNode['type'], 'group'>, ShapeKind> = {
  wall: 'wall',
  box: 'box',
  cylinder: 'cylinder',
  sphere: 'sphere',
  plane: 'panel',
}

/** Zones, spawns and lights can be switched off as a whole. */
const LAYERS: Partial<Record<RefKind, Overlay>> = { zone: 'zones', spawn: 'spawns', light: 'lights' }

/** The selected things that can be moved, without what is inside a selected group. */
export function movable(stage: Stage): Ref[] {
  const { model } = stage
  const { overlays } = stage.state
  const { world, selection } = model.doc
  const chosen = new Set(selection.filter(r => {
    const { kind, id } = parseRef(r)
    if (kind === 'light' && world.lights?.[Number(id)]?.type === 'ambient') return false
    const layer = LAYERS[kind]
    return isPlaced(r) && !model.isLocked(r) && !model.isHidden(r) && (!layer || overlays[layer])
  }))
  return [...chosen].filter(r => !groupRefsOf(world, r).some(group => chosen.has(group)))
}

/** The arrow the stage draws for a spawn, corner by corner on the plan, [x, z]. */
export function arrowAt(stage: Stage, at: Vec3, degrees: number): Vec2[] {
  const bodies = stage.model.scene.ir?.world.primitives.map(bodyOf) ?? []
  return spawnFigure(
    '',
    { position: at, yaw: (degrees * Math.PI) / 180 },
    stage.model.rig,
    bodies,
    arrowScale(stage.pixelSize(at)),
  ).arrow
}

export function subjectOf(stage: Stage): Subject | null {
  const refs = movable(stage)
  const { scope } = stage.model.doc
  const [first] = refs
  if (!first) return null
  if (refs.length === 1) {
    const { kind, id } = parseRef(first)
    const { world, unit } = scope
    if (kind === 'spawn') {
      const spawn = world.spawns[id]!
      const at = worldPoint(spawn.position, unit)
      const heading = spawn.heading ?? 0
      const [x, z] = arrowAt(stage, at, heading)[ARROW_TIP]!
      return { kind, refs: [first], at, heading, tip: [x, at[1], z] }
    }
    if (kind === 'light') {
      const light = world.lights![Number(id)]!
      if (light.type === 'ambient') return null
      return {
        kind,
        refs: [first],
        at: worldPoint(light.position, unit),
        target: light.type === 'directional' ? worldPoint(light.target, unit) : null,
      }
    }
    const box = stage.box(first)
    const node = kind === 'object' ? findNode(world, id)!.node : null
    if (box && node?.type !== 'group') {
      const shape = node ? KINDS[node.type] : 'zone'
      return { kind: shape, refs: [first], box, on: shape === 'panel' ? wallBehind(stage, box) : null }
    }
  }
  const bounds = selectionBounds(scope, refs)
  return bounds && { kind: 'several', refs, bounds }
}
