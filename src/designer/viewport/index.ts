// The 3D view of the scene designer. createViewport() puts the camera, the picture, the mouse and the
// tools together, and gives the rest of the program the few calls of Viewport (./types.ts) and the tools
// the Stage (./stage.ts).
//
// Nothing runs while nothing changes. An event of the model, a move of the camera or a request of a
// tool marks what is out of date; the next animation frame brings that up to date and draws once.
import type { Vec3 } from '../../experiment/types.ts'
import type { Tool, View } from '../app/workbench.ts'
import { refBounds } from '../core/commands.ts'
import { boundsSize } from '../core/geometry.ts'
import { parseRef } from '../core/refs.ts'
import type { Ref } from '../core/refs.ts'
import { createRig } from './camera.ts'
import { lookFrom, nearestView, viewOf } from './cube.ts'
import { createFrames } from './frames.ts'
import { atLeast, legendOn } from './framing.ts'
import { createInput } from './input.ts'
import { boxOf } from './measured.ts'
import { pickAt, pickRectangle } from './picking.ts'
import { createPicture } from './picture.ts'
import type { Rect } from './placement.ts'
import { createSceneState } from './scene.ts'
import type { Hit, Stage, ToolHandler } from './stage.ts'
import { targetsOf } from './targets.ts'
import { TOOL_FACTORIES } from './tools/index.ts'
import { wayOf } from './tools/moving.ts'
import { along, dot, subtract } from './tools/vectors.ts'
import { createTravel } from './travel.ts'
import type { Hint, Viewport, ViewportOptions, ViewportState } from './types.ts'
import { createViewCube } from './viewCube.ts'
import type { ViewCube } from './viewCube.ts'
import { createViews } from './views.ts'

/** What an arrow key turns the view by while the cube has the keyboard, rad. */
const STEP = Math.PI / 12

export function createViewport(
  { canvas, labels: labelHost, cube: cubeHost, model, state: given, events }: ViewportOptions,
): Viewport {
  let state: ViewportState = given
  let rect = canvas.getBoundingClientRect()
  /** Aborted when the view is gone, and with it every listener. */
  const life = new AbortController(), { signal } = life

  // ---- what is out of date ----
  /** The model's scene, and how it came to be so (in the middle of a gesture); the view of it. */
  const old = { scene: true, live: false, view: true }
  let waiting: number | null = null
  /** The pitch of the grid the page knows of. */
  let told = 0
  const frames = createFrames()
  function request(): void {
    if (!signal.aborted && waiting === null) waiting = frames.request(frame)
  }
  function touch(): void {
    old.view = true
    request()
  }

  const rig = createRig()
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const travel = createTravel(rig, () => calm.matches && !state.smooth)
  const scene = createSceneState(model)
  let cube: ViewCube | null = null
  const corner = () => cube?.room ?? null
  /** What stands over the plate where there is a cube: that and the legend. */
  const covered = () => cube ? [corner(), legendOn(rig.width, rig.height)].filter(rect => rect !== null) : []
  const picture = createPicture({ canvas, labelHost, model, scene, rig, state: () => state, request, corner })

  /** The model's state and what follows from it; called before anything goes by the scene. */
  function sync(): void {
    if (!old.scene) return
    old.scene = false
    const isKnown = scene.ir !== null
    scene.sync(old.live)
    rig.setScene(atLeast(scene.bounds, 60), scene.ground)
    picture.renew()
    // A world that had never compiled does now: there is something to look at
    if (!isKnown && scene.ir && rig.framed) views.frame(undefined, false)
  }
  function arrange(): void {
    sync()
    picture.arrange()
  }
  function frame(now: number): void {
    waiting = null
    if (travel.under) {
      travel.step(now)
      old.view = true
      if (!travel.under) model.rememberView(rig.save())
    }
    arrange()
    if (old.view) {
      old.view = false
      tool()?.refresh?.()
      // What the tool has just asked for (a guide, a hover) belongs to this frame
      if (picture.stale) picture.arrange()
    }
    const moving = picture.draw(now)
    cube?.show(rig.view, rig.pose, travel.turning)
    if (picture.pitch !== told) {
      told = picture.pitch
      events.onGrid?.(told)
    }
    if (travel.under || moving) request()
  }

  // ---- the camera ----
  /** The camera has come to rest: names take their best places, and the world remembers where it stands. */
  function atRest(): void {
    picture.labels.settle()
    model.rememberView(rig.save())
    request()
  }
  const views = createViews(rig, travel, scene, () => {
    picture.renew()
    atRest()
  }, covered)
  /** The camera of the world being edited: where it was left, else everything from the front right. */
  function lookAtWorld(): void {
    travel.drop()
    sync()
    picture.labels.settle()
    const saved = model.notes.view
    if (saved) {
      rig.restore(saved)
      tellView(saved.kind)
    } else views.first(state.view)
    touch()
  }
  /** Tells the page of a view, if it does not know yet. */
  function tellView(view: View): void {
    if (view !== state.view) events.onView(view)
  }
  /** Brings these things into the view, or everything. */
  function show(refs?: readonly Ref[], animate = true): void {
    sync()
    views.frame(refs, animate)
    touch()
  }

  // ---- the pointer ----
  const local = (x: number, y: number) => ({ x: x - rect.left, y: y - rect.top })
  /** The rectangle between two corners of the window, on the plate. */
  function localFrame(x0: number, y0: number, x1: number, y1: number): Rect {
    const a = local(x0, y0), b = local(x1, y1)
    return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }
  }
  function targets(withLocked: boolean) {
    if (old.scene || picture.stale) arrange()
    return targetsOf(scene, picture.drawn.list, picture.spawns, state.overlays, withLocked)
  }
  function pick(clientX: number, clientY: number, options: { through?: boolean, locked?: boolean } = {}): Hit | null {
    const things = targets(options.locked ?? false), { x, y } = local(clientX, clientY)
    const { origin, direction } = rig.ray(x, y)
    return pickAt({ origin: origin.toArray(), direction: direction.toArray() }, x, y, things, rig, options)
  }
  /** The surface one sees at a place, also of what is locked. */
  const surfaceAt = (x: number, y: number) => pick(x, y, { through: true, locked: true })
  /** What one sees at a place: the surface there, else a point as deep as the middle of the scene. */
  const seenAt = (x: number, y: number): Vec3 =>
    surfaceAt(x, y)?.point ?? stage.onPlane(stage.ray(x, y), scene.middle, rig.axes.forward) ?? [...scene.middle]
  /**
   * The place in the middle of the plate, as far ahead as what one sees there or, if there is only paper, as
   * what is nearest to it.
   */
  function ahead(): Vec3 {
    const hit = surfaceAt(rect.left + rig.width / 2, rect.top + rig.height / 2)
    // The sign of a lamp lies over what one sees, and the lamp may be far away
    const surface = hit && parseRef(hit.ref).kind !== 'light' ? hit.point : views.nearest() ?? scene.middle
    const { axes: { forward }, position } = rig
    return along(position, forward, dot(subtract(surface, position), forward))
  }

  // ---- turning ----
  /** Goes to another view of the place in the middle. */
  function goTo(view: View): void {
    if (view !== travel.goal.view) {
      views.change(view, ahead())
      touch()
    }
    tellView(view)
  }
  function turnPlan(way: 1 | -1): void {
    views.turnPlan(way, ahead())
    touch()
    tellView('top')
  }
  /** The camera is on its way to a perspective, or in one. */
  function inPerspective(): void {
    picture.renew()
    touch()
    tellView('perspective')
  }
  /** Starts turning about a point as Rig.orbit() does. */
  function turnAbout(pivot: Vec3, rate?: number): (dx: number, dy: number) => void {
    const wasFlat = rig.flat !== null, turn = rig.orbit(pivot, rate)
    if (wasFlat) inPerspective()
    return (dx, dy) => {
      turn(dx, dy)
      touch()
    }
  }

  const stage: Stage = {
    model,
    events,
    handles: picture.handles,
    previews: picture.previews,
    uniforms: picture.uniforms,
    get palette() { return picture.palette },
    get state() { return state },
    get camera() { return rig.camera },
    get flat() { return rig.flat },
    get plate() { return { x0: rect.left, y0: rect.top, x1: rect.right, y1: rect.bottom } },
    get cube() {
      const room = corner(), { left, top } = rect
      return room && { x0: room.x0 + left, y0: room.y0 + top, x1: room.x1 + left, y1: room.y1 + top }
    },
    ray(clientX, clientY) {
      const { x, y } = local(clientX, clientY)
      return rig.ray(x, y)
    },
    pick,
    pickFrame: (x0, y0, x1, y1, whole) => pickRectangle(targets(false), rig, localFrame(x0, y0, x1, y1), whole),
    onPlane({ origin, direction }, point, normal) {
      const from = origin.toArray(), way = direction.toArray(), down = dot(normal, way)
      if (Math.abs(down) < 1e-4) return null
      const t = dot(normal, subtract(point, from)) / down
      // Beyond this the plane is only a line at the horizon
      const far = 60 * Math.max(100, ...scene.bounds ? boundsSize(scene.bounds) : [])
      return t > 0 && t <= far ? along(from, way, t) : null
    },
    pixelSize: at => rig.pixelSize(at),
    toScreen(at) {
      const p = rig.project(at)
      return p && { x: p.x + rect.left, y: p.y + rect.top }
    },
    bounds: ref => refBounds(model.doc.scope, ref),
    box: ref => boxOf(model, ref),
    label: picture.labels.label,
    dimension: picture.labels.dimension,
    setGuides(guides) {
      if (!guides.length && !picture.guides.length) return
      picture.guides = guides
      picture.renew()
      request()
    },
    setHover,
    setFrame: box => picture.labels.setFrame(box && localFrame(box.x0, box.y0, box.x1, box.y1)),
    setHint(hint) {
      toolHint = hint
      if (!cubeHint) events.onHint(hint)
    },
    setCursor(cursor) {
      toolCursor = cursor
      if (!cameraCursor) canvas.style.cursor = cursor
    },
    request,
  }

  /** What the status line says: about the cube while the pointer is on it, else what the tool says. */
  let toolHint: Hint | null = null
  let cubeHint: Hint | null = null

  function setHover(ref: Ref | null): void {
    if (ref === picture.hover) return
    picture.hover = ref
    picture.renew()
    request()
  }

  // ---- the tools ----
  const made = new Map<Tool, ToolHandler>()
  let active: Tool | null = null
  function tool(): ToolHandler | null { return active ? made.get(active) ?? null : null }
  function activate(next: Tool): void {
    if (active === next) return
    tool()?.leave?.()
    active = next
    if (!made.has(next)) made.set(next, TOOL_FACTORIES[next](stage))
    tool()?.enter?.()
    touch()
  }

  // ---- the mouse ----
  let pointer: { x: number, y: number } | null = null
  let toolCursor = ''
  let cameraCursor = ''
  const input = createInput(canvas, {
    beginTurn(x, y, { leaveFlat }) {
      travel.stop()
      if (rig.flat && !leaveFlat) return this.beginMove(x, y)
      // About the surface under the pointer, or over paper about the middle of the scene
      return turnAbout(surfaceAt(x, y)?.point ?? [...scene.middle])
    },
    beginMove(x, y) {
      travel.stop()
      const move = rig.pan(seenAt(x, y))
      return (dx, dy) => {
        move(dx, dy)
        touch()
      }
    },
    endCamera: atRest,
    zoom(x, y, { factor, smooth }) {
      travel.zoom(seenAt(x, y), factor, smooth)
      touch()
    },
    showAll: () => show(),
    snapping: () => state.snap.enabled,
    toolMove: p => tool()?.move(p),
    toolDown(p) {
      travel.stop()
      return tool()?.down(p) ?? false
    },
    toolUp(p) {
      tool()?.up?.(p)
      picture.quiet = false
      // The gesture is over, also where the model had nothing more to say about it
      old.scene ||= old.live
      old.live = false
      if (old.scene || picture.stale) touch()
    },
    toolDoubleClick: p => tool()?.doubleClick?.(p),
    hover(at) {
      pointer = at
      if (!at) {
        tool()?.away?.()
        return events.onPointer(null)
      }
      const hit = pick(at.x, at.y)
      const ray = stage.ray(at.x, at.y)
      const point = hit?.point ?? stage.onPlane(ray, [0, 0, 0], [0, 1, 0])
        ?? stage.onPlane(ray, scene.middle, rig.axes.forward)
      events.onPointer(point && { point, ref: hit?.ref ?? null })
    },
    contextMenu(clientX, clientY) {
      const { x, y } = local(clientX, clientY)
      if (cube?.covers(x, y)) return
      events.onContextMenu({ clientX, clientY, ref: pick(clientX, clientY, { locked: true })?.ref ?? null })
    },
    setCursor(cursor) {
      cameraCursor = cursor ?? ''
      canvas.style.cursor = cameraCursor || toolCursor
    },
  }, signal)

  cube = cubeHost ? createViewCube(cubeHost, {
    look(region) {
      const view = viewOf(region)
      if (view) return goTo(view)
      views.look(lookFrom(region), ahead())
      inPerspective()
    },
    home() {
      sync()
      views.home()
      inPerspective()
    },
    beginTurn() {
      travel.stop()
      return turnAbout(views.pivot(ahead()), 1)
    },
    endTurn: atRest,
    step(right, up) {
      const { yaw, pitch } = travel.goal.pose
      const next = { yaw: yaw + right * STEP, pitch: Math.max(0, Math.min(Math.PI / 2, pitch + up * STEP)) }
      if (!right && next.pitch === pitch) return
      views.look(next, ahead())
      inPerspective()
    },
    square: () => goTo(nearestView(travel.goal.pose)),
    turnPlan,
    zoom({ factor, smooth }) {
      travel.zoom(ahead(), factor, smooth)
      touch()
    },
    leave: () => canvas.focus({ preventScroll: true }),
    pass: event => canvas.dispatchEvent(new PointerEvent(event.type, event)),
    hint(hint) {
      cubeHint = hint
      events.onHint(cubeHint ?? toolHint)
    },
  }, signal) : null

  // ---- the model and the page ----
  const unsubscribe = model.subscribe(({ topic, live }) => {
    if (topic === 'origin') return
    old.live = live
    picture.quiet = live && input.tooling
    if (topic === 'assets') picture.retryImages()
    if (topic === 'problems' || topic === 'assets') picture.renew()
    else old.scene = true
    if (topic === 'selection' && !live) picture.labels.settle()
    if (topic === 'world') {
      scene.forget()
      lookAtWorld()
    }
    touch()
  })

  function resize(): void {
    rect = canvas.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return
    picture.resize(rect.width, rect.height)
    rig.resize(rect.width, rect.height)
    cube?.resize(rect.width, rect.height)
    if (rig.framed) show(undefined, false)
    touch()
  }
  /** Another display, or another zoom of the page: the plate has other pixels. */
  function watchDensity(): void {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
      watchDensity()
      resize()
    }, { signal, once: true })
  }
  watchDensity()
  const sizes = new ResizeObserver(resize)
  sizes.observe(canvas)
  canvas.addEventListener('webglcontextrestored', () => {
    picture.renew()
    touch()
  }, { signal })
  document.fonts.addEventListener('loadingdone', () => {
    picture.labels.remeasure()
    cube?.remeasure()
    request()
  }, { signal })

  resize()
  lookAtWorld()
  activate(state.tool)

  return {
    setState(next) {
      const before = state
      state = next
      picture.renew()
      if (next.theme !== before.theme) picture.repaint()
      if (next.shading !== before.shading) resize()
      goTo(next.view)
      activate(next.tool)
      touch()
    },
    frame: (refs, { animate = true } = {}) => show(refs, animate),
    focusPoint() {
      const at = pointer ?? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      sync()
      return stage.onPlane(stage.ray(at.x, at.y), [0, 0, 0], [0, 1, 0]) ?? [scene.middle[0], 0, scene.middle[2]]
    },
    wayOf(arrow) {
      sync()
      return wayOf(stage, arrow)
    },
    camera() {
      travel.finish()
      return rig.save()
    },
    turnPlan: () => turnPlan(1),
    setCamera(view) {
      travel.drop()
      rig.restore(view)
      picture.renew()
      tellView(view.kind)
      atRest()
      touch()
    },
    key(event) {
      if (event.key === 'Escape' && cube?.cancel()) return true
      return input.key(event) || (tool()?.key?.(event) ?? false)
    },
    cancel: () => input.cancel() || (cube?.cancel() ?? false) || (tool()?.cancel() ?? false),
    setHover,
    pick: (x, y) => pick(x, y)?.ref ?? null,
    dispose() {
      if (signal.aborted) return
      life.abort()
      sizes.disconnect()
      frames.cancel()
      unsubscribe()
      tool()?.leave?.()
      input.dispose()
      cube?.dispose()
      picture.dispose()
    },
  }
}
