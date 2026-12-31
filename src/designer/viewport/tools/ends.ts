// Dragging the end of a wall, and with it the ends of the other walls that stand in the same corner
// (src/designer/core/corners.ts), so that the corner stays one; Ctrl leaves them behind. An end goes to
// the ends of other walls, runs on along its own line or that of its neighbour, or stops at a step of
// the snap angle; else it goes to faces and the grid.
import type { Vec2, Vec3 } from '../../../experiment/types.ts'
import { cornerOf, moveEnds, planWalls } from '../../core/corners.ts'
import type { WallEnd } from '../../core/corners.ts'
import { MIN_EXTENT } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { parseRef, ref } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { snapDirection, snapPoint, snapTo } from '../../core/snapping.ts'
import type { Guide, SnapSettings } from '../../core/snapping.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import { atLength } from './chain.ts'
import type { Plan } from './drag.ts'
import type { Handle } from './handles.ts'
import { angleWords, lengthWords } from './readout.ts'
import { cursorAlong, SHAPE_KEYS } from './shaping.ts'
import { nearestEnd, reachAt, settingsFor, surroundings, wallEnds } from './snaps.ts'
import type { Surroundings } from './snaps.ts'
import { along, AXES, onLine, onPlane, planDistance, subtract, turnOf, UP } from './vectors.ts'

/** The angle of a piece of wall against the x axis, 0 to 180 degrees. */
export const wallAngle = (from: Readonly<Vec2>, to: Readonly<Vec2>): number => {
  const angle = tidy(turnOf(to[0] - from[0], to[1] - from[1]), 1)
  return ((angle % 180) + 180) % 180
}

/**
 * Where the end of a wall goes: to another wall's end, on along its own line or along that of a wall in
 * the same corner, to a step of the snap angle, else to faces and the grid.
 */
function snapEnd(
  raw: Vec2,
  fixed: Readonly<Vec2>,
  before: Readonly<Vec2>,
  others: ReadonlyArray<readonly [Readonly<Vec2>, Readonly<Vec2>]>,
  { lines, walls }: Surroundings,
  settings: SnapSettings,
  reach: number,
): { to: Vec2, guides: Guide[] } {
  if (!settings.enabled) return { to: [tidy(raw[0], 3), tidy(raw[1], 3)], guides: [] }
  const end = settings.objects ? nearestEnd(raw, wallEnds(walls), reach) : null
  if (end) return { to: end, guides: [] }
  const free = snapPoint(raw[0], raw[1], lines, settings, reach)
  /** The place on the line from `a` to `b` nearest to the pointer, brought to a face or to a whole length. */
  const toLine = (a: Readonly<Vec2>, b: Readonly<Vec2>): { to: Vec2, off: number, guides: Guide[] } | null => {
    const size = planDistance(a, b)
    if (size < 1e-9) return null
    const [dx, dz] = [(b[0] - a[0]) / size, (b[1] - a[1]) / size]
    const t = (raw[0] - a[0]) * dx + (raw[1] - a[1]) * dz
    const off = Math.hypot(raw[0] - a[0] - t * dx, raw[1] - a[1] - t * dz)
    if (Math.abs(dz) < 1e-9)
      return { to: [free.x, tidy(a[1])], off, guides: free.guides.filter(g => g.axis === 0) }
    if (Math.abs(dx) < 1e-9)
      return { to: [tidy(a[0]), free.z], off, guides: free.guides.filter(g => g.axis === 2) }
    const whole = snapTo(t, settings.grid)
    return { to: [tidy(a[0] + whole * dx), tidy(a[1] + whole * dz)], off, guides: [] }
  }
  const candidates = [
    toLine(fixed, before),
    toLine(fixed, snapDirection(fixed, raw, settings.angle)),
    ...others.map(([a, b]) => toLine(a, b)),
  ]
  let best: { to: Vec2, off: number, guides: Guide[] } | null = null
  for (const candidate of candidates)
    if (candidate && candidate.off <= reach && (!best || candidate.off < best.off - 1e-6)) best = candidate
  return best ?? { to: [free.x, free.z], guides: free.guides }
}

/** The end of a wall, with the ends of the walls that stand in the same corner; Ctrl leaves those behind. */
export function endPlan(stage: Stage, target: Ref, handle: Handle, start: ToolPointer): Plan | null {
  const { model, flat } = stage
  const { id } = parseRef(target)
  const { end, at } = handle
  const walls = planWalls(model.doc.scope)
  if (!end || !walls.some(wall => wall.id === id)) return null
  const upright = flat && flat.axis !== 1
  const place = (pointer: ToolPointer): Vec3 | null => {
    if (!upright) return onPlane(stage, pointer, at, UP)
    const across = AXES[flat.axis === 0 ? 2 : 0]!
    const t = onLine(stage, pointer, at, across)
    return t === null ? null : along(at, across, t)
  }
  const from = place(start)
  if (!from) return null
  /** An end with where it stands, and where the other end of that wall does. */
  const placed = (e: WallEnd) => {
    const wall = walls.find(({ id }) => id === e.id)!
    return { ...e, near: wall[e.end], far: wall[e.end === 'from' ? 'to' : 'from'] }
  }
  const own = placed({ id, end })
  const { near: before, far: fixed } = own
  const corner = cornerOf(walls, own)
    .filter(other => !model.isLocked(ref('object', other.id)))
    .map(placed)
  /** The line of another wall, moved so that it runs through this wall's end, as they are moved together. */
  const lineOf = ({ near, far }: typeof own): readonly [Vec2, Vec2] => [
    [far[0] + before[0] - near[0], far[1] + before[1] - near[1]],
    before,
  ]
  const around = surroundings(stage, [target, ...corner.map(e => ref('object', e.id))])
  const alone = surroundings(stage, [target])
  return {
    label: 'Change the length',
    cursor: cursorAlong(stage, at, handle.way ?? [1, 0, 0]),
    numbers: 'length',
    hint: {
      text: corner.length ? 'Drag the corner; the walls that meet here follow' : 'Drag the end of the wall',
      keys: [...(corner.length ? [{ key: 'Ctrl', does: 'separates the corner' }] : []), ...SHAPE_KEYS],
    },
    step(pointer, typed) {
      const now = place(pointer)
      if (!now) return null
      const separate = pointer.ctrl
      const followers = separate ? [] : corner
      const settings = settingsFor(stage, pointer)
      const raw = subtract(now, from)
      let { to, guides } = snapEnd(
        [before[0] + raw[0], before[1] + raw[2]],
        fixed,
        before,
        followers.map(lineOf),
        separate ? alone : around,
        settings,
        reachAt(stage, at),
      )
      if (typed !== null) {
        // Along the way it points now, or as it was if the two ends lie on one another
        to = atLength(fixed, planDistance(fixed, to) < 1e-9 ? before : to, Math.abs(typed))
        guides = []
      }
      const offset: Vec2 = [tidy(to[0] - before[0]), tidy(to[1] - before[1])]
      const ends = [own, ...followers]
      // No wall may lose its length; the last place that kept them all stands
      const isTooShort = ({ near, far }: typeof own) =>
        planDistance([near[0] + offset[0], near[1] + offset[1]], far) < MIN_EXTENT
      if (ends.some(isTooShort)) return null
      const size = lengthWords(stage, planDistance(fixed, to))
      const angle = wallAngle(fixed, to)
      return {
        key: `${offset} ${separate}`,
        change: draft => {
          moveEnds(draft, ends, offset)
        },
        name: 'Length',
        value: angle % 90 === 0 ? size : `${size}  ${angleWords(angle)}`,
        guides,
        grip: along(at, [offset[0], 0, offset[1]], 1),
      }
    },
  }
}
