// The animal's view (src/console/liveView.ts) on stand-ins for the page and the renderer, in virtual time:
// what it draws and when, how it says that it is not live, how it makes way for the stimulus, and that it
// gives everything back. That the picture is the stimulus window's is checked in Electron (test/render).
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import type { Design } from '../../../src/console/design.ts'
import { createLiveView } from '../../../src/console/liveView.ts'
import type { LiveState, LiveView, LiveViewOptions } from '../../../src/console/liveView.ts'
import type { PositionRow } from '../../../src/console/plan.ts'
import type { Action, Light, Task } from '../../../src/experiment/types.ts'
import { FakeRenderer, fakeRendererClass } from '../render/fakeRenderer.ts'
import type { FakeRendererOptions } from '../render/fakeRenderer.ts'
import { allMazes, NodeImage, readMaze } from '../v0Reference/harness.ts'
import { designOf, fileOf, papered, serveImages, shipped, shippedDesigns } from './designs.ts'
import { PageElement } from './pageElement.ts'

/** Tells the views that watch it whether they can be seen */
let watched: Array<(seen: boolean) => void> = []
const page = { hidden: false, createElement: () => new PageElement(), createElementNS: (): EventTarget => new NodeImage() }
const START = Date.UTC(2026, 11, 25)

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] })
  watched = []
  page.hidden = false
  vi.stubGlobal('document', page)
  vi.stubGlobal('IntersectionObserver', class {
    tell: (seen: boolean) => void
    constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
      this.tell = isIntersecting => callback([{ isIntersecting: !isIntersecting }, { isIntersecting }]) // the newest last
    }
    observe() { watched.push(this.tell) }
    disconnect() { watched = watched.filter(tell => tell !== this.tell) }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const ROOM: V0SceneConfig = { name: 'Room', objects: [{ geometry: { type: 'box', width: 20, height: 1, depth: 20 } }] }
interface Picture {
  ms: number, eye: [number, number, number], heading: number
  /** Of an experiment file: the world, and the colour over it with its share */
  world: string, over: [color: string, share: number] | null
}
type Shown = { maze: V0SceneConfig } | { design: Design, eyeHeight?: number }

/** A view on a page, the pictures that it drew, and what it told the page */
function open(maze: V0SceneConfig | { design: Design, eyeHeight?: number } = ROOM, options: { aspect?: number } & FakeRendererOptions = {}) {
  const { aspect = 16 / 9, ...rendererOptions } = options, shown: Shown = 'design' in maze ? maze as { design: Design } : { maze: maze as V0SceneConfig }
  const { FakeWebGLRenderer, instances } = fakeRendererClass(rendererOptions)
  const pictures: Picture[] = [], told: LiveState[] = [], lost: FakeRenderer[] = []
  class Renderer extends FakeWebGLRenderer {
    constructor(parameters: THREE.WebGLRendererParameters) {
      super(parameters)
      const fake = this as unknown as FakeRenderer
      fake.onRender = (scene, camera) => {
        if (fake.getScissorTest() || !(scene instanceof THREE.Scene)) return // the warm-up: every world in one pixel, and the shader of the skies
        if (scene.name === 'transition colour') {
          const { color, share } = ((scene.children[0] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms
          pictures.at(-1)!.over = [`#${color!.value.getHexString(THREE.LinearSRGBColorSpace)}`, share!.value]
          return
        }
        const { x, y, z } = camera.getWorldPosition(new THREE.Vector3())
        const ahead = camera.getWorldDirection(new THREE.Vector3())
        pictures.push({ ms: Date.now() - START, eye: [x, y, z], heading: Math.atan2(-ahead.x, -ahead.z), world: scene.name, over: null })
      }
    }
    /** A picture of nothing but a colour */
    override clear() {
      const color = this.getClearColor(new THREE.Color()).getHexString()
      pictures.push({ ms: Date.now() - START, eye: [NaN, NaN, NaN], heading: NaN, world: '', over: [`#${color}`, 1] })
    }
    override forceContextLoss() { lost.push(this as unknown as FakeRenderer) }
  }
  const place = new PageElement()
  const view = createLiveView(place as unknown as HTMLElement, {
    ...shown, aspect, onChange: state => told.push(state), WebGLRenderer: Renderer
  } as LiveViewOptions)
  const [frame] = place.children, [canvas, note] = frame!.children
  return { view, place, canvas: canvas!, note: note!, pictures, told, lost, get renderer() { return instances[0] } }
}

/** A view whose maze is loaded, and that nobody has sent a position */
async function opened(...args: Parameters<typeof open>) {
  const all = open(...args)
  await loaded()
  expect(all.view.state).toEqual(not('No position yet'))
  return all
}
/** The code for experiment files comes when it is needed, which virtual time does not wait for */
async function loaded() {
  await vi.dynamicImportSettled()
  await pass(100)
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/** A position made now */
const now = (x: number, z: number, heading = 0, y = 0.5, trial = 1): PositionRow => [Date.now(), x, z, y, heading, trial]
/** The animal runs for some time, a position every 50 ms, sent two at a time as the backend does */
async function run(view: LiveView, ms: number, at: (t: number) => PositionRow) {
  for (let t = 0; t < ms; t += 100) {
    const first = at(t)
    await pass(50)
    view.addPositions([first, at(t + 50)])
    await pass(50)
  }
}
const ahead = (view: LiveView, ms: number) => run(view, ms, t => now(0, -t / 100))
const live = { isLive: true, isOn: true, words: '' }
const not = (words: string, isOn = true) => ({ isLive: false, isOn, words })

describe('the picture', () => {
  it("is drawn with the stimulus window's renderer settings and camera, small, in its proportions", async () => {
    const maze = { ...readMaze(allMazes().find(({ name }) => name === 'LCorridor')!), camera: { fov: 60 } }
    const { view, renderer, pictures, canvas, place } = await opened(maze, { aspect: 1440 / 900 })
    expect(renderer!.parameters).toMatchObject({ canvas, antialias: true, toneMapping: THREE.ACESFilmicToneMapping })
    expect(renderer!.shadowMap.enabled).toBe(true)
    expect([canvas.width, canvas.height]).toEqual([576, 360])
    // On the page it is as wide as its element, so the renderer gives it no size there
    expect(renderer!.callsOf('setSize')).toEqual([['setSize', 576, 360, false]])
    expect(place.children[0]!.style.cssText).toContain('aspect-ratio: 1.6;')
    view.addPositions([now(3, -30, 0.6, 0.45)])
    await pass(300)
    expect(pictures).toMatchObject([{ eye: [3, expect.closeTo(3.65, 6), -30], heading: expect.closeTo(0.6, 6) }])
    const camera = renderer!.callsOf('render')[0]![2] as THREE.PerspectiveCamera
    expect([camera.fov, camera.aspect, camera.near, camera.far]).toEqual([60, 1.6, 0.1, 1000])
  })

  it.each([[1920 / 1080, 640, 360], [32 / 9, 640, 180], [4 / 3, 480, 360], [9 / 16, 203, 360]])(
    'fits 640 x 360 at an aspect of %f', async (aspect, width, height) => {
      const { canvas } = await opened(ROOM, { aspect })
      expect([canvas.width, canvas.height]).toEqual([width, height])
    })

  /** Positions as they come from a real session: made at uneven times, sent every 100 ms */
  async function uneven(view: LiveView, count: number, at: (i: number) => PositionRow) {
    const waiting: PositionRow[] = []
    for (let i = 0; i < count; i++) {
      waiting.push(at(i))
      await pass(35 + 31 * i % 29)
      if (i % 2) view.addPositions(waiting.splice(0))
    }
  }

  it('shows where the animal was 200 ms ago, between two positions too, so that it moves evenly', async () => {
    const { view, pictures } = await opened()
    const placeAt = (ms: number) => [ms / 200, -ms / 100, ms / 9000, -ms / 500] as const
    await uneven(view, 60, () => now(...placeAt(Date.now() - START)))
    expect(pictures.length).toBeGreaterThan(50)
    for (const [i, { ms, eye: [x, y, z], heading }] of pictures.entries()) {
      expect([x, z, heading, y - 3.2]).toEqual(placeAt(ms - 200).map(value => expect.closeTo(value, 6)))
      if (i) expect(ms - pictures[i - 1]!.ms).toBe(50)
    }
  })

  it('goes straight to where the animal is put, without a picture on the way', async () => {
    const { view, pictures } = await opened()
    // The end of each trial at 70, then the start; and turned at the start
    await uneven(view, 60, i => i % 10 < 5 ? now(5, -70, 1) : i < 30 ? now(0, 0, 1) : now(5, -70, 2.5))
    expect(new Set(pictures.map(({ eye: [x, , z], heading }) => `${x} ${z} ${heading.toFixed(3)}`)))
      .toEqual(new Set(['5 -70 1.000', '0 0 1.000', '5 -70 2.500']))
  })

  it('shows no way back to the start after a long reward either, while no position comes', async () => {
    const { view, pictures } = await opened()
    // The trial ends 40 cm from the start, and the valve is open for 300 ms
    await run(view, 500, t => now(0, -30 - t / 50))
    await pass(250)
    await run(view, 500, () => now(0, 0, 0, 0.5, 2))
    await pass(300)
    const last = pictures.findIndex(({ eye: [, , z] }) => z > -30)
    expect(pictures.slice(last).map(({ eye: [, , z] }) => z)).toEqual([0])
  })

  it('draws at most 20 a second, however many positions come, and none while the animal stands still', async () => {
    const { view, pictures } = await opened()
    for (let i = 0; i < 300; i++) {
      view.addPositions([now(0, -i / 10)])
      await pass(10)
    }
    const { length } = pictures
    expect(length).toBeGreaterThan(50)
    expect(length).toBeLessThanOrEqual(61)
    await run(view, 1000, () => now(0, -30))
    const still = pictures.length
    await run(view, 3000, () => now(0, -30))
    expect(pictures.length).toBe(still)
    expect(view.state).toEqual(live)
  })

  it('misses no picture because the one before came late', async () => {
    const { view, pictures } = await opened()
    for (let i = 0; i < 40; i++) {
      view.addPositions([now(0, -i)])
      // The browser runs every second tick 8 ms late: its clock is ahead then
      vi.setSystemTime(Date.now() + (i % 2 ? -8 : 8))
      await pass(50)
    }
    expect(pictures.length).toBeGreaterThan(33)
  })

  it('draws the shadows once, because nothing in the maze moves', async () => {
    const { renderer, view } = await opened()
    await ahead(view, 500)
    expect(renderer!.writes).toEqual([
      ['shadowMap.enabled', true], ['shadowMap.autoUpdate', false], ['shadowMap.needsUpdate', true]
    ])
  })
})

describe('what the view says', () => {
  it('says nothing over a live picture, and before it what it waits for', async () => {
    const { view, told, note, canvas } = open()
    expect(view.state).toEqual(not('Loading the maze'))
    await pass(100)
    expect(view.state).toEqual(not('No position yet'))
    expect([note.textContent, note.style.placeContent]).toEqual(['No position yet', 'center'])
    view.addPositions([now(0, 0)])
    await pass(150)
    expect(view.state).toEqual(not('No position yet')) // it is not due, so there is no picture
    await ahead(view, 300)
    expect(view.state).toEqual(live)
    expect([note.textContent, note.style.placeContent, canvas.style.opacity]).toEqual(['', 'end center', '1'])
    expect(told).toEqual([not('Loading the maze'), not('No position yet'), live])
  })

  it('dims the picture and counts the seconds when no position comes for one', async () => {
    const { view, note, canvas, pictures } = await opened()
    await ahead(view, 1000)
    const { length } = pictures
    await pass(900)
    expect(view.state).toEqual(live)
    await pass(200)
    expect([note.textContent, canvas.style.opacity]).toEqual(['No position for 1 s', '0.25'])
    await pass(4000)
    expect(view.state).toEqual(not('No position for 5 s'))
    expect(pictures.length - length).toBeLessThan(6) // those that were still due
    await ahead(view, 300)
    expect(view.state).toEqual(live)
  })

  it('is black while the stimulus is, and draws nothing', async () => {
    const { view, canvas, pictures } = await opened()
    await ahead(view, 500)
    view.setStatus({ state: 'running', blank: true })
    expect([view.state, canvas.style.opacity]).toEqual([not('The stimulus is black'), '0'])
    const { length } = pictures
    await ahead(view, 500)
    expect(pictures.length).toBe(length)
    view.setStatus({ state: 'running', blank: false })
    await ahead(view, 200)
    expect([view.state, canvas.style.opacity]).toEqual([live, '1'])
    expect(pictures.length).toBeGreaterThan(length)
  })

  it('says that it is off, does nothing then, and goes on where the animal is', async () => {
    const { view, pictures, told } = await opened()
    await ahead(view, 500)
    view.setOn(false)
    expect(view.state).toEqual(not('Switched off', false))
    const { length } = pictures
    await ahead(view, 5000)
    expect(pictures.length).toBe(length)
    view.setOn(true)
    await run(view, 200, () => now(7, 7))
    await pass(200)
    expect(view.state).toEqual(live)
    expect(pictures.at(-1)!.eye).toEqual([7, expect.closeTo(3.7, 6), 7])
    expect(told.map(({ isOn }) => isOn)).toEqual([true, true, true, false, true])
  })

  it('asks nothing of the graphics card while it is off, or out of sight, from the start', async () => {
    const switches: Array<(view: LiveView, on: boolean) => void> = [(view, on) => view.setOn(on), (_view, on) => { page.hidden = !on }]
    for (const turn of switches) {
      const all = open()
      turn(all.view, false)
      await ahead(all.view, 1000)
      expect(all.renderer).toBeUndefined()
      turn(all.view, true)
      await ahead(all.view, 500)
      expect(all.view.state).toEqual(live)
      all.view.close()
    }
  })

  it('says that the session is over', async () => {
    const { view } = await opened()
    await ahead(view, 500)
    for (const state of ['ended', 'failed']) {
      view.setStatus({ state })
      expect(view.state).toEqual(not('The session is over'))
    }
  })

  it('says why a maze cannot be drawn, and goes on telling the page whether it is on', async () => {
    const { view, told } = open({ objects: [{ name: 'wall' } as never] })
    await pass(100)
    expect(view.state.isLive).toBe(false)
    expect(view.state.words).toMatch(/^The maze cannot be drawn: object 0 \(wall\) has no geometry/)
    view.setOn(false)
    expect(told.at(-1)).toEqual({ ...told.at(-2), isOn: false })

    const compiling = Promise.reject(new Error('the driver gave up'))
    compiling.catch(() => {})
    const broken = open(ROOM, { compiling })
    await pass(100)
    expect(broken.view.state).toEqual(not('The maze cannot be drawn: the driver gave up'))
  })

  it('names an image that is missing: the stimulus has a plain colour there, and so has the view', async () => {
    const wall = { geometry: { type: 'box' }, material: { map: 'assets/gone.jpg' } }
    const { view } = open({ _basePath: 'mazes/X/', objects: [wall, wall] })
    const missing = 'An image could not be loaded: assets/gone.jpg'
    await pass(100)
    expect(view.state).toEqual(not(`No position yet. ${missing}`))
    await ahead(view, 500)
    expect(view.state).toEqual({ isLive: true, isOn: true, words: missing })
  })

  it('stops at an error while drawing, and says it', async () => {
    const all = await opened()
    let tries = 0
    all.renderer!.onRender = () => {
      tries++
      throw new Error('out of memory')
    }
    await ahead(all.view, 1000)
    expect(all.view.state).toEqual(not('The maze cannot be drawn: out of memory'))
    expect(tries).toBe(1)
  })

  it('draws the picture and its shadows again after the graphics card has dropped them', async () => {
    const { view, canvas, pictures, renderer } = await opened()
    await run(view, 500, () => now(1, 1))
    canvas.dispatchEvent(new Event('webglcontextlost'))
    const { length } = pictures
    await run(view, 500, () => now(2, 2))
    expect(view.state).toEqual(not('The graphics card has dropped the picture'))
    expect(pictures.length).toBe(length)
    renderer!.writes.length = 0
    await run(view, 300, () => now(1, 1)) // where it was in the last picture
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    await run(view, 200, () => now(1, 1))
    expect(view.state).toEqual(live)
    expect(renderer!.writes).toEqual([['shadowMap.needsUpdate', true]])
    expect(pictures.slice(length).map(({ eye: [x] }) => x)).toEqual([1])
  })
})

describe('making way for the stimulus', () => {
  /** Pictures a second while the animal runs */
  async function speed({ view, pictures }: Awaited<ReturnType<typeof opened>>) {
    await ahead(view, 300) // the first positions are due later
    const { length } = pictures
    await ahead(view, 2000)
    return (pictures.length - length) / 2
  }
  const late = (lateFrames: number) => ({ state: 'running', window: { lateFrames } })
  const SLOW = '5 pictures a second, because the stimulus had late frames'
  const OFF = 'Switched off, because the stimulus had late frames'

  it('does not count the late frames from before it was there', async () => {
    const all = await opened()
    all.view.setStatus(late(12))
    all.view.setStatus(late(12))
    expect(await speed(all)).toBeCloseTo(20, 0)
    expect(all.view.state).toEqual(live)
  })

  it('slows down at late frames, and switches itself off if they go on', async () => {
    const all = await opened()
    all.view.setStatus(late(0))
    all.view.setStatus(late(1))
    expect(await speed(all)).toBeCloseTo(5, 0)
    expect(all.view.state).toEqual({ isLive: true, isOn: true, words: SLOW })
    all.view.setStatus(late(3))
    expect(all.told.at(-1)).toEqual(not(OFF, false))
    expect(await speed(all)).toBe(0)
    all.view.setStatus(late(9)) // not its fault
    expect(all.view.state).toEqual(not(OFF, false))
    // Nor has it anything to do with it if the operator has switched it off
    all.view.setOn(true)
    all.view.setOn(false)
    all.view.setStatus(late(10))
    expect(all.view.state).toEqual(not('Switched off', false))
    // Switched on, it starts anew
    all.view.setOn(true)
    expect(await speed(all)).toBeCloseTo(20, 0)
    expect(all.view.state).toEqual(live)
    all.view.setStatus(late(11))
    expect(all.view.state.words).toBe(SLOW)
  })

  it('stays slow, but on, if a late frame comes only now and then', async () => {
    const all = await opened()
    for (let n = 0; n < 4; n++) {
      // The same number comes once a second until there is a new one
      for (let i = 0; i < 61; i++) {
        all.view.setStatus(late(n))
        expect(all.view.state.isOn).toBe(true)
        await pass(1000)
      }
    }
    expect(await speed(all)).toBeCloseTo(5, 0)
    // Fewer than before: another session has begun, whose first one that is
    all.view.setStatus(late(0))
    all.view.setStatus(late(1))
    expect(all.view.state.isOn).toBe(true)
    // The minute counts from the last one
    await pass(30_000)
    all.view.setStatus(late(2))
    expect(all.view.state).toEqual(not(OFF, false))
  })

  it('draws nothing that nobody can see, and the picture anew when it is seen again', async () => {
    const all = await opened()
    await run(all.view, 500, () => now(0, -3))
    const showWindow = (seen: boolean) => { page.hidden = !seen }
    const scrollTo = (seen: boolean) => { for (const tell of watched) tell(seen) }
    for (const show of [showWindow, scrollTo]) {
      show(false)
      expect(await speed(all)).toBe(0)
      await run(all.view, 300, () => now(0, -3))
      show(true)
      const { length } = all.pictures
      await run(all.view, 300, () => now(0, -3))
      expect(all.pictures.length - length).toBe(1)
    }
  })
})

describe('an experiment file', () => {
  /** What the task does at the end of the first world */
  const going = (...actions: Action[]): Task => ({
    stateMachine: { initial: 'run', states: { run: { on: { 'enter:goal': actions.map(action => ({ do: [action] })) } } } }
  })
  const worlds = { day: papered('day.png'), dusk: papered('dusk.png'), night: papered('night.png') }
  const FADE = { type: 'fade', duration: 1, color: '#204060' } as const, BLANK = { type: 'blank', duration: 0.6 } as const
  /** A session that goes from day to dusk in one way, and from there to the night in two */
  const design = designOf(worlds, going({ switchWorld: { world: 'dusk', transition: FADE } }, { switchWorld: 'night' }, { switchWorld: { world: 'night', transition: BLANK } }))
  let asked: string[] = []
  const imagesAsked = () => asked.map(url => url.replace('/experiments/linear-track/', ''))

  /** A view with a design that is ready, and that nobody has sent a position */
  async function openedDesign(shown: Design = design, { eyeHeight, gone }: { eyeHeight?: number, gone?: string[] } = {}) {
    asked = serveImages(gone)
    const all = await opened({ design: shown, eyeHeight })
    all.pictures.length = 0 // the warm-up leaves the canvas black
    return all
  }
  /** For some time a row every 50 ms, sent two at a time, in a world: at x = 0 and so far ahead */
  const stay = async (view: LiveView, ms: number, world: string | undefined, z = 0) => {
    for (let t = 0; t < ms; t += 100) {
      const first = now(0, z, 0, 0)
      await pass(50)
      view.addPositions([first, now(0, z, 0, 0)], world)
      await pass(50)
    }
  }
  const drawnAfter = (pictures: Picture[], ms: number) => pictures.filter(picture => picture.ms >= ms)
  /** The worlds and colours of some pictures, each once and in order */
  const course = (pictures: Picture[]) => pictures.map(({ world, over }) => over ? `${world || 'only'} under ${over[0]}` : world).filter((what, i, all) => what !== all[i - 1])

  it("is drawn as the stimulus draws it: by the file's settings, from the eye of the rig above the feet", async () => {
    const { view, renderer, pictures, canvas, lost } = await openedDesign({ ...design, content: { ...design.content as object, renderer: { antialias: false, shadows: true } } }, { eyeHeight: 4.5 })
    expect(renderer!.parameters).toMatchObject({ canvas, antialias: false })
    expect([renderer!.shadowMap.enabled, renderer!.toneMapping, canvas.width, canvas.height]).toEqual([true, THREE.NoToneMapping, 640, 360])
    view.addPositions([now(3, -30, 0.6, 0.25)])
    await pass(300)
    expect(pictures).toEqual([{ ms: expect.any(Number), eye: [3, 4.75, -30], heading: expect.closeTo(0.6, 6), world: 'day', over: null }])
    expect(view.state).toEqual(live)
    view.close()
    await pass(0)
    expect([lost, renderer!.callsOf('dispose').length]).toEqual([[renderer], 1])
  })

  it('reads the images of a world when the animal is on its way there, and of no other', async () => {
    const { view } = await openedDesign()
    expect(imagesAsked()).toEqual(['day.png'])
    await stay(view, 500, 'day')
    expect(imagesAsked()).toEqual(['day.png'])
    view.addEvents([{ t: Date.now(), kind: 'world_switch', to: 'dusk', spawn: 'start', transition: { type: 'cut' } }])
    expect(imagesAsked()).toEqual(['day.png', 'dusk.png'])
    await stay(view, 500, 'dusk')
    await stay(view, 500, 'day')
    expect(imagesAsked()).toEqual(['day.png', 'dusk.png'])

    // Nor of one in which it was before the view was opened, though the link tells of all changes since the session began
    const later = await openedDesign()
    later.view.addEvents([wayTo('night', 'fade', 1, Date.now() - 60_000)])
    await stay(later.view, 500, 'day')
    expect(imagesAsked()).toEqual(['day.png'])
  })

  it('reads and uploads nothing for a world while it is off, or out of sight, and does when somebody looks again', async () => {
    const switches: Array<(view: LiveView, on: boolean) => void> = [(view, on) => view.setOn(on), (_view, on) => { page.hidden = !on }]
    for (const turn of switches) {
      const { view, renderer, pictures } = await openedDesign(), uploads = () => renderer!.callsOf('initTexture').length
      await stay(view, 500, 'day')
      const { length } = pictures, before = uploads()
      turn(view, false)
      view.addEvents([wayTo('dusk', 'cut')])
      await stay(view, 500, 'dusk')
      await stay(view, 500, 'night')
      expect([imagesAsked(), uploads(), pictures.length]).toEqual([['day.png'], before, length])
      turn(view, true)
      await stay(view, 300, 'night')
      expect([imagesAsked(), pictures.at(-1)!.world, view.state]).toEqual([['day.png', 'night.png'], 'night', live])
    }
  })

  /** The event of a way to the start of another world, as the link has it */
  const wayTo = (world: string, type: 'cut' | 'blank' | 'fade', seconds = 0, t = Date.now()) =>
    ({ t, kind: 'world_switch', to: world, spawn: 'start', transition: { type, ...type !== 'cut' && { duration_us: 1e6 * seconds, color: '#ffffff' } } })

  // The runtime hears of it after the sample at which it happened, and the next position may be closer to that sample
  it.each([0, 15, 90])('shows the way from one world to another as the stimulus does, when the link has told of it, %i ms after it began', async (late) => {
    const { view, pictures, told, canvas } = await openedDesign()
    await stay(view, 500, 'day', -70)
    const t = Date.now()
    view.addEvents([{ t, kind: 'reward' }, wayTo('night', 'fade', 1, t + late)])
    view.addPositions([now(0, -70, 0, 0)], 'day')
    await pass(5)
    view.addPositions([now(0, -5, 0, 0)], 'night')
    await pass(15)
    await stay(view, 2000, 'night', -5)
    // The view is 200 ms behind. In the first half the old world goes under the colour, from where the animal was in it last
    const from = t - START + 200, on = drawnAfter(pictures, from)
    expect(course(on)).toEqual(['day', 'day under #ffffff', 'only under #ffffff', 'night under #ffffff', 'night'])
    for (const { ms, world, over, eye: [, , z] } of on) {
      const half = (ms - from) / 500
      expect([over?.[1] ?? 0, z]).toEqual([expect.closeTo(1 - Math.abs(1 - half), 5), world === 'day' ? -70 : world ? -5 : NaN])
    }
    expect(on.map(({ ms }) => ms - from)).toEqual(Array.from({ length: 21 }, (_, i) => 50 * i))
    // Then there is nothing more to draw, for the animal stands still
    expect(told.slice(-3)).toEqual([live, { ...live, words: 'On the way to the world night' }, live])
    expect(canvas.style.opacity).toBe('1')
  })

  it('shows the animal running on where the world changes around it, at once and under a fade', async () => {
    const { view, pictures } = await openedDesign()
    /** 20 cm/s ahead. The world changes at a position. The runtime hears of it 20 ms later, and the link tells it before the next one */
    const runs = async (ms: number, world: string, change?: { ms: number, to: string, transition: { type: string, duration_us?: number, color?: string } }) => {
      let here = world
      for (let t = 0; t < ms; t += 50) {
        view.addPositions([now(0, -(Date.now() - START) / 50, 0, 0)], here)
        await pass(20)
        if (change?.ms === t) {
          view.addEvents([{ t: Date.now(), kind: 'world_switch', to: change.to, transition: change.transition }])
          here = change.to
        }
        await pass(30)
      }
    }
    /** The pictures of some time, each with that of the animal, 0.2 s before */
    const between = (from: number, to: number) => pictures.map(({ ms, ...picture }) => ({ ms: ms - 200, ...picture })).filter(({ ms }) => ms >= from && ms < to)
    await pass(15) // so that every picture is of a moment between two positions, and one of that between the change and the first in the new world
    const begins = Date.now() - START
    await runs(1000, 'day', { ms: 500, to: 'dusk', transition: { type: 'cut' } })
    const cut = begins + 500, on = Date.now() - START
    await runs(2000, 'dusk', { ms: 300, to: 'night', transition: { type: 'fade', duration_us: 1_000_000, color: '#ffffff' } })
    const fade = on + 300
    // Every picture from where the animal was then, without a stop or a jump, whatever the world
    const all = between(begins, on + 1700)
    expect(all.length).toBeGreaterThan(50)
    for (const { ms, eye: [, , z], over } of all) if (over?.[1] !== 1) expect([ms, z]).toEqual([ms, expect.closeTo(-ms / 50, 6)])
    for (const { ms, world } of between(begins, fade)) expect([ms, world]).toEqual([ms, ms < cut ? 'day' : 'dusk'])
    // The old world goes under the colour while the animal runs on in it, the new one comes out of it
    for (const { ms, world, over } of between(fade, fade + 1300)) {
      const half = (ms - fade) / 500
      expect([ms, over?.[1] ?? 0]).toEqual([ms, expect.closeTo(Math.max(0, 1 - Math.abs(1 - half)), 5)])
      if (over?.[1] !== 1) expect([ms, world]).toEqual([ms, half < 1 ? 'dusk' : 'night'])
    }
  })

  it('shows it right too when the view is switched on, or opened, while the animal is on its way', async () => {
    const { view, pictures } = await openedDesign()
    await stay(view, 500, 'day')
    view.setOn(false)
    await stay(view, 500, 'day', -70)
    view.addEvents([{ t: Date.now(), kind: 'world_switch', to: 'night', spawn: 'start', transition: { type: 'fade', duration_us: 2_000_000, color: '#ffffff' } }])
    await pass(10)
    await stay(view, 400, 'night', -5)
    view.setOn(true)
    const { length } = pictures
    await stay(view, 2000, 'night', -5)
    expect(course(pictures.slice(length))).toEqual(['day under #ffffff', 'only under #ffffff', 'night under #ffffff', 'night'])
    expect(pictures[length]!.eye).toEqual([0, 3.7, -70])

    // What it saw before the first position nobody knows
    const later = await openedDesign()
    later.view.addEvents([{ t: Date.now(), kind: 'world_switch', to: 'night', spawn: 'start', transition: { type: 'fade', duration_us: 1_000_000, color: '#ffffff' } }])
    await pass(10)
    await stay(later.view, 2000, 'night', -5)
    expect(course(later.pictures)).toEqual(['only under #ffffff', 'night under #ffffff', 'night'])
  })

  it('cuts to another world with the first position there, and shows no place between the two', async () => {
    const { view, pictures } = await openedDesign(), at = (z: number) => now(0, z, 0, 0)
    await stay(view, 500, 'day', -5)
    await pass(30) // so that the pictures lie between the positions
    const t = Date.now()
    view.addPositions([at(-5.5)], 'day')
    view.addEvents([wayTo('night', 'cut', 0, t + 10)])
    await pass(80)
    view.addPositions([at(-6)], 'night')
    const { length } = pictures
    await pass(300)
    const drawn = pictures.slice(length).map(({ ms, world, eye: [, , z] }) => [ms - (t - START) - 200, world, z])
    expect(drawn.slice(-2)).toEqual([[20, 'day', -5.5], [120, 'night', -6]])
    expect(view.state).toEqual(live)
  })

  it('counts the way from the event if there is no position from shortly before it', async () => {
    const { view, pictures } = await openedDesign()
    await stay(view, 500, 'day', -70)
    await pass(700)
    const { length } = pictures
    view.addEvents([wayTo('night', 'fade', 0.6)])
    await stay(view, 1500, 'night', -5)
    expect(course(pictures.slice(length))).toEqual(['day', 'day under #ffffff', 'only under #ffffff', 'night under #ffffff', 'night'])
  })

  it('shows the world that the animal has left also if nobody looked while it was there, but does not read its images for nothing', async () => {
    // Switched on in the first half of the fade, and in the second, when nothing of that world is seen any more
    for (const [after, shown, images] of [
      [400, ['dusk under #ffffff', 'only under #ffffff', 'night under #ffffff', 'night'], ['day.png', 'dusk.png', 'night.png']],
      [1400, ['night under #ffffff', 'night'], ['day.png', 'night.png']]
    ] as const) {
      const { view, pictures } = await openedDesign()
      await stay(view, 500, 'day')
      view.setOn(false)
      await stay(view, 500, 'dusk', -70)
      view.addEvents([wayTo('night', 'fade', 2)])
      await pass(10)
      await stay(view, after, 'night', -5)
      view.setOn(true)
      const { length } = pictures
      await stay(view, 2000, 'night', -5)
      expect([course(pictures.slice(length)), imagesAsked().sort()]).toEqual([shown, images])
      expect(pictures[length]!.eye[2]).toBe(shown.length === 4 ? -70 : -5)
    }

    // Opened just before the change, and ready in the middle of the way
    asked = serveImages()
    const { view, pictures } = open({ design })
    view.addPositions([now(0, -70, 0, 0)])
    view.setStatus({ state: 'running', world: 'dusk' })
    view.addEvents([wayTo('night', 'fade', 2)])
    await pass(300)
    view.addPositions([now(0, -5, 0, 0)], 'night')
    await loaded()
    pictures.length = 0
    await stay(view, 2500, 'night', -5)
    expect([course(pictures), imagesAsked().sort()]).toEqual([['dusk under #ffffff', 'only under #ffffff', 'night under #ffffff', 'night'], ['dusk.png', 'night.png']])
  })

  it('takes it from the task if nobody has told, as long as that leaves no doubt', async () => {
    const { view, pictures } = await openedDesign()
    await stay(view, 500, 'day', -70)
    await stay(view, 1500, 'dusk')
    expect(course(pictures)).toEqual(expect.arrayContaining(['day', 'day under #204060', 'dusk under #204060', 'dusk']))
    const { length } = pictures
    await stay(view, 1500, 'night')
    expect(course(pictures.slice(length))).toEqual(['night'])
    // Also that the animal stays where it is
    const around = await openedDesign(designOf(worlds, going({ switchWorld: { world: 'dusk', keep: 'pose', transition: FADE } })))
    await stay(around.view, 500, 'day', -70)
    around.pictures.length = 0
    for (let t = 0; t < 400; t += 50) {
      around.view.addPositions([now(0, -70 - t / 50, 0, 0)], 'dusk')
      await pass(50)
    }
    const faded = around.pictures.filter(({ world, over }) => world === 'day' && over)
    expect(new Set(faded.map(({ eye: [, , z] }) => z)).size).toBeGreaterThan(3)
  })

  it('shows a way back into the world where it is, and one of which the event comes after the positions', async () => {
    const { view, pictures } = await openedDesign()
    await stay(view, 500, 'dusk', -70)
    let { length } = pictures
    const white = { type: 'blank', duration_us: 300_000, color: '#ffffff' }, begun = Date.now()
    // With the event come positions from before it: the animal was still on its way then
    await pass(150)
    view.addEvents([wayTo('dusk', 'blank', 0.3, begun + 110)])
    view.addPositions([50, 100, 150].map(ms => [begun + ms, 0, ms < 150 ? -70 - ms / 50 : 0, 0, 0, 1] as const), 'dusk')
    await stay(view, 1000, 'dusk')
    const back = pictures.slice(length).filter(({ ms }) => ms > begun - START + 200)
    expect([course(back), back[0]!.eye[2]]).toEqual([['dusk', 'only under #ffffff', 'dusk'], -71])
    // The runtime hears of a change after it has happened. The animal is at the start already with the next position
    length = pictures.length
    view.addPositions([now(0, -70, 0, 0)], 'dusk')
    await pass(50)
    view.addEvents([{ t: Date.now() + 30, kind: 'world_switch', to: 'dusk', spawn: 'start', transition: { type: 'fade', duration_us: 600_000, color: '#ffffff' } }])
    await stay(view, 1000, 'dusk')
    const faded = pictures.slice(length).filter(({ over }) => over && over[1] < 1)
    expect(new Set(faded.slice(0, 5).map(({ eye: [, , z] }) => z))).toEqual(new Set([-70]))
    expect(pictures.at(-1)).toMatchObject({ eye: [0, 3.7, 0], over: null })

    length = pictures.length
    const t = Date.now()
    await pass(10)
    await stay(view, 100, 'day')
    view.addEvents([{ t, kind: 'world_switch', to: 'day', spawn: 'start', transition: white }])
    await stay(view, 1000, 'day')
    expect(course(pictures.slice(length))).toEqual(['only under #ffffff', 'day'])
  })

  it('takes a change once, although a page may give all events each time', async () => {
    const { view, pictures } = await openedDesign()
    await stay(view, 500, 'day')
    const events = [{ t: Date.now(), kind: 'world_switch', to: 'dusk', spawn: 'start', transition: { type: 'fade', duration_us: 600_000, color: '#ffffff' } }]
    view.addEvents(events)
    await pass(10)
    for (let i = 0; i < 20; i++) {
      await stay(view, 100, 'dusk')
      view.addEvents(events)
    }
    expect(course(pictures)).toEqual(['day', 'day under #ffffff', 'only under #ffffff', 'dusk under #ffffff', 'dusk'])
  })

  it('takes several changes in turn, also from a list that has the newest first, as the store of a session has it', async () => {
    const { view, pictures } = await openedDesign()
    await stay(view, 500, 'day')
    const t = Date.now()
    view.addEvents([wayTo('night', 'blank', 0.3, t + 500), wayTo('dusk', 'blank', 0.3, t)])
    await stay(view, 500, 'dusk')
    await stay(view, 1000, 'night')
    expect(course(pictures)).toEqual(['day', 'only under #ffffff', 'dusk', 'only under #ffffff', 'night'])
  })

  it('begins in the world of the first position, without a way there', async () => {
    const { view, pictures } = await openedDesign()
    view.addPositions([now(0, 0, 0, 0)]) // from before the link has said in which
    await pass(100)
    await stay(view, 500, 'dusk')
    expect(course(pictures)).toEqual(['day', 'dusk'])
    // A row can bring its world with it
    const [t, x, z, y, heading, trial] = now(0, -5, 0, 0)
    view.addPositions([[t, x, z, y, heading, trial, 'night']])
    await pass(300)
    expect(pictures.at(-1)).toMatchObject({ world: 'night', eye: [0, 3.7, -5], over: null })
  })

  it('opened in the middle of a session begins in the world that the status names, and reads the images of no other', async () => {
    asked = serveImages()
    const { view, pictures } = open({ design })
    view.addPositions([now(0, -5, 0, 0)])
    view.setStatus({ state: 'running', world: 'dusk' })
    await loaded()
    await pass(200)
    expect([imagesAsked(), pictures.at(-1)!.world, view.state]).toEqual([['dusk.png'], 'dusk', live])
    // Later it is behind the positions
    view.setStatus({ state: 'running', world: 'day' })
    await stay(view, 300, 'dusk')
    expect(pictures.at(-1)!.world).toBe('dusk')
  })

  it('does not take what was told of an earlier stay for this one, of which no position came', async () => {
    const { view, pictures } = await openedDesign()
    await stay(view, 500, 'day')
    view.addEvents([{ t: Date.now(), kind: 'world_switch', to: 'night', spawn: 'start', transition: { type: 'fade', duration_us: 9_000_000, color: '#ffffff' } }])
    view.addEvents([{ t: Date.now() + 1, kind: 'world_switch', to: 'day', spawn: 'start', transition: { type: 'cut' } }])
    await stay(view, 3000, 'day', -30)
    const { length } = pictures
    view.addEvents([{ t: Date.now(), kind: 'world_switch', to: 'night', spawn: 'start', transition: { type: 'cut' } }])
    await pass(10)
    await stay(view, 1000, 'night')
    expect(course(pictures.slice(length))).toEqual(['night'])
    // Twice to the same world, one right after the other: it is there by the second
    const t = Date.now()
    view.addEvents([wayTo('day', 'fade', 9, t), wayTo('dusk', 'cut', 0, t + 1), wayTo('day', 'cut', 0, t + 2)])
    await pass(10)
    await stay(view, 1000, 'day')
    expect(course(pictures.slice(length))).toEqual(['night', 'day'])
  })

  /** From now on images are on their way until the function that this gives is called */
  function heldImages(): () => void {
    const fetched = globalThis.fetch, waiting: Array<() => void> = []
    vi.stubGlobal('fetch', async (url: string) => {
      await new Promise<void>((resolve) => { waiting.push(resolve) })
      return fetched(url)
    })
    return () => { for (const go of waiting.splice(0)) go() }
  }

  it('waits for the images of the world that the animal has come to, and dims the last picture of the old one', async () => {
    const { view, pictures, note, canvas } = await openedDesign(), come = heldImages()
    await stay(view, 500, 'day')
    await stay(view, 100, 'night')
    const { length } = pictures
    await stay(view, 500, 'night')
    expect([note.textContent, canvas.style.opacity]).toEqual(['Loading the maze', '0.25'])
    expect(drawnAfter(pictures.slice(length), 0).filter(({ world }) => world === 'night')).toEqual([])
    come()
    await stay(view, 200, 'night')
    expect(view.state).toEqual(live)
    expect(pictures.at(-1)).toMatchObject({ world: 'night' })
  })

  it('shows the way there already while the images are read, as far as nothing of the new world is seen in it', async () => {
    for (const [type, before, after] of [['fade', ['day under #ffffff'], ['night under #ffffff', 'night']], ['blank', ['only under #ffffff'], ['night']]] as const) {
      const { view, pictures } = await openedDesign(), come = heldImages()
      await stay(view, 500, 'day', -70)
      const { length } = pictures
      view.addEvents([wayTo('night', type, 2)])
      await pass(10)
      await stay(view, 900, 'night', -5)
      const way = () => course(pictures.slice(length)).filter(what => what !== 'day')
      expect([way(), view.state]).toEqual([before, { ...live, words: 'On the way to the world night' }])
      await stay(view, 2000, 'night', -5)
      expect([way().filter(what => /night/.test(what)), view.state]).toEqual([[], not('Loading the maze')])
      come()
      await stay(view, 300, 'night', -5)
      expect([way().at(-1), view.state]).toEqual([after.at(-1), live])
    }
  })

  it('tells the page and the graphics card nothing more once it is closed, also if an image comes only then', async () => {
    const { view, told, renderer } = await openedDesign(), come = heldImages()
    await stay(view, 500, 'day')
    await stay(view, 500, 'night')
    expect(told.at(-1)).toEqual(not('Loading the maze'))
    view.close()
    const heard = () => [told.length, renderer!.callsOf('initTexture').length], before = heard()
    come()
    await pass(100)
    expect(heard()).toEqual(before)
  })

  it('is black while the task or an operator keeps the stimulus black, and until the animal is where the light goes on', async () => {
    const { view, pictures, canvas } = await openedDesign()
    await stay(view, 500, 'day', -70)
    view.setStatus({ state: 'running', blackBy: ['task'] })
    expect([view.state, canvas.style.opacity]).toEqual([not('The stimulus is black'), '0'])
    const { length } = pictures
    await stay(view, 500, 'day', -70)
    await stay(view, 100, 'day', 0)
    view.setStatus({ state: 'running', blackBy: [] })
    // What the animal saw 200 ms ago was black: the view does not show it at the end of the corridor
    await stay(view, 100, 'day', 0)
    expect([view.state, pictures.length]).toEqual([not('The stimulus is black'), length])
    await stay(view, 200, 'day', 0)
    expect([view.state, canvas.style.opacity]).toEqual([live, '1'])
    expect(pictures.slice(length).map(({ eye: [, , z] }) => z)).toEqual([0])
  })

  it('lets a fade that began in the dark come out of black, and not out of the world that the animal has left', async () => {
    for (const isDark of [true, false]) {
      const { view, pictures } = await openedDesign(), light = () => view.setStatus({ state: 'running', blackBy: [] })
      view.setStatus({ state: 'running', blackBy: ['operator'] })
      await stay(view, 500, 'day', -70)
      if (!isDark) light()
      await stay(view, 500, 'day', -70)
      const { length } = pictures
      view.addEvents([wayTo('dusk', 'fade', 4)])
      await pass(10)
      await stay(view, 400, 'dusk')
      light()
      await stay(view, 4500, 'dusk')
      // 200 ms behind, so that the last pictures before the change are still to come
      const faded = pictures.slice(length).filter(({ over }) => over)
      expect([faded.length > 50, faded.some(({ world }) => world === 'day'), pictures.at(-1)]).toMatchObject([true, !isDark, { world: 'dusk', over: null }])
    }

    // Nor does that world come back if it went dark while the fade still covered it
    const { view, pictures } = await openedDesign()
    await stay(view, 500, 'day', -70)
    view.addEvents([wayTo('dusk', 'fade', 4)])
    await pass(10)
    await stay(view, 500, 'dusk')
    expect(pictures.at(-1)!.world).toBe('day')
    view.setStatus({ state: 'running', blackBy: ['task'] })
    await stay(view, 300, 'dusk')
    view.setStatus({ state: 'running', blackBy: [] })
    const { length } = pictures
    await stay(view, 4500, 'dusk')
    expect([pictures.slice(length).some(({ world }) => world === 'day'), pictures.at(-1)]).toMatchObject([false, { world: 'dusk', over: null }])
  })

  it('draws the shadows of a world once, when it is first seen, and has a large map for them only from then on', async () => {
    const sun: Light = { type: 'directional', intensity: 1, position: [5, 50, 5], castShadow: true }
    const lit = (image: string) => papered(image, { lights: [sun], materials: { wall: { shading: 'lambert', texture: 'paper' } } })
    /** What three.js does before it draws a scene (WebGLShadowMap.js): the maps that it draws, and those that there are */
    const drawn: string[] = [], maps = new Map<string, number>()
    const draws = vi.spyOn(FakeRenderer.prototype, 'render').mockImplementation((scene) => {
      scene.traverse((object) => {
        const { shadow, castShadow } = object as THREE.DirectionalLight
        if (!castShadow || !shadow || !(shadow.autoUpdate || shadow.needsUpdate)) return
        shadow.needsUpdate = false
        drawn.push(`${scene.name} ${shadow.mapSize.x}`)
        maps.set(scene.name, shadow.mapSize.x)
        shadow.map ??= { dispose: () => maps.delete(scene.name) } as never
      })
    })
    const { view, canvas } = await openedDesign(designOf({ day: lit('day.png'), dusk: lit('dusk.png'), night: lit('night.png') }, undefined, { renderer: { shadows: true } }))
    const walk = async (world: string) => { for (let z = 0; z < 5; z++) await stay(view, 100, world, -z) }
    // For their shaders
    expect([drawn.splice(0), maps.size]).toEqual([['day 1', 'dusk 1', 'night 1'], 0])
    await walk('day')
    view.addEvents([wayTo('dusk', 'fade', 1)])
    await pass(10)
    for (let i = 0; i < 3; i++) await walk('dusk')
    await walk('day')
    expect([drawn.splice(0), [...maps]]).toEqual([['day 2048', 'dusk 2048'], [['day', 2048], ['dusk', 2048]]])
    // The graphics card has dropped them all
    canvas.dispatchEvent(new Event('webglcontextlost'))
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    await walk('day')
    await walk('dusk')
    expect(drawn).toEqual(['day 2048', 'dusk 2048'])
    draws.mockRestore()
  })

  it('has all its shaders when it opens, that which turns the image of a sky into a cube too, which three.js throws away', async () => {
    const under = (sky: string) => papered('day.png', { environment: { skybox: { image: sky } } })
    const { view, renderer } = await openedDesign(designOf({ day: under('noon.exr'), dusk: under('dusk.exr') }))
    const names = () => renderer!.info.programs.map(program => (program as THREE.Material).name)
    expect(names()).toContain('CubemapFromEquirect')
    const { length } = names()
    await stay(view, 500, 'day')
    await stay(view, 500, 'dusk')
    expect([imagesAsked(), names().length, view.state]).toEqual([['day.png', 'noon.exr', 'dusk.exr'], length, live])
  })

  it('says which image is missing, of the world that is seen', async () => {
    const { view } = await openedDesign(design, { gone: ['dusk.png'] })
    await stay(view, 500, 'day')
    expect(view.state).toEqual(live)
    await stay(view, 1500, 'dusk')
    expect(view.state).toEqual({ ...live, words: 'An image could not be loaded: dusk.png. No session begins without it' })
  })

  it('says what is wrong with a file that cannot be shown, and with a world that it does not have', async () => {
    serveImages()
    const broken = open({ design: { content: '{ "format"', basePath: '' } }, {})
    await loaded()
    expect(broken.view.state.words).toMatch(/^The maze cannot be drawn: the file is no JSON\. /)
    const { view } = await openedDesign()
    await stay(view, 500, 'dawn')
    expect(view.state).toEqual(not('The maze cannot be drawn: the session is in the world dawn, which this experiment does not have'))
  })

  it.each(shippedDesigns)('shows every world of a shipped experiment: %s', async (name) => {
    const design = shipped(name), { view, pictures } = await openedDesign(design)
    for (const world of Object.keys(fileOf(design).worlds)) {
      view.addEvents([wayTo(world, 'cut')])
      await pass(10)
      await stay(view, 300, world)
      expect([view.state, pictures.at(-1)]).toMatchObject([live, { world, over: null }])
    }
    view.close()
  })
})

describe('closing', () => {
  it('gives back the context, the timers and the listeners, once', async () => {
    const all = await opened(readMaze(allMazes().find(({ name }) => name === 'Hallway04')!))
    await ahead(all.view, 500)
    const held = () => [vi.getTimerCount(), all.canvas.listeners, watched.length, all.place.children.length]
    expect(held()).toEqual([1, 2, 1, 1])
    all.view.close()
    all.view.close()
    await pass(0)
    expect(held()).toEqual([0, 0, 0, 0])
    expect(all.renderer!.callsOf('dispose')).toHaveLength(1)
    expect(all.lost).toEqual([all.renderer])
  })

  it('waits for a compile that is under way, and keeps nothing of a maze that was still loading', async () => {
    let done = () => {}
    const compiling = open(ROOM, { compiling: new Promise<void>(resolve => { done = resolve }) })
    await ahead(compiling.view, 1000)
    expect(compiling.view.state.words).toBe('Loading the maze')
    expect(compiling.pictures).toEqual([])
    compiling.view.close()
    await pass(1000)
    expect(compiling.lost).toEqual([])
    done()
    await pass(0)
    expect(compiling.lost).toEqual([compiling.renderer])

    const images: EventTarget[] = []
    vi.spyOn(page, 'createElementNS').mockImplementation(() => {
      images.push(new EventTarget())
      return images.at(-1)!
    })
    const loading = open(readMaze(allMazes().find(({ name }) => name === 'Hallway04')!))
    loading.view.close()
    for (const image of images) image.dispatchEvent(new Event('load'))
    await pass(0)
    expect(images).not.toHaveLength(0)
    expect(loading.renderer).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })
})

it('refuses an aspect that is no number above 0', () => {
  for (const aspect of [0, -1, NaN, Infinity]) expect(() => open(ROOM, { aspect })).toThrow(/aspect/)
})
