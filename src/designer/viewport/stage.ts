// The two halves of the 3D view and the line between them. The stage (./index.ts) draws
// the compiled scene, moves the camera, finds what is under the pointer and shows names, lengths and
// guides. The tools (./tools/) decide what a press, a drag or a key means: select, move and resize,
// draw a wall. A tool never touches the renderer or the page; the stage never changes the document.
//
// The stage takes camera moves (right and middle button, Space with the left button, the wheel) for
// itself; everything else goes to the active tool as a ToolPointer.
import type * as THREE from 'three'
import type { Vec3 } from '../../experiment/types.ts'
import type { DesignerModel } from '../app/model.ts'
import type { Bounds, OrientedBox } from '../core/geometry.ts'
import type { Ref } from '../core/refs.ts'
import type { Guide } from '../core/snapping.ts'
import type { PlateUniforms } from './lines.ts'
import type { Rect } from './placement.ts'
import type { Palette } from './theme.ts'
import type { Hint, ViewportEvents, ViewportState } from './types.ts'

/** What is under the pointer. */
export interface Hit {
  ref: Ref
  /** Where, cm, and which way that surface faces (world, unit length). */
  point: Vec3
  normal: Vec3
  /** From the camera, cm. */
  distance: number
}

/** What a label says: how large something is, or why that cannot be. */
export type LabelKind = 'dimension' | 'warning'

/** A piece of text at a place in the world, drawn upright by the page over the canvas. */
export interface Label {
  set(change: { at?: Vec3, text?: string, kind?: LabelKind }): void
  remove(): void
}

/** A length with its two ends, drawn as a dimension line beside what it measures. */
export interface DimensionLine {
  set(change: { from?: Vec3, to?: Vec3, /** which way the line stands off, cm */ offset?: Vec3, text?: string }): void
  remove(): void
}

export interface Stage {
  readonly model: DesignerModel
  /** The current setup (tool, snapping, defaults, theme); read it afresh, it is replaced as a whole. */
  readonly state: ViewportState
  readonly events: ViewportEvents
  readonly camera: THREE.PerspectiveCamera | THREE.OrthographicCamera
  /** Whether the view is flat (from above or from a side) and which axis it looks along. */
  readonly flat: { axis: 0 | 1 | 2 } | null
  /** The part of the window that the view fills, CSS pixels. */
  readonly plate: Rect
  /** What the view cube takes of the window: nothing there can be pointed at. Null: there is none. */
  readonly cube: Rect | null
  /** The colours of the theme that is shown; another object for another theme. */
  readonly palette: Palette
  /** What a shader has to know of the plate; up to date whenever something is drawn. */
  readonly uniforms: PlateUniforms
  /** For handles: drawn after the scene and not hidden by it. The tool owns what it puts here. */
  readonly handles: THREE.Group
  /** For shapes being drawn: part of the scene, hidden by what is in front. */
  readonly previews: THREE.Group

  /** The ray through a point of the window (clientX, clientY). */
  ray(clientX: number, clientY: number): THREE.Ray
  /**
   * What is there: objects, zones, spawns, lights that are shown and not locked. A zone counts only
   * where no object is in front of it, and gives way to an object behind it when `through` is set.
   */
  pick(clientX: number, clientY: number, options?: { through?: boolean, locked?: boolean }): Hit | null
  /** Everything whose place on the screen lies in a frame (window coordinates), wholly or in part. */
  pickFrame(x0: number, y0: number, x1: number, y1: number, whole: boolean): Ref[]
  /** Where a ray meets a plane; null if it does not, or only far beyond the scene. */
  onPlane(ray: THREE.Ray, point: Readonly<Vec3>, normal: Readonly<Vec3>): Vec3 | null
  /** cm that one CSS pixel covers at a point of the world. */
  pixelSize(at: Readonly<Vec3>): number
  /** Where a point of the world is in the window, or null behind the camera. */
  toScreen(at: Readonly<Vec3>): { x: number, y: number } | null

  /** World bounds and oriented box of a thing (a group has no box of its own). */
  bounds(ref: Ref): Bounds | null
  box(ref: Ref): OrientedBox | null

  label(kind: LabelKind, at: Vec3, text: string): Label
  dimension(from: Vec3, to: Vec3, offset: Vec3, text: string): DimensionLine
  setGuides(guides: readonly Guide[]): void
  /** A thing to draw as pointed at, or null. */
  setHover(ref: Ref | null): void
  /** The rectangle of a frame selection in window coordinates, or null. */
  setFrame(frame: { x0: number, y0: number, x1: number, y1: number } | null): void
  setHint(hint: Hint | null): void
  setCursor(cursor: string): void
  /** Draws a frame soon; call it after changing handles or previews. */
  request(): void
}

/** A pointer event for a tool. */
export interface ToolPointer {
  clientX: number
  clientY: number
  shift: boolean
  ctrl: boolean
  alt: boolean
  /** Whether snapping applies now: it is on and Alt is not held. */
  snap: boolean
}

export interface ToolHandler {
  /** The tool becomes active. */
  enter?(): void
  /** Another becomes active: take handles, previews and labels away, cancel a gesture. */
  leave?(): void
  move(pointer: ToolPointer): void
  /** The pointer has left the plate: take previews away that follow it. */
  away?(): void
  /** True to receive every move until the button is released. */
  down(pointer: ToolPointer): boolean
  up?(pointer: ToolPointer): void
  doubleClick?(pointer: ToolPointer): void
  /** A key press, before the shell looks for a command; true if the tool used it (Viewport.key). */
  key?(event: KeyboardEvent): boolean
  /** Escape. True if there was something to end. */
  cancel(): boolean
  /** The file, the selection, the view or the setup changed: put handles and labels in their place. */
  refresh?(): void
}

export type ToolFactory = (stage: Stage) => ToolHandler
