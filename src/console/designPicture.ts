// An experiment file (design.ts) for the live view and a look round (mazeView.ts), drawn by the render host of the
// stimulus (src/render) with the renderer settings of the file. So all that is seen, a change of worlds and the colour
// that hides it included, is worked out as it is for the animal.
//
// The host gets what a session gives it: a pose for every picture, and with it what has changed since the last one. Its
// time is that of the positions. The images of a world are read when it is to be seen (designScene.ts), and its shadows
// are drawn once then, and not with every picture: nothing but the eye moves in a world.
import { Box3, DataTexture, HalfFloatType, Mesh, PerspectiveCamera, WebGLCubeRenderTarget } from 'three'
import type { Fog, FogExp2, Light, LightShadow, Material, Scene, WebGLRenderer as Renderer } from 'three'
import type { CompiledWorldTransition } from '../compiler/ir.ts'
import type { Id } from '../experiment/types.ts'
import { createRenderHost, DEFAULT_EYE_HEIGHT, EXPERIMENT_PROJECTION } from '../render/index.ts'
import type { RenderHost } from '../render/index.ts'
import type { Design } from './design.ts'
import type { DesignScenes } from './designScene.ts'
import type { Picture, RendererClass, Standing, Visit } from './mazeView.ts'

export interface DesignPictureOptions {
  /** The world to begin with, by default that in which a session starts */
  world?: Id
  /** The eye above the feet, cm, as the rig file has it (ADR-0001 R3) */
  eyeHeight?: number
  /** The images of the world that is to be seen have come */
  onChange?: () => void
  WebGLRenderer?: RendererClass
}

export interface DesignPicture extends Picture {
  /** Where the animal stands first in the world that is to be seen; once it is loaded */
  readonly begins: Standing
}

export function createDesignPicture(design: Design, options: DesignPictureOptions = {}): DesignPicture {
  const { eyeHeight = DEFAULT_EYE_HEIGHT, onChange, WebGLRenderer } = options
  let scenes: DesignScenes | null = null
  let host: RenderHost | null = null
  let isFreed = false
  /** The world in which the animal is to be seen, null: that in which a session starts; and the one of which something is seen now, if any */
  let wanted: Id | null = options.world ?? null
  let seen: Id | null = null
  /** Those whose images have been asked for */
  const asked = new Set<Id>()
  /** The last pose that the host has, the world in which it takes the poses to be, and the stay that it was told of last */
  let last = { seq: -1, epoch: 0, t_dev_us: 0, x: 0, feetY: 0, z: 0, yaw: 0 }
  let there: Id = ''
  let shown: Visit | null = null
  /** Until then the way to the world that is shown lasts, by the time of the poses: also before anything of its colour is seen */
  let untilUs = 0
  /** The shadows in all worlds. Nothing but the eye moves there, so each is drawn once, with the first picture of its world */
  let shadows: LightShadow[] = []
  /** Since when the stimulus is no longer black, ms since 1970 */
  let litAt = -Infinity

  const idOf = (world: string | null): Id => world ?? scenes!.ir.initialWorld
  const now = () => idOf(wanted)
  const isKnown = (world: Id) => Object.hasOwn(scenes!.contents, world)
  async function fill(world: Id): Promise<void> {
    if (asked.has(world) || !isKnown(world)) return
    asked.add(world)
    await scenes!.fill(world, texture => { if (host && !isFreed) host.renderer.initTexture(texture) })
    if (!isFreed) onChange?.()
  }

  /** What is seen of the way to a stay, and whether the animal has kept its place on it */
  function wayTo({ world, transition, isInPlace }: Visit): { transition: CompiledWorldTransition, isInPlace: boolean } {
    if (transition) return { transition: { motion: 'freeze', ...transition } as CompiledWorldTransition, isInPlace }
    const usual = scenes!.usualWayTo(idOf(world))
    return { transition: usual?.transition ?? { type: 'cut' }, isInPlace: usual?.keep === 'pose' }
  }

  /** The next sample of the host: its number, and a time that never goes back */
  const sampleAt = (time: number) => ({ ...last, seq: last.seq + 1, t_dev_us: Math.max(last.t_dev_us, Math.round(1000 * time)) })
  function pose({ x, y, z, heading }: Standing, time: number): void {
    last = { ...sampleAt(time), x, feetY: y, z, yaw: heading }
    host!.setPose(last)
  }

  /**
   * Tells the host that the poses are in another world from now on; `transition`: what is seen of that, from the last pose
   * on; `isInPlace`: around an animal that has kept its place
   */
  function enter(world: Id, transition?: CompiledWorldTransition, isInPlace = false): void {
    const { seq, epoch, t_dev_us } = last
    host!.setRenderState({ ...transition && { seq, t_dev_us, transition }, ...isInPlace && { kept: true }, epoch: epoch + 1, world })
    last = { ...last, epoch: epoch + 1 }
    there = world
  }

  /**
   * It is black from the last pose on, or no longer from the next one on. The host takes a blank for one that nobody has seen
   * if it is over at its own sample and no frame came in between; and none comes from here while it is black
   */
  function display(isBlack: boolean): void {
    const { seq, epoch } = last
    host?.setRenderState({ ...seq >= 0 && { seq: isBlack ? seq : seq + 1, epoch }, display: isBlack ? 'blank' : 'on' })
  }

  /** The animal has come to a world */
  function arrive(world: Id, visit: Visit): void {
    const { since, from } = visit, { transition: way, isInPlace } = wayTo(visit)
    // Nobody has seen it come to the first one
    if (since === null) return enter(world)
    if (from) {
      // Where it was when it left is its last pose in the old world (src/render/worldChanges.ts). The host has not heard of
      // that world if nobody looked while the animal was there
      const old = idOf(from.world)
      if (old !== there) enter(old)
      pose(from, since)
    } else last = sampleAt(since)
    enter(world, way, isInPlace)
    // Of a world that the animal has left nothing is seen any more once it has been black: a fade then comes out of that
    if (litAt > since) for (const isBlack of [true, false]) display(isBlack)
    untilUs = last.t_dev_us + (way.type === 'cut' ? 0 : Math.round(1e6 * way.duration))
  }

  const camera = new PerspectiveCamera(EXPERIMENT_PROJECTION.fov, 1, EXPERIMENT_PROJECTION.near, EXPERIMENT_PROJECTION.far)

  return {
    async load() {
      // The compiler and the checks of the format are most of the code, and a page that shows a maze of v0.3 needs neither
      const { buildScenes } = await import('./designScene.ts')
      scenes = await buildScenes(design)
      if (!isKnown(now())) throw new Error(`the experiment has no world ${now()}`)
      await fill(now())
    },
    async start(canvas, width, height) {
      const { ir, contents } = scenes!
      host = createRenderHost({
        canvas, width, height, pixelRatio: 1, eyeHeight, settings: ir.renderer, WebGLRenderer,
        presentation: { mode: 'latest', samplePeriodUs: 50_000 }
      })
      if (Object.values(ir.worlds).some(({ environment }) => environment.skybox)) keepSkyShader(host.renderer)
      there = now()
      host.setWorlds(contents, there)
      // The warm-up draws the shadows of every world, for their shaders. A map of one pixel does for that, and one of the
      // full size, which takes 32 MB on the graphics card, is made for a world that is seen
      shadows = Object.values(contents).flatMap(({ scene }) => shadowsIn(scene))
      const sizes = shadows.map(({ mapSize }) => mapSize.clone())
      for (const { mapSize } of shadows) mapSize.set(1, 1)
      await host.warmUp()
      shadows.forEach((shadow, i) => {
        shadow.dispose()
        shadow.mapSize.copy(sizes[i]!)
        Object.assign(shadow, { map: null, autoUpdate: false, needsUpdate: true })
      })
    },
    expect(world) { if (scenes) void fill(idOf(world)) },
    turnTo(visit, time) {
      wanted = visit.world
      if (!scenes) return
      const { since, from } = visit, { transition: way } = wayTo(visit), hidden = way.type === 'cut' ? 0 : way.duration * (way.type === 'fade' ? 500 : 1000)
      // A blank hides it all the time. A fade covers the world that the animal has left in its first half, if anybody knows it
      seen = since === null || time >= since + hidden ? now() : way.type === 'fade' && from ? idOf(from.world) : null
      for (const one of [now(), seen]) if (one !== null) void fill(one)
    },
    get isThere() { return seen === null || !isKnown(seen) || scenes!.isFull(seen) },
    get missing() {
      const images = isKnown(now()) ? scenes!.missingIn(now()) : []
      return images.length ? `An image could not be loaded: ${images.join(', ')}. No session begins without it` : ''
    },
    darken(isBlack) {
      if (!isBlack) litAt = Date.now()
      display(isBlack)
    },
    show(at, time, visit) {
      const world = idOf(visit.world)
      if (!isKnown(world)) throw new Error(`the session is in the world ${world}, which this experiment does not have`)
      if (visit !== shown && (visit.since !== null || world !== there)) arrive(world, visit)
      shown = visit
      pose(at, time)
      host!.renderFrame(time)
    },
    get isChanging() { return last.t_dev_us < untilUs },
    get begins() {
      const { position: [x, y, z], yaw } = scenes!.ir.worlds[now()]!.spawns.start!
      return { x, y, z, heading: yaw }
    },
    eyeAt({ x, y, z, heading }, tilt, shape) {
      camera.position.set(x, y + eyeHeight, z)
      camera.rotation.set(tilt, heading, 0, 'YXZ')
      camera.aspect = shape
      camera.updateProjectionMatrix()
      return camera
    },
    draw(camera, isOutside) {
      const { scene } = scenes!.contents[now()]!, bringBack = isOutside ? lift(scene.fog) : null
      host!.renderer.render(scene, camera)
      bringBack?.()
    },
    boxes() {
      const boxes: Box3[] = []
      scenes!.contents[now()]!.scene.traverse(object => { if (object instanceof Mesh) boxes.push(new Box3().setFromObject(object)) })
      return boxes
    },
    setSize(width, height) { host!.resize(width, height) },
    renew() { for (const shadow of shadows) shadow.needsUpdate = true },
    free() {
      isFreed = true
      host?.dispose()
    }
  }
}

function shadowsIn(scene: Scene): LightShadow[] {
  const shadows: LightShadow[] = []
  scene.traverse((object) => {
    const { shadow } = object as Light
    if (shadow) shadows.push(shadow)
  })
  return shadows
}

/**
 * three.js turns the image of a sky into a cube when it is first drawn, with a shader that it compiles for each sky and
 * throws away at once. Compiled once and never thrown away it is there for the sky of a world that comes later
 */
function keepSkyShader(renderer: Renderer): void {
  const { render } = renderer, pixel = new DataTexture(new Uint16Array(4), 1, 1, undefined, HalfFloatType), cube = new WebGLCubeRenderTarget(1)
  pixel.needsUpdate = true
  renderer.render = (mesh, camera) => {
    render.call(renderer, mesh, camera)
    ;(mesh as Mesh<Mesh['geometry'], Material>).material.dispose = () => {}
  }
  cube.fromEquirectangularTexture(renderer, pixel)
  renderer.render = render
  pixel.dispose()
  cube.dispose()
}

/** Pushes the fog away, in which nothing would be seen of a maze from outside; what it gives brings it back. The shaders stay the same */
function lift(fog: Fog | FogExp2 | null): () => void {
  if (!fog) return () => {}
  const before = 'density' in fog ? { density: fog.density } : { near: fog.near, far: fog.far }
  Object.assign(fog, 'density' in fog ? { density: 0 } : { near: 1e9, far: 2e9 })
  return () => { Object.assign(fog, before) }
}
