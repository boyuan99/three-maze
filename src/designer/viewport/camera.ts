// The camera of the 3D view: one perspective and five flat views (from above and from the four sides), and
// how the mouse moves them. The camera is kept as the point in the middle of the plate, how large things
// are there, and two angles, so it can never tilt sideways, turn upside down or jump at the vertical; every
// gesture is worked out from where it began, so nothing drifts however long it lasts.
//
// - Orbiting keeps the point it began over in its place on the screen: that point has the same place in
//   the camera's own axes before and after the turn.
// - Zooming moves the camera along the line to the point under the pointer.
// - The camera never goes under the ground nor looks up from below.
// - From above north (-Z) is up, unless the plan has been turned by a quarter or two: a long track then lies
//   across a wide screen.
//
// The perspective is narrow, close to a parallel projection: a drawing, not a photograph. No DOM: runs
// in Node (test/frontend/designer/viewport/camera.test.ts).
import * as THREE from 'three'
import type { Vec3 } from '../../experiment/types.ts'
import type { View } from '../app/workbench.ts'
import type { Bounds } from '../core/geometry.ts'
import type { SavedView } from '../core/sidecar.ts'
import type { Axis } from './bodies.ts'
import { axesFrom, fitFlat, fitPerspective } from './framing.ts'
import type { Axes, Margins, Middle } from './framing.ts'
import { along, distance, dot, subtract } from './tools/vectors.ts'

export type FlatView = Exclude<View, 'perspective'>

const DEG = Math.PI / 180
const QUARTER = Math.PI / 2

/** Vertical field of view, rad. */
export const FOV = 19 * DEG
/** Turn per CSS pixel of a drag, rad. */
const TURN = 0.32 * DEG

/** Which way a camera looks, rad: about +Y (0 is from the front, along -Z) and down from the horizon. */
export interface Look {
  yaw: number
  pitch: number
}

/** The first look at a world, from the front right and above, and how the flat views look at first. */
export const FIRST: Readonly<Record<View, Look>> = {
  perspective: { yaw: 33 * DEG, pitch: 37 * DEG }, top: { yaw: 0, pitch: QUARTER },
  front: { yaw: 0, pitch: 0 }, back: { yaw: Math.PI, pitch: 0 },
  left: { yaw: -QUARTER, pitch: 0 }, right: { yaw: QUARTER, pitch: 0 },
}
/** The axis that a flat view looks along. */
const AXIS: Readonly<Record<FlatView, Axis>> = { top: 1, front: 2, back: 2, left: 0, right: 0 }

/** How a camera stands: which way it looks, and what one sees in the middle of the plate. */
export interface Pose extends Look, Middle {
  /**
   * How much it takes in, as a share of what the perspective does at rest, which is 1; 0 is a flat view. From
   * far away through a narrow lens one sees nearly as in that: so the way between the two has no jump
   * (./travel.ts).
   */
  lens: number
}

/** From where one sees the scene. */
export interface Eye {
  position: Readonly<Vec3>
  forward: Readonly<Vec3>
  flat: boolean
}

/** What follows from how a camera stands on a plate. */
export interface Standing {
  readonly axes: Axes
  /** Where the camera is; in a flat view far enough back to have everything before it. */
  readonly position: Readonly<Vec3>
  /** Where a point is on the plate, CSS pixels, and how far ahead; null behind the camera. */
  project(p: Readonly<Vec3>): { x: number, y: number, depth: number } | null
}

export interface Rig extends Standing {
  readonly camera: THREE.PerspectiveCamera | THREE.OrthographicCamera
  /** What one sees; on the way to a flat view and from one it is a perspective. */
  readonly view: View
  readonly pose: Readonly<Pose>
  readonly flat: { axis: Axis } | null
  readonly eye: Eye
  /** The size of the plate, CSS pixels. */
  readonly width: number
  readonly height: number
  /** cm that a CSS pixel covers in perspective, for every cm ahead. */
  readonly spread: number
  /** Whether everything in the scene has been framed and nobody has moved the camera since. */
  framed: boolean
  resize(width: number, height: number): void
  /** What there is to see (for the depth range and how far one can zoom out) and the height of the ground. */
  setScene(bounds: Bounds, ground: number): void
  /** Fixed depths for the perspective in place of those that suit the scene; null: these. */
  setDepths(depths: { near: number, far: number } | null): void
  /** How a view looks when one comes to it: the perspective and the plan as they did last. */
  lookOf(view: View): Look
  /** How it will look then: a perspective any way, the plan with another side up. */
  remember(view: View, look: Look): void
  /** Comes to a view. */
  setView(view: View, middle: Middle): void
  /** Puts the camera somewhere on its way. */
  place(pose: Partial<Pose>): void
  /** The camera as it would stand elsewhere. */
  standing(pose: Pose): Standing
  /** A place in the camera's picture, CSS pixels from the upper left corner of the plate, as a ray. */
  ray(x: number, y: number): THREE.Ray
  /** cm that a CSS pixel covers at a point. */
  pixelSize(p: Readonly<Vec3>): number
  /**
   * Starts turning about a point, by so much per CSS pixel (rad); the function takes the way of the pointer
   * since. A flat view becomes a perspective, in which what is as far back as the point is as large as it was.
   */
  orbit(pivot: Readonly<Vec3>, rate?: number): (dx: number, dy: number) => void
  /** Starts moving across the view, a point with the pointer; the function takes the way of the pointer since. */
  pan(anchor: Readonly<Vec3>): (dx: number, dy: number) => void
  /** Brings what is at a point nearer (factor below 1) or farther. */
  zoom(anchor: Readonly<Vec3>, factor: number): void
  /**
   * What has to be in the middle of a view for these points to fill the free part, or to be in the middle of it
   * at `most` CSS pixels per cm.
   */
  fit(view: View, look: Look, points: readonly Readonly<Vec3>[], margins?: Margins, most?: number): Middle | null
  /** A pose, lifted if it is under the ground: one can look level at a floor, but not from below it. */
  above(pose: Pose): Pose
  /**
   * The place in the middle of the picture that another view should show too, given the surface one sees
   * there. A framed thing is nearer than the floor behind it, so the depth the camera was brought to
   * counts, but no point in the air before the scene and none beyond the surface. A flat view that was moved
   * since does not know how far back that is: from now on it is as far as the surface.
   */
  lookedAt(surface: Readonly<Vec3>): Vec3
  save(): SavedView
  restore(view: SavedView): void
}

/**
 * Two points say from where one looks at what, but straight down not which way is up in the picture. If that is
 * not north, the first is saved off the vertical by a hair: this share of the way between them.
 */
const HAIR = 0.002
/** The nearest quarter turn: 0 to 3 of them. */
const quarterOf = (yaw: number) => ((Math.round(yaw / QUARTER) % 4) + 4) % 4

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

export function createRig(): Rig {
  const perspective = new THREE.PerspectiveCamera(FOV / DEG, 1, 1, 2000)
  const parallel = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2000)
  let width = 1, height = 1
  let pose: Pose = { ...FIRST.perspective, point: [0, 0, 0], scale: 1, lens: 1 }
  /** Which flat view it is while the lens is 0. */
  let flat: FlatView = 'top'
  const looks = { ...FIRST }
  /** A flat view was moved since it was brought here: what is in the middle now may lie nearer or farther back. */
  let adrift = false
  let bounds: Bounds = { min: [-50, 0, -50], max: [50, 10, 50] }
  let ground = 0
  let depthsGiven: { near: number, far: number } | null = null
  const euler = new THREE.Euler(0, 0, 0, 'YXZ')

  /** Half of the height that a lens takes in, for every cm ahead. */
  const openingOf = (lens: number) => Math.tan(FOV / 2) * lens
  /** From the perspective camera to the point in the middle; and the scale there at a distance, at rest. */
  const distanceOf = ({ scale, lens }: Pose) => height / (2 * openingOf(lens) * scale)
  const scaleAt = (away: number) => height / (2 * openingOf(1) * away)
  const size = () => Math.max(1, distance(bounds.min, bounds.max))
  /** How deep below a direction the ground may come up to a camera: a little above it always. */
  const lowest = () => ground + Math.min(0.5, 0.02 * size())

  function standing(at: Pose): Standing {
    const { lens, scale } = at, axes = axesFrom(at.yaw, at.pitch), { right, up, forward } = axes
    const position = along(at.point, forward, lens ? -distanceOf(at) : -size() - 100)
    return {
      axes, position,
      project(p) {
        const v = subtract(p, position), depth = dot(v, forward)
        if (lens && depth <= 1e-6) return null
        const k = lens ? height / (2 * openingOf(lens) * depth) : scale
        return { x: width / 2 + dot(v, right) * k, y: height / 2 - dot(v, up) * k, depth }
      },
    }
  }
  let now = standing(pose)

  /** Depths of the scene's corners along the view, from the camera. */
  function depths(): [number, number] {
    const all = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
      const corner = [i & 1, i & 2, i & 4].map((far, axis) => (far ? bounds.max : bounds.min)[axis]!) as Vec3
      return dot(subtract(corner, now.position), now.axes.forward)
    })
    return [Math.min(...all), Math.max(...all)]
  }

  /** Puts three's camera where the pose says. */
  function apply(): void {
    now = standing(pose)
    const [near, far] = depths(), { position } = now, { pitch, scale, lens } = pose
    const away = distance(position, pose.point)
    if (lens) {
      // The ground runs on beyond the scene, up to the lower edge of the picture; inside the scene the nearest
      // things are a small part of the way ahead
      const tilt = Math.sin(pitch) + openingOf(lens) * Math.cos(pitch)
      const foot = (position[1] - Math.min(0, ground)) / tilt
      perspective.near = depthsGiven?.near ?? Math.max(Math.min(0.6 * near, 0.9 * foot), 0.01 * away, 1e-3)
      perspective.far = depthsGiven?.far ?? Math.max(far, away, perspective.near) + 6 * size() + 40
      perspective.fov = (2 * Math.atan(openingOf(lens))) / DEG
      perspective.aspect = width / height
    } else {
      const [x, y] = [width / 2 / scale, height / 2 / scale]
      Object.assign(parallel, { left: -x, right: x, top: y, bottom: -y })
      parallel.near = Math.min(near - 10, 1)
      parallel.far = Math.max(far + 10, 2 * away)
    }
    const { camera } = rig
    camera.position.set(...position as Vec3)
    camera.quaternion.setFromEuler(euler.set(-pitch, pose.yaw, 0))
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
  }

  function above(wanted: Pose): Pose {
    const up = wanted.lens ? lowest() - standing(wanted).position[1] : 0
    return up > 0 ? { ...wanted, point: along(wanted.point, [0, 1, 0], up) } : wanted
  }

  /** The pose turned about a point that keeps its place in the picture, held above the ground. */
  function turned(start: Pose, pivot: Readonly<Vec3>, yaw: number, pitch: number): Pose {
    const from = axesFrom(start.yaw, start.pitch), arm = subtract(start.point, pivot)
    const [r, u, d] = [dot(arm, from.right), dot(arm, from.up), dot(arm, from.forward)]
    const at = (pitch: number): Pose => {
      const { right, up, forward } = axesFrom(yaw, pitch)
      return { ...start, yaw, pitch, point: along(along(along(pivot, right, r), up, u), forward, d) }
    }
    const isUnder = (pitch: number) => standing(at(pitch)).position[1] < lowest()
    let low = pitch, high = QUARTER
    if (!isUnder(low) || isUnder(high)) return above(at(pitch))
    // The lowest it can look: between the wanted pitch and the one straight down
    for (let i = 0; i < 30; i++) {
      const middle = (low + high) / 2
      if (isUnder(middle)) low = middle
      else high = middle
    }
    return at(high)
  }

  /**
   * A gesture of the hand that begins now; `at` says where the camera is for a way of the pointer. It is over as
   * soon as something else moves the camera: a key can do that while the button is down.
   */
  function gesture(at: (dx: number, dy: number) => Pose): (dx: number, dy: number) => void {
    let last = pose
    return (dx, dy) => {
      if (pose !== last) return
      rig.framed = false
      rig.place(at(dx, dy))
      rig.remember(rig.view, pose)
      adrift = true
      last = pose
    }
  }

  // A scene is never smaller than about a sixth of the plate, and one can go as near as to see a hair
  const farthest = () => 16 * size() + 20
  const nearest = () => Math.min(0.5, 0.05 * size())

  const rig: Rig = {
    get camera() { return pose.lens ? perspective : parallel },
    get view() { return pose.lens ? 'perspective' : flat },
    get pose() { return pose },
    get flat() { return pose.lens ? null : { axis: AXIS[flat] } },
    get axes() { return now.axes },
    get position() { return now.position },
    get eye() { return { position: now.position, forward: now.axes.forward, flat: !pose.lens } },
    get width() { return width },
    get height() { return height },
    get spread() { return (2 * openingOf(pose.lens)) / height },
    framed: false,

    resize(w, h) {
      if (w === width && h === height) return
      // What is in the middle stays there at the same size; before the plate had one, only the distance counted
      if (height === 1 && pose.lens) pose = { ...pose, scale: pose.scale * h }
      width = Math.max(1, w)
      height = Math.max(1, h)
      apply()
    },
    setScene(next, floor) {
      bounds = next
      ground = floor
      apply()
    },
    setDepths(depths) {
      if (depths?.near === depthsGiven?.near && depths?.far === depthsGiven?.far) return
      depthsGiven = depths
      apply()
    },
    lookOf: view => looks[view],
    remember(view, { yaw, pitch }) {
      looks[view] = { yaw: view === 'top' ? quarterOf(yaw) * QUARTER : yaw, pitch }
    },
    setView(view, { point, scale }) {
      if (view !== 'perspective') flat = view
      rig.place({ point, scale, ...looks[view], lens: view === 'perspective' ? 1 : 0 })
    },
    place(next) {
      pose = { ...pose, ...next }
      adrift = false
      apply()
    },

    standing,
    project: p => now.project(p),
    ray(x, y) {
      const { right, up, forward } = now.axes, k = pose.lens ? rig.spread : 1 / pose.scale
      const [a, b] = [(x - width / 2) * k, (height / 2 - y) * k], { position } = now
      const [from, way] = pose.lens
        ? [position, along(along(forward, right, a), up, b)] : [along(along(position, right, a), up, b), forward]
      return new THREE.Ray(new THREE.Vector3(...from), new THREE.Vector3(...way).normalize())
    },
    pixelSize(p) {
      if (!pose.lens) return 1 / pose.scale
      return Math.max(dot(subtract(p, now.position), now.axes.forward), perspective.near) * rig.spread
    },

    orbit(pivot, rate = TURN) {
      if (!pose.lens) {
        const { forward } = now.axes, { point, scale } = pose
        const depth = dot(subtract(pivot, point), forward)
        rig.remember('perspective', pose)
        rig.setView('perspective', { point: along(point, forward, depth), scale })
      }
      const start = pose, about: Vec3 = [...pivot]
      return gesture((dx, dy) =>
        turned(start, about, start.yaw - dx * rate, clamp(start.pitch + dy * rate, 0, QUARTER)))
    },
    pan(anchor) {
      const start = pose, { right, up, forward } = now.axes
      const depth = Math.max(1e-3, dot(subtract(anchor, now.position), forward))
      const perPixel = start.lens ? rig.spread * depth : 1 / start.scale
      return gesture((dx, dy) =>
        above({ ...start, point: along(along(start.point, right, -dx * perPixel), up, dy * perPixel) }))
    },
    zoom(anchor, factor) {
      rig.framed = false
      const { right, up, forward } = now.axes, { point, scale } = pose
      if (!pose.lens) {
        const next = clamp(scale / factor, 150 / (size() + 1), 4000), share = 1 - scale / next
        // The point under the pointer stays: the middle moves toward it by the same share, but not back
        const way = subtract(anchor, point), r = dot(way, right) * share, u = dot(way, up) * share
        rig.place({ scale: next, point: along(along(point, right, r), up, u) })
        adrift = true
        return
      }
      const arm = subtract(now.position, anchor), length = distance(now.position, anchor)
      if (length < 1e-9) return
      let k = clamp(factor, Math.min(1, nearest() / length), Math.max(1, farthest() / length))
      if (anchor[1] + arm[1] * k < lowest() && arm[1] !== 0) {
        k = Math.min(1, Math.max(k, (lowest() - anchor[1]) / arm[1]))
      }
      const away = Math.max(1e-2, distanceOf(pose) * k)
      rig.place({ scale: scaleAt(away), point: along(along(anchor, arm, k), forward, away) })
    },

    fit(view, look, points, margins, most) {
      const axes = axesFrom(look.yaw, look.pitch)
      if (view !== 'perspective') return fitFlat(points, axes, width, height, margins, most)
      const fitted = fitPerspective(points, axes, FOV, width, height, margins, most)
      if (!fitted) return null
      return { point: along(fitted.position, axes.forward, fitted.distance), scale: scaleAt(fitted.distance) }
    },
    above,
    lookedAt(surface) {
      const { position, axes: { forward } } = now, end = dot(subtract(surface, position), forward)
      if (!pose.lens) {
        if (adrift) rig.place({ point: along(position, forward, end) })
        return [...pose.point]
      }
      // Where the line enters the box of the scene; a line that misses it has only its surface
      let enters = 0, leaves = Infinity
      for (const i of [0, 1, 2] as const) {
        const a = (bounds.min[i] - position[i]) / forward[i], b = (bounds.max[i] - position[i]) / forward[i]
        if (Math.abs(forward[i]) > 1e-9) {
          [enters, leaves] = [Math.max(enters, Math.min(a, b)), Math.min(leaves, Math.max(a, b))]
        }
      }
      const depth = enters < leaves ? clamp(distanceOf(pose), Math.min(enters, end), end) : end
      return along(position, forward, depth)
    },

    save() {
      const { view } = rig, { point, scale, yaw, pitch } = pose, plan = quarterOf(looks.top.yaw)
      const isTurned = view === 'top' ? plan > 0 : pitch > QUARTER - HAIR && Math.abs(Math.sin(yaw / 2)) > 1e-6
      const off = isTurned ? HAIR * distance(now.position, point) : 0
      return {
        kind: view, position: along(now.position, now.axes.up, -off), target: [...point] as Vec3,
        zoom: pose.lens ? 1 : scale, ...plan ? { turn: (plan * 90) as SavedView['turn'] } : {},
      }
    },
    restore({ kind, position, target, zoom, turn = 0 }) {
      rig.remember('top', { yaw: turn * DEG, pitch: QUARTER })
      rig.framed = false
      if (kind !== 'perspective') {
        rig.setView(kind, { point: [...target], scale: clamp(zoom, 1e-3, 4000) })
        adrift = true
        return
      }
      const way = subtract(target, position), away = distance(target, position)
      if (away <= 1e-6) return rig.setView(kind, pose)
      const level = Math.hypot(way[0], way[2]), pitch = clamp(Math.atan2(-way[1], level), 0, QUARTER)
      const yaw = level > 1e-6 * away ? Math.atan2(-way[0], -way[2]) : 0, isDown = pitch > QUARTER - 1.5 * HAIR
      rig.remember(kind, { yaw, pitch: isDown ? QUARTER : pitch })
      rig.setView(kind, { point: [...target], scale: scaleAt(away) })
    },
  }
  apply()
  return rig
}
