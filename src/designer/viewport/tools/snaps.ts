// What attracts while something is moved or drawn: the faces and middles of the other things that are
// shown, the ends of walls, the grid. The arithmetic is src/designer/core/snapping.ts; this file
// collects what there is, once per gesture, and turns pixels into cm.
import type { Vec2, Vec3 } from '../../../experiment/types.ts'
import { planWalls } from '../../core/corners.ts'
import type { PlanWall } from '../../core/corners.ts'
import type { Bounds } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { ref } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { snapFace, snapLines, snapPoint } from '../../core/snapping.ts'
import type { Guide, SnapLines, SnapSettings } from '../../core/snapping.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import { groupRefsOf, placeOnSheet, pointOf, sheetAt, shownThings } from './sheet.ts'
import type { Sheet, Shown } from './sheet.ts'
import { planDistance } from './vectors.ts'

/** How near something must come to be attracted, CSS pixels. */
const REACH = 8

export const reachAt = (stage: Stage, at: Readonly<Vec3>): number => REACH * stage.pixelSize(at)

/** The settings that count now: Alt turns snapping off. */
export const settingsFor = (stage: Stage, pointer: ToolPointer): SnapSettings => ({
  ...stage.state.snap,
  enabled: pointer.snap,
})

export interface Surroundings {
  lines: SnapLines
  /** The walls that stay where they are; their ends attract corners. */
  walls: PlanWall[]
  /** Around the boxes that lie along the axes: where these end the box has an edge. */
  square: ReadonlySet<Bounds>
}

/** Whether a thing is turned so that its sides run along no axis of the world. */
export const isSlanted = (stage: Stage, target: Ref): boolean =>
  stage.box(target)?.matrix.some(v => Math.abs(v) > 1e-6 && Math.abs(v) < 1 - 1e-6) ?? false

/** Everything that stays put, but for `moving` and what is inside a moving group. */
export function surroundings(stage: Stage, moving: readonly Ref[] = []): Surroundings {
  const { model } = stage
  const stays = (target: Ref) =>
    ![target, ...groupRefsOf(model.doc.world, target)].some(thing => moving.includes(thing))
  const others = shownThings(stage, { zones: true }).filter(({ ref: target }) => stays(target))
  const isSquare = ({ ref: target, type }: Shown) => type === 'box' && !isSlanted(stage, target)
  return {
    square: new Set(others.filter(isSquare).map(o => o.bounds)),
    lines: snapLines(others.map(o => o.bounds)),
    walls: planWalls(model.doc.scope).filter(
      ({ id }) => stays(ref('object', id)) && !model.isHidden(ref('object', id)),
    ),
  }
}

/** The end of a wall within reach of a point on the plan, the nearest one. */
export function nearestEnd(point: Readonly<Vec2>, ends: Iterable<Vec2>, reach: number): Vec2 | null {
  let best: Vec2 | null = null
  let least = reach
  for (const end of ends) {
    const away = planDistance(point, end)
    if (away <= least) {
      least = away
      best = end
    }
  }
  return best && [tidy(best[0]), tidy(best[1])]
}

export const wallEnds = (walls: readonly PlanWall[]): Vec2[] => walls.flatMap(wall => [wall.from, wall.to])

/** A point on a sheet: to faces, middles and tops of what is there, else to the grid. */
export function snapOnSheet(
  sheet: Sheet,
  point: Readonly<Vec3>,
  lines: SnapLines,
  settings: SnapSettings,
  reach: number,
): { at: Vec3, guides: Guide[] } {
  if (sheet.floor) {
    const { x, z, guides } = snapPoint(point[0], point[2], lines, settings, reach)
    return { at: pointOf(sheet, x, z), guides }
  }
  const across = lines[sheet.u === 0 ? 'x' : 'z'].map(line => line.at)
  const one = (value: number, attract: readonly number[]) => snapFace(value, attract, settings, reach)
  return { at: pointOf(sheet, one(point[sheet.u], across), one(point[1], lines.y)), guides: [] }
}

/** The surroundings as they are, collected again only when the experiment or what is shown has changed. */
export function keepSurroundings(stage: Stage): () => Surroundings {
  let kept: Surroundings | null = null
  let seen: readonly unknown[] = []
  return () => {
    const { model, state } = stage
    const now = [model.doc.file, model.doc.worldId, model.notes.hidden, state.overlays.zones]
    if (!kept || now.some((value, i) => value !== seen[i])) {
      seen = now
      kept = surroundings(stage)
    }
    return kept
  }
}

/** Where a point under the pointer lands, on the sheet that begins there or on a given one; null beside it. */
export function landOnSheet(
  stage: Stage,
  pointer: ToolPointer,
  { lines }: Surroundings,
  sheet = sheetAt(stage, pointer),
): { sheet: Sheet, at: Vec3, guides: Guide[] } | null {
  const place = placeOnSheet(stage, sheet, pointer)
  if (!place) return null
  return { sheet, ...snapOnSheet(sheet, place, lines, settingsFor(stage, pointer), reachAt(stage, place)) }
}
