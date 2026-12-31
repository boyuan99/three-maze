// The model (./model.ts) in three.js: the faces the animal sees printed with the materials of the
// experiment, at the same scale and in the same place as the render content lays them
// (src/render/sceneContent.ts), everything else plain card.
import * as THREE from 'three'
import type { CompiledPrimitive, CompiledWorld, Vec2 } from '../../../src/compiler/ir.ts'
import type { Id } from '../../../src/experiment/types.ts'
import { createPrimitiveGeometry } from '../../../src/render/index.ts'
import type { SceneBuild } from '../../../src/render/index.ts'
import { SECTORS, turnOf } from './model.ts'
import type { Floor, Model, Part } from './model.ts'

const CARD = '#efece5'
/** The top of a block so wide, cm, that the animal does not see: in the card's white it would be all one sees. */
const SLAB = '#c4bfb3', WIDE = 12

/** Whether the world is lit by lamps of its own; then what is unlit in it shines by itself. */
export const isLit = (world: CompiledWorld): boolean =>
  Object.values(world.materials).some(material => material.shading !== 'unlit')

/** The model's meshes. `build` has the world's materials with their textures set up. */
export function buildCard(model: Model, world: CompiledWorld, build: SceneBuild): THREE.Mesh[] {
  const card = new THREE.MeshLambertMaterial({ color: CARD }), slab = new THREE.MeshLambertMaterial({ color: SLAB })
  const lit = isLit(world)
  const made = new Map<Id | null, Print>()
  const printOf = ({ material: id }: CompiledPrimitive): Print => {
    let print = made.get(id)
    if (!print) made.set(id, print = { material: printed(world, build, id, lit), period: periodOf(world, id) })
    return print
  }
  const meshes = [
    ...model.parts.map(part => partMesh(part, printOf(part.primitive), card, slab)),
    ...model.floors.flatMap(floor => floorMeshes(floor, printOf(floor.primitive), card)),
    ...model.feet.flatMap(foot => footMesh(foot, card) ?? []),
  ]
  for (const mesh of meshes) mesh.castShadow = mesh.receiveShadow = true
  return meshes
}

/** A printed surface: its material, and the length of one tile of its image, cm. */
interface Print { material: THREE.Material, period: Vec2 | null }

function periodOf({ materials, textures }: CompiledWorld, id: Id | null): Vec2 | null {
  const texture = id === null ? null : materials[id]!.texture
  return texture === null ? null : textures[texture]!.period
}

/** A material of the world as a surface on which the studio's light falls. */
function printed({ materials }: CompiledWorld, build: SceneBuild, id: Id | null, lit: boolean): THREE.Material {
  const source = id === null ? null : materials[id]!, opacity = source?.opacity ?? 1
  const given = build.materials.get(id) as THREE.MeshBasicMaterial | undefined
  const common = {
    map: given?.map ?? null, color: source?.color ?? '#ffffff', side: given?.side ?? THREE.FrontSide,
    opacity, transparent: opacity < 1,
  }
  const isUnlit = (source?.shading ?? 'unlit') === 'unlit'
  if (lit && isUnlit) return new THREE.MeshBasicMaterial(common)
  return new THREE.MeshLambertMaterial({ ...common, emissive: isUnlit ? '#000000' : source!.emissive })
}

function partMesh(
  { primitive, seen, share }: Part, { material: front, period }: Print, card: THREE.Material, slab: THREE.Material,
): THREE.Mesh {
  const { shape, position, rotation } = primitive, geometry = createPrimitiveGeometry(shape, period)
  if (!period && share < 1) {
    // An image shown once on a face is cut with it: its lower part stays. A box has four corners to a face
    const uv = geometry.getAttribute('uv')
    const isTop = (i: number) => shape.kind === 'box' && Math.floor(i / 4) === 2
    for (let i = 0; i < uv.count; i++) if (!isTop(i)) uv.setY(i, uv.getY(i) * share)
  }
  let faces: THREE.Material | THREE.Material[] = seen[0] ? front : card
  if (shape.kind === 'box') {
    const isWide = Math.min(shape.size[0], shape.size[2]) >= WIDE
    faces = seen.map((isSeen, face) => (isSeen ? front : isWide && face === 2 ? slab : card))
  }
  if (shape.kind === 'cylinder') {
    // three winds the side from +z toward +x, six indices to a segment; then come the top and the bottom
    const { radialSegments: count } = (geometry as THREE.CylinderGeometry).parameters
    const side = 6 * count, cap = (geometry.index!.count - side) / 2
    geometry.clearGroups()
    for (let i = 0; i < count; i++) {
      const angle = 90 - (360 * (i + 0.5)) / count
      const sector = (Math.round((angle * SECTORS) / 360) + SECTORS) % SECTORS
      geometry.addGroup(6 * i, 6, seen[sector] ? 0 : 1)
    }
    geometry.addGroup(side, cap, seen[SECTORS] ? 0 : 1)
    geometry.addGroup(side + cap, cap, 1)
    faces = [front, card]
  }
  const mesh = new THREE.Mesh(geometry, faces)
  mesh.position.fromArray(position)
  mesh.quaternion.fromArray(rotation)
  return mesh
}

/** What stands under a wall, down to the underside of the floor. */
function footMesh({ outline, bottom, top }: Model['feet'][number], card: THREE.Material): THREE.Mesh | null {
  if (outline.kind === 'polygon') return null
  const height = top - bottom
  const geometry = outline.kind === 'disc' ? new THREE.CylinderGeometry(outline.r, outline.r, height, 48)
    : new THREE.BoxGeometry(2 * outline.hu, height, 2 * outline.hv)
  const mesh = new THREE.Mesh(geometry, card)
  mesh.position.set(outline.x, (top + bottom) / 2, outline.z)
  if (outline.kind === 'rect') mesh.rotation.y = Math.atan2(-outline.uz, outline.ux)
  return mesh
}

/** The part of a floor inside the walls as a slab: its top printed as it lies in the world, its sides card. */
function floorMeshes(
  { primitive, parts, top, bottom }: Floor, { material: front, period }: Print, card: THREE.Material,
): THREE.Mesh[] {
  const { shape, position, rotation } = primitive
  if (shape.kind !== 'box') return []
  const [width, , depth] = shape.size, [across, up] = period ?? [width, depth]
  const back = new THREE.Quaternion().fromArray(rotation).invert(), at = new THREE.Vector3()
  const edge = card.clone()
  edge.side = THREE.DoubleSide
  return shapesOf(parts).flatMap((outline) => {
    const geometry = new THREE.ShapeGeometry(outline)
    const points = geometry.getAttribute('position'), uv = geometry.getAttribute('uv')
    for (let i = 0; i < points.count; i++) {
      const x = points.getX(i), z = -points.getY(i)
      // As createPrimitiveGeometry lays a texture on the top of a box: from its left near corner, up is -z
      at.set(x - position[0], 0, z - position[2]).applyQuaternion(back)
      uv.setXY(i, (at.x + width / 2) / across, (depth / 2 - at.z) / up)
      points.setXYZ(i, x, top, z)
    }
    geometry.computeVertexNormals()
    const rings = [outline.getPoints(), ...outline.holes.map(hole => hole.getPoints())]
    const sides = rings.flatMap(ring => ring.flatMap((p, i) => {
      const q = ring[(i + 1) % ring.length]!
      const a = [p.x, top, -p.y], b = [p.x, bottom, -p.y], c = [q.x, bottom, -q.y], d = [q.x, top, -q.y]
      return [...a, ...b, ...c, ...a, ...c, ...d]
    }))
    const side = new THREE.BufferGeometry()
    side.setAttribute('position', new THREE.Float32BufferAttribute(sides, 3))
    side.computeVertexNormals()
    return [new THREE.Mesh(geometry, front), new THREE.Mesh(side, edge)]
  })
}

/** Rings as shapes with their holes: a ring that goes round the other way is a hole of the one around it. */
function shapesOf(rings: readonly Vec2[][]): THREE.Shape[] {
  // A shape lies in x and y; standing up, its y is the floor plan's -z
  const flat = (ring: readonly Vec2[]) => ring.map(([x, z]) => new THREE.Vector2(x, -z))
  const outer = rings.filter(ring => turnOf(ring) > 0), shapes = outer.map(ring => new THREE.Shape(flat(ring)))
  for (const ring of rings) {
    if (turnOf(ring) > 0) continue
    const at = outer.findIndex(other => isIn(ring[0]!, other))
    if (at >= 0) shapes[at]!.holes.push(new THREE.Path(flat(ring)))
  }
  return shapes
}

/** Whether a point lies in a ring: a ray from it crosses the ring an odd number of times. */
function isIn([x, z]: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + ring.length - 1) % ring.length]!
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside
  })
  return inside
}
