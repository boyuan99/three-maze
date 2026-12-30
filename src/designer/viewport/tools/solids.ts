// The shapes the footprint tools draw, in numbers: from two corners on the floor to a box, a floor or a
// zone, the usual size a click alone puts down, and the lengths written beside a shape while it grows.
//
// In a view from a side one draws the front of the shape, with its height; how deep it is takes the usual
// size.
import type { Vec2, Vec3 } from '../../../experiment/types.ts'
import { NEW_SHAPE } from '../../app/workbench.ts'
import { IDENTITY, MIN_EXTENT, yawMatrix } from '../../core/geometry.ts'
import type { Bounds, OrientedBox } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { snapTo } from '../../core/snapping.ts'
import type { Guide, SnapSettings } from '../../core/snapping.ts'
import { STAND_OFF } from '../dimensions.ts'
import type { Stage } from '../stage.ts'
import { obstaclesAt, passageAt } from './corridor.ts'
import type { Measure } from './figures.ts'
import { lengthWords } from './readout.ts'
import { shownThings } from './sheet.ts'
import type { Sheet } from './sheet.ts'
import { reachAt, snapOnSheet } from './snaps.ts'
import type { Surroundings } from './snaps.ts'
import { along, cameraAxes, column, dot, middle, scale, turnOf } from './vectors.ts'

export type FootprintKind = 'box' | 'floor' | 'zone'

/** What a click alone puts down: the sides of the footprint, cm. */
const USUAL: Readonly<Record<FootprintKind, number>> = { box: 10, floor: 20, zone: 10 }
/** What rises more than this from the floor is a wall to a zone, cm. */
const WALL = 0.3

/** How high a new shape is; for a floor, how thick. */
const usualHeight = (kind: FootprintKind): number =>
  kind === 'box' ? NEW_SHAPE.boxHeight : kind === 'floor' ? NEW_SHAPE.floorThickness : NEW_SHAPE.wallHeight

/** The shape over a footprint from corner to corner: on the floor, or with its top at 0 for a floor. */
function solidOver(stage: Stage, kind: FootprintKind, sheet: Sheet, from: Vec3, to: Vec3): OrientedBox {
  const [a, b] = [from, to].map(corner => corner.map(v => tidy(v))) as [Vec3, Vec3]
  const height = usualHeight(kind)
  const center = middle(a, b)
  const size = a.map((v, i) => Math.abs(b[i]! - v)) as Vec3
  if (sheet.floor) {
    size[1] = height
    center[1] = kind === 'floor' ? -height / 2 : sheet.at + height / 2
  } else {
    // A drag along the ground draws no height: the shape gets its usual one, and a floor hangs below the line
    if (size[1] < Math.max(MIN_EXTENT, stage.state.snap.grid / 2)) {
      size[1] = height
      center[1] = a[1] + (kind === 'floor' ? -height : height) / 2
    }
    size[sheet.n] = USUAL[kind]
    center[sheet.n] = sheet.at + (sheet.towards * USUAL[kind]) / 2
  }
  return {
    center: center.map(v => tidy(v)) as Vec3,
    size: size.map(v => tidy(Math.max(MIN_EXTENT, v))) as Vec3,
    matrix: IDENTITY,
  }
}

/** The inner face of the wall an edge of a zone runs in or close to; null where there is none. */
function wallFace(
  value: number,
  side: number,
  axis: 0 | 2,
  span: Readonly<Vec2>,
  walls: readonly Bounds[],
  reach: number,
): number | null {
  const other = axis === 0 ? 2 : 0
  let best: number | null = null
  for (const { min, max } of walls) {
    // A wall that runs along this axis ends the zone on the other one
    if (max[axis] - min[axis] > max[other] - min[other] + 1e-6) continue
    if (max[other] <= Math.min(...span) + 1e-6 || min[other] >= Math.max(...span) - 1e-6) continue
    if (value < min[axis] - reach || value > max[axis] + reach) continue
    const face = side < 0 ? max[axis] : min[axis]
    if (best === null || Math.abs(face - value) < Math.abs(best - value)) best = face
  }
  return best
}

/**
 * The shape drawn from one place on a sheet to another: both corners snapped, a typed length counted from
 * the first one. The edges of a zone go to the inner faces of the walls they come near.
 */
export function solidBetween(
  stage: Stage,
  kind: FootprintKind,
  sheet: Sheet,
  from: Vec3,
  to: Vec3,
  { lines }: Surroundings,
  settings: SnapSettings,
  typed: ReadonlyArray<number | null>,
): { solid: OrientedBox, guides: Guide[] } {
  const reach = reachAt(stage, from)
  const { at: a, guides: first } = snapOnSheet(sheet, from, lines, settings, reach)
  const { at: b, guides: second } = snapOnSheet(sheet, to, lines, settings, reach)
  let guides = [...first, ...second]
  /** Which way along an axis it is drawn. */
  const wayOf = (axis: 0 | 1 | 2) => (to[axis] < from[axis] ? -1 : 1)
  if (kind === 'zone' && sheet.floor && settings.enabled && settings.objects) {
    const walls = shownThings(stage)
      .map(thing => thing.bounds)
      .filter(
        ({ min, max }) =>
          max[1] > sheet.at + WALL && min[1] < sheet.at + WALL && max[0] > min[0] && max[2] > min[2],
      )
    for (const axis of [0, 2] as const) {
      const other = axis === 0 ? 2 : 0
      const span: Vec2 = [from[other], to[other]]
      const way = wayOf(axis)
      a[axis] = wallFace(from[axis], -way, axis, span, walls, reach) ?? a[axis]
      b[axis] = wallFace(to[axis], way, axis, span, walls, reach) ?? b[axis]
      // Guides to lines that a wall's face has taken the place of
      guides = guides.filter(guide => guide.axis !== axis || guide.at === a[axis] || guide.at === b[axis])
    }
  }
  for (const [i, axis] of [sheet.u, sheet.v].entries()) {
    const size = typed[i]
    if (size !== null) b[axis] = a[axis] + wayOf(axis) * Math.abs(size)
  }
  return { solid: solidOver(stage, kind, sheet, a, b), guides }
}

/** A zone from wall to wall of the corridor a point is in, turned with it; null in the open. */
function corridorZone(
  stage: Stage,
  [x, , z]: Readonly<Vec3>,
  ground: number,
  settings: SnapSettings,
): OrientedBox | null {
  const passage = passageAt(obstaclesAt(stage, ground), [x, z])
  if (!passage) return null
  const {
    along: [ax, az],
    across: [cx, cz],
    ahead,
    back,
    right,
    left,
    width,
  } = passage
  // As long as is usual, shorter in a corridor that is, and never into the wall at a dead end
  const long = Math.min(USUAL.zone, ahead + back)
  // In a corridor along an axis its ends lie on the grid
  const place = x * ax + z * az
  const straight = Math.abs(ax * az) < 1e-9 && settings.enabled
  const begin = straight ? snapTo(place - long / 2, settings.grid) - place : -long / 2
  const k = Math.max(-back, Math.min(begin, ahead - long)) + long / 2
  const aside = (right - left) / 2
  const height = usualHeight('zone')
  const yaw = tidy(turnOf(cx, cz), 4)
  const quarters = Math.round(yaw / 90)
  return {
    center: [x + ax * k + cx * aside, ground + height / 2, z + az * k + cz * aside].map(v =>
      tidy(v, 4),
    ) as Vec3,
    size: (quarters % 2 === 0 ? [width, height, long] : [long, height, width]).map(v => tidy(v, 4)) as Vec3,
    matrix: yawMatrix(tidy(yaw - 90 * quarters, 4)),
  }
}

/** What a click alone puts down at a place: a square of the usual size around it, a zone from wall to wall. */
export function usualSolid(
  stage: Stage,
  kind: FootprintKind,
  sheet: Sheet,
  place: Vec3,
  { lines }: Surroundings,
  settings: SnapSettings,
): OrientedBox {
  const zone = kind === 'zone' && sheet.floor ? corridorZone(stage, place, sheet.at, settings) : null
  if (zone) return zone
  const { at } = snapOnSheet(sheet, place, lines, settings, reachAt(stage, place))
  const [a, b]: [Vec3, Vec3] = [[...at], [...at]]
  for (const axis of sheet.floor ? [sheet.u, sheet.v] : [sheet.u]) {
    a[axis] -= USUAL[kind] / 2
    b[axis] += USUAL[kind] / 2
  }
  return solidOver(stage, kind, sheet, a, b)
}

/** Lengths are written beside a footprint whose sides are at least this long on the screen, CSS pixels. */
const WRITTEN = 56

/** The lengths of a footprint or a front, on the sides toward the viewer; none if it is too small for them. */
export function lengthsOf(
  stage: Stage,
  { u, v }: Pick<Sheet, 'u' | 'v'>,
  { center, size, matrix }: OrientedBox,
): Measure[] {
  const pixel = stage.pixelSize(center)
  const off = STAND_OFF * pixel
  if (Math.min(size[u], size[v]) / pixel < WRITTEN) return []
  const [across, up] = [column(matrix, u), column(matrix, v)]
  const picture = cameraAxes(stage)
  /** 1 or -1: the end of a side that is nearer to the viewer; in a flat view its lower or its right one. */
  function near(way: Vec3): number {
    const ways = [dot(way, picture.back), dot(way, picture.right), -dot(way, picture.up)]
    return Math.sign(ways.find(k => Math.abs(k) > 1e-6) ?? 1)
  }
  const [low, side] = [near(up), near(across)]
  const at = (i: number, j: number) => along(along(center, across, (i * size[u]) / 2), up, (j * size[v]) / 2)
  return [
    { from: at(-1, low), to: at(1, low), offset: scale(up, low * off), text: lengthWords(stage, size[u]) },
    {
      from: at(side, -1),
      to: at(side, 1),
      offset: scale(across, side * off),
      text: lengthWords(stage, size[v]),
    },
  ]
}
