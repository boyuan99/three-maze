// The look round a maze (src/console/look.ts) on stand-ins for the page and the renderer: where it begins, what the
// mouse and the keys do, that it draws only when something has changed, and that it gives everything back. That the
// picture at the start is the stimulus window's is checked in Electron (test/render).
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { v0Physics } from '../../../src/compat/v0/index.ts'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import type { Design } from '../../../src/console/design.ts'
import { planOf } from '../../../src/console/designMap.ts'
import { createLook } from '../../../src/console/look.ts'
import type { Look, LookOptions, LookState } from '../../../src/console/look.ts'
import type { SceneNode } from '../../../src/experiment/types.ts'
import { fakeRendererClass } from '../render/fakeRenderer.ts'
import type { FakeRenderer, FakeRendererOptions } from '../render/fakeRenderer.ts'
import { allMazes, NodeImage, readMaze } from '../v0Reference/harness.ts'
import { designOf, papered, serveImages, shipped, shippedDesigns } from './designs.ts'
import { PageElement } from './pageElement.ts'

/** What the physics waits for before it says where the animal stands */
let physics = Promise.resolve()
vi.mock('../../../src/console/body.ts', async (importOriginal) => {
  const { standsAt } = await importOriginal<typeof import('../../../src/console/body.ts')>()
  return { standsAt: (maze: V0SceneConfig) => physics.then(() => standsAt(maze)) }
})

/** Frames of the page that are asked for, by their number */
const frames = new Map<number, (time: number) => void>()
let time = 0, count = 0
/** Tells the look that its element is seen or not, or has another size */
let tellSeen = (_isSeen: boolean) => {}, tellSize = () => {}
/** What watches over an element for that */
const watching = new Set<object>()
const page = Object.assign(new EventTarget(), {
  hidden: false, createElement: () => new PageElement(), createElementNS: (): EventTarget => new NodeImage()
})
let keys = new EventTarget()
/** To be closed after each test */
const looks: Look[] = []

beforeEach(() => {
  frames.clear()
  keys = new EventTarget()
  page.hidden = false
  vi.stubGlobal('window', keys)
  vi.stubGlobal('document', page)
  vi.stubGlobal('devicePixelRatio', 1)
  vi.stubGlobal('performance', { now: () => time })
  vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
    frames.set(++count, callback)
    return count
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: object[]) => void) { tellSeen = isIntersecting => callback([{ isIntersecting }]) }
    observe() { watching.add(this) }
    disconnect() { watching.delete(this) }
  })
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { tellSize = callback }
    observe() { watching.add(this) }
    disconnect() { watching.delete(this) }
  })
})
afterEach(() => {
  for (const look of looks.splice(0)) look.close()
  vi.unstubAllGlobals()
  physics = Promise.resolve()
})

const settled = () => new Promise(resolve => setTimeout(resolve, 0))
/** So many frames, each 1/60 s after the last */
async function pass(number = 1) {
  for (let n = 0; n < number; n++) {
    time += 1000 / 60
    const asked = [...frames.values()]
    frames.clear()
    for (const callback of asked) callback(time)
    await settled()
  }
}

interface Picture {
  eye: THREE.Vector3, turn: number, tilt: number, camera: THREE.PerspectiveCamera
  /** Of an experiment file: the world, and how far one sees in its fog */
  world: string, far: number | undefined
}
type Shown = { maze?: V0SceneConfig, design?: undefined } | { maze?: undefined, design: Design, world?: string, eyeHeight?: number }
const ROOM: V0SceneConfig = {
  objects: [
    { geometry: { type: 'box', width: 40, height: 1, depth: 200 }, position: { y: -0.5 }, physics: { enabled: true } },
    { geometry: { type: 'box', width: 1, height: 12, depth: 200 }, position: { x: 20.5, y: 6 }, physics: { enabled: true } }
  ]
}

/** A look on a page, the pictures that it drew, and what it told the page */
function open(options: Shown & Partial<Pick<LookOptions, 'aspect' | 'from'>> & { size?: [number, number] } & FakeRendererOptions = {}) {
  const { size = [960, 540], compiling, ...more } = options
  const { FakeWebGLRenderer, instances } = fakeRendererClass({ compiling })
  const pictures: Picture[] = [], told: LookState[] = [], lost: FakeRenderer[] = []
  class Renderer extends FakeWebGLRenderer {
    constructor(parameters: THREE.WebGLRendererParameters) {
      super(parameters)
      const fake = this as unknown as FakeRenderer
      fake.onRender = (scene, seen) => {
        if (fake.getScissorTest() || !(scene instanceof THREE.Scene)) return // the warm-up: every world in one pixel, and the shader of the skies
        const camera = (seen as THREE.PerspectiveCamera).clone()
        seen.updateWorldMatrix(true, false)
        const { x: tilt, y: turn } = new THREE.Euler().setFromRotationMatrix(seen.matrixWorld, 'YXZ')
        const eye = seen.getWorldPosition(new THREE.Vector3())
        camera.position.copy(eye)
        seen.getWorldQuaternion(camera.quaternion)
        camera.updateMatrixWorld()
        pictures.push({ eye, turn, tilt, camera, world: scene.name, far: ((scene as THREE.Scene).fog as THREE.Fog | null)?.far })
      }
    }
    override forceContextLoss() { lost.push(this as unknown as FakeRenderer) }
  }
  const place = new PageElement()
  const shown = { ...more.design ? {} : { maze: ROOM }, aspect: 16 / 9, onChange: (state: LookState) => told.push(state), WebGLRenderer: Renderer, ...more }
  const look = createLook(place as unknown as HTMLElement, shown as LookOptions)
  looks.push(look)
  const [frame] = place.children, [canvas, note] = frame!.children
  Object.assign(frame!, { clientWidth: size[0], clientHeight: size[1] })
  return { look, place, frame: frame!, canvas: canvas!, note: note!, pictures, told, lost, get renderer() { return instances[0] } }
}

/** A look that has drawn its first picture */
async function opened(...args: Parameters<typeof open>) {
  const all = open(...args)
  await vi.waitFor(async () => {
    await pass()
    expect(all.pictures).toHaveLength(1)
  }, { interval: 1, timeout: 5000 })
  return all
}

const mouse = (type: string, clientX: number, clientY: number, button = 0) => Object.assign(new Event(type), { clientX, clientY, button, pointerId: 1 })
const wheel = (deltaY: number) => Object.assign(new Event('wheel', { cancelable: true }), { deltaY })
const key = (type: string, name: string, more: object = {}) =>
  Object.assign(new Event(type, { cancelable: true }), { key: name, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...more })
/** A key that is held for some frames; the last picture then */
async function hold({ pictures }: Awaited<ReturnType<typeof opened>>, name: string, frames: number, more: object = {}) {
  const event = key('keydown', name, more)
  keys.dispatchEvent(event)
  await pass(frames)
  keys.dispatchEvent(key('keyup', name))
  await pass(2)
  return { ...pictures.at(-1)!, isUsed: event.defaultPrevented }
}
const DEGREE = Math.PI / 180

describe('at the start', () => {
  it('it stands where the animal comes to rest, sees with its eye, and has the shape of the stimulus window', async () => {
    const all = await opened({ from: 'start', maze: { ...ROOM, camera: { fov: 60 } }, aspect: 2, size: [900, 600] })
    const [{ eye, turn, tilt, camera }] = all.pictures as [Picture]
    // The ball sinks a little into the floor
    expect(eye.toArray()).toEqual([0, 0.48493, 0].map((v, axis) => expect.closeTo(v + (axis === 1 ? 3.2 : 0), 4)))
    expect([turn, tilt, camera.fov, camera.aspect]).toEqual([0, 0, 60, 2].map(v => expect.closeTo(v)))
    expect([all.canvas.width, all.canvas.height, all.canvas.style]).toEqual([900, 450, expect.objectContaining({ width: '900px', height: '450px' })])
    Object.assign(all.frame, { clientWidth: 1200, clientHeight: 300 })
    tellSize()
    await pass()
    expect([all.canvas.width, all.canvas.height]).toEqual([600, 300])
  })

  it('a drag looks about, and the arrow keys turn and walk', async () => {
    const all = await opened({ from: 'start' })
    all.frame.dispatchEvent(mouse('pointerdown', 100, 100))
    all.frame.dispatchEvent(mouse('pointermove', 200, 150))
    await pass()
    // The picture goes with the mouse: to the right and down, so the eye turns to the left and up
    expect(all.pictures.at(-1)).toMatchObject({ turn: expect.closeTo(0.3), tilt: expect.closeTo(0.15) })
    all.look.begin('start')
    expect(await hold(all, 'ArrowLeft', 30)).toMatchObject({ turn: expect.closeTo(1, 1), isUsed: true })
    all.look.begin('start')
    expect((await hold(all, 'ArrowRight', 30)).turn).toBeCloseTo(-1, 1)
    const { eye } = await hold(all, 'ArrowUp', 30)
    // To the right and ahead, 20 cm, and not into the air
    expect([eye.x, eye.z]).toEqual([expect.closeTo(20 * Math.sin(1), 0), expect.closeTo(-20 * Math.cos(1), 0)])
    expect(eye.y).toBeCloseTo(all.pictures[0]!.eye.y)
    all.frame.dispatchEvent(wheel(-500))
    await pass()
    expect(all.pictures.at(-1)!.eye).toEqual(eye)
  })

  it('it waits until it is known where the animal comes to rest', async () => {
    let begin = () => {}
    physics = new Promise(resolve => { begin = resolve })
    const all = open({ from: 'start' })
    while (all.look.state.words) await pass() // until the maze is there
    await pass(3)
    expect(all.pictures).toEqual([])
    begin()
    await settled()
    await pass()
    expect(all.pictures.map(({ eye }) => eye.y)).toEqual([expect.closeTo(3.2 + 0.48493, 4)])
  })

  it('it stands at the start too where no floor is', async () => {
    const { pictures: [first] } = await opened({ from: 'start', maze: { objects: [{ geometry: { type: 'sphere', radius: 2 }, position: { z: -9 } }] } })
    expect(first!.eye.y).toBeCloseTo(3.7)
  })
})

describe('from outside', () => {
  it.each(allMazes())('all of the maze is in the picture, as large as that goes: $name', async (maze) => {
    const config = { ...readMaze(maze), skybox: undefined }
    for (const size of [[960, 540], [300, 900]] as Array<[number, number]>) {
      const { pictures: [first], canvas } = await opened({ maze: config, size })
      expect([canvas.width, canvas.height]).toEqual(size)
      const corners = v0Physics(config).solids.flatMap(({ shape, position: [x, y, z] }) => {
        const [a, b, c] = shape.kind === 'cuboid' ? shape.halfExtents : shape.kind === 'ball' ? Array(3).fill(shape.radius) : [shape.radius, shape.halfHeight, shape.radius]
        return [x - a, x + a].flatMap(x => [y - b, y + b].flatMap(y => [z - c, z + c].map(z => new THREE.Vector3(x, y, z).project(first!.camera))))
      })
      expect(corners.every(({ x, y, z }) => Math.abs(x) < 0.93 && Math.abs(y) < 0.93 && z < 1)).toBe(true)
      expect(Math.max(...corners.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]))).toBeGreaterThan(0.9)
      expect(first!.eye.y).toBeGreaterThan(10)
    }
  })

  it('what is far away, such as mountains, does not make the maze small', async () => {
    const mountain = { geometry: { type: 'box', width: 900, height: 400, depth: 10 }, position: { z: -2000 } }
    const [plain, with_] = [await opened(), await opened({ maze: { objects: [...ROOM.objects!, mountain] } })]
    expect(with_.pictures[0]!.eye).toEqual(plain.pictures[0]!.eye)
  })

  it('a drag or the arrow keys turn it, but never so that one looks from below', async () => {
    const all = await opened(), [begun] = all.pictures as [Picture]
    const drag = async (x: number, y: number) => {
      all.frame.dispatchEvent(mouse('pointerdown', 0, 0))
      all.frame.dispatchEvent(mouse('pointermove', x, y))
      all.frame.dispatchEvent(mouse('pointerup', x, y))
      all.frame.dispatchEvent(mouse('pointermove', 900, 900)) // no button is down any more
      await pass()
      return all.pictures.at(-1)!
    }
    const dragged = await drag(100, 50)
    expect([begun.turn - dragged.turn, begun.tilt - dragged.tilt]).toEqual([expect.closeTo(0.6), expect.closeTo(0.3)])
    expect((await drag(0, -9999)).tilt).toBeGreaterThan(-4 * DEGREE)
    expect((await drag(0, -9999)).eye.y).toBeGreaterThan(0)
    expect((await drag(0, 9999)).tilt).toBeGreaterThan(-90 * DEGREE)
    all.look.begin('outside')
    const turned = await hold(all, 'ArrowRight', 30)
    expect(turned.turn - begun.turn).toBeCloseTo(1, 1)
    expect((await hold(all, 'ArrowUp', 6)).tilt).toBeCloseTo(begun.tilt - 0.2, 1)
    // Another mouse button does nothing
    all.frame.dispatchEvent(mouse('pointerdown', 0, 0, 1))
    all.frame.dispatchEvent(mouse('pointermove', 50, 0))
    const { length } = all.pictures
    await pass(3)
    expect(all.pictures).toHaveLength(length)
  })

  it('the wheel, + and - bring it nearer and farther, and Shift with the arrow keys moves it', async () => {
    const all = await opened(), middle = new THREE.Vector3(0.5, 5.5, 0), far = ({ eye }: Picture) => eye.distanceTo(middle)
    const [begun] = all.pictures as [Picture], turn = wheel(-100)
    all.frame.dispatchEvent(turn)
    await pass()
    expect(far(all.pictures.at(-1)!) / far(begun)).toBeCloseTo(Math.exp(-0.1))
    expect(turn.defaultPrevented).toBe(true)
    for (const [name, times] of [['+', 1 / 1.15], ['=', 1 / 1.15], ['-', 1.15]] as const) {
      const before = far(all.pictures.at(-1)!)
      keys.dispatchEvent(key('keydown', name))
      await pass()
      expect(far(all.pictures.at(-1)!) / before).toBeCloseTo(times)
    }
    all.look.begin('outside')
    const moved = await hold(all, 'ArrowUp', 30, { shiftKey: true })
    expect([moved.turn, moved.tilt]).toEqual([begun.turn, begun.tilt].map(v => expect.closeTo(v)))
    // To where one looks, and not down
    const way = moved.eye.clone().sub(begun.eye)
    expect(way.y).toBeCloseTo(0)
    expect(way.length() / far(begun)).toBeCloseTo(0.3, 1)
    expect(way.normalize().dot(new THREE.Vector3(-Math.sin(begun.turn), 0, -Math.cos(begun.turn)))).toBeCloseTo(1)
  })
})

describe('a world of an experiment file', () => {
  const FOG = { type: 'linear', color: '#304050', near: 5, far: 60 } as const
  const design = designOf({
    day: papered('day.png'), dusk: papered('dusk.png', { environment: { fog: FOG }, spawns: { start: { position: [2, 0, -20], heading: 90 } } })
  })
  async function openedDesign({ gone, ...options }: Extract<Shown, { design: Design }> & Partial<Pick<LookOptions, 'from'>> & { gone?: string[] }) {
    const asked = serveImages(gone), all = await opened(options)
    return { ...all, asked, first: all.pictures.splice(0)[0]! }
  }

  it('at the start: where the animal stands in it and which way it looks, with the eye of the rig', async () => {
    const all = await openedDesign({ design, from: 'start', eyeHeight: 5 })
    expect(all.first).toMatchObject({ world: 'day', turn: expect.closeTo(0), tilt: expect.closeTo(0) })
    expect(all.first.eye.toArray()).toEqual([0, 5, 0])
    all.look.begin('start', 'dusk')
    await pass(3)
    expect(all.pictures).toHaveLength(1)
    expect(all.pictures[0]).toMatchObject({ world: 'dusk', turn: expect.closeTo(Math.PI / 2), far: 60 })
    expect(all.pictures[0]!.eye.toArray()).toEqual([2, 5, -20])
    // Up goes where the animal looks, and the wheel nowhere
    const { eye } = await hold(all, 'ArrowUp', 30)
    expect([eye.x, eye.y, eye.z]).toEqual([expect.closeTo(2 - 20, 0), 5, expect.closeTo(-20)])
  })

  it('reads the images of a world when it is looked at', async () => {
    const all = await openedDesign({ design })
    expect(all.asked).toEqual(['/experiments/linear-track/day.png'])
    all.look.begin('outside', 'dusk')
    expect(all.look.state).toEqual({ from: 'outside', world: 'dusk', words: 'Loading the maze' })
    await pass(3)
    expect(all.asked).toEqual(['/experiments/linear-track/day.png', '/experiments/linear-track/dusk.png'])
    expect([all.look.state.words, all.pictures.at(-1)!.world]).toEqual(['', 'dusk'])
    // The same again needs no other picture
    all.look.begin('outside', 'dusk')
    await pass(3)
    expect(all.pictures).toHaveLength(1)
  })

  it('is seen whole from outside, also after a smaller one', async () => {
    const wing: SceneNode = { type: 'box', id: 'wing', size: [300, 1, 10], position: [157, -0.5, -40] }
    const all = await openedDesign({ design: designOf({ day: papered('day.png'), large: papered('day.png', { objects: [wing] }) }) }), seen = (camera: THREE.Camera) => new THREE.Vector3(307, 0, -40).project(camera)
    expect(Math.abs(seen(all.first.camera).x)).toBeGreaterThan(1)
    all.look.begin('outside', 'large')
    await pass(3)
    const { x, y } = seen(all.pictures.at(-1)!.camera)
    expect([Math.abs(x) < 0.93, Math.abs(y) < 0.93]).toEqual([true, true])
  })

  it('from outside without its fog, in which one would see nothing', async () => {
    const all = await openedDesign({ design, world: 'dusk' })
    expect(all.look.state).toEqual({ from: 'outside', world: 'dusk', words: '' })
    expect(all.first.far).toBeGreaterThan(1e6)
    all.look.begin('start')
    await pass(3)
    expect(all.pictures).toMatchObject([{ world: 'dusk', far: 60 }])
  })

  it('stays where it is if the experiment has no such world, and says so to whoever asked', async () => {
    const all = await openedDesign({ design, world: 'dusk' }), { state } = all.look
    expect(() => all.look.begin('start', 'dawn')).toThrow('no world "dawn"')
    await pass(3)
    expect([all.look.state, all.pictures]).toEqual([state, []])
    // One that it is given at first, or a file with a mistake, it says itself
    for (const [shown, words] of [[{ design, world: 'dawn' }, 'the experiment has no world dawn'], [{ design: { content: '{', basePath: '' } }, 'the file is no JSON. ']] as const) {
      const { look, told } = open(shown)
      await vi.waitFor(async () => {
        await pass()
        expect(look.state.words).toContain(`The maze cannot be drawn: ${words}`)
      }, { interval: 1, timeout: 5000 })
      expect(told[0]!.words).toBe('Loading the maze')
    }
  })

  it('says which of its images is missing', async () => {
    const all = await openedDesign({ design, gone: ['dusk.png'] })
    expect(all.look.state).toEqual({ from: 'outside', words: '' })
    all.look.begin('start', 'dusk')
    await pass(3)
    expect(all.look.state.words).toBe('An image could not be loaded: dusk.png. No session begins without it')
  })

  it.each(shippedDesigns)('all of its first world is in the picture, as large as that goes: %s', async (name) => {
    const { first, look } = await openedDesign({ design: shipped(name) }), { x0, x1, z0, z1 } = planOf(shipped(name)).bounds
    const corners = [x0, x1].flatMap(x => [z0, z1].map(z => new THREE.Vector3(x, 0, z).project(first.camera)))
    expect(corners.every(({ x, y, z }) => Math.abs(x) < 0.93 && Math.abs(y) < 0.93 && z < 1)).toBe(true)
    // With what stands on the floor, such as walls, it goes to the edge of the picture on one side
    expect(Math.max(...corners.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]))).toBeGreaterThan(0.6)
    look.close()
  })
})

describe('it draws only when something has changed', () => {
  it('and asks for no frame in between', async () => {
    const all = await opened()
    await pass(3)
    expect(frames.size).toBe(0)
    tellSize()
    tellSeen(true)
    all.look.begin('outside')
    await pass(3)
    expect(all.pictures).toHaveLength(1)
    all.look.begin('start')
    await pass(3)
    expect(all.pictures).toHaveLength(2)
    all.look.begin('outside')
    await pass(3)
    expect(all.pictures).toHaveLength(3)
    expect(all.pictures[2]!.eye).toEqual(all.pictures[0]!.eye)
    expect(all.renderer!.callsOf('setSize').slice(1)).toEqual([['setSize', 960, 540, false]])
  })

  it('all of the maze stays in the picture when the element gets another shape, until somebody has turned it', async () => {
    const all = await opened(), resize = async (clientWidth: number, clientHeight: number) => {
      Object.assign(all.frame, { clientWidth, clientHeight })
      tellSize()
      await pass()
      return all.pictures.at(-1)!
    }
    const [begun] = all.pictures as [Picture], narrow = await resize(300, 540)
    expect(narrow.eye.length()).toBeGreaterThan(1.5 * begun.eye.length())
    expect(narrow.camera.aspect).toBeCloseTo(300 / 540)
    all.frame.dispatchEvent(wheel(-1))
    const { eye } = await resize(960, 540)
    expect(eye.length() / narrow.eye.length()).toBeCloseTo(1, 1)
  })

  it('nothing that nobody can see, and the picture anew when it is seen again', async () => {
    const all = await opened()
    page.hidden = true
    page.dispatchEvent(new Event('visibilitychange'))
    all.look.begin('start')
    await pass(3)
    expect(all.pictures).toHaveLength(1)
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
    await pass(3)
    expect(all.pictures).toHaveLength(2)
    tellSeen(false)
    await pass(3)
    tellSeen(true)
    await pass(3)
    expect(all.pictures).toHaveLength(3)
    all.canvas.dispatchEvent(new Event('webglcontextlost'))
    await pass(2)
    expect(all.look.state.words).toBe('The graphics card has dropped the picture')
    all.canvas.dispatchEvent(new Event('webglcontextrestored'))
    await pass(2)
    expect([all.look.state.words, all.pictures.length]).toEqual(['', 4])
  })

  it('sharp on a fine screen, but with no more than four pixels for one of the page', async () => {
    for (const [ratio, width] of [[1.5, 1440], [3, 1920]] as const) {
      vi.stubGlobal('devicePixelRatio', ratio)
      const { canvas, look } = await opened()
      expect([canvas.width, canvas.style.width]).toEqual([width, '960px'])
      look.close()
    }
  })
})

describe('the keys', () => {
  it('do nothing while they belong to a field, with Ctrl, or if a part of the page has used them', async () => {
    const all = await opened()
    const field = Object.assign(new EventTarget(), { tagName: 'INPUT', type: 'text' })
    const used = key('keydown', 'ArrowUp')
    used.preventDefault()
    const events = [key('keydown', 'ArrowUp', { composedPath: () => [field] }), key('keydown', 'ArrowUp', { ctrlKey: true }), used, key('keydown', 'a')]
    for (const event of events) keys.dispatchEvent(event)
    await pass(3)
    expect(all.pictures).toHaveLength(1)
    expect(events.map(({ defaultPrevented }) => defaultPrevented)).toEqual([false, false, true, false])
  })

  it('take nobody far away in a frame that comes late', async () => {
    const all = await opened({ from: 'start' }), [begun] = all.pictures as [Picture]
    keys.dispatchEvent(key('keydown', 'ArrowUp'))
    time += 3000
    await pass()
    expect(begun.eye.z - all.pictures.at(-1)!.eye.z).toBeCloseTo(2) // that of 0.05 s
  })

  it('are let go when another window gets them', async () => {
    const all = await opened()
    keys.dispatchEvent(key('keydown', 'ArrowUp'))
    await pass(3)
    keys.dispatchEvent(new Event('blur'))
    await pass(2)
    const { length } = all.pictures
    await pass(3)
    expect(all.pictures).toHaveLength(length)
  })
})

describe('what it says', () => {
  it('that it is loading the maze, and then nothing', async () => {
    const { told, note, look } = await opened({ from: 'start' })
    expect(told).toEqual([{ from: 'start', words: 'Loading the maze' }, { from: 'start', words: '' }])
    expect(note.textContent).toBe('')
    look.begin('outside')
    expect(told.at(-1)).toEqual({ from: 'outside', words: '' })
  })

  it('which image is missing, and why a maze cannot be drawn', async () => {
    const wall = { geometry: { type: 'box' }, material: { map: 'assets/gone.jpg' } }
    const { look, note } = await opened({ maze: { _basePath: 'mazes/X/', objects: [wall] } })
    expect([look.state.words, note.textContent]).toEqual(Array(2).fill('An image could not be loaded: assets/gone.jpg'))
    const broken = open({ maze: { objects: [{ name: 'wall' } as never] }, from: 'start' })
    await vi.waitFor(async () => {
      await pass()
      expect(broken.look.state.words).toMatch(/^The maze cannot be drawn: object 0 \(wall\) has no geometry/)
    })
    expect(broken.pictures).toEqual([])
  })

  it('that the shape of the stimulus window must be a number', () => {
    expect(() => open({ aspect: NaN })).toThrow('look: aspect must be a number above 0, not NaN')
  })
})

describe('closing', () => {
  it('gives back the context and the listeners, once, and draws no more', async () => {
    const all = await opened()
    keys.dispatchEvent(key('keydown', 'ArrowUp'))
    all.look.close()
    all.look.close()
    await settled()
    const used = key('keydown', 'ArrowUp')
    keys.dispatchEvent(used)
    all.frame.dispatchEvent(wheel(5))
    all.look.begin('start')
    await pass(3)
    expect(used.defaultPrevented).toBe(false)
    expect([all.pictures.length, all.place.children.length, all.lost]).toEqual([1, 0, [all.renderer]])
  })

  it('leaves nothing that watches over the page, and no frame that is asked for later', async () => {
    const all = await opened()
    await pass(2)
    all.look.close()
    tellSize()
    all.look.begin('start')
    expect([watching.size, frames.size]).toEqual([0, 0])
  })

  it('works while it is still loading', async () => {
    const all = open()
    all.look.close()
    const asked = count
    await new Promise(resolve => setTimeout(resolve, 100))
    await pass(5)
    expect([all.renderer, all.pictures.length, count]).toEqual([undefined, 0, asked])
  })
})
