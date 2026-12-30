// Translucent boxes and cylinders: zones and the animal's body. One draw call each, from the farthest to
// the nearest. A veil lies over the wall or the floor it touches rather than in it (a zone usually ends
// exactly where the corridor does), which is why it is moved a little toward the camera.
import * as THREE from 'three'
import type { Vec3 } from '../../experiment/types.ts'
import type { Body } from './bodies.ts'
import { createRows } from './rows.ts'
import type { Ink } from './theme.ts'

export interface Veil {
  body: Body
  /** Place in the table of inks. */
  ink: number
}

export interface Veils {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  hang(veils: readonly Veil[]): void
  /** Puts them in order for a camera that looks along `forward`. */
  sort(forward: Readonly<Vec3>): void
  setInks(inks: readonly Ink[]): void
  dispose(): void
}

const VERTEX = /* glsl */`
attribute vec3 aCenter, aHalf; attribute vec4 aTurn; attribute float aInk;
uniform vec4 uInk[INKS];
varying vec4 vInk;
void main () {
  vec3 p = position * aHalf;
  p += 2.0 * cross(aTurn.xyz, cross(aTurn.xyz, p) + aTurn.w * p);
  vInk = uInk[int(aInk + 0.5)];
  gl_Position = projectionMatrix * viewMatrix * vec4(p + aCenter, 1.0);
}`

export function createVeils(kind: 'box' | 'cylinder', inks: number, renderOrder: number): Veils {
  const base = kind === 'box' ? new THREE.BoxGeometry(2, 2, 2) : new THREE.CylinderGeometry(1, 1, 2, 48)
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute('position', base.getAttribute('position'))
  geometry.setIndex(base.getIndex())
  const rows = createRows(geometry, [['aCenter', 3], ['aHalf', 3], ['aTurn', 4], ['aInk', 1]])
  const uInk = Array.from({ length: inks }, () => new THREE.Vector4())
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: 'varying vec4 vInk; void main () { gl_FragColor = vInk; }',
    defines: { INKS: inks }, uniforms: { uInk: { value: uInk } }, transparent: true, depthWrite: false,
    // A zone shows its far sides through the near ones; the thin body of the animal is one tone
    side: kind === 'box' ? THREE.DoubleSide : THREE.FrontSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  mesh.renderOrder = renderOrder
  mesh.visible = false
  let list: Veil[] = []
  let order = ''

  function write(): void {
    rows.begin()
    for (const { body, ink } of list) rows.add([...body.center, ...body.half, ...body.rotation, ink])
    rows.end()
    mesh.visible = rows.count > 0
  }
  return {
    mesh,
    hang(veils) {
      list = [...veils]
      order = ''
      write()
    },
    sort(forward) {
      if (list.length < 2) return
      const depth = ({ body: { center: c } }: Veil) => c[0] * forward[0] + c[1] * forward[1] + c[2] * forward[2]
      const sorted = [...list].sort((a, b) => depth(b) - depth(a))
      const key = sorted.map(v => v.body.id).join()
      if (key === order) return
      order = key
      list = sorted
      write()
    },
    setInks: next => next.forEach((ink, i) => uInk[i]!.set(...ink)),
    dispose() {
      geometry.dispose()
      base.dispose()
      material.dispose()
    },
  }
}
