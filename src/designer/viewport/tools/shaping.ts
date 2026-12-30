// Changing the shape of a thing by its handles: pulling a face or the round side of a cylinder or a
// ball, and moving the point a light shines at. What is pulled goes to other things' faces, else to the
// grid; typed numbers are the new length itself. The ends of walls are in ./ends.ts.
import type { Vec3 } from '../../../experiment/types.ts'
import { move, resize } from '../../core/commands.ts'
import { boxBounds, filePoint, MIN_EXTENT } from '../../core/geometry.ts'
import type { OrientedBox } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { snapFace, snapPoint, snapTo } from '../../core/snapping.ts'
import type { Guide } from '../../core/snapping.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import type { Plan } from './drag.ts'
import type { Handle } from './handles.ts'
import { lengthWords } from './readout.ts'
import { groundAt } from './sheet.ts'
import { reachAt, settingsFor, surroundings } from './snaps.ts'
import type { ShapeSubject } from './subject.ts'
import { along, AXES, onLine, onPlane, pictureAngle, subtract } from './vectors.ts'

/** The keys that work while a length is changed, for the status line. */
export const SHAPE_KEYS = [
  { key: '0-9', does: 'exact length' },
  { key: 'Alt', does: 'no snapping' },
  { key: 'Esc', does: 'puts it back' },
]

/** By eighths of a turn. */
const CURSORS = ['ew-resize', 'nesw-resize', 'ns-resize', 'nwse-resize'] as const

/** The cursor for a way across the screen. */
export function cursorAlong(stage: Stage, at: Readonly<Vec3>, way: Readonly<Vec3>): string {
  const angle = pictureAngle(stage, at, along(at, way, 10 * stage.pixelSize(at)))
  return angle === null ? 'move' : CURSORS[Math.round((4 * angle) / Math.PI + 4) % 4]!
}

/** Pulling a face of a box, a zone, a wall, a cylinder's ends or the edge of a panel. */
export function facePlan(
  stage: Stage,
  target: Ref,
  box: OrientedBox,
  handle: Handle,
  start: ToolPointer,
): Plan | null {
  const { axis, side, way, at, length } = handle
  if (axis === undefined || side === undefined || !way || !length) return null
  const { name } = length
  const place = (pointer: ToolPointer) => onLine(stage, pointer, at, way)
  const from = place(start)
  if (from === null) return null
  const before = box.size[axis]
  const { lines } = surroundings(stage, [target])
  /** The axis of the world along which it goes; none if it is slanted. */
  const straight = ([0, 1, 2] as const).find(i => Math.abs(way[i]) > 1 - 1e-9)
  // On the plan it meets lines, and the guide shows which; upwards it meets heights
  const plan = straight === 0 ? lines.x : straight === 2 ? lines.z : []
  const attract = straight === 1 ? lines.y : plan.map(line => line.at)
  const own = boxBounds(box)
  const guidesAt = (at: number): Guide[] => {
    const met = plan.find(line => Math.abs(line.at - at) < 1e-6)
    if (!met) return []
    const [axis, other] = straight === 0 ? ([0, 2] as const) : ([2, 0] as const)
    const { min, max } = met.bounds
    return [{ axis, at, from: Math.min(min[other], own.min[other]), to: Math.max(max[other], own.max[other]) }]
  }
  return {
    label: `Change the ${name.toLowerCase()}`,
    cursor: cursorAlong(stage, at, way),
    numbers: 'length',
    hint: {
      text: `Drag to change the ${name.toLowerCase()}`,
      keys: [{ key: 'Ctrl', does: 'both sides' }, ...SHAPE_KEYS],
    },
    step(pointer, typed) {
      const now = place(pointer)
      if (now === null) return null
      const settings = settingsFor(stage, pointer)
      const sides = pointer.ctrl ? 2 : 1
      const pulled = now - from
      let extent: number
      let guides: Guide[] = []
      if (typed !== null) extent = Math.abs(typed)
      else if (straight !== undefined) {
        // The face itself goes to other faces and to the grid
        const sign = Math.sign(way[straight])
        const face = at[straight]
        const to = snapFace(face + sign * pulled, attract, settings, reachAt(stage, at))
        extent = before + sides * sign * (to - face)
        if (settings.enabled && settings.objects) guides = guidesAt(to)
      } else {
        const free = before + sides * pulled
        extent = settings.enabled ? snapTo(free, settings.grid) : tidy(free, 3)
      }
      extent = Math.max(MIN_EXTENT, tidy(extent))
      return {
        key: `${extent} ${sides}`,
        change: draft => {
          resize(draft, target, axis, sides === 2 ? 0 : side, extent)
        },
        name,
        value: lengthWords(stage, extent),
        guides,
        grip: along(at, way, (extent - before) / sides),
      }
    },
  }
}

/** The round side of a cylinder or a ball. Its middle stays; a ball that stands on something keeps its foot. */
export function radiusPlan(
  stage: Stage,
  target: Ref,
  { box, kind }: ShapeSubject,
  handle: Handle,
  start: ToolPointer,
): Plan | null {
  const { way, at } = handle
  if (!way) return null
  const place = (pointer: ToolPointer) => onLine(stage, pointer, at, way)
  const from = place(start)
  if (from === null) return null
  const before = box.size[0] / 2
  const [x, y, z] = box.center
  const foot = y - before
  const stands = kind === 'sphere' && Math.abs(groundAt(stage, x, z, foot + STANDS) - foot) < STANDS
  return {
    label: 'Change the radius',
    cursor: cursorAlong(stage, at, way),
    numbers: 'length',
    hint: { text: 'Drag to change the radius', keys: SHAPE_KEYS },
    step(pointer, typed) {
      const now = place(pointer)
      if (now === null) return null
      const { enabled, grid } = settingsFor(stage, pointer)
      const free = before + now - from
      const wanted = typed !== null ? Math.abs(typed) : enabled ? snapTo(free, grid) : tidy(free, 3)
      const radius = Math.max(MIN_EXTENT / 2, tidy(wanted))
      const rise: Vec3 = [0, stands ? radius - before : 0, 0]
      return {
        key: `${radius}`,
        change(draft) {
          resize(draft, target, 0, 0, 2 * radius)
          if (rise[1] !== 0) move(draft, [target], rise)
        },
        name: 'Radius',
        value: lengthWords(stage, radius),
        grip: along(along(at, way, radius - before), rise, 1),
      }
    },
  }
}
/** How far off the ground something may be and still stand on it, cm. */
const STANDS = 0.02

/** The point a directional light shines at, over the floor. */
export function aimPlan(stage: Stage, target: Ref, handle: Handle, start: ToolPointer): Plan | null {
  const { at } = handle
  const normal = AXES[stage.flat?.axis ?? 1]!
  const place = (pointer: ToolPointer) => onPlane(stage, pointer, at, normal)
  const from = place(start)
  if (!from) return null
  const { lines } = surroundings(stage)
  const index = Number(parseRef(target).id)
  return {
    label: 'Point the light',
    cursor: 'move',
    numbers: null,
    hint: { text: 'Drag to where the light points', keys: SHAPE_KEYS.slice(1) },
    step(pointer) {
      const now = place(pointer)
      if (!now) return null
      const wanted = along(at, subtract(now, from), 1)
      const settings = settingsFor(stage, pointer)
      const { x, z, guides } = snapPoint(wanted[0], wanted[2], lines, settings, reachAt(stage, at))
      const to: Vec3 = [x, snapFace(wanted[1], lines.y, settings, reachAt(stage, at)), z]
      return {
        key: `${to}`,
        guides,
        grip: to,
        change({ world, unit }) {
          const light = world.lights?.[index]
          if (light?.type === 'directional') light.target = filePoint(to, unit)
        },
        value: `x ${lengthWords(stage, x)}  z ${lengthWords(stage, z)}`,
      }
    },
  }
}
