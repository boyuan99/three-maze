// What a generator is: a few parameters, from which the scene designer builds a form, and a function
// that turns their values into plain objects, zones, spawns, materials and textures of format 1.0
// (ADR-0005). Nothing of the generator enters the experiment file: a maze made here is the same kind
// of file as one written by hand, and the parameters it came from stay in the designer's sidecar
// (docs/scene-designer.md, rule 1). Types only.
//
// Lengths are cm. Mazes lie on the floor plane with their walls standing on height 0; -Z is ahead of
// an agent with heading 0 and called north or far, +X is to its right and called east.
import type {
  AssetPath, Environment, Id, Light, Material, SceneNode, Spawn, Task, Texture, Vec2, World, Zone,
} from '../../experiment/types.ts'
import type { PatternSpec } from './patterns.ts'

export interface Generator {
  id: string
  title: string
  /** One sentence for a list of generators. */
  summary: string
  /** 'maze': a whole world with a start. 'part': one group to put into a scene. */
  kind: 'maze' | 'part'
  parameters: readonly ParameterSpec[]
  /**
   * Limits that hold between parameters (a hub must be large enough for its arms): corrects `values`
   * in place and says so, for the field concerned. checkParameters() calls it with values that are
   * each within its own limits.
   */
  constrain?(values: ParameterValues, say: (key: string, message: string) => void): void
  /** The scene for these values; missing or wrong ones are corrected as checkParameters() does. */
  build(values?: ParameterValues): GeneratedScene
}

// ---- parameters ----

export type ParameterValue = number | string | boolean | Segment[] | GridCells | PatternSpec
/** Values by the parameters' keys: plain JSON, as a sidecar keeps them. */
export type ParameterValues = Record<string, ParameterValue>

/** What was wrong with a value, for the field it was typed into. */
export interface ParameterMessage {
  key: string
  message: string
}

/** Holds while another parameter has one of these values. */
export interface Condition {
  key: string
  is: ReadonlyArray<string | number | boolean>
}

interface ParameterCommon {
  key: string
  label: string
  /** What it is and what a good value is, in one or two sentences. */
  help: string
  /** The heading it stands under; parameters of one section follow each other. */
  section: string
  /** Shown only while all of these hold; a hidden parameter keeps its value and has no effect. */
  visibleWhen?: readonly Condition[]
}

interface NumberParameter extends ParameterCommon {
  default: number
  min: number
  max: number
  /** The step of a slider or an arrow key; values in between are fine. */
  step: number
}

/** A length in cm. */
export interface LengthParameter extends NumberParameter { type: 'length' }
/** Degrees. */
export interface AngleParameter extends NumberParameter { type: 'angle' }
/** A whole number: a count, or an amount in `unit`. */
export interface IntegerParameter extends NumberParameter { type: 'integer', unit?: string }
export interface ToggleParameter extends ParameterCommon { type: 'toggle', default: boolean }
export interface ChoiceParameter extends ParameterCommon {
  type: 'choice'
  default: string
  options: ReadonlyArray<{ value: string, label: string }>
}
/** A list of stretches (of a track, or panels in a row), each with a name, a length and a look. */
export interface SegmentsParameter extends ParameterCommon {
  type: 'segments'
  default: Segment[]
  /** What one of them is called, for a button: 'segment', 'panel'. */
  item: string
  minCount: number
  maxCount: number
  minLength: number
  maxLength: number
}
/** A grid of cells that are open or closed, drawn by clicking (./grid.ts has the helpers). */
export interface CellsParameter extends ParameterCommon {
  type: 'cells'
  default: GridCells
  maxColumns: number
  maxRows: number
}
/** The look of a surface: a pattern (./patterns.ts), or a plain colour. */
export interface PatternParameter extends ParameterCommon { type: 'pattern', default: PatternSpec }

export type ParameterSpec =
  | LengthParameter | AngleParameter | IntegerParameter | ToggleParameter | ChoiceParameter
  | SegmentsParameter | CellsParameter | PatternParameter

export interface Segment {
  /** Used in the ids of its objects: a letter, then letters, digits or _. */
  name: string
  /** cm along the track (of a panel: its width). */
  length: number
  look: PatternSpec
  /** Whether the floor takes the look too; default false: the track's floor. */
  floor?: boolean
}

export interface GridCells {
  /**
   * One text per row, the far (north, -Z) row first, one character per column, the left (west, -X)
   * column first: '.' is open, '#' closed.
   */
  rows: string[]
  /** The open cell where the agent starts, and the one with the reward: [column, row], from 0. */
  start: [number, number]
  goal: [number, number]
}

// ---- the result ----

export interface GeneratedScene {
  /** For a part: one group. */
  objects: SceneNode[]
  /** With `start` for a maze. A part has one too, but only to look at it on its own. */
  spawns: Record<Id, Spawn>
  zones: Record<Id, Zone>
  materials: Record<Id, Material>
  textures: Record<Id, Texture>
  lights: Light[]
  environment: Environment
  fall: World['fall']
  task: Task | null
  /** The images its textures need, by the path the textures name them by (generatedAssets()). */
  patterns: Record<AssetPath, PatternSpec>
  /** What a drawing of the floor plan should measure. */
  dimensions: PlanDimension[]
  /** What the author should know, one sentence each: values that do not fit each other well. */
  notes: string[]
  /** For a part: the ground it stands on when it is shown on its own, not to be inserted with it. */
  stage?: { objects: SceneNode[], materials: Record<Id, Material> }
}

export interface PlanDimension {
  /** The measured points [x, z], cm. */
  from: Vec2
  to: Vec2
  text: string
  /**
   * Where the dimension line runs: this many cm to the right of the way from `from` to `to`, seen from
   * above; negative to the left; 0 between the points themselves.
   */
  offset: number
}
