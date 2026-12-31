// The view cube: a small cube at the upper right of the plate that shows from where one looks at the maze,
// and that one takes hold of to look from somewhere else.
//
//   a press         on a face goes to its flat view, on an edge or a corner to a look in perspective
//   a drag          turns the view as if one had the maze in the hand: what one took goes with the pointer
//   triangles       lead from a face that is seen face on to those beside it
//   curved arrows   turn the plan by a quarter, in the view from above
//   the house       goes back to the first look at the world
//   keys            arrows turn by 15 degrees, with Shift by a quarter; Enter goes to the nearest flat view,
//                   Home to the first look; Escape goes back to the drawing
//
// It is drawn anew when the camera has moved, in the same frame, and at no other time (./cubeDrawing.ts).
// What lies where on it is worked out in ./cube.ts; what a press means for the camera is told to
// ./index.ts. The status line says what a press would do, as it does for the handles of a thing.
import type { View } from '../app/workbench.ts'
import type { Look } from './camera.ts'
import {
  gripAt, isSame, looksFrom, neighbours, placeCube, REACH, regionAt, SIGNS, signAt, viewOf, wordsFor, wordsOf,
} from './cube.ts'
import type { CubePlace, CubeSign, Region, Side } from './cube.ts'
import { createCubeDrawing } from './cubeDrawing.ts'
import { axesFrom } from './framing.ts'
import type { Axes } from './framing.ts'
import { CLICK, zoomOf } from './input.ts'
import type { Zoom } from './input.ts'
import type { Rect } from './placement.ts'
import type { Hint } from './types.ts'

/** What the rest of the view does for the cube. */
export interface CubeTarget {
  /** Looks from where a part of the cube is. */
  look(region: Region): void
  /** Looks from the front right and above at everything. */
  home(): void
  /** Starts turning; the function takes how far the maze is to be turned since, rad: round, and over. */
  beginTurn(): (round: number, over: number) => void
  endTurn(): void
  /** Turns by so many steps: to the right, up. */
  step(right: number, up: number): void
  /** Goes to the nearest flat view. */
  square(): void
  turnPlan(way: 1 | -1): void
  zoom(by: Zoom): void
  /** The keyboard belongs to the drawing again. */
  leave(): void
  /** A press with another button than the left one: it is for what lies under the cube. */
  pass(event: PointerEvent): void
  hint(hint: Hint | null): void
}

export interface ViewCube {
  /** What it takes of the plate; null: there is no room for it. */
  readonly room: Rect | null
  /** Shows how the camera looks in a view; `moving`: it is on its way by itself, and will go on. */
  show(view: View, look: Look, moving: boolean): void
  /** The plate has this size, CSS pixels. */
  resize(width: number, height: number): void
  /** The fonts are there: letters have other widths. */
  remeasure(): void
  /** Whether a place of the plate is on the cube, CSS pixels: what lies under it there cannot be meant. */
  covers(x: number, y: number): boolean
  /** Lets go of it, if it is being dragged. */
  cancel(): boolean
  dispose(): void
}

/**
 * The second press of a double-click falls on a cube that has turned, where something else is by now: it
 * means nothing. This soon after the first it is one, ms.
 */
const TWICE = 500
/** Steps of an arrow key in a quarter turn. */
const QUARTER = 6

/** What the arrow keys do: steps to the right, and up. */
const ARROWS: Readonly<Record<string, { side: Side, right: number, up: number }>> = {
  ArrowLeft: { side: 'left', right: -1, up: 0 }, ArrowRight: { side: 'right', right: 1, up: 0 },
  ArrowUp: { side: 'up', right: 0, up: 1 }, ArrowDown: { side: 'down', right: 0, up: -1 },
}

/** What can be pressed: a part of the cube or a sign beside it. */
type Spot = Region | CubeSign
const isSign = (spot: Spot | null): spot is CubeSign => typeof spot === 'string'
const isSameSpot = (a: Spot | null, b: Spot | null) => isSign(a) || isSign(b) ? a === b : isSame(a, b)

const DRAG: Hint = { text: 'Drag to turn the view', keys: [] }
/** What stands beside the words for a press. */
const ALSO: Hint['keys'] = [{ key: 'Drag', does: 'turns the view' }]
const KEYS: Hint = {
  text: 'Turn the view',
  keys: [
    { key: 'Arrows', does: 'by 15 degrees' }, { key: 'Shift', does: 'by a quarter' },
    { key: 'Enter', does: 'to the nearest flat view' }, { key: 'Home', does: 'first look' },
  ],
}
const HINTS: Partial<Record<CubeSign, Hint>> = {
  home: { text: 'Back to the first look, with everything in view', keys: [] },
  clockwise: { text: 'Turn the plan by a quarter, clockwise', keys: [] },
  anticlockwise: { text: 'Turn the plan by a quarter, anticlockwise', keys: [] },
}

/** `life`: aborted when the view is gone. */
export function createViewCube(host: HTMLElement, target: CubeTarget, life: AbortSignal): ViewCube {
  const drawing = createCubeDrawing(host), { svg } = drawing
  let place: CubePlace | null = null
  let view: View = 'perspective'
  /** Of the camera; null before it has been shown. */
  let look: Look | null = null
  let camera: Axes = axesFrom(0, 0)
  let sides: ReturnType<typeof neighbours> = null
  let isMoving = false

  /** The signs there are for the present view. */
  function offered(): Set<CubeSign> {
    const isPlan = view === 'top' && sides !== null
    return new Set(SIGNS.filter((sign) => {
      if (sign === 'home') return true
      return sign === 'clockwise' || sign === 'anticlockwise' ? isPlan : Boolean(sides?.[sign])
    }))
  }
  /** The part that a spot leads to, if it is one or a triangle beside it. */
  const partOf = (spot: Spot): Region | null =>
    !isSign(spot) ? spot : spot in (sides ?? {}) ? sides![spot as Side] : null

  // ---- the pointer ----

  /** Where the pointer rests, from the middle of the cube. */
  let pointer: { x: number, y: number } | null = null
  let lit: Spot | null = null
  let held: {
    id: number, x: number, y: number, spot: Spot | null,
    /** Once it is dragged: takes the way of the pointer since the press. */
    turn: ((dx: number, dy: number) => void) | null,
  } | null = null
  /** The last press on a part of the cube. Signs stay where they are: they can be pressed at any speed. */
  let last = { at: -Infinity, x: 0, y: 0 }

  function spotAt(x: number, y: number): Spot | null {
    if (!place || !look) return null
    for (const sign of offered()) {
      const [sx, sy] = signAt(sign, place)
      if (Math.max(Math.abs(sx - x), Math.abs(sy - y)) <= REACH) return sign
    }
    const region = regionAt(camera, place.half, x, y)
    // From where one looks already nobody needs to go
    const flat = region && viewOf(region), isHere = region && (flat ? flat === view : looksFrom(look, region))
    return isHere ? null : region
  }

  function hintNow(): Hint | null {
    const part = lit && partOf(lit)
    if (part) return { text: `Press to look ${wordsOf(part)}`, keys: ALSO }
    if (isSign(lit)) return HINTS[lit] ?? null
    if (pointer) return DRAG
    return svg.matches(':focus') ? KEYS : null
  }
  let told: Hint | null = null
  function tell(): void {
    const hint = hintNow()
    if (hint?.text === told?.text) return
    told = hint
    target.hint(hint)
  }
  /** Lights what lies under the pointer, but not while the cube turns: it would flicker. */
  function feel(): void {
    const spot = pointer && !isMoving && !held?.turn ? spotAt(pointer.x, pointer.y) : null
    if (!isSameSpot(spot, lit)) light(spot)
    tell()
  }
  function light(spot: Spot | null): void {
    lit = spot
    drawing.mark(isSign(spot) ? null : spot)
    drawing.show(offered(), isSign(spot) ? spot : null)
  }

  function letGo(): typeof held {
    const was = held
    held = null
    if (!was) return null
    if (svg.hasPointerCapture(was.id)) svg.releasePointerCapture(was.id)
    svg.classList.remove('is-held')
    if (was.turn) target.endTurn()
    feel()
    return was
  }
  function press(spot: Spot): void {
    const part = partOf(spot)
    light(null)
    if (part) target.look(part)
    else if (spot === 'home') target.home()
    else if (spot === 'clockwise') target.turnPlan(1)
    else if (spot === 'anticlockwise') target.turnPlan(-1)
  }

  function placeOf({ clientX, clientY }: PointerEvent): { x: number, y: number } {
    const { left, top, width, height } = svg.getBoundingClientRect()
    return { x: clientX - left - width / 2, y: clientY - top - height / 2 }
  }

  svg.addEventListener('pointerdown', (event) => {
    if (held) return
    target.leave()
    if (event.button !== 0) return target.pass(event)
    const { x, y } = pointer = placeOf(event)
    svg.setPointerCapture(event.pointerId)
    held = { id: event.pointerId, x, y, spot: spotAt(x, y), turn: null }
    feel()
  }, { signal: life })
  svg.addEventListener('pointermove', (event) => {
    if (held && event.pointerId !== held.id) return
    pointer = placeOf(event)
    if (!held) return feel()
    const [dx, dy] = [pointer.x - held.x, pointer.y - held.y]
    if (!held.turn && place && Math.hypot(dx, dy) >= CLICK) {
      const { round, over } = gripAt(camera, place.half, held.x, held.y), turn = target.beginTurn()
      held.turn = (right, down) => turn(right * round, down * over)
      svg.classList.add('is-held')
      feel()
    }
    held.turn?.(dx, dy)
  }, { signal: life })
  svg.addEventListener('pointerup', (event) => {
    if (!held || event.pointerId !== held.id || event.button !== 0) return
    const { spot, turn, x, y } = letGo()!
    if (turn) return
    const isAgain = event.timeStamp - last.at < TWICE && Math.hypot(x - last.x, y - last.y) < CLICK
    if (isAgain || (spot && !isSign(spot))) last = { at: event.timeStamp, x, y }
    if (spot && !isAgain) press(spot)
  }, { signal: life })
  svg.addEventListener('lostpointercapture', (event) => {
    if (event.pointerId === held?.id) letGo()
  }, { signal: life })
  svg.addEventListener('pointerleave', () => {
    if (held) return
    pointer = null
    feel()
  }, { signal: life })
  // Neither the focus, which is for the keyboard, nor Windows' scrolling with the middle button
  svg.addEventListener('mousedown', event => event.preventDefault(), { signal: life })
  svg.addEventListener('contextmenu', event => event.preventDefault(), { signal: life })
  svg.addEventListener('wheel', (event) => {
    event.preventDefault()
    if (event.deltaY !== 0 && !held?.turn) target.zoom(zoomOf(event))
  }, { signal: life, passive: false })

  // ---- the keyboard ----

  function goBy({ side, right, up }: (typeof ARROWS)[string], isQuarter: boolean): void {
    if (!isQuarter) return target.step(right, up)
    if (view === 'top' && right) return target.turnPlan(right > 0 ? 1 : -1)
    if (view === 'perspective') return target.step(right * QUARTER, up * QUARTER)
    if (sides?.[side]) target.look(sides[side])
  }
  svg.addEventListener('focus', tell, { signal: life })
  svg.addEventListener('blur', tell, { signal: life })
  svg.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return
    const arrow = ARROWS[event.key]
    if (arrow) {
      // A key that is held comes thirty times a second: the next step begins when the last one is done
      if (!event.repeat || !isMoving) goBy(arrow, event.shiftKey)
    } else if (event.shiftKey) return
    else if (event.key === 'Enter') target.square()
    else if (event.key === 'Home') target.home()
    else if (event.key === 'Escape' && !held) target.leave()
    else return
    event.preventDefault()
    event.stopPropagation()
  }, { signal: life })

  return {
    get room() { return place?.room ?? null },
    show(which, next, moving) {
      const isAsBefore = next.yaw === look?.yaw && next.pitch === look.pitch
      if (isAsBefore && which === view && moving === isMoving) return
      view = which
      look = { yaw: next.yaw, pitch: next.pitch }
      isMoving = moving
      camera = axesFrom(look.yaw, look.pitch)
      sides = neighbours(camera)
      drawing.turn(look)
      drawing.show(offered(), isSign(lit) ? lit : null)
      feel()
      if (moving) return
      const [round, up] = [look.yaw, look.pitch].map(v => Math.round((v * 180) / Math.PI)) as [number, number]
      const around = ((round % 360) + 360) % 360
      const turn = `${around}\u00b0 round to the right, ${up}\u00b0 up`
      drawing.say(around, `Looks ${wordsFor(look)}, ${view === 'perspective' ? turn : 'flat'}`)
    },
    resize(width, height) {
      const next = placeCube(width, height)
      if (next && place && next.x === place.x && next.half === place.half) return
      place = next
      drawing.lay(place)
      if (place) return
      letGo()
      pointer = null
      feel()
    },
    remeasure: () => drawing.remeasure(),
    covers: (x, y) => place !== null && regionAt(camera, place.half, x - place.x, y - place.y) !== null,
    cancel: () => letGo() !== null,
    dispose() {
      letGo()
      svg.remove()
    },
  }
}
