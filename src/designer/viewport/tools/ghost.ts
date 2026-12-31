// What is being drawn, before it is in the experiment: the shape in the colours of a selected thing, a
// little transparent, with its edges in blue; a zone in its own green, a spawn in its yellow. It stands
// in the scene and is hidden by what is in front of it, but for a faint trace, so one sees where it
// will be.
import * as THREE from 'three'
import type { Vec3 } from '../../../experiment/types.ts'
import type { OrientedBox } from '../../core/geometry.ts'
import { createLines } from '../lines.ts'
import type { Pen } from '../lines.ts'
import type { Ink, Palette } from '../theme.ts'
import type { Stage } from '../stage.ts'
import { polyline } from './signs.ts'
import type { Segment } from './signs.ts'
import { along, cameraAxes, column, cross, inBox, unit } from './vectors.ts'

type Kind = 'box' | 'cylinder' | 'sphere' | 'panel' | 'zone'
/** A shape by the box around it. A panel has no depth. */
interface GhostShape extends OrientedBox {
  kind: Kind
}

/** A flat figure on the floor: corners of its triangles, and its outline. */
interface Figure {
  triangles: readonly Vec3[]
  outline: readonly Vec3[]
}

export interface Ghost {
  /** Shows these shapes, in place of those before. */
  show(shapes: readonly GhostShape[], figure?: Figure): void
  /** The end: gives back what the renderer keeps for it. */
  clear(): void
}

/** The tones of the faces, in the order in which three.js has those of its boxes and cylinders. */
const FACES: Record<Kind, ReadonlyArray<'pickX' | 'pickTop' | 'pickZ' | 'zone'>> = {
  box: ['pickX', 'pickX', 'pickTop', 'pickTop', 'pickZ', 'pickZ'],
  cylinder: ['pickZ', 'pickTop', 'pickTop'],
  sphere: ['pickX'],
  panel: ['pickX'],
  zone: ['zone'],
}
/** How much a solid covers of what is behind it; a zone as much as its colour says. */
const COVER = 0.82

const EDGE = 0
const ZONE = 1
const SPAWN = 2
const HIDDEN = 3
const STYLES = 4

/** Places of a box in its own coordinates (inBox): its corners, its edges, and the frame of a panel. */
type Corner = [number, number, number]
const CORNERS = [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map((z): Corner => [x, y, z])))
const EDGES = CORNERS.flatMap(p =>
  p.flatMap((v, axis): Array<[Corner, Corner]> =>
    v > 0 ? [] : [[p, p.map((w, i) => (i === axis ? 1 : w)) as Corner]],
  ),
)
const FRAME: readonly Corner[] = [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0], [-1, -1, 0]]
const ROUND = 48

/** The lines of a shape: a box's edges, a cylinder's rims with its outline, a ball's outline and equator. */
function edgesOf(stage: Stage, shape: GhostShape): Segment[] {
  const { kind, center, matrix, size } = shape
  if (kind === 'box' || kind === 'zone') return EDGES.map(([p, q]) => [inBox(shape, ...p), inBox(shape, ...q)])
  if (kind === 'panel') return polyline(FRAME.map(p => inBox(shape, ...p)))
  const ring = (point: (c: number, s: number) => Vec3): Segment[] =>
    polyline(
      Array.from({ length: ROUND + 1 }, (_, i) => {
        const a = (2 * Math.PI * i) / ROUND
        return point(Math.cos(a), Math.sin(a))
      }),
    )
  const level = (height: number) => ring((c, s) => inBox(shape, c, height, s))
  const { right, up, back } = cameraAxes(stage)
  const radius = size[0] / 2
  if (kind === 'sphere')
    return [...ring((c, s) => along(along(center, right, radius * c), up, radius * s)), ...level(0)]
  // The outline of a cylinder: where its side turns away from the viewer; from above there is none
  const axis = column(matrix, 1)
  const across = unit(cross(axis, back))
  const outline = (Math.abs(back[1]) < 0.999 ? [1, -1] : []).map((k): Segment => {
    const middle = along(center, across, k * radius)
    return [along(middle, axis, -size[1] / 2), along(middle, axis, size[1] / 2)]
  })
  return [...level(-1), ...level(1), ...outline]
}

export function createGhost(stage: Stage): Ghost {
  const solid = (kind: Kind, geometry: THREE.BufferGeometry) => ({
    geometry,
    materials: FACES[kind].map(
      () =>
        new THREE.MeshBasicMaterial({
          // A solid hides its own far edges; through a zone one sees them
          transparent: true,
          depthWrite: kind !== 'zone',
          side: kind === 'zone' || kind === 'panel' ? THREE.DoubleSide : THREE.FrontSide,
          // Where it lies on a floor or a wall it must win against that face
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        }),
    ),
  })
  const box = new THREE.BoxGeometry(1, 1, 1)
  const solids: Record<Kind, ReturnType<typeof solid>> = {
    box: solid('box', box),
    zone: solid('zone', box),
    cylinder: solid('cylinder', new THREE.CylinderGeometry(0.5, 0.5, 1, ROUND)),
    sphere: solid('sphere', new THREE.SphereGeometry(0.5, ROUND, ROUND / 2)),
    panel: solid('panel', new THREE.PlaneGeometry(1, 1)),
  }
  /** The figure on the floor. */
  const flat = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  )
  flat.frustumCulled = false
  flat.renderOrder = 28
  flat.visible = false
  const front = createLines(stage.uniforms, { styles: STYLES, renderOrder: 31 })
  const hidden = createLines(stage.uniforms, { styles: STYLES, renderOrder: 30, depthTest: false })
  stage.previews.add(flat, hidden.mesh, front.mesh)
  let meshes: THREE.Mesh[] = []
  let painted: Palette | null = null

  function paint(): void {
    const { palette } = stage
    if (palette === painted) return
    painted = palette
    const dye = ({ color }: THREE.MeshBasicMaterial, [r, g, b]: Ink) =>
      color.setRGB(r, g, b, THREE.SRGBColorSpace)
    for (const [kind, { materials }] of Object.entries(solids)) {
      FACES[kind as Kind].forEach((tone, i) => {
        dye(materials[i]!, palette[tone])
        materials[i]!.opacity = palette[tone][3] * (kind === 'zone' ? 1 : COVER)
      })
    }
    dye(flat.material, palette.spawnFill)
    const [r, g, b] = palette.blue
    const pens: Pen[] = []
    pens[EDGE] = { ink: palette.blue, width: 1.75 }
    pens[ZONE] = { ink: palette.green, width: 1.5 }
    pens[SPAWN] = { ink: palette.yellow, width: 1.5 }
    pens[HIDDEN] = { ink: [r, g, b, 0.28], width: 1 }
    front.setPens(pens)
    hidden.setPens(pens)
  }
  /** Puts a shape into the scene. */
  function put({ kind, center, matrix: m, size }: GhostShape): THREE.Mesh {
    const { geometry, materials } = solids[kind]
    const mesh = new THREE.Mesh(geometry, materials.length === 1 ? materials[0] : materials)
    const [w, h, d] = [size[0], size[1], size[2] || 1]
    mesh.matrix.set(
      m[0] * w, m[1] * h, m[2] * d, center[0],
      m[3] * w, m[4] * h, m[5] * d, center[1],
      m[6] * w, m[7] * h, m[8] * d, center[2],
      0, 0, 0, 1,
    )
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldNeedsUpdate = true
    mesh.frustumCulled = false
    mesh.renderOrder = 29
    stage.previews.add(mesh)
    return mesh
  }

  return {
    show(shapes, figure) {
      paint()
      stage.previews.remove(...meshes)
      meshes = shapes.map(put)
      flat.visible = !!figure
      if (figure) {
        flat.geometry.dispose()
        flat.geometry = new THREE.BufferGeometry().setFromPoints(
          figure.triangles.map(p => new THREE.Vector3(...p)),
        )
      }
      front.begin()
      hidden.begin()
      for (const shape of shapes) {
        for (const [a, b] of edgesOf(stage, shape)) {
          front.add(a, b, shape.kind === 'zone' ? ZONE : EDGE)
          hidden.add(a, b, HIDDEN)
        }
      }
      const corners = figure?.outline ?? []
      corners.forEach((a, i) => front.add(a, corners[(i + 1) % corners.length]!, SPAWN))
      front.end()
      hidden.end()
      stage.request()
    },
    clear() {
      stage.previews.remove(...meshes, flat, hidden.mesh, front.mesh)
      for (const { geometry, materials } of Object.values(solids)) {
        geometry.dispose()
        for (const material of materials) material.dispose()
      }
      flat.geometry.dispose()
      flat.material.dispose()
      front.dispose()
      hidden.dispose()
      stage.request()
    },
  }
}
