// Where the camera stands for the photograph of a model (./model.ts): as near as the whole model allows,
// from the front right and above unless the design says otherwise, and with the model in the middle.
import * as THREE from 'three'
import type { CompiledExperiment, Vec2, Vec3 } from '../../../src/compiler/ir.ts'
import { axesFrom, fitPerspective } from '../../../src/designer/viewport/framing.ts'
import type { PictureOptions } from '../types.ts'
import { modelOf } from './model.ts'
import type { Model } from './model.ts'

export interface Aim {
  camera: THREE.PerspectiveCamera
  /** What it sees: the model cut for this place. */
  model: Model
  /** By how much the picture is shifted, px to the right and down, so that the model is in its middle. */
  shift: Vec2
}

/** Vertical field of view, degrees: a long lens. */
const FIELD_OF_VIEW = 22
/** How far from the front the camera stands by itself, and the farthest it goes where that gives more room. */
const FRONT_RIGHT = 32, FARTHEST = 60
const FROM_ABOVE = 40
/** Air round the model, px. */
const MARGINS = { left: 34, right: 34, top: 30, bottom: 38 }

const radians = (degrees: number) => (degrees * Math.PI) / 180
const degrees = (radians: number) => (radians * 180) / Math.PI

type Size = [width: number, height: number]

/** The camera for a picture of this size, px. */
export function aim(ir: CompiledExperiment, options: PictureOptions, size: Size): Aim {
  const { from, to = [0, 0, 0] } = options
  if (from) {
    const [dx, dy, dz] = [from[0] - to[0], from[1] - to[1], from[2] - to[2]]
    return stand(ir, options, size, degrees(Math.atan2(dx, dz)), degrees(Math.atan2(dy, Math.hypot(dx, dz))))
  }
  // A long maze is seen from farther round, so that it lies across the picture
  let best = stand(ir, options, size, FRONT_RIGHT, FROM_ABOVE)
  for (let azimuth = FRONT_RIGHT + 4; azimuth <= FARTHEST; azimuth += 4) {
    const next = stand(ir, options, size, azimuth, FROM_ABOVE)
    if (next.distance * (1 + 0.004 * (azimuth - FRONT_RIGHT)) < best.distance) best = next
  }
  return best
}

/** The camera in a direction from the model: `azimuth` from the front to the right, `pitch` above, degrees. */
function stand(
  ir: CompiledExperiment, options: PictureOptions, [width, height]: Size, azimuth: number, pitch: number,
): Aim & { distance: number } {
  const { fov = FIELD_OF_VIEW } = options
  const axes = axesFrom(radians(azimuth), radians(pitch)), [fx, fy, fz] = axes.forward
  // Which walls are cut depends on where the camera stands, and where it stands on what is left: twice will do
  let position: Vec3 = [-1e3 * fx, -1e3 * fy, -1e3 * fz], distance = 0, model = modelOf(ir, options, position)
  for (let round = 0; round < 2; round++) {
    ({ position, distance } = fitPerspective(pointsOf(model), axes, radians(fov), width, height, MARGINS)!)
    model = modelOf(ir, options, position)
  }
  const points = pointsOf(model).map(point => new THREE.Vector3(...point))
  const eye = new THREE.Vector3(...position), forward = new THREE.Vector3(...axes.forward)
  const depths = points.map(point => point.clone().sub(eye).dot(forward))
  const [near, far] = [0.5 * Math.min(...depths), 4 * Math.max(...depths)]
  const camera = new THREE.PerspectiveCamera(fov, width / height, near, far)
  camera.position.copy(eye)
  camera.lookAt(eye.clone().add(forward))
  camera.updateMatrixWorld(true)
  camera.updateProjectionMatrix()

  // Near and far parts of a model are drawn at different scales, so its middle need not be the picture's
  const seen = new THREE.Box3().setFromPoints(points.map(point => point.project(camera)))
    .getCenter(new THREE.Vector3())
  const { left, right, top, bottom } = MARGINS
  return {
    camera, model, distance,
    shift: [(seen.x * width - left + right) / 2, (-seen.y * height - top + bottom) / 2],
  }
}

/** Points whose hull is the model. */
function pointsOf({ parts, floors, table }: Model): Vec3[] {
  const corner = new THREE.Vector3(), turn = new THREE.Quaternion()
  const points = parts.flatMap(({ primitive: { shape, position, rotation } }) => {
    const [a, b, c] = halfOf(shape)
    turn.fromArray(rotation)
    return Array.from({ length: 8 }, (_, i): Vec3 => {
      corner.set(i & 1 ? a : -a, i & 2 ? b : -b, i & 4 ? c : -c).applyQuaternion(turn)
      return [corner.x + position[0], corner.y + position[1], corner.z + position[2]]
    })
  })
  const edges = floors.flatMap(({ parts: rings, top }) =>
    rings.flat().flatMap(([x, z]): Vec3[] => [[x, top, z], [x, table, z]]))
  return [...points, ...edges]
}

/** Half the sides of a block that stands for a shape; for a round one a little smaller than round it. */
function halfOf(shape: Model['parts'][number]['primitive']['shape']): Vec3 {
  switch (shape.kind) {
    case 'box': return [shape.size[0] / 2, shape.size[1] / 2, shape.size[2] / 2]
    case 'plane': return [shape.size[0] / 2, shape.size[1] / 2, 0]
    case 'cylinder': return [0.93 * shape.radius, shape.height / 2, 0.93 * shape.radius]
    case 'sphere': return [0.8 * shape.radius, 0.8 * shape.radius, 0.8 * shape.radius]
  }
}
