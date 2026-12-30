// Compiled shapes for the tests of the 3D view, written as short as they are read: a wall by its two
// ends, a slab by its corners.
import type { CompiledPrimitive, PrimitiveShape, Quat, Vec3 } from '../../../../src/compiler/ir.ts'
import { bodyOf } from '../../../../src/designer/viewport/bodies.ts'
import type { Body } from '../../../../src/designer/viewport/bodies.ts'
import { createRig, FOV } from '../../../../src/designer/viewport/camera.ts'
import type { Rig } from '../../../../src/designer/viewport/camera.ts'

export const turnedY = (degrees: number): Quat =>
  [0, Math.sin((degrees * Math.PI) / 360), 0, Math.cos((degrees * Math.PI) / 360)]

export const shape = (
  id: string, form: PrimitiveShape, position: Vec3, rotation: Quat = [0, 0, 0, 1],
  more: Partial<CompiledPrimitive> = {},
): CompiledPrimitive =>
  ({ id, groups: [], shape: form, position, rotation, material: null, solid: true, ...more })

export const box = (id: string, size: Vec3, position: Vec3, rotation?: Quat): Body =>
  bodyOf(shape(id, { kind: 'box', size }, position, rotation))

/** A floor from (x0, z0) to (x1, z1) with its top at a height. */
export const slab = (id: string, x0: number, z0: number, x1: number, z1: number, top = 0): Body =>
  box(id, [x1 - x0, 1, z1 - z0], [(x0 + x1) / 2, top - 0.5, (z0 + z1) / 2])

/** A wall between two points of the plan, on a floor. */
export function wall(
  id: string, from: [number, number], to: [number, number],
  options: { height?: number, thickness?: number, base?: number } = {},
): Body {
  const { height = 10, thickness = 1, base = 0 } = options
  const [dx, dz] = [to[0] - from[0], to[1] - from[1]]
  const middle: Vec3 = [(from[0] + to[0]) / 2, base + height / 2, (from[1] + to[1]) / 2]
  const degrees = (Math.atan2(-dz, dx) * 180) / Math.PI
  return box(id, [Math.hypot(dx, dz), height, thickness], middle, turnedY(degrees))
}

/** A camera over a plate of 1600 x 1000 that looks at a point from the front right and above. */
export function camera(
  options: { view?: Rig['view'], at?: Vec3, distance?: number, yaw?: number, pitch?: number } = {},
): Rig {
  const { view = 'perspective', at = [0, 0, 0], distance = 300, yaw = 0.576, pitch = 0.646 } = options
  const rig = createRig()
  rig.resize(1600, 1000)
  rig.setScene({ min: [-60, -1, -120], max: [60, 20, 20] }, 0)
  rig.remember('perspective', { yaw, pitch })
  rig.setView(view, { point: at, scale: view === 'perspective' ? 500 / Math.tan(FOV / 2) / distance : 8 })
  return rig
}
