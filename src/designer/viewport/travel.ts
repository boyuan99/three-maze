// Moving the camera on its own: to where something fills the view, to another view or another side of the
// same place, and a little way after a turn of the wheel. It takes 260 ms with the interface's curve, a turn
// 320 ms with one that the eye can follow, and no time where it should not move by itself (`still`). A
// gesture of the person ends it where it is; a change to a flat view is brought to its end first, since
// half-way there it is none yet. Another turn goes on from where the camera is.
//
// To a flat view the way leads through the perspective, whose lens gets narrower while the camera goes back
// as far as that takes: at the end it sees what the flat view shows, and from there on the way out again.
import type { Vec3 } from '../../experiment/types.ts'
import type { View } from '../app/workbench.ts'
import type { Look, Pose, Rig } from './camera.ts'
import type { Middle } from './framing.ts'
import { along, subtract } from './tools/vectors.ts'

const TRAVEL_MS = 260
const TURN_MS = 320
/** After this time a turn of the wheel has done about two thirds of its way, ms. */
const GLIDE_MS = 34

/** The curve cubic-bezier(x1, y1, x2, y2) of CSS as a function from 0..1 to 0..1. */
export function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s ** 2 * (1 - s) + s ** 3
  return (t) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    let low = 0, high = 1
    for (let i = 0; i < 24; i++) {
      const s = (low + high) / 2
      if (at(x1, x2, s) < t) low = s
      else high = s
    }
    return at(y1, y2, (low + high) / 2)
  }
}

/** --ease of the design tokens. */
const ease = bezier(0.16, 1, 0.3, 1)
/** That one does a third of its way in the first picture: of a maze that turns one would see only the end. */
const easeTurn = bezier(0.22, 0.61, 0.36, 1)

/** The lens at a flat view: the nearest and the farthest things differ by a fiftieth of what they did. */
const NARROW = 0.02

/** Between two poses: the point in the middle goes straight, scale and lens by equal factors, angles the short way. */
export function between(from: Pose, to: Pose, k: number): Pose {
  const byFactors = (a: number, b: number) => a === b ? a : a * (b / a) ** k
  return {
    yaw: from.yaw + Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw)) * k,
    pitch: from.pitch + (to.pitch - from.pitch) * k,
    point: along(from.point, subtract(to.point, from.point), k),
    scale: byFactors(from.scale, to.scale),
    lens: byFactors(from.lens, to.lens),
  }
}

/** A view, and what one sees in it. */
interface Goal { view: View, pose: Look & Middle }

export interface Travel {
  /** Whether the camera is on its way. */
  readonly under: boolean
  /** Whether it turns to another view or another side. */
  readonly turning: boolean
  /** What it turns to; if it does not, what one sees now. */
  readonly goal: Goal
  /**
   * Brings something into the middle of the present view, not in the middle of a turn; `done` is called when it
   * is there, not if a gesture ends it before.
   */
  to(middle: Middle, animate: boolean, done: () => void): void
  /** Goes to another view, or in perspective to another side. */
  turnTo(view: View, pose: Look & Middle, animate: boolean, done: () => void): void
  /** Zooms toward a point: at once for the fine steps of a trackpad, gliding for a notch of a wheel. */
  zoom(anchor: Readonly<Vec3>, factor: number, smooth: boolean): void
  /** Moves the camera on to where it should be now. */
  step(now: number): void
  /** A gesture begins: a way is left where it is, a change to a flat view is finished. */
  stop(): void
  /** What was begun is done at once. */
  finish(): void
  /** The camera is put somewhere else at once: where it was going counts no more. */
  drop(): void
}

interface Way {
  /** The time of its first picture. */
  began: number | null
  from: Pose
  to: Pose
  /** Of a turn only. */
  goal: Goal | null
  done: () => void
}

/** `still` says whether the camera is to be at its goal at once. */
export function createTravel(rig: Rig, still: () => boolean): Travel {
  let way: Way | null = null
  let glide: { anchor: Vec3, left: number, last: number | null } | null = null

  function go(to: Pose, goal: Goal | null, animate: boolean, done: () => void): void {
    travel.drop()
    const isAtOnce = !animate || still()
    // A turn goes through the perspective, also from a flat view
    if (goal && rig.flat && !isAtOnce) rig.place({ lens: NARROW })
    way = { began: null, from: rig.pose, to, goal, done }
    if (isAtOnce) arrive(way)
  }
  function arrive({ to, goal, done }: Way): void {
    way = null
    if (goal) rig.setView(goal.view, to)
    else rig.place(to)
    done()
  }

  const travel: Travel = {
    get under() { return way !== null || glide !== null },
    get turning() { return Boolean(way?.goal) },
    get goal() { return way?.goal ?? rig },
    to(middle, animate, done) {
      travel.stop()
      go({ ...rig.pose, ...middle }, null, animate, done)
    },
    turnTo(view, pose, animate, done) {
      // Also if something else is wanted before it is there
      rig.remember(view, pose)
      const isFlat = view !== 'perspective', to = isFlat ? { ...pose, lens: NARROW } : rig.above({ ...pose, lens: 1 })
      go(to, { view, pose }, animate, done)
    },
    zoom(anchor, factor, smooth) {
      // Whoever has pressed for a side and turns the wheel at once means both
      if (way?.goal) arrive(way)
      way = null
      if (!smooth || still()) {
        glide = null
        rig.zoom(anchor, factor)
      } else {
        glide = { anchor: [...anchor], left: (glide?.left ?? 0) + Math.log(factor), last: glide?.last ?? null }
      }
    },
    step(now) {
      if (glide) {
        const part = glide.last === null ? 0.35 : 1 - Math.exp(-(now - glide.last) / GLIDE_MS)
        const all = Math.abs(glide.left) < 0.004, share = all ? glide.left : glide.left * part
        rig.zoom(glide.anchor, Math.exp(share))
        glide.left -= share
        glide.last = now
        if (all) glide = null
      }
      if (!way) return
      // The time of the first frame counts as the start: what came before it was not seen
      way.began ??= now
      const { began, from, to, goal } = way, t = (now - began) / (goal ? TURN_MS : TRAVEL_MS)
      if (t < 1) rig.place(between(from, to, (goal ? easeTurn : ease)(t)))
      else arrive(way)
    },
    stop() {
      if (way?.goal && way.goal.view !== 'perspective') return travel.finish()
      const isUnderWay = way !== null
      travel.drop()
      if (!isUnderWay) return
      rig.framed = false
      if (rig.flat) return
      // It stays where it has come to, and all is as large, but it has the lens it has at rest
      rig.remember('perspective', rig.pose)
      rig.setView('perspective', rig.above({ ...rig.pose, lens: 1 }))
    },
    finish() {
      const was = way
      if (glide) rig.zoom(glide.anchor, Math.exp(glide.left))
      travel.drop()
      if (was) arrive(was)
    },
    drop() {
      glide = null
      way = null
    },
  }
  return travel
}
