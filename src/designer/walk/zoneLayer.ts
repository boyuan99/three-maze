// The zones drawn into the picture of a walk, for the author who wants to see where they begin: their
// edges as fine lines and a breath of colour on their faces, behind walls where walls stand before
// them, and a place on the screen for each name (the interface writes the names over the canvas). They
// belong to no experiment and no session; switched off, nothing of them is in the scene.
import * as THREE from 'three'
import type { CompiledWorld, Vec3 } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'

/** What the zones are drawn with: sRGB parts, and the opacity of the faces, 0 to 1. */
export type ZoneInk = readonly [r: number, g: number, b: number, opacity: number]

/** Where the name of a zone goes: CSS pixels from the upper left corner of the picture. */
export interface ZoneLabel {
  id: Id
  x: number
  y: number
}

export interface ZoneLayer {
  /** Puts the zones of worlds into their scenes, in place of those that were there; `ink` null: none. */
  show(worlds: ReadonlyArray<{ scene: THREE.Scene, world: CompiledWorld }>, ink: ZoneInk | null): void
  /**
   * The names of a world's zones that are in the picture as the camera stands now, nearest first; `sees`
   * says whether nothing solid is in the way.
   */
  labels(world: CompiledWorld, width: number, height: number, sees: (from: Vec3, to: Vec3) => boolean): ZoneLabel[]
  dispose(): void
}

/** Names are written at this height over the floor of the zone, cm: a little over the eye. */
const LABEL_HEIGHT = 6
/** A zone is drawn so much smaller, cm: its sides often lie in the faces of walls, where both would flicker. */
const INSET = 0.1
/** Nearer than this the animal is all but in the zone: the strip says so. */
const NEAREST = 4
/** Where the name goes, as shares of half its sides: in the middle or, if something solid hides that or stands in it, beside. */
const PLACES = [[0, 0], [0.75, 0], [-0.75, 0], [0, 0.75], [0, -0.75]] as const

export function createZoneLayer(camera: THREE.PerspectiveCamera): ZoneLayer {
  const groups: THREE.Group[] = []

  function clear(): void {
    for (const group of groups.splice(0)) {
      group.removeFromParent()
      group.traverse((object) => {
        const { geometry, material } = object as THREE.Mesh
        geometry?.dispose()
        if (material) (material as THREE.Material).dispose()
      })
    }
  }

  function build({ zones }: CompiledWorld, [r, g, b, opacity]: ZoneInk): THREE.Group {
    const color = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace)
    const made = new THREE.Group()
    made.name = 'zones, for the author'
    for (const { position, size, rotation } of Object.values(zones)) {
      const box = new THREE.BoxGeometry(...size.map(side => Math.max(side - INSET, side / 2)))
      // Fog and lights are the experiment's: they do not touch what is not part of it
      const faces = new THREE.Mesh(box, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false,
      }))
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color, fog: false }))
      for (const object of [faces, edges]) {
        object.position.fromArray(position)
        object.quaternion.fromArray(rotation)
        made.add(object)
      }
    }
    return made
  }

  return {
    show(worlds, ink) {
      clear()
      if (!ink) return
      for (const { scene, world } of worlds) {
        const group = build(world, ink)
        scene.add(group)
        groups.push(group)
      }
    },
    labels({ zones }, width, height, sees) {
      const eye = camera.position
      const found: Array<ZoneLabel & { distance: number }> = []
      /** Where a point is in the picture, from -1 to 1 across and up; null if it is not in it. */
      const project = (at: THREE.Vector3) => {
        const { x, y, z } = at.clone().project(camera)
        return z <= 1 && Math.abs(x) <= 1 && Math.abs(y) <= 1 ? { x, y } : null
      }
      for (const [id, { position, size, rotation }] of Object.entries(zones)) {
        const bottom = position[1] - size[1] / 2, y = Math.min(bottom + LABEL_HEIGHT, position[1] + size[1] / 2)
        const middle = new THREE.Vector3(position[0], y, position[2]), turn = new THREE.Quaternion(...rotation)
        const distance = Math.hypot(middle.x - eye.x, middle.z - eye.z)
        if (distance < NEAREST || !project(middle)) continue
        for (const [across, along] of PLACES) {
          const at = new THREE.Vector3((across * size[0]) / 2, 0, (along * size[2]) / 2).applyQuaternion(turn).add(middle)
          const place = sees(eye.toArray(), at.toArray()) && project(at)
          if (!place) continue
          found.push({ id, x: ((place.x + 1) / 2) * width, y: ((1 - place.y) / 2) * height, distance })
          break
        }
      }
      return found.sort((a, b) => a.distance - b.distance)
    },
    dispose: clear,
  }
}
