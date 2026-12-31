// How light a world is to a mouse: its materials, and what the animal has before its eyes.
//
// Mice have cones for light of about 360 and 510 nm, and none for red (Jacobs, Williams & Fenwick 2004). A
// usual display gives no light near the first (Franke et al. 2019), so in front of it a mouse goes by one sum
// of linear red, green and blue. Red is next to nothing in it, and how much green and blue count depends on
// the display: DISPLAYS (src/designer/generators/color.ts) has two that differ widely. What has the same green
// and the same blue on average is as light on the one as on the other, and on whatever lies between, while its
// red may differ and make it warm or cool for a person. So the worlds are mixed that a design compares. A rig's own display still has to be measured.
//
// eyeIn() works out what a session draws (src/render): from the same geometry, with rays in place of a
// graphics card, so that a test can ask how light a view is and how well a landmark stands out in it. On 20
// views of four designs the mean of each colour was that of the render host to 0.4 %. It knows unlit and lambert
// materials under ambient and directional light, and refuses a world that has more.
//
// Jacobs, Williams & Fenwick 2004, Vision Res 44:1615, doi:10.1016/j.visres.2004.01.016
// Franke et al. 2019, eLife 8:e48779, doi:10.7554/eLife.48779
import { inflateSync } from 'node:zlib'
import * as THREE from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import type { CompiledExperiment, CompiledTexture } from '../../src/compiler/ir.ts'
import { DEFAULT_RIG } from '../../src/designer/analysis/index.ts'
import { DISPLAYS, lightOf, toLight, weighed } from '../../src/designer/generators/color.ts'
import type { Display, Rgb } from '../../src/designer/generators/color.ts'
import type { AssetPath, Id, Vec2 } from '../../src/experiment/types.ts'
import { buildScene, EXPERIMENT_PROJECTION } from '../../src/render/index.ts'

type Light = Readonly<Rgb>
/** The images of a design by their paths. */
type Images = Readonly<Record<AssetPath, Uint8Array>>

export type { Display }
const ALL = Object.keys(DISPLAYS) as Display[]

/** How light something is to a mouse, 0 to 1. */
export const toMouse = (light: Light, display: Display): number => weighed(light, DISPLAYS[display])

/** By how much the second light is off the first for a mouse, as a share of it: on the display that is worse. */
export const apart = (a: Light, b: Light): number =>
  Math.max(...ALL.map(display => Math.abs(toMouse(b, display) / toMouse(a, display) - 1)))

export const meanLight = (lights: readonly Light[]): Rgb =>
  [0, 1, 2].map(c => lights.reduce((sum, light) => sum + light[c]!, 0) / lights.length) as Rgb

// ---- images ----

/** An image in linear light, row by row from its lower left corner, as texture coordinates count. */
interface Picture { width: number, height: number, light: Float32Array }

/** One of the PNG files the designs are made with: a palette, no row filters (src/designer/generators/png.ts). */
export function readPng(file: Uint8Array): Picture {
  const bytes = Buffer.from(file), chunks = new Map<string, Buffer>()
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at)
    chunks.set(bytes.toString('latin1', at + 4, at + 8), bytes.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const head = chunks.get('IHDR')!, width = head.readUInt32BE(0), height = head.readUInt32BE(4), depth = head[8]!
  if (head[9] !== 3) throw new RangeError('this PNG file has no palette')
  const palette = Float32Array.from(chunks.get('PLTE')!, toLight), rows = inflateSync(chunks.get('IDAT')!)
  const stride = 1 + Math.ceil((width * depth) / 8), light = new Float32Array(3 * width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bit = x * depth, byte = rows[(height - 1 - y) * stride + 1 + (bit >> 3)]!
      const entry = (byte >> (8 - depth - (bit & 7))) & (2 ** depth - 1)
      light.set(palette.subarray(3 * entry, 3 * entry + 3), 3 * (y * width + x))
    }
  }
  return { width, height, light }
}

function readExr(file: Uint8Array): Picture {
  const { width, height, data } = new EXRLoader().setDataType(THREE.FloatType).parse(file.slice().buffer) as
    unknown as { width: number, height: number, data: Float32Array }
  // Four numbers a pixel; the fourth is its opacity
  const light = Float32Array.from({ length: 3 * width * height }, (_, i) => data[4 * Math.floor(i / 3) + (i % 3)]!)
  return { width, height, light }
}

/** What has been read: an image is asked for a point at a time. */
const known = new WeakMap<Uint8Array, Picture>()

function pictureOf(images: Images, path: AssetPath): Picture {
  const file = images[path]!
  let picture = known.get(file)
  if (!picture) known.set(file, picture = path.endsWith('.exr') ? readExr(file) : readPng(file))
  return picture
}

/** The light of an image at a place, in shares of its width and height; sideways it begins anew at its end. */
function lightAt({ width, height, light }: Picture, across: number, up: number): Rgb {
  const x = Math.floor((across - Math.floor(across)) * width)
  const y = Math.min(height - 1, Math.max(0, Math.floor(up * height))), at = 3 * (y * width + x)
  return [light[at]!, light[at + 1]!, light[at + 2]!]
}

/** The mean light of a material, however large a piece of it one sees, and before any lamp shines on it. */
export function lightOfMaterial({ world }: CompiledExperiment, images: Images, id: Id): Rgb {
  const { color, texture } = world.materials[id]!, own = lightOf(color)
  if (texture === null) return own
  const { light } = pictureOf(images, world.textures[texture]!.image), sum = [0, 0, 0]
  for (let i = 0; i < light.length; i++) sum[i % 3]! += light[i]!
  return own.map((l, c) => (3 * l * sum[c]!) / light.length) as Rgb
}

// ---- what the animal sees ----

/** Where the animal is: its feet on the floor at 0 by default, its heading in degrees as in a file. */
export interface Standpoint { x: number, z: number, feet?: number, heading?: number }

export interface Eye {
  /** What a session shows at a place, in linear light, point by point: by default as fine as a mouse sees. */
  look(place: Standpoint, points?: Vec2): Rgb[]
  /**
   * How well a thing, given by its id or that of its group, stands out for a mouse from what lies behind it:
   * over the points that show it, the mean of their contrast (Michelson) to what they show without it. On the
   * display that is worse; `points` says how many there are, one about as large as a square degree.
   */
  contrast(thing: Id, place: Standpoint): { contrast: number, points: number }
}

/**
 * Points across and up. With the projection of the scene window a point in the middle is a degree wide, and
 * so holds what an eye makes out that resolves 0.5 cycles per degree, as a mouse's does (Prusky, West &
 * Douglas 2000, doi:10.1016/S0042-6989(00)00081-X).
 */
const FINE: Vec2 = [140, 88]
/** Fewer: enough for the mean light of many views, as along a run. */
export const COARSE: Vec2 = [20, 12]
/** Rays to a point, across and up. */
const RAYS = 3

/** The eye of an animal in a world, 3.7 cm above its feet. */
export function eyeIn(ir: CompiledExperiment, images: Images): Eye {
  const { world } = ir, { environment: { skybox, background, fog }, primitives } = world
  const materials = primitives.map(({ material }) => (material === null ? null : world.materials[material]!))
  if (ir.renderer.shadows || fog || world.lights.some(light => light.type === 'point')
    || materials.some(m => m?.shading === 'standard' || (m?.opacity ?? 1) < 1)) {
    throw new RangeError(`${world.id} has shadows, fog, point lights, or materials that this eye does not know`)
  }
  // The scene as it is drawn, but for the images: where they lie is in the geometry
  const blank = new Map(Object.keys(world.textures).map(id => [id, new THREE.Texture()]))
  const { scene, meshes } = buildScene(ir, blank, null)
  scene.updateMatrixWorld(true)
  const indexOf = new Map(primitives.map(({ id }, i) => [id, i])), all = primitives.map(({ id }) => meshes.get(id)!)
  const sky = skybox && pictureOf(images, skybox.image)

  /** The light that falls on a face, as a share of what shows a white one white. */
  const fallsOn = (normal: THREE.Vector3): Rgb => {
    const sum: Rgb = [0, 0, 0]
    for (const light of world.lights) {
      let share = light.intensity / Math.PI
      if (light.type === 'directional') {
        const from = new THREE.Vector3(...light.position).sub(new THREE.Vector3(...light.target)).normalize()
        share *= Math.max(0, normal.dot(from))
      }
      lightOf(light.color).forEach((l, c) => { sum[c]! += l * share })
    }
    return sum
  }
  const printed = ({ image, period }: CompiledTexture, { x, y }: THREE.Vector2): Rgb =>
    lightAt(pictureOf(images, image), period ? x : Math.min(x, 1 - 1e-9), period ? y - Math.floor(y) : y)

  const ray = new THREE.Raycaster(), at = new THREE.Vector2()
  /** What a ray of the camera meets first of some meshes. */
  function meets(camera: THREE.Camera, x: number, y: number, among: THREE.Mesh[]): THREE.Intersection | undefined {
    ray.setFromCamera(at.set(2 * x - 1, 1 - 2 * y), camera)
    return ray.intersectObjects(among, false)[0]
  }
  const lightOn = (hit: THREE.Intersection | undefined): Rgb => {
    if (!hit) {
      // As equirectUv() of three.js has it, for a sky turned to the left
      const { x, y, z } = ray.ray.direction
      if (!sky) return lightOf(background)
      return lightAt(sky, (Math.atan2(z, x) + skybox.yaw) / (2 * Math.PI) + 0.5, Math.asin(y) / Math.PI + 0.5)
    }
    const material = materials[indexOf.get(hit.object.name)!]
    if (!material) return [1, 1, 1]
    const print = material.texture === null ? [1, 1, 1] : printed(world.textures[material.texture]!, hit.uv!)
    const lit = material.shading === 'unlit' ? [1, 1, 1]
      : fallsOn(hit.normal!.clone().transformDirection(hit.object.matrixWorld))
    return lightOf(material.color).map((l, c) => Math.min(1, l * print[c]! * lit[c]!)) as Rgb
  }

  function view({ x, z, feet = 0, heading = 0 }: Standpoint, [width, height]: Vec2) {
    const camera = new THREE.PerspectiveCamera(EXPERIMENT_PROJECTION.fov, width / height)
    camera.position.set(x, feet + DEFAULT_RIG.eyeHeight, z)
    camera.rotation.y = THREE.MathUtils.degToRad(heading)
    camera.updateMatrixWorld(true)
    return {
      count: width * height,
      /** The first of some things in the middle of a point. */
      thing: (i: number, among: THREE.Mesh[]) =>
        meets(camera, (i % width + 0.5) / width, (Math.floor(i / width) + 0.5) / height, among)?.object.name ?? '',
      /** The mean light of a point. */
      light: (i: number, among: THREE.Mesh[]) => meanLight(Array.from({ length: RAYS ** 2 }, (_, k) => {
        const across = (i % width) + ((k % RAYS) + 0.5) / RAYS
        const down = Math.floor(i / width) + (Math.floor(k / RAYS) + 0.5) / RAYS
        return lightOn(meets(camera, across / width, down / height, among))
      })),
    }
  }

  return {
    look(place, points = FINE) {
      const { count, light } = view(place, points)
      return Array.from({ length: count }, (_, i) => light(i, all))
    },
    contrast(thing, place) {
      const ids = new Set(primitives.filter(p => p.id === thing || p.groups.includes(thing)).map(p => p.id))
      const own = all.filter(mesh => ids.has(mesh.name)), others = all.filter(mesh => !ids.has(mesh.name))
      const { count, thing: first, light } = view(place, FINE)
      const pairs = Array.from({ length: count }, (_, i) => i).filter(i => first(i, own) && ids.has(first(i, all)))
        .map(i => [light(i, all), light(i, others)] as const)
      const mean = (display: Display) => pairs.reduce((sum, pair) => {
        const [a, b] = pair.map(l => toMouse(l, display)) as [number, number]
        return sum + Math.abs(a - b) / (a + b)
      }, 0) / pairs.length
      return { contrast: Math.min(...ALL.map(mean)), points: pairs.length }
    },
  }
}
