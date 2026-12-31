// A look round a maze as the stimulus window draws it, from outside or from the start.
//
//   const { createLook } = await import('@/console/look.ts')   // only then does the page need three.js and the physics
//   const look = createLook(element, { maze, aspect: 1920 / 1080, onChange })   // begins from outside
//   look.begin('start')        // where the animal stands at the start; 'outside': all of the maze
//   look.close()               // gives everything back
//
//   createLook(element, { design, world, aspect, eyeHeight, onChange })         // the same for a world of an experiment file
//   look.begin('start', 'dusk')         // goes on in another world of it
//
// From outside a drag or the arrow keys turn the maze, the wheel or + and - bring it nearer, and Shift with the arrow
// keys moves it. At the start a drag looks about, the arrow keys left and right turn, up and down walk; no wall holds
// whoever looks round. The keys count in the whole window, except while they belong to a field.
//
// The view fills the element. `maze`, `design`, `eyeHeight` and `aspect` are those of the live view (liveView.ts). The
// picture at the start has that shape, and at the size of the stimulus window it does not differ in a single pixel from
// the one that the animal has there, once the physics has let it come to rest (test/render/liveView.mjs). From outside
// the fog of an experiment is away, in which one would see nothing. `state` says where the look began, and in words what
// the page should tell a person; onChange gets it at every change, the first included. For the font of the words over the
// picture there is the class look__words.
//
// A picture is drawn only when something has changed.
import { Box3, MathUtils, PerspectiveCamera, Vector3 } from 'three'
import { V0_PLAYER } from '../compat/v0/index.ts'
import type { V0SceneConfig } from '../compat/v0/index.ts'
import { standsAt } from './body.ts'
import { worldOf } from './design.ts'
import type { Design } from './design.ts'
import { planOf as planOfDesign } from './designMap.ts'
import { createDesignPicture } from './designPicture.ts'
import { isField } from './drive.js'
import { createMazePicture } from './mazePicture.ts'
import { createMazeView } from './mazeView.ts'
import type { RendererClass, Standing } from './mazeView.ts'
import { planOf } from './plan.ts'

/** At most so many px of the screen for one of the page: a sharp picture, but no more work than it is worth */
const SHARPNESS = 2
/** From outside, the angle of view and the direction from which the look begins, rad */
const FIELD = MathUtils.degToRad(45)
const FROM = { turn: 0.86, tilt: 0.66 }
/** The share of the picture that the maze fills at first */
const FILLS = 0.92
/** Turned by a drag, rad per px, and by a key, rad per second */
const DRAG = { outside: 0.006, start: 0.003 }
const TURN = 2
/** Walked at the start, cm per second, and moved from outside, in parts of the distance */
const WALK = 40
const MOVE = 0.6

export type From = 'outside' | 'start'

export interface LookState {
  from: From
  /** Of an experiment the world that is looked at, if one was named */
  world?: string
  /** Why there is no picture yet, or none at all, and which images are missing; '' if there is nothing to say */
  words: string
}

interface CommonOptions {
  /** The width of the stimulus window by its height */
  aspect: number
  from?: From
  onChange?: (state: LookState) => void
  WebGLRenderer?: RendererClass
}
export type LookOptions = CommonOptions
  & ({ maze: V0SceneConfig, design?: undefined } | { design: Design, world?: string, eyeHeight?: number, maze?: undefined })

export interface Look {
  readonly state: LookState
  /** `world`: of an experiment, if it is to be another one than now */
  begin(from: From, world?: string): void
  close(): void
}

export function createLook(place: HTMLElement, options: LookOptions): Look {
  const { aspect, onChange, WebGLRenderer } = options
  if (!(aspect > 0 && aspect < Infinity)) throw new TypeError(`look: aspect must be a number above 0, not ${aspect}`)
  const ofDesign = options.design ? createDesignPicture(options.design, { world: options.world, eyeHeight: options.eyeHeight, WebGLRenderer, onChange: ask }) : null
  const picture = ofDesign ?? createMazePicture(options.maze!, aspect, WebGLRenderer)
  const view = createMazeView(place, {
    picture, name: 'look', width: 1, height: 1, onChange: ask,
    style: 'height: 100%; display: grid; place-content: center; cursor: grab; touch-action: none'
  })
  const { frame, canvas } = view

  let state: LookState | null = null
  let from: From = options.from ?? 'outside'
  let world = options.design && options.world
  /** What is looked at from outside, from the middle of the maze; how it is turned and tilted; and how far off the eye is */
  const orbit = { x: 0, z: 0, ...FROM, far: 0 }
  /** Where a person has gone to who began at the start */
  const eye = { x: 0, z: 0, turn: 0, tilt: 0 }
  let isTouched = false
  /** Where the animal stands at the start, once that is known */
  let stands: Standing | null = null
  /** The eye outside, and once the maze is loaded its middle and the corners of what it is made of */
  const outsider = new PerspectiveCamera(MathUtils.radToDeg(FIELD))
  let extent: { middle: Vector3, corners: Vector3[] } | null = null
  /** The next picture is asked for; when the last one was; its size; and what was in it */
  let request = 0, last = 0, size = '', drawn = ''
  /** The arrow keys that are down, and whether Shift is */
  const held = new Set<string>()
  let isShift = false

  function begin(next: From, there = world): void {
    if (options.design && there !== world) {
      worldOf(options.design, there) // throws if there is none of that name, before anything has changed
      picture.turnTo({ world: there!, since: null, from: null, transition: null, isInPlace: false }, 0)
      extent = null
    }
    from = next
    world = there
    isTouched = false
    Object.assign(orbit, { x: 0, z: 0, ...FROM, far: 0 })
    Object.assign(eye, { x: 0, z: 0, turn: 0, tilt: 0 })
    say()
    ask()
  }

  function ask(): void {
    request ||= requestAnimationFrame(draw)
  }

  function say(): void {
    const why = view.trouble || view.waitsFor, words = [why, view.missing].filter(Boolean).join('. ')
    if (state?.from === from && state.words === words && state.world === world) return
    state = { from, words, ...world !== undefined && { world } }
    view.say(why, view.missing)
    onChange?.(state)
  }

  function draw(now: number): void {
    request = 0
    if (held.size) {
      move(MathUtils.clamp((now - last) / 1000, 0, 0.05))
      ask()
    }
    last = now
    const canDraw = view.isSeen() && view.canDraw()
    say()
    // At the start the largest place in the element that has the shape of the stimulus window
    const { clientWidth, clientHeight } = frame, isStart = from === 'start'
    const width = Math.round(isStart ? Math.min(clientWidth, clientHeight * aspect) : clientWidth)
    const height = Math.round(isStart ? Math.min(clientHeight, clientWidth / aspect) : clientHeight)
    if (canDraw && ofDesign) stands = ofDesign.begins
    if (!canDraw || !width || !height || (isStart && !stands)) return
    const camera = isStart ? atStart(width / height) : outside(width / height)
    const sharp = Math.min(SHARPNESS, devicePixelRatio), pixels = [width, height].map(length => Math.round(length * sharp)) as [number, number]
    const next = JSON.stringify([world, from, isStart ? eye : orbit, pixels])
    if (next === drawn && !view.isGone) return
    drawn = next
    if (size !== `${pixels}`) {
      size = `${pixels}`
      Object.assign(canvas.style, { width: `${width}px`, height: `${height}px` })
      view.setSize(...pixels)
    }
    view.draw(() => picture.draw(camera, !isStart))
  }

  /** The animal's eye at the start, or where a person has gone from there */
  function atStart(shape: number): PerspectiveCamera {
    const { x, y, z, heading } = stands!, sin = Math.sin(heading), cos = Math.cos(heading)
    return picture.eyeAt({ x: x + cos * eye.x + sin * eye.z, y, z: z - sin * eye.x + cos * eye.z, heading: heading + eye.turn }, eye.tilt, shape)
  }

  /** From outside. Until somebody has turned or moved the maze the eye is so far off that all of it is in the picture */
  function outside(shape: number): PerspectiveCamera {
    extent ??= measured()
    const middle = extent.middle.clone().add(new Vector3(orbit.x, 0, orbit.z))
    outsider.position.setFromSphericalCoords(1, Math.PI / 2 - orbit.tilt, orbit.turn)
    outsider.lookAt(0, 0, 0)
    if (!isTouched || !orbit.far) {
      const right = new Vector3(), up = new Vector3(), back = new Vector3()
      outsider.updateMatrixWorld()
      outsider.matrixWorld.extractBasis(right, up, back)
      const high = FILLS * Math.tan(FIELD / 2), wide = high * shape
      orbit.far = extent.corners.reduce((far, corner) => {
        const at = corner.clone().sub(middle)
        return Math.max(far, at.dot(back) + Math.max(Math.abs(at.dot(right)) / wide, Math.abs(at.dot(up)) / high))
      }, 1)
    }
    outsider.position.multiplyScalar(orbit.far).add(middle)
    Object.assign(outsider, { aspect: shape, near: orbit.far / 100, far: 20 * orbit.far })
    outsider.updateProjectionMatrix()
    return outsider
  }

  /** Without what the map leaves out too, such as mountains far away */
  function measured(): NonNullable<typeof extent> {
    const { x0, x1, z0, z1 } = (options.design ? planOfDesign(options.design, world) : planOf(options.maze)).bounds
    const room = new Box3(new Vector3(x0 - 0.1, -Infinity, z0 - 0.1), new Vector3(x1 + 0.1, Infinity, z1 + 0.1))
    const boxes = picture.boxes().filter(box => room.containsBox(box))
    // The maze may stand on a floor that is larger than it is, of which the map has the part inside the walls
    if (ofDesign) boxes.push(new Box3(new Vector3(x0, ofDesign.begins.y, z0), new Vector3(x1, ofDesign.begins.y, z1)))
    return {
      middle: boxes.reduce((all, box) => all.union(box), new Box3()).getCenter(new Vector3()),
      corners: boxes.flatMap(({ min, max }) => [min.x, max.x].flatMap(x => [min.y, max.y].flatMap(y => [min.z, max.z].map(z => new Vector3(x, y, z)))))
    }
  }

  function turn(across: number, up: number): void {
    isTouched = true
    if (from === 'start') {
      eye.turn -= across
      eye.tilt = MathUtils.clamp(eye.tilt + up, -1.2, 1.2)
    } else {
      orbit.turn += across
      orbit.tilt = MathUtils.clamp(orbit.tilt + up, 0.05, 1.55) // neither from below nor from straight above
    }
  }

  /** What the arrow keys do in so many seconds */
  function move(seconds: number): void {
    isTouched = true
    const isDown = (key: string) => Number(held.has(key))
    const right = isDown('ArrowRight') - isDown('ArrowLeft'), up = isDown('ArrowUp') - isDown('ArrowDown')
    /** Something goes a way that is told from where one looks */
    const go = (one: { x: number, z: number, turn: number }, way: number, aside: number, ahead: number) => {
      const sin = Math.sin(one.turn), cos = Math.cos(one.turn)
      one.x += way * seconds * (cos * aside - sin * ahead)
      one.z -= way * seconds * (sin * aside + cos * ahead)
    }
    if (from === 'start') {
      turn(TURN * seconds * right, 0)
      go(eye, WALK, 0, up)
    } else if (isShift) go(orbit, MOVE * orbit.far, right, up)
    else turn(TURN * seconds * right, TURN * seconds * up)
  }

  function comeNearer(times: number): void {
    if (from === 'start' || !orbit.far) return
    isTouched = true
    orbit.far = MathUtils.clamp(orbit.far / times, 10, 5000)
    ask()
  }

  const listeners = new AbortController(), { signal } = listeners
  let drag: [x: number, y: number] | null = null
  frame.addEventListener('pointerdown', ({ button, clientX, clientY, pointerId }) => {
    if (button !== 0) return
    drag = [clientX, clientY]
    frame.setPointerCapture(pointerId)
    frame.style.cursor = 'grabbing'
  }, { signal })
  frame.addEventListener('pointermove', ({ clientX, clientY }) => {
    if (!drag) return
    const by = DRAG[from]
    turn(-by * (clientX - drag[0]), by * (clientY - drag[1]))
    drag = [clientX, clientY]
    ask()
  }, { signal })
  for (const type of ['pointerup', 'pointercancel'] as const) {
    frame.addEventListener(type, () => {
      drag = null
      frame.style.cursor = 'grab'
    }, { signal })
  }
  frame.addEventListener('wheel', (event) => {
    event.preventDefault() // it would scroll the page
    comeNearer(Math.exp(-0.001 * event.deltaY))
  }, { signal, passive: false })
  window.addEventListener('keydown', (event) => {
    const { key } = event, isArrow = /^Arrow/.test(key)
    if (!isArrow && !/^[-+=]$/.test(key)) return
    if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented || isField(event.composedPath()[0])) return
    event.preventDefault()
    if (!isArrow) return comeNearer(key === '-' ? 1 / 1.15 : 1.15)
    if (!held.size) last = performance.now()
    held.add(key)
    isShift = event.shiftKey
    ask()
  }, { signal })
  window.addEventListener('keyup', ({ key, shiftKey }) => {
    held.delete(key)
    isShift = shiftKey
  }, { signal })
  window.addEventListener('blur', () => held.clear(), { signal }) // from now on another window gets the keys
  document.addEventListener('visibilitychange', ask, { signal })
  const observer = new ResizeObserver(ask)
  observer.observe(frame, { box: 'device-pixel-content-box' }) // also when the window comes to a screen with another scale
  if (options.maze) {
    const [x, y, z] = V0_PLAYER.position
    standsAt(options.maze).catch(() => ({ x, y, z })).then(({ x, y, z }) => { stands = { x, y, z, heading: 0 } }).then(ask)
  }

  begin(from)
  return {
    get state() { return state! },
    begin,
    close() {
      listeners.abort()
      observer.disconnect()
      cancelAnimationFrame(request)
      request = -1 // nor any other
      view.close()
    }
  }
}
