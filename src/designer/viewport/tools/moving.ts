// Moving things: over the floor (in a flat view from a side, over the plane one sees), up and down, and
// a cue panel over the walls. Faces and middles of what stays put attract, then the grid;
// Shift keeps to one axis, Ctrl moves copies, Alt turns snapping off.
import type { Vec3 } from '../../../experiment/types.ts'
import { duplicate, move, selectionBounds } from '../../core/commands.ts'
import { cosSin } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import type { Ref } from '../../core/refs.ts'
import { snapMove, snapTo } from '../../core/snapping.ts'
import type { Scope } from '../../core/tree.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import type { Arrow } from '../types.ts'
import type { Plan } from './drag.ts'
import { lengthText } from './entry.ts'
import { isSlanted, reachAt, settingsFor, surroundings } from './snaps.ts'
import { along, AXES, cameraAxes, length, onLine, onPlane, subtract, UP } from './vectors.ts'

const NAMES = ['x', 'y', 'z'] as const
const DRAG_KEYS = [
  { key: '0-9', does: 'exact distance' },
  { key: 'Esc', does: 'puts it back' },
]

/** 'x 5  z -3', the parts of a way that are not nothing. */
function parts(stage: Stage, offset: Readonly<Vec3>): string {
  const { unit } = stage.model.doc.scope
  const shown = offset.flatMap((v, i) =>
    Math.abs(v) < 5e-4 ? [] : [`${NAMES[i]} ${lengthText(v, unit)}`],
  )
  return `${shown.length ? shown.join('  ') : '0'} ${unit}`
}

/** What the arrow keys point to in the picture: right and up. */
const ARROWS: Readonly<Record<Arrow, readonly [right: number, up: number]>> = {
  Left: [-1, 0],
  Right: [1, 0],
  Up: [0, 1],
  Down: [0, -1],
}

/**
 * The way an arrow key points in the picture, as a step of 1 cm in the world: along the axis of the floor
 * that is nearest to it, and up and down in a flat view from a side. The commands move things that way.
 */
export function wayOf(stage: Stage, arrow: Arrow): Vec3 {
  const [right, up] = ARROWS[arrow]
  const [x, , z] = cameraAxes(stage).right
  const quarters = Math.atan2(-z, x) / (Math.PI / 2)
  // Across a corner, between two quarters, it is the one that is less far from the front
  const [c, s] = cosSin(90 * Math.sign(quarters) * Math.round(Math.abs(quarters) - 1e-6))
  const upward = stage.flat && stage.flat.axis !== 1 ? UP : [-s, 0, -c]
  return [c, 0, -s].map((v, i) => v * right + upward[i]! * up) as Vec3
}

/** The change that moves things by an offset, or copies of them, which are selected then. */
const carry =
  (refs: readonly Ref[], offset: Vec3, copy: boolean) =>
  (draft: Scope): readonly Ref[] | undefined => {
    const carried = copy ? duplicate(draft, refs) : refs
    move(draft, carried, offset)
    return copy ? carried : undefined
  }

/** The way of a drag on a plane as a direction, held to steps of an angle (0: as it is). */
function directionOf(way: Readonly<Vec3>, normal: Readonly<Vec3>, step: number): Vec3 {
  const [a, b] = [0, 1, 2].filter(i => !normal[i]) as [0 | 1 | 2, 0 | 1 | 2]
  const direction: Vec3 = [0, 0, 0]
  const angle = length(way) < 1e-9 ? 0 : (Math.atan2(way[b], way[a]) * 180) / Math.PI
  const [c, s] = cosSin(step ? snapTo(angle, step) : angle)
  direction[a] = c
  direction[b] = s
  return direction
}

/**
 * Moving things that were taken hold of at a point, on the level plane through it or, in a flat view,
 * on the plane one sees.
 */
export function movePlan(
  stage: Stage,
  refs: readonly Ref[],
  held: Readonly<Vec3>,
  start: ToolPointer,
): Plan | null {
  const bounds = selectionBounds(stage.model.doc.scope, refs)
  const normal = AXES[stage.flat?.axis ?? 1]!
  const place = (pointer: ToolPointer) => onPlane(stage, pointer, held, normal)
  const from = place(start)
  if (!bounds || !from) return null
  const around = surroundings(stage, refs)
  // While copies are moved the originals stay, and attract too
  const withOriginals = surroundings(stage)
  const slanted = refs.some(target => isSlanted(stage, target))
  return {
    label: 'Move',
    cursor: 'move',
    numbers: 'length',
    hint: {
      text: 'Drag to the new place',
      keys: [
        { key: 'Shift', does: 'one axis' },
        { key: 'Ctrl', does: 'moves a copy' },
        { key: 'Alt', does: 'no snapping' },
        ...DRAG_KEYS,
      ],
    },
    step(pointer, typed) {
      const now = place(pointer)
      if (!now) return null
      const raw = subtract(now, from).map((v, i) => (normal[i] ? 0 : v)) as Vec3
      if (pointer.shift) {
        const most = raw.reduce((best, v, i) => (Math.abs(v) > Math.abs(raw[best]!) ? i : best), 0)
        for (const i of [0, 1, 2]) if (i !== most) raw[i] = 0
      }
      const settings = settingsFor(stage, pointer)
      const { enabled, grid, angle } = settings
      const { lines } = pointer.ctrl ? withOriginals : around
      const met = snapMove(bounds, raw, lines, settings, reachAt(stage, held))
      const guides = typed === null ? met.guides : []
      // What is slanted has no corner on the grid: where nothing attracts it, it goes by whole steps
      const isFree = (axis: number) => axis !== 1 && !guides.some(guide => guide.axis === axis)
      const way = typed === null ? met.offset : directionOf(raw, normal, enabled ? angle : 0)
      const offset = way.map((v, axis) => {
        if (typed !== null) return tidy(typed * v)
        if (!enabled) return tidy(v, 3)
        return slanted && isFree(axis) ? snapTo(raw[axis]!, grid) : v
      }) as Vec3
      return {
        key: `${pointer.ctrl} ${offset}`,
        change: carry(refs, offset, pointer.ctrl),
        label: pointer.ctrl ? 'Move a copy' : 'Move',
        name: pointer.ctrl ? 'Copy' : undefined,
        value: parts(stage, offset),
        guides,
        grip: along(held, offset, 1),
      }
    },
  }
}

/** Lifting and lowering by the arrow. */
export function liftPlan(
  stage: Stage,
  refs: readonly Ref[],
  held: Readonly<Vec3>,
  start: ToolPointer,
): Plan | null {
  const bounds = selectionBounds(stage.model.doc.scope, refs)
  const place = (pointer: ToolPointer) => onLine(stage, pointer, held, UP)
  const from = place(start)
  if (!bounds || from === null) return null
  const { lines } = surroundings(stage, refs)
  return {
    label: 'Lift',
    cursor: 'ns-resize',
    numbers: 'length',
    hint: {
      text: 'Drag up or down',
      keys: [{ key: 'Ctrl', does: 'lifts a copy' }, { key: 'Alt', does: 'no snapping' }, ...DRAG_KEYS],
    },
    step(pointer, typed) {
      const now = place(pointer)
      if (now === null) return null
      const settings = settingsFor(stage, pointer)
      const raw = now - from
      const snapped = snapMove(bounds, [0, raw, 0], lines, settings, reachAt(stage, held)).offset[1]
      const by = typed === null ? tidy(snapped, settings.enabled ? 6 : 3) : raw < 0 ? -typed : typed
      const offset: Vec3 = [0, by, 0]
      return {
        key: `${pointer.ctrl} ${offset[1]}`,
        change: carry(refs, offset, pointer.ctrl),
        label: pointer.ctrl ? 'Lift a copy' : 'Lift',
        value: parts(stage, offset),
        grip: along(held, offset, 1),
      }
    },
  }
}
