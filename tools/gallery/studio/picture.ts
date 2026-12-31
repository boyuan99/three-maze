// The photograph of a ready-made design from outside: the maze as a model of card (./model.ts, ./card.ts)
// on nothing at all, under the soft light of a studio. The background is transparent and the shadow on
// the table is part of the picture's alpha, so that it lies on light paper as well as on dark.
//
// The light is a bright dome with a large lamp at the left. It is put together from many exposures,
// each with one lamp in one direction and its shadow, and the camera moved by a part of a pixel: their
// mean has soft shadows, darker corners and smooth edges without any trick. Nearly half of the light has
// no direction, so that a printed surface keeps about the colour the animal sees. Everything is added
// up in linear light.
//
// In a world with lit materials its own lamps shine too, and the studio is dark but for a rest.
import * as THREE from 'three'
import type { CompiledExperiment, Vec3 } from '../../../src/compiler/ir.ts'
import type { Id } from '../../../src/experiment/types.ts'
import { buildScene } from '../../../src/render/index.ts'
import type { PictureOptions } from '../types.ts'
import { aim } from './camera.ts'
import { buildCard, isLit } from './card.ts'

/** The picture, and how much larger it is drawn. */
export interface Format { width: number, height: number, scale: number }

/** Exposures: with fewer the shadows show bands. */
const EXPOSURES = 320
const SHADOW_MAP = 2048
/** The light without a direction, as a share of what a level face in the open gets. */
const EVEN = 0.42
/** The direction of the lamp as seen from the model, and how much of the light comes from round it. */
const LAMP: Vec3 = [-0.605, 0.683, 0.41]
const LAMP_SHARE = 0.45
/** How dark the shadow on the table is at most; and that of a sun of the world's own. */
const SHADOW = 0.62, SUN_SHADOW = 0.25
/** What a world with lamps of its own gets of the studio's light. */
const BY_NIGHT = 0.2
/** How far the light of a world's own sun is spread, as a share of its distance: its shadows are soft too. */
const SUN_WIDTH = 0.09
/** So far from the border, px, the shadow on the table begins to fade: it must not end there with an edge. */
const FADE = 110

/** `textures`: the loaded images of the world by texture id. */
export function takePicture(
  ir: CompiledExperiment, textures: ReadonlyMap<Id, THREE.Texture>, options: PictureOptions, format: Format,
): ImageData {
  const { width, height, scale } = format, { world } = ir, w = width * scale, h = height * scale
  const { camera, model, shift } = aim(ir, options, [width, height])
  const renderer = new THREE.WebGLRenderer({ alpha: true, powerPreference: 'high-performance' })
  renderer.setSize(8, 8, false) // it draws into targets only
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.setClearColor(0x000000, 0)

  const build = buildScene(ir, textures, null), scene = new THREE.Scene()
  for (const texture of textures.values()) {
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
    texture.needsUpdate = true
  }
  scene.add(...buildCard(model, world, build))
  scene.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(scene), centre = bounds.getCenter(new THREE.Vector3())
  const size = bounds.getSize(new THREE.Vector3()), reach = Math.max(size.x, size.z) + 4 * size.y

  // The table shows nothing but the shadows on it
  const shade = new THREE.ShadowMaterial()
  const table = new THREE.Mesh(new THREE.PlaneGeometry(4 * reach, 4 * reach), shade)
  table.rotation.x = -Math.PI / 2
  table.position.set(centre.x, model.table - 0.01, centre.z)
  table.receiveShadow = true

  const lit = isLit(world), studio = lit ? BY_NIGHT : 1
  const suns = !lit ? [] : (build.lights.filter(light => light.castShadow) as THREE.DirectionalLight[])
    .map(light => ({ light, from: light.position.clone().sub(light.target.position).normalize() }))
  const lamp = new THREE.DirectionalLight(0xffffff, 1)
  lamp.castShadow = true
  scene.add(table, new THREE.AmbientLight(0xffffff, EVEN * studio * Math.PI), lamp, lamp.target)
  if (lit) {
    for (const light of build.lights) scene.add(light)
    for (const { light } of suns) scene.add(light.target)
  }

  const directions = dome(EXPOSURES), towards = new THREE.Vector3(...LAMP).normalize()
  const strengths = directions.map(d => 1 - LAMP_SHARE + LAMP_SHARE * 9 * Math.max(0, d.dot(towards)) ** 16)
  // A level face in the open gets as much light as its colour needs
  const level = directions.reduce((sum, d, i) => sum + strengths[i]! * d.y, 0) / EXPOSURES
  const place: Place = { centre, reach, corners: cornersOf(bounds) }, aside = new THREE.Vector3()
  const pixels = expose(renderer, w, h, EXPOSURES, (i) => {
    // Directions in an order that has every part of the dome early and late
    const at = (i * 131) % EXPOSURES, direction = directions[at]!, strength = strengths[at]! / level
    lamp.intensity = (1 - EVEN) * studio * strength * Math.PI
    shineFrom(lamp, direction, place)
    for (const { light, from } of suns) {
      const { x, z } = directions[(i * 77) % EXPOSURES]!
      shineFrom(light, aside.set(SUN_WIDTH * x, 0, SUN_WIDTH * z).add(from).normalize(), place)
    }
    shade.opacity = suns.length ? SUN_SHADOW : Math.min(1, SHADOW * strength * direction.y)
    const [x, y] = [scale * shift[0] + halton(i, 2) - 0.5, scale * shift[1] + halton(i, 3) - 0.5]
    camera.setViewOffset(w, h, x, y, w, h)
    renderer.render(scene, camera)
  })
  renderer.dispose()
  renderer.forceContextLoss()
  return develop(pixels, format)
}

// ---- light ----

/** Directions evenly over the half sphere above the table (a Fibonacci lattice). */
function dome(count: number): THREE.Vector3[] {
  const golden = Math.PI * (3 - Math.sqrt(5))
  return Array.from({ length: count }, (_, i) => {
    const y = (i + 0.5) / count, r = Math.sqrt(1 - y * y), a = i * golden
    return new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a))
  })
}

/** Numbers of a Halton sequence: evenly over 0 to 1, however many are taken. */
function halton(index: number, base: number): number {
  let share = 1, value = 0
  for (let i = index + 1; i > 0; i = Math.floor(i / base)) {
    share /= base
    value += share * (i % base)
  }
  return value
}

const cornersOf = ({ min, max }: THREE.Box3): THREE.Vector3[] => Array.from({ length: 8 }, (_, i) =>
  new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z))

/** Where the model stands: its middle, how far it and its shadows reach, the corners of a box round it. */
interface Place { centre: THREE.Vector3, reach: number, corners: readonly THREE.Vector3[] }

/**
 * Lets a light shine on the model from a direction. Its shadow map lies just round the model: the table
 * beyond needs none, since only the model casts shadows.
 */
function shineFrom(light: THREE.DirectionalLight, direction: THREE.Vector3, { centre, reach, corners }: Place): void {
  light.position.copy(centre).addScaledVector(direction, 2 * reach)
  light.target.position.copy(centre)
  const { shadow } = light, { camera } = shadow
  camera.position.copy(light.position)
  camera.lookAt(centre)
  camera.updateMatrixWorld(true)
  const seen = corners.map(corner => corner.clone().applyMatrix4(camera.matrixWorldInverse))
  const box = new THREE.Box3().setFromPoints(seen)
  camera.left = box.min.x - 1
  camera.right = box.max.x + 1
  camera.bottom = box.min.y - 1
  camera.top = box.max.y + 1
  camera.near = Math.max(0.1, -box.max.z - 1)
  camera.far = 6 * reach
  camera.updateProjectionMatrix()
  shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP)
  shadow.normalBias = (1.5 * Math.max(camera.right - camera.left, camera.top - camera.bottom)) / SHADOW_MAP
}

// ---- exposures ----

/** The mean of so many exposures, which `take` draws: linear light and alpha, rows from the bottom. */
function expose(
  renderer: THREE.WebGLRenderer, w: number, h: number, count: number, take: (i: number) => void,
): Float32Array {
  const shot = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType })
  const sum = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, depthBuffer: false })
  const adding = new THREE.Scene().add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { shot: { value: shot.texture }, share: { value: 1 / count } },
    vertexShader: 'varying vec2 at; void main () { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D shot; uniform float share; varying vec2 at;
      void main () { gl_FragColor = texture2D(shot, at) * share; }`,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false, transparent: true,
  })))
  const flat = new THREE.Camera()
  renderer.setRenderTarget(sum)
  renderer.clear()
  for (let i = 0; i < count; i++) {
    renderer.setRenderTarget(shot)
    renderer.autoClear = true
    take(i)
    renderer.setRenderTarget(sum)
    renderer.autoClear = false
    renderer.render(adding, flat)
  }
  const pixels = new Float32Array(4 * w * h)
  renderer.readRenderTargetPixels(sum, 0, 0, w, h, pixels)
  return pixels
}

/** The exposures as an image with alpha: smaller, in display values, not multiplied by the alpha. */
function develop(pixels: Float32Array, { width, height, scale }: Format): ImageData {
  const image = new ImageData(width, height), w = width * scale, total = [0, 0, 0, 0]
  const display = (light: number) =>
    255 * (light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      total.fill(0)
      for (let j = 0; j < scale; j++) {
        for (let i = 0; i < scale; i++) {
          const from = 4 * (((height - 1 - y) * scale + j) * w + x * scale + i)
          for (let c = 0; c < 4; c++) total[c]! += pixels[from + c]! / scale ** 2
        }
      }
      const alpha = Math.min(1, total[3]!), to = 4 * (y * width + x)
      if (alpha <= 0) continue
      const border = Math.min(1, (Math.min(x, y, width - 1 - x, height - 1 - y) + 0.5) / FADE)
      // What covers the table more than its shadow can is the model, which stays as it is
      const model = Math.max(0, (alpha - SHADOW) / (1 - SHADOW)), faded = border * border * (3 - 2 * border)
      for (let c = 0; c < 3; c++) image.data[to + c] = Math.round(Math.min(255, display(total[c]! / alpha)))
      image.data[to + 3] = Math.round(255 * alpha * (model + (1 - model) * faded))
    }
  }
  return image
}
