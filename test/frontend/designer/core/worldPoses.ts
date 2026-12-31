// The world poses of a file's shapes as three.js computes them, independently of the designer's own
// arithmetic (src/designer/core/geometry.ts): what a command must move, turn, mirror or leave alone.
import * as THREE from 'three'
import type { ExperimentFile, SceneNode } from '../../../../src/experiment/types.ts'
import { scopeOf } from '../../../../src/designer/core/tree.ts'

const RAD = Math.PI / 180

function objectOf(node: SceneNode): THREE.Object3D {
  const object = new THREE.Object3D()
  object.name = node.id
  if (node.type === 'wall') {
    const [x0, z0] = node.from
    const [x1, z1] = node.to
    object.position.set((x0 + x1) / 2, (node.base ?? 0) + node.height / 2, (z0 + z1) / 2)
    object.rotation.set(0, Math.atan2(-(z1 - z0), x1 - x0), 0)
  } else {
    object.position.set(...(node.position ?? [0, 0, 0]))
    if (node.rotation) object.rotation.set(node.rotation[0] * RAD, node.rotation[1] * RAD, node.rotation[2] * RAD, 'XYZ')
    else object.rotation.set(0, (node.yaw ?? 0) * RAD, 0)
    if (node.type === 'group') for (const child of node.children) object.add(objectOf(child))
  }
  return object
}

/** World matrices of all nodes by id (file units are taken as they are). */
export function worldPoses(file: ExperimentFile): Map<string, THREE.Matrix4> {
  const root = new THREE.Object3D()
  for (const node of scopeOf(file).world.objects) root.add(objectOf(node))
  root.updateMatrixWorld(true)
  const poses = new Map<string, THREE.Matrix4>()
  root.traverse(o => { if (o.name) poses.set(o.name, o.matrixWorld.clone()) })
  return poses
}

/** The largest difference between two matrices' elements. */
export const difference = (a: THREE.Matrix4, b: THREE.Matrix4): number => Math.max(...a.elements.map((v, i) => Math.abs(v - b.elements[i]!)))
