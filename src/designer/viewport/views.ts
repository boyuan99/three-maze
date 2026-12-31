// Where the camera goes by itself: to where some things or all of them fill the plate, to another view or
// another side of the place one looks at, and to the first look at a world. What a pose is stands in
// ./camera.ts, how the camera travels in ./travel.ts, how things are made to fill the plate in ./framing.ts.
//
// The view cube (./cube.ts) and the legend stand over the right corners of the plate: what fills the plate stays clear
// of them.
import type { Id, Vec2, Vec3 } from '../../experiment/types.ts'
import { hullOf } from '../analysis/outline.ts'
import type { View } from '../app/workbench.ts'
import { boundsCenter, mergeBounds } from '../core/geometry.ts'
import type { Bounds } from '../core/geometry.ts'
import type { Ref } from '../core/refs.ts'
import { outlinePoints } from './bodies.ts'
import type { Body } from './bodies.ts'
import { FIRST } from './camera.ts'
import type { Look, Pose, Rig, Standing } from './camera.ts'
import { atLeast, freePart, MARGINS } from './framing.ts'
import type { Margins, Middle } from './framing.ts'
import { awayFrom, meetsRectangle } from './picking.ts'
import type { Rect } from './placement.ts'
import type { Marked, SceneState } from './scene.ts'
import type { Travel } from './travel.ts'

export interface Views {
  /**
   * Goes to where these things fill the plate. None given: everything that is not hidden, but for the
   * open ground a small maze stands on.
   */
  frame(refs: readonly Ref[] | undefined, animate: boolean): void
  /**
   * Looks at the same place from another side, and it stays as large as it was; but if everything was in the
   * view, everything is afterwards, and so is what is selected. `surface`: what one sees in the middle of
   * the plate.
   */
  change(view: View, surface: Readonly<Vec3>): void
  /** The same in perspective, from any side. */
  look(look: Look, surface: Readonly<Vec3>): void
  /** The same from above, with the plan turned by so many quarters, clockwise. */
  turnPlan(quarters: number, surface: Readonly<Vec3>): void
  /** The first look at a world: everything, from the front right and above. */
  first(view: View): void
  /** Goes back to that. */
  home(): void
  /**
   * What the maze turns about in the hand: the middle of everything, if all of it is on the plate, else of
   * what is selected, if that is, else the place one looks at.
   */
  pivot(surface: Readonly<Vec3>): Vec3
  /** The middle of what is nearest to the middle of the plate; null if there is nothing to be seen. */
  nearest(): Vec3 | null
}

/** Next to nothing is shown with some paper around it: this much of the ground at least, cm. */
const LEAST = 50
/**
 * A floor is the open ground around a maze, and not a part of it, if it is this many times as wide as the
 * maze and wider than any arena, cm. A maze that is lost on it (this share) is no maze.
 */
const GROUND = { times: 2.5, least: 200, share: 0.08 }

/** Half-way from some margins to others. */
const between = (a: Readonly<Margins>, b: Readonly<Margins>): Margins => ({
  left: (a.left + b.left) / 2, right: (a.right + b.right) / 2, top: (a.top + b.top) / 2, bottom: (a.bottom + b.bottom) / 2,
})

/**
 * `arrived` is called when the camera is where it was sent, unless a gesture ended the way before; `covered`
 * says what of the plate is covered, up to its right edge.
 */
export function createViews(
  rig: Rig, travel: Travel, scene: SceneState, arrived: () => void, covered: () => readonly Rect[] = () => [],
): Views {
  /** The lawn a maze stands on: to show all of it would show next to nothing of the maze. */
  function grounds(): ReadonlySet<Id> {
    const shown = scene.bodies.list.filter(body => !scene.isHidden(`object:${body.id}`))
    const [floors, others] = [true, false].map(
      floor => shown.filter(({ id }) => (scene.layout.parts.get(id)?.kind === 'floor') === floor),
    ) as [Body[], Body[]]
    const sideOf = ({ min, max }: Bounds) => [max[0] - min[0], max[2] - min[2]] as const
    const maze = mergeBounds([...others, ...scene.zones].map(body => body.bounds))
    if (!maze) return new Set()
    const long = Math.max(...sideOf(maze))
    return new Set(floors.filter(({ bounds }) => {
      const [a, b] = sideOf(bounds), isWide = Math.min(a, b) > Math.max(GROUND.times * long, GROUND.least)
      return isWide && long > GROUND.share * Math.max(a, b)
    }).map(({ id }) => id))
  }

  /** Points around each of some things, or of everything that is not hidden. */
  function outlinesOf(some: Marked | null = null): Vec3[][] {
    const around = some ? new Set() : grounds()
    const wanted = (ref: Ref, isMarked: boolean | undefined) => some ? isMarked : !scene.isHidden(ref)
    const outlines: Vec3[][] = []
    for (const body of scene.bodies.list) {
      if (around.has(body.id)) continue
      if (wanted(`object:${body.id}`, some?.objects.has(body.id) || some?.wearers.has(body.id))) {
        outlines.push(outlinePoints(body))
      }
    }
    for (const zone of scene.zones) {
      if (wanted(`zone:${zone.id}`, some?.zones.has(zone.id))) outlines.push(outlinePoints(zone))
    }
    for (const { id, spawn: { position: [x, y, z] } } of scene.spawns) {
      // Room for the arrow
      if (wanted(`spawn:${id}`, some?.spawns.has(id))) {
        outlines.push([-6, 6].flatMap((d): Vec3[] => [[x + d, y, z], [x, y, z + d], [x, y + 2, z]]))
      }
    }
    for (const { id, light: { position: [x, y, z] } } of scene.lights) {
      if (some?.lights.has(id)) {
        outlines.push([[x, y, z], [x - 10, scene.ground, z - 10], [x + 10, scene.ground, z + 10]])
      }
    }
    return outlines
  }
  /** Those of everything, and some of the ground if that is next to nothing. */
  function outlinesOfAll(): Vec3[][] {
    const outlines = outlinesOf(), y = scene.ground, { min, max } = atLeast(boundsOf(outlines), LEAST)
    if (max[0] - min[0] <= LEAST && max[2] - min[2] <= LEAST) {
      outlines.push([[min[0], y, min[2]], [min[0], y, max[2]], [max[0], y, min[2]], [max[0], y, max[2]]])
    }
    return outlines
  }

  const boundsOf = (outlines: readonly Vec3[][]) =>
    mergeBounds(outlines.flat().map(p => ({ min: p, max: p })))

  /** Where the points of an outline are on the plate; null if one of them is behind the camera. */
  function placesOf(outline: readonly Vec3[], { project }: Standing): Vec2[] | null {
    const places = outline.map(p => project(p))
    return places.every(p => p !== null) ? places.map((p): Vec2 => [p.x, p.y]) : null
  }
  const liesIn = (outline: readonly Vec3[], { x0, y0, x1, y1 }: Rect, camera: Standing) =>
    placesOf(outline, camera)?.every(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1) ?? false
  const isOnPlate = (outline: readonly Vec3[], camera: Standing) =>
    liesIn(outline, { x0: 0, y0: 0, x1: rig.width, y1: rig.height }, camera)
  function isCovered(outline: readonly Vec3[], camera: Standing): boolean {
    const places = placesOf(outline, camera), hull = places && hullOf(places)
    return !!hull && covered().some(rect => meetsRectangle(hull, rect))
  }
  const isFree = (outline: readonly Vec3[], camera: Standing) =>
    liesIn(outline, freePart(rig.width, rig.height, MARGINS), camera) && !isCovered(outline, camera)
  const poseIn = (view: View, pose: Look & Middle): Pose => ({ ...pose, lens: view === 'perspective' ? 1 : 0 })

  /**
   * What has to be in the middle of a view for these things, or everything, to fill the free part, if need be
   * beside what covers a corner or below or above it, but no larger than `most` CSS pixels per cm.
   */
  function fit(view: View, look: Look, outlines = outlinesOfAll(), most?: number): Middle | null {
    const points = outlines.flat(), { width, height } = rig
    const fitIn = (margins: Readonly<Margins>) => rig.fit(view, look, points, margins, most)
    const isClear = (to: Middle) => {
      const camera = rig.standing(poseIn(view, { ...look, ...to }))
      return !outlines.some(outline => isCovered(outline, camera))
    }
    const usual = fitIn(MARGINS)
    if (!usual || isClear(usual)) return usual
    // A pixel away from it: what touches it is covered, too
    const ways = covered().reduce<Margins[]>((all, { x0, y0, y1 }) => all.flatMap(margins => [
      margins, { ...margins, right: Math.max(margins.right, width - x0 + 1) },
      y1 < height ? { ...margins, top: Math.max(margins.top, y1 + 1) } : { ...margins, bottom: Math.max(margins.bottom, height - y0 + 1) },
    ]), [MARGINS])
    let best = usual, near: Readonly<Margins> = MARGINS, far = near
    for (const margins of ways) {
      const to = fitIn(margins)!
      if ((far === MARGINS || to.scale > best.scale) && isClear(to)) [best, far] = [to, margins]
    }
    // A maze in perspective does not fill its corners: how near to it is clear
    for (let i = 0; i < 5; i++) {
      const margins = between(near, far), to = fitIn(margins)!
      if (isClear(to)) [best, far] = [to, margins]
      else near = margins
    }
    return best
  }

  function turn(view: View, look: Look, surface: Readonly<Vec3>): void {
    // Of a camera that turns already it counts where it is going, not what one happens to see half-way
    const { turning, goal } = travel, point = turning ? goal.pose.point : rig.lookedAt(surface)
    const same = { point, scale: turning ? goal.pose.scale : 1 / rig.pixelSize(point) }
    const standing = (view: View, pose: Look & Middle) => rig.standing(rig.above(poseIn(view, pose)))
    const now = turning ? standing(goal.view, goal.pose) : rig, then = standing(view, { ...look, ...same })
    /** Whether these are to be seen now, but would not be if it all stayed as large in the same place. */
    const wouldGo = (outlines: readonly Vec3[][]) => outlines.length > 0
      && outlines.every(outline => isOnPlate(outline, now)) && !outlines.every(outline => isFree(outline, then))
    const isAll = rig.framed || wouldGo(outlinesOf()), chosen = outlinesOf(scene.selected)
    const to = isAll ? fit(view, look) : wouldGo(chosen) ? fit(view, look, chosen, same.scale) : null
    travel.turnTo(view, { ...look, ...to ?? same }, true, arrived)
    // From now on: if the plate changes its size on the way, everything has to be in it all the same
    rig.framed = isAll
  }

  const views: Views = {
    frame(refs, animate) {
      const everything = !refs?.length, outlines = everything ? outlinesOfAll() : outlinesOf(scene.mean(refs))
      // In the view it is on its way to, not as the camera happens to look half-way there
      const { turning, goal: { view, pose } } = travel, to = fit(view, pose, outlines)
      if (!to) return
      if (turning) travel.turnTo(view, { ...pose, ...to }, animate, arrived)
      else travel.to(to, animate, arrived)
      rig.framed = everything
    },
    change: (view, surface) => turn(view, rig.lookOf(view), surface),
    look: (look, surface) => turn('perspective', look, surface),
    turnPlan(quarters, surface) {
      const { yaw, pitch } = rig.lookOf('top')
      turn('top', { yaw: yaw + (quarters * Math.PI) / 2, pitch }, surface)
    },
    first(view) {
      for (const which of ['perspective', 'top'] as const) rig.remember(which, FIRST[which])
      rig.setView(view, rig.pose)
      views.frame(undefined, false)
    },
    home() {
      const all = fit('perspective', FIRST.perspective)
      if (all) travel.turnTo('perspective', { ...FIRST.perspective, ...all }, true, arrived)
      rig.framed = true
    },
    pivot(surface) {
      const middleOf = (outlines: readonly Vec3[][]) => {
        const bounds = boundsOf(outlines)
        return bounds && outlines.every(outline => isOnPlate(outline, rig)) ? boundsCenter(bounds) : null
      }
      return middleOf(outlinesOf()) ?? middleOf(outlinesOf(scene.selected)) ?? rig.lookedAt(surface)
    },
    nearest() {
      const shown = [
        ...scene.bodies.list.filter(({ id }) => !scene.isHidden(`object:${id}`)),
        ...scene.zones.filter(({ id }) => !scene.isHidden(`zone:${id}`)),
      ]
      const found = shown.flatMap((body) => {
        const places = placesOf(outlinePoints(body), rig), middle = boundsCenter(body.bounds)
        const depth = rig.project(middle)?.depth ?? Infinity
        return places ? [{ middle, depth, away: awayFrom(hullOf(places), rig.width / 2, rig.height / 2) }] : []
      })
      // Of several in one place one sees the first
      return found.sort((a, b) => a.away - b.away || a.depth - b.depth)[0]?.middle ?? null
    },
  }
  return views
}
