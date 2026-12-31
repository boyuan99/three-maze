// Closing a v0.3 scene (src/worlds, src/scenes/physics): no listener stays behind on the window, the
// document or the canvas, and every WebGL context is released. Chromium keeps 16 contexts at most, and a
// listener left behind keeps the renderer and the maze it belongs to in memory. Also: with the
// pointer locked, moving the mouse turns the view and throws nothing.
//
// Node has no page and no WebGL: event targets stand in for the window, the document and the
// canvas, and a renderer that draws nothing for three's. Rapier is the real one.
import { getEventListeners } from 'node:events'
import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { createRenderer, ssrContextKey } from 'vue'
import type { Component } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const made = vi.hoisted(() => [] as Array<{ disposed: boolean, contextLost: boolean, drawn: number, eye: number[], outlines: number }>)
vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof THREE>()
  class WebGLRenderer {
    disposed = false
    contextLost = false
    drawn = 0
    /** Of the last picture: where it was seen from, and how many ends the lines that show the colliders have */
    eye: number[] = []
    outlines = 0
    domElement: unknown
    shadowMap = {}
    constructor({ canvas }: { canvas: unknown }) {
      this.domElement = canvas
      made.push(this)
    }
    setSize() {}
    setPixelRatio() {}
    render(scene: THREE.Scene, camera: THREE.Camera) {
      this.drawn++
      this.eye = camera.getWorldPosition(new three.Vector3()).toArray()
      this.outlines = 0
      scene.traverse(object => { if (object instanceof three.LineSegments) this.outlines += object.geometry.getAttribute('position')?.count ?? 0 })
    }
    dispose() { this.disposed = true }
    forceContextLoss() { this.contextLost = true }
    getContext() { return { isContextLost: () => this.contextLost } }
  }
  class TextureLoader {
    load(url: string, onLoad: (texture: unknown) => void) { setImmediate(() => onLoad(new THREE.Texture())) }
  }
  return { ...three, WebGLRenderer, TextureLoader }
})
vi.mock('three/examples/jsm/loaders/EXRLoader.js', () => ({
  EXRLoader: class {
    load(url: string, onLoad: (texture: unknown) => void) { setImmediate(() => onLoad(new THREE.Texture())) }
  }
}))
// src/scenes/kinds.js mounts the pages that draw their own thumbnail
vi.mock('vue', async (importOriginal) => ({ ...await importOriginal<object>(), createApp: (page: Component, props: object) => pageApp(page, props) }))

class Canvas extends EventTarget {
  clientWidth = 1280
  clientHeight = 720
  style = {}
  /** On the page: OrbitControls finds the document it listens on through the canvas, also when it stops */
  attached = true
  getRootNode() { return this.attached ? document : this }
  toDataURL() { return 'data:image/png;base64,AAAA' }
}

/** The listeners on the window, the document and every canvas */
const TYPES = ['resize', 'pointerlockchange', 'mousemove', 'keydown', 'keyup', 'click', 'pointerdown', 'pointercancel', 'contextmenu', 'wheel']
let canvases: Canvas[]
const canvas = () => {
  const added = new Canvas()
  canvases.push(added)
  return added as Canvas & HTMLCanvasElement
}
const listeners = () => [window, document, ...canvases].flatMap(target => TYPES.flatMap(type => getEventListeners(target, type).map(() => type))).sort()

let frames: Array<() => void>
beforeEach(() => {
  made.length = 0
  canvases = []
  frames = []
  vi.spyOn(RAPIER.World.prototype, 'free')
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1 }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), { pointerLockElement: null as unknown, createElement: canvas }))
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback))
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Locks the pointer to the canvas and moves the mouse as the browser reports it: on the canvas, then on the document */
function moveMouse(target: Canvas, movementX: number) {
  Object.assign(document, { pointerLockElement: target })
  document.dispatchEvent(new Event('pointerlockchange'))
  const event = Object.assign(new Event('mousemove'), { movementX, movementY: 0 })
  for (const on of [target, document]) for (const listener of getEventListeners(on, 'mousemove')) (listener as (event: Event) => void)(event)
}

/** An app of a page without its template: its script, with a canvas in place */
function pageApp(page: Component, props = {}) {
  const nothing = () => null
  const { createApp } = createRenderer<object, object>({
    createElement: Object, createText: Object, createComment: Object, setText: nothing, setElementText: nothing, patchProp: nothing,
    insert: nothing, parentNode: nothing, nextSibling: nothing,
    remove: () => { for (const canvas of canvases) canvas.attached = false }
  })
  const app = createApp(page, props)
  app.provide(ssrContextKey, {}) // Vitest compiles pages for the server, which asks for its context
  app.config.warnHandler = () => {} // no template
  app.mixin({ beforeMount() { this.$.setupState.canvas = canvas() } })
  return app
}

const until = (check: () => void) => vi.waitFor(check, { interval: 1, timeout: 20_000 })

/** A page of src/scenes, mounted */
async function mountPage(file: string) {
  const { default: page } = await import(/* @vite-ignore */ `../../src/scenes/${file}.vue`)
  const app = pageApp(page)
  app.mount({})
  return app
}

it('two worlds that begin at the same time start the physics engine once', async () => {
  const start = vi.fn(() => RAPIER.init())
  vi.resetModules()
  vi.doMock('@dimforge/rapier3d-compat', () => ({ default: { ...RAPIER, init: start } }))
  const { HallwayWorld } = await import('../../src/worlds/HallwayWorld.js')
  const worlds = [new HallwayWorld(canvas()), new HallwayWorld(canvas())]
  await Promise.all(worlds.map(world => world.init()))
  expect(start).toHaveBeenCalledTimes(1)
  for (const world of worlds) world.dispose()
  vi.doUnmock('@dimforge/rapier3d-compat')
  vi.resetModules()
})

describe('closing a world', () => {
  it.each(['DemoWorld01', 'DemoWorld02', 'HallwayWorld'])('leaves no listener and no WebGL context of %s', async (name) => {
    const { [name]: World } = await import(`../../src/worlds/${name}.js`)
    const world = new World(canvas())
    await world.init()
    frames.shift()!()
    expect(listeners()).toContain('resize')
    world.dispose()
    expect(listeners()).toEqual([])
    expect(made).toMatchObject([{ disposed: true, contextLost: true, drawn: 2 }])
    expect(RAPIER.World.prototype.free).toHaveBeenCalledTimes(1)
  })
})

describe('closing a page', () => {
  it.each(['gallery/DemoScene1', 'gallery/DemoScene2', 'gallery/HallwayScene', 'physics/HallwayControlScene', 'physics/HallwayControlScene02'])('leaves nothing of %s behind', async (file) => {
    const app = await mountPage(file)
    await until(() => expect(frames).toHaveLength(1))
    expect(() => moveMouse(canvases[0]!, 3)).not.toThrow()
    frames.shift()!()
    expect(listeners()).toContain('resize')
    app.unmount()
    await until(() => expect(made).toMatchObject([{ disposed: true, contextLost: true, drawn: 2 }]))
    expect(listeners()).toEqual([])
    expect(RAPIER.World.prototype.free).toHaveBeenCalledTimes(1)
    frames.shift()!() // the frame it had asked for draws nothing and asks for no other
    expect([made[0]!.drawn, frames]).toEqual([2, []])
  })

  it.each(['physics/HallwayControlScene', 'physics/HallwayControlScene02'])('leaves nothing of %s behind when it was not ready yet', async (file) => {
    const app = await mountPage(file)
    app.unmount()
    await until(() => expect(made).toMatchObject([{ disposed: true, contextLost: true, drawn: 0 }]))
    expect(RAPIER.World.prototype.free).toHaveBeenCalledTimes(1)
    expect([listeners(), frames]).toEqual([[], []])
  })
})

// How the scenes' thumbnails are drawn (src/scenes/kinds.js), which leaves nothing behind either
describe('the thumbnail', async () => {
  const { SCENE_KINDS } = await import('../../src/scenes/kinds.js')

  /** Draws it as a batch does, with the batch's renderer, which must stay usable */
  const draw = async ({ previewGenerator }: { previewGenerator(renderer: THREE.WebGLRenderer, width: number, height: number): unknown }) => {
    const batch = new THREE.WebGLRenderer({ canvas: canvas() })
    expect(await previewGenerator(batch, 300, 200)).toBe('data:image/png;base64,AAAA')
    await new Promise(resolve => setImmediate(resolve))
    expect(batch).toMatchObject({ disposed: false, contextLost: false })
    expect(RAPIER.World.prototype.free).toHaveBeenCalledTimes(1)
    expect([listeners(), frames]).toEqual([[], []])
  }

  it.each(SCENE_KINDS.gallery.scenes)('of $name is drawn with the renderer of the batch, and nothing stays behind', async (scene) => {
    await draw(scene)
    expect(made).toMatchObject([{ drawn: 1 }])
  })

  it('of the two mazes in code is drawn by their pages, with one renderer of their own, which they release', async () => {
    const [maze, maze02] = SCENE_KINDS.physics.scenes
    await draw(maze!)
    expect(made).toMatchObject([{ drawn: 0 }, { drawn: 1, disposed: true, contextLost: true }])
    vi.mocked(RAPIER.World.prototype.free).mockClear()
    await draw(maze02!)
    expect(made.slice(2)).toMatchObject([{ drawn: 0 }, { drawn: 1, disposed: true, contextLost: true }])
    // As after two frames of the page: the camera is moved from the player's eyes, 2.1 up, and the
    // player is outlined, in the first maze also its 22 boxes (12 edges and 3 axes each)
    for (const { eye } of [made[1]!, made[3]!]) expect(eye.map(x => Math.round(x * 10) / 10)).toEqual([50, 32.1, 50])
    expect(made[3]!.outlines).toBeGreaterThan(0)
    expect(made[1]!.outlines - made[3]!.outlines).toBe(22 * (12 + 3) * 2)
  })
})
