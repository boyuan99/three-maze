// A stand-in for the stage, to try the tools in Node: a plain three.js camera over the real model, with
// picking by three's own raycaster on boxes, cylinders and balls made from the compiled world. It says
// where a point of the world is on a plate of 1600 x 1000 pixels, passes presses, moves and keys to the
// active tool in the order the real stage does (src/designer/viewport/input.ts), changes the tool when
// the tool asks for it, as the shell would, and keeps what the tool showed.
import * as THREE from 'three'
import type { ExperimentFile, SceneNode, Vec3 } from '../../../../../src/experiment/types.ts'
import { createModel } from '../../../../../src/designer/app/model.ts'
import type { DesignerModel } from '../../../../../src/designer/app/model.ts'
import { defaultWorkbench } from '../../../../../src/designer/app/workbench.ts'
import type { Tool, View } from '../../../../../src/designer/app/workbench.ts'
import { refBounds, sceneBounds } from '../../../../../src/designer/core/commands.ts'
import {
  boundsCenter,
  groupFrame,
  shapeBox,
  yawMatrix,
  worldPoint,
  zoneBox,
} from '../../../../../src/designer/core/geometry.ts'
import type { Matrix3, OrientedBox } from '../../../../../src/designer/core/geometry.ts'
import { parseRef, ref } from '../../../../../src/designer/core/refs.ts'
import type { Ref } from '../../../../../src/designer/core/refs.ts'
import { findNode } from '../../../../../src/designer/core/tree.ts'
import type {
  Hit,
  LabelKind,
  Stage,
  ToolHandler,
  ToolPointer,
} from '../../../../../src/designer/viewport/stage.ts'
import { plateUniforms } from '../../../../../src/designer/viewport/lines.ts'
import type { Palette } from '../../../../../src/designer/viewport/theme.ts'
import type { Hint, ViewportState } from '../../../../../src/designer/viewport/types.ts'
import { TOOL_FACTORIES } from '../../../../../src/designer/viewport/tools/index.ts'
import { layHandles } from '../../../../../src/designer/viewport/tools/handles.ts'
import type { Handle } from '../../../../../src/designer/viewport/tools/handles.ts'
import { subjectOf } from '../../../../../src/designer/viewport/tools/subject.ts'
import { memoryFiles } from '../../app/fakes.ts'

const WIDTH = 1600
const HEIGHT = 1000
const FOV = 19
const DEG = Math.PI / 180
/** Every colour is black: nobody looks at them here. */
const BLACK = new Proxy({} as Palette, { get: () => [0, 0, 0, 1] })

export type Place = Vec3 | { x: number, y: number }
export interface Held {
  shift?: boolean
  ctrl?: boolean
  alt?: boolean
}

export interface Bench {
  model: DesignerModel
  stage: Stage
  state: ViewportState
  /** What the tool showed last. */
  shown: {
    hint: Hint | null
    cursor: string
    hover: Ref | null
    frame: Parameters<Stage['setFrame']>[0]
    guides: Parameters<Stage['setGuides']>[0]
    labels: Array<{ kind: LabelKind, text: string }>
    dimensions: string[]
  }
  readonly tool: Tool
  use(tool: Tool): void
  view(view: View): void
  /** Where a point of the world is on the plate. */
  at(point: Place): { x: number, y: number }
  move(to: Place, held?: Held): void
  press(at: Place, held?: Held): void
  release(held?: Held): void
  /** Press, move there in steps, release. */
  drag(from: Place, to: Place, held?: Held): void
  click(at: Place, held?: Held): void
  doubleClick(at: Place, held?: Held): void
  /** True if the tool used it. */
  key(key: string, held?: Held): boolean
  type(text: string): void
  /** The next picture is drawn, without the pointer. */
  tick(): void
  /** The pointer leaves the plate. */
  away(): void
  /** The handles of the selection, by id. */
  handles(): Record<string, Handle>
  node<T extends SceneNode = SceneNode>(id: string): T
  selection(): readonly Ref[]
  /** The text beside the pointer. */
  readout(): string | undefined
}

/** A file with these things in its one world. */
export const experiment = (
  objects: SceneNode[],
  more: Partial<ExperimentFile['worlds'][string]> = {},
  length: 'cm' | 'mm' | 'm' = 'cm',
): ExperimentFile => ({
  format: 'three-maze-experiment',
  version: '1.0',
  units: { length },
  initialWorld: 'maze',
  worlds: { maze: { fall: 'none', objects, spawns: { start: { position: [0, 0, 0] } }, ...more } },
})

const YAW: Record<View, [number, number]> = {
  perspective: [33, 37],
  top: [0, 90],
  front: [0, 0],
  back: [180, 0],
  left: [-90, 0],
  right: [90, 0],
}
const AXIS = { top: 1, front: 2, back: 2, left: 0, right: 0 } as const

export function bench(
  file: ExperimentFile,
  /** `turn`: how far the plan is turned in the view from above, degrees; `cube`: what the view cube covers. */
  options: { view?: View, tool?: Tool, distance?: number, look?: Vec3, turn?: number, cube?: Stage['cube'] } = {},
): Bench {
  const model = createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file, after: () => () => {} })
  const workbench = defaultWorkbench()
  const bench: Partial<Bench> = {}
  let view: View = options.view ?? 'perspective'
  let state: ViewportState = {
    tool: options.tool ?? 'select',
    view,
    shading: 'studio',
    overlays: workbench.overlays,
    cutaway: true,
    snap: workbench.snap,
    theme: 'light',
    smooth: false,
  }
  let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera

  function aim(): void {
    const pitch = YAW[view][1]
    const yaw = view === 'top' ? (options.turn ?? 0) : YAW[view][0]
    const bounds = sceneBounds(model.doc.scope)
    const look = new THREE.Vector3(...(options.look ?? (bounds ? boundsCenter(bounds) : [0, 0, 0])))
    const away = options.distance ?? 460
    const back = new THREE.Vector3(
      Math.sin(yaw * DEG) * Math.cos(pitch * DEG),
      Math.sin(pitch * DEG),
      Math.cos(yaw * DEG) * Math.cos(pitch * DEG),
    )
    if (view === 'perspective') camera = new THREE.PerspectiveCamera(FOV, WIDTH / HEIGHT, 1, 5000)
    else {
      const half = away * Math.tan((FOV / 2) * DEG)
      camera = new THREE.OrthographicCamera(
        (-half * WIDTH) / HEIGHT,
        (half * WIDTH) / HEIGHT,
        half,
        -half,
        -5000,
        5000,
      )
    }
    camera.position.copy(look).addScaledVector(back, away)
    camera.rotation.set(-pitch * DEG, yaw * DEG, 0, 'YXZ')
    camera.updateMatrixWorld(true)
    camera.updateProjectionMatrix()
  }
  aim()

  const shown: Bench['shown'] = {
    hint: null,
    cursor: '',
    hover: null,
    frame: null,
    guides: [],
    labels: [],
    dimensions: [],
  }
  const labels = new Set<{ kind: LabelKind, text: string, visible: boolean }>()
  const dimensions = new Set<{ text: string }>()

  const raycaster = new THREE.Raycaster()
  const rayAt = (x: number, y: number) => {
    raycaster.setFromCamera(new THREE.Vector2((x / WIDTH) * 2 - 1, 1 - (y / HEIGHT) * 2), camera)
    return raycaster.ray.clone()
  }
  const toScreen = (p: Readonly<Vec3>) => {
    const v = new THREE.Vector3(...p).project(camera)
    return v.z > 1 ? null : { x: ((v.x + 1) / 2) * WIDTH, y: ((1 - v.y) / 2) * HEIGHT }
  }

  /** Everything one could hit, as three.js meshes. */
  function meshes(locked: boolean): THREE.Mesh[] {
    const list: THREE.Mesh[] = []
    const add = (
      target: Ref,
      geometry: THREE.BufferGeometry,
      position: Readonly<Vec3>,
      turn: (mesh: THREE.Mesh) => void,
    ) => {
      if (model.isHidden(target) || (!locked && model.isLocked(target))) return
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
          side:
            target.startsWith('object:') && geometry.type === 'PlaneGeometry'
              ? THREE.DoubleSide
              : THREE.FrontSide,
        }),
      )
      mesh.name = target
      mesh.position.set(...position)
      turn(mesh)
      mesh.updateMatrixWorld(true)
      list.push(mesh)
    }
    const world = model.scene.ir!.world
    for (const { id, shape, position, rotation } of world.primitives) {
      add(
        ref('object', id),
        shape.kind === 'box'
          ? new THREE.BoxGeometry(...shape.size)
          : shape.kind === 'plane'
            ? new THREE.PlaneGeometry(...shape.size)
            : shape.kind === 'cylinder'
              ? new THREE.CylinderGeometry(shape.radius, shape.radius, shape.height, 64)
              : new THREE.SphereGeometry(shape.radius, 64, 32),
        position,
        mesh => mesh.quaternion.set(...rotation),
      )
    }
    for (const [id, zone] of Object.entries(world.zones))
      add(ref('zone', id), new THREE.BoxGeometry(...zone.size), zone.position, mesh =>
        mesh.quaternion.set(...zone.rotation),
      )
    for (const [
      id,
      {
        position: [x, y, z],
      },
    ] of Object.entries(world.spawns))
      add(ref('spawn', id), new THREE.CylinderGeometry(0.5, 0.5, 4.15), [x, y + 2.075, z], () => {})
    world.lights.forEach((light, i) => {
      if (light.type !== 'ambient') add(ref('light', i), new THREE.SphereGeometry(1), light.position, () => {})
    })
    return list
  }
  function pick(x: number, y: number, { through = false, locked = false } = {}): Hit | null {
    rayAt(x, y)
    const hits = raycaster
      .intersectObjects(meshes(locked), false)
      .map((hit): Hit => ({
        ref: hit.object.name as Ref,
        point: hit.point.toArray(),
        distance: hit.distance,
        normal: hit.face!.normal.clone().transformDirection(hit.object.matrixWorld).toArray() as Vec3,
      }))
    const object = hits.find(hit => !hit.ref.startsWith('zone:'))
    return (through && object) || (hits[0] ?? null)
  }

  const box = (target: Ref): OrientedBox | null => {
    const { world, unit } = model.doc.scope
    const { kind, id } = parseRef(target)
    if (kind === 'object') {
      const visit = findNode(world, id)
      return visit && shapeBox(visit.node, groupFrame(visit.ancestors, unit), unit)
    }
    if (kind === 'zone') return world.zones?.[id] ? zoneBox(world.zones[id], unit) : null
    if (kind !== 'spawn' || !world.spawns[id]) return null
    const { position, heading } = world.spawns[id]
    const [x, y, z] = worldPoint(position, unit)
    return { center: [x, y + 2.075, z], matrix: yawMatrix(heading ?? 0) as Matrix3, size: [1, 4.15, 1] }
  }

  const stage: Stage = {
    model,
    get state() {
      return state
    },
    events: {
      onPointer() {},
      onView() {},
      onTool: tool => bench.use!(tool),
      onHint() {},
      onContextMenu() {},
      onNotify() {},
    },
    get camera() {
      return camera
    },
    get flat() {
      return view === 'perspective' ? null : { axis: AXIS[view] }
    },
    plate: { x0: 0, y0: 0, x1: WIDTH, y1: HEIGHT },
    cube: options.cube ?? null,
    palette: BLACK,
    uniforms: plateUniforms(),
    handles: new THREE.Group(),
    previews: new THREE.Group(),
    ray: rayAt,
    pick,
    pickFrame(x0, y0, x1, y1, whole) {
      const [l, r, t, b] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)]
      return meshes(false)
        .filter(mesh => {
          const { min, max } = refBounds(model.doc.scope, mesh.name as Ref)!
          const at = [0, 1, 2, 3, 4, 5, 6, 7].map(i =>
            toScreen([i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]])!,
          )
          if (whole) return at.every(p => p.x >= l && p.x <= r && p.y >= t && p.y <= b)
          return (
            Math.max(...at.map(p => p.x)) >= l
            && Math.min(...at.map(p => p.x)) <= r
            && Math.max(...at.map(p => p.y)) >= t
            && Math.min(...at.map(p => p.y)) <= b
          )
        })
        .map(mesh => mesh.name as Ref)
    },
    onPlane(ray, point, normal) {
      const hit = ray.intersectPlane(
        new THREE.Plane().setFromNormalAndCoplanarPoint(
          new THREE.Vector3(...normal),
          new THREE.Vector3(...point),
        ),
        new THREE.Vector3(),
      )
      return hit && hit.distanceTo(new THREE.Vector3(...point)) < 1e4 ? (hit.toArray() as Vec3) : null
    },
    pixelSize(at) {
      if (camera instanceof THREE.OrthographicCamera) return (camera.top - camera.bottom) / HEIGHT
      const depth = -new THREE.Vector3(...at).applyMatrix4(camera.matrixWorldInverse).z
      return (depth * 2 * Math.tan((FOV / 2) * DEG)) / HEIGHT
    },
    toScreen,
    bounds: target => refBounds(model.doc.scope, target),
    box,
    label(kind, _at, text) {
      const label = { kind, text, visible: true }
      labels.add(label)
      return { set: change => void Object.assign(label, change), remove: () => void labels.delete(label) }
    },
    dimension(_from, _to, _offset, text) {
      const line = { text }
      dimensions.add(line)
      return { set: change => void Object.assign(line, change), remove: () => void dimensions.delete(line) }
    },
    setGuides(guides) {
      shown.guides = guides
    },
    setHover(target) {
      shown.hover = target
    },
    setFrame(frame) {
      shown.frame = frame
    },
    setHint(hint) {
      shown.hint = hint
    },
    setCursor(cursor) {
      shown.cursor = cursor
    },
    request() {},
  }

  let handler: ToolHandler | null = null
  let old = false
  model.subscribe(() => {
    old = true
  })
  /** The next frame of the real stage: what has changed is told once. */
  const frame = () => {
    if (!old) return
    old = false
    handler?.refresh?.()
  }
  const made = new Map<Tool, ToolHandler>()

  let place = { x: 0, y: 0 }
  let down = false
  const pointer = ({ shift = false, ctrl = false, alt = false }: Held = {}): ToolPointer => ({
    clientX: place.x,
    clientY: place.y,
    shift,
    ctrl,
    alt,
    snap: state.snap.enabled && !alt,
  })
  const at: Bench['at'] = point => {
    if (!Array.isArray(point)) return point
    const screen = toScreen(point)
    if (!screen) throw new Error(`${point} is behind the camera`)
    return { x: Math.round(screen.x), y: Math.round(screen.y) }
  }

  Object.assign(bench, {
    model,
    stage,
    shown,
    use(tool) {
      if (tool === state.tool && handler) return
      handler?.leave?.()
      state = { ...state, tool }
      handler = made.get(tool) ?? TOOL_FACTORIES[tool](stage)
      made.set(tool, handler)
      handler.enter?.()
      old = true
    },
    view(next) {
      view = next
      state = { ...state, view }
      aim()
      old = true
      frame()
    },
    at,
    move(to, held) {
      place = at(to)
      handler!.move(pointer(held))
      frame()
    },
    press(to, held) {
      bench.move!(to, held)
      down = handler!.down(pointer(held))
      frame()
    },
    release(held) {
      if (down) handler!.up?.(pointer(held))
      down = false
      frame()
    },
    drag(from, to, held) {
      const [a, b] = [at(from), at(to)]
      bench.press!(a, held)
      for (let i = 1; i <= 6; i++)
        bench.move!(
          { x: Math.round(a.x + ((b.x - a.x) * i) / 6), y: Math.round(a.y + ((b.y - a.y) * i) / 6) },
          held,
        )
      bench.release!(held)
    },
    click(to, held) {
      bench.press!(to, held)
      bench.release!(held)
    },
    doubleClick(to, held) {
      bench.click!(to, held)
      bench.click!(to, held)
      handler!.doubleClick?.(pointer(held))
      frame()
    },
    key(key, { shift = false, ctrl = false, alt = false } = {}) {
      const taken =
        handler!.key?.({ key, shiftKey: shift, ctrlKey: ctrl, altKey: alt, metaKey: false } as KeyboardEvent)
        ?? false
      frame()
      return taken
    },
    type(text) {
      for (const ch of text) bench.key!(ch)
    },
    tick: frame,
    away: () => handler?.away?.(),
    handles() {
      const subject = subjectOf(stage)
      return Object.fromEntries((subject ? layHandles(stage, subject) : []).map(handle => [handle.id, handle]))
    },
    node<T extends SceneNode>(id: string) {
      const visit = findNode(model.doc.world, id)
      if (!visit) throw new Error(`there is no ${id}`)
      return visit.node as T
    },
    selection: () => model.doc.selection,
    readout: () =>
      [...labels].find(label => label.visible && (label.kind === 'dimension' || label.kind === 'warning'))
        ?.text,
  } satisfies Omit<Bench, 'tool' | 'state'>)
  Object.defineProperties(bench, {
    tool: { get: () => state.tool },
    state: {
      get: () => state,
      set: (next: ViewportState) => {
        state = next
      },
    },
  })
  Object.defineProperties(shown, {
    labels: { get: () => [...labels].filter(label => label.visible) },
    dimensions: { get: () => [...dimensions].map(line => line.text) },
  })
  bench.use!(state.tool)
  frame()
  return bench as Bench
}

/** Where a handle is, moved by some pixels. */
export const beside = (
  { x, y }: { x: number, y: number },
  dx: number,
  dy: number,
): { x: number, y: number } => ({ x: x + dx, y: y + dy })
