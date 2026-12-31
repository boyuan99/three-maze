// The 3D view of the scene designer as the rest of the program sees it. The view draws what the
// model compiled, turns the mouse into gestures on the document (src/designer/core), and reports what
// happens; it knows nothing of Vue. createViewport() in ./index.ts makes one.
import type { Vec3 } from '../../experiment/types.ts'
import type { DesignerModel } from '../app/model.ts'
import type { Overlays, Shading, Tool, View } from '../app/workbench.ts'
import type { Ref } from '../core/refs.ts'
import type { SavedView } from '../core/sidecar.ts'
import type { SnapSettings } from '../core/snapping.ts'

/** How the view is set up; the interface sets it, whole, whenever something of it changes. */
export interface ViewportState {
  tool: Tool
  view: View
  shading: Shading
  overlays: Overlays
  cutaway: boolean
  snap: SnapSettings
  theme: 'light' | 'dark'
  /** The camera goes its ways so that the eye can follow, even where the system asks for less motion. */
  smooth: boolean
}

/** What the current step of a tool expects, for the status bar: 'Click the next corner', keys ['Enter ends', 'Backspace goes back']. */
export interface Hint {
  text: string
  keys: Array<{ key: string, does: string }>
}

export interface PointerInfo {
  /** The point under the pointer (on a surface, else on the floor plane), cm. */
  point: Vec3
  ref: Ref | null
}

export interface ViewportEvents {
  onPointer(info: PointerInfo | null): void
  /** The person changed the view with the mouse (orbiting out of a flat view gives 'perspective'). */
  onView(view: View): void
  /** A tool has finished and another is active. */
  onTool(tool: Tool): void
  onHint(hint: Hint | null): void
  onContextMenu(at: { clientX: number, clientY: number, ref: Ref | null }): void
  onNotify(message: string): void
  /** The strong lines of the grid stand this far apart now, cm. */
  onGrid?(pitch: number): void
}

export interface ViewportOptions {
  canvas: HTMLCanvasElement
  /** An element of the same size over the canvas, without pointer events, for names and lengths. */
  labels: HTMLElement
  /** Another one for the view cube, where the Tab key should come by; without it there is no cube. */
  cube?: HTMLElement | null
  model: DesignerModel
  state: ViewportState
  events: ViewportEvents
}

/** The arrow keys, by where they point in the picture. */
export type Arrow = 'Left' | 'Right' | 'Up' | 'Down'

export interface Viewport {
  setState(state: ViewportState): void
  /** Moves the camera so that these things (default: everything) fill the view. */
  frame(refs?: readonly Ref[], options?: { animate?: boolean }): void
  /** The point on the floor under the pointer, or in the middle of the view, cm. */
  focusPoint(): Vec3
  /** The way an arrow key points in the picture, as a step of 1 cm along an axis of the world. */
  wayOf(arrow: Arrow): Vec3
  camera(): SavedView
  setCamera(view: SavedView): void
  /** Turns the plan by a quarter, clockwise: goes to the view from above, if it is not there. */
  turnPlan(): void
  /**
   * A key press, before the shell looks for a command: a tool in the middle of something takes the
   * keys it uses then (Enter, Backspace, digits for an exact length, Escape). False if none did.
   */
  key(event: KeyboardEvent): boolean
  /** Ends the current gesture or tool step, as Escape does. False if there was nothing to end. */
  cancel(): boolean
  /** Draws a thing as pointed at (the pointer is over its row in a list), or none. */
  setHover(ref: Ref | null): void
  /** The thing at a point of the window, for what is dropped there (a material on a wall). */
  pick(clientX: number, clientY: number): Ref | null
  dispose(): void
}
