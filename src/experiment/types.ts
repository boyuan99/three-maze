// The experiment file, formats 1.0 and 1.1 (ADR-0005; plan item TS-03): the types of the JSON document
// that holds one experiment's worlds and task. The layout (top-level keys, the worlds' and the task's
// keys, action forms, event names) is ADR-0005's; the field names inside objects, materials,
// textures, lights, zones and spawns are settled here and in schema/experiment-v1.schema.json, which
// must agree with this file (test/frontend/experiment).
//
// Format 1.1 (ADR-0005, Amendment 2026-12-24) adds what an experiment with several worlds needs: more
// than one entry in `worlds`, the action `switchWorld`, the event `world:switched`, `taskParams`,
// `{ add }` in the action `set`, and reward amounts that are read from somewhere; variables that count over
// the last trials; in `trials` a seed of its own for every session (`seedPerSession`) and orders without long
// runs (`maxRun`); what a file offers the person who runs it, `setting` in a variable and `buttons`; zones
// with `edges` that stand where a setting says; and timers of so many ms. A file says "1.1" if it uses one of
// these, and "1.0" otherwise (./version.ts).
//
// Conventions (ADR-0005 F3, F4): lengths in `units.length`; angles in degrees; times in seconds
// except where a key names its unit; vectors are arrays [x, y, z], floor-plane points [x, z];
// colours are sRGB strings "#rrggbb". Right-handed axes, +Y up; heading and yaw 0 look down -Z and
// positive yaw turns counter-clockwise seen from above (to the left, toward -X). Every key that is
// not required has a default that only the compiler applies (src/compiler/compileExperiment.ts): an
// absent key stays absent in the file.
//
// Nothing here knows the scene designer: the designer's own state (hidden and locked objects, camera
// bookmarks, generator parameters) lives in a sidecar file, never in the experiment (F2, F9).

export const EXPERIMENT_FORMAT = 'three-maze-experiment'
/** The versions of the format that this program reads. */
export const EXPERIMENT_VERSIONS = ['1.0', '1.1'] as const
export type ExperimentVersion = (typeof EXPERIMENT_VERSIONS)[number]
/** What a file says that needs nothing newer, such as a plain new one. */
export const EXPERIMENT_VERSION = '1.0' satisfies ExperimentVersion

/** A name an author chooses: ^[A-Za-z][A-Za-z0-9_]*$ (ADR-0005 F4), at most LONGEST_NAME characters */
export type Id = string
/**
 * F4 gives no limit, but what runs a session has one: the link between the programs (the id of
 * protocol/v1/common.schema.json), the render host and the recorder refuse a longer name, and some of them
 * only when it comes, in the middle of a session.
 */
export const LONGEST_NAME = 64
export type Vec2 = [number, number]
export type Vec3 = [number, number, number]
/** An sRGB display value, "#rrggbb" */
export type Color = string
/** A path relative to the experiment file's folder, with forward slashes (ADR-0005 F9) */
export type AssetPath = string

export const LENGTH_UNITS = ['cm', 'mm', 'm'] as const
export type LengthUnit = (typeof LENGTH_UNITS)[number]

export interface ExperimentFile {
  /** A path or URL for editors; the compiler ignores it. */
  $schema?: string
  format: typeof EXPERIMENT_FORMAT
  /** "1.1" if the file uses what 1.1 adds (neededVersion() in ./version.ts says which). */
  version: ExperimentVersion
  meta?: Meta
  units: { length: LengthUnit }
  renderer?: RendererSettings
  /**
   * The worlds by their ids: one, or several between which the task switches (format 1.1). Nothing is
   * shared between them but the task and the renderer's settings.
   */
  worlds: Record<Id, World>
  /** The world a session starts in. */
  initialWorld: Id
  /** Without it the world runs with no task events. */
  task?: Task
}

export interface Meta {
  title?: string
  description?: string
}

/**
 * The stimulus renderer's settings, one set per session (ADR-0005 F7; src/render/renderer.ts
 * StimulusSettings). The camera's projection belongs to the display, not to the experiment (F2).
 */
export interface RendererSettings {
  /** Shadow maps; default false (owner decision D7 a). Point lights never cast shadows. */
  shadows?: boolean
  /** Anisotropic filtering of textures, 1 to 16; default 1. */
  anisotropy?: number
  /** Default true. */
  antialias?: boolean
}

export interface World {
  /** What happens where the agent's ground ray finds no floor (ADR-0001 R4). */
  fall: 'gravity' | 'none'
  /** Length units per s², negative; default -981 cm/s² (ADR-0001 R3). */
  gravity?: number
  environment?: Environment
  lights?: Light[]
  textures?: Record<Id, Texture>
  materials?: Record<Id, Material>
  /** The node tree. Ids are unique in the whole tree. */
  objects: SceneNode[]
  /** Must contain `start`, where every session begins and where a switch to this world leads. */
  spawns: Record<Id, Spawn>
  /** Their names are this world's: worlds that name their reward zone alike share one handler. */
  zones?: Record<Id, Zone>
  /**
   * Values that `{"param": ...}` reads while this world is the current one, where the trial's block
   * has no parameter of that name (format 1.1).
   */
  taskParams?: Record<Id, Scalar>
}

export interface Environment {
  /** Default "#000000". */
  background?: Color
  fog?: Fog
  skybox?: Skybox
}

export type Fog =
  | { type: 'linear', color: Color, near: number, far: number }
  /** `density` is per length unit. */
  | { type: 'exp2', color: Color, density: number }

export interface Skybox {
  /** An equirectangular EXR image. */
  image: AssetPath
  /** Turns the sky about +Y, degrees, as every yaw does: positive to the left. Default 0. */
  yaw?: number
  /**
   * Whether the sky also lights the scene (three.js scene.environment); default false. It lights
   * `standard` materials only: three.js gives `lambert` ones no light from an environment.
   */
  lighting?: boolean
}

/**
 * Lights are declared per world and never change during a session (ADR-0005 F7). They affect
 * `lambert` and `standard` materials only.
 */
export type Light = AmbientLight | DirectionalLight | PointLight

interface LightCommon {
  /** Default "#ffffff". */
  color?: Color
  /** three.js's intensity (distances counted in cm); default 1. */
  intensity?: number
}

export interface AmbientLight extends LightCommon {
  type: 'ambient'
}

export interface DirectionalLight extends LightCommon {
  type: 'directional'
  /** Where the light comes from. */
  position: Vec3
  /** Where it points; default [0, 0, 0]. */
  target?: Vec3
  /** Takes effect only with `renderer.shadows`; default false. */
  castShadow?: boolean
}

export interface PointLight extends LightCommon {
  type: 'point'
  position: Vec3
  /** Range beyond which it gives no light; 0 (default) is unlimited. */
  distance?: number
  /** Default 2, the physical falloff. */
  decay?: number
}

export const TEXTURE_FILTERS = ['nearest', 'linear', 'trilinear'] as const

export interface Texture {
  /** A PNG, JPEG or WebP image, decoded as sRGB (owner decision D7 a). */
  image: AssetPath
  /**
   * World length covered by one image tile, [across, up]; the image repeats from each face's lower
   * left corner. Without it the image covers every face once, stretched to fit.
   */
  period?: Vec2
  /** Default 'trilinear'. */
  filter?: (typeof TEXTURE_FILTERS)[number]
}

export const SHADINGS = ['unlit', 'lambert', 'standard'] as const

export interface Material {
  /**
   * 'unlit' (default): the displayed colour does not depend on lights, as a visual cue needs.
   * 'lambert' and 'standard' are lit.
   */
  shading?: (typeof SHADINGS)[number]
  /** Default "#ffffff"; multiplies the texture. */
  color?: Color
  /** An id of the world's `textures`. */
  texture?: Id
  /** 0 to 1; default 1. */
  opacity?: number
  /** Which faces are drawn; default 'front'. */
  side?: 'front' | 'back' | 'double'
  /** Light a lit material gives off by itself; default "#000000". */
  emissive?: Color
  /** 'standard' only, 0 to 1; default 1. */
  roughness?: number
  /** 'standard' only, 0 to 1; default 0. */
  metalness?: number
}

/**
 * 'auto' (default): the drawn shape, where it is drawn (ADR-0001 R5). 'none': only visible, the
 * agent passes through. A plane has no volume and never collides.
 */
export type Collider = 'auto' | 'none'

interface NodeCommon {
  /** Unique among all nodes of the world, groups included. */
  id: Id
  /** Free text shown to people instead of the id. */
  label?: string
}

interface ShapeCommon extends NodeCommon {
  /** An id of the world's `materials`; default: white, unlit. */
  material?: Id
  collider?: Collider
}

/** Where a node stands in its parent's frame. `yaw` and `rotation` exclude each other. */
interface Placement {
  /** The shape's centre (a group's origin); default [0, 0, 0]. */
  position?: Vec3
  /** Turn about +Y, degrees. */
  yaw?: number
  /** Turns about the node's x, y and z axes, degrees, applied as three.js's Euler order XYZ. */
  rotation?: Vec3
}

export interface BoxNode extends ShapeCommon, Placement {
  type: 'box'
  /** Extents along the box's own x, y and z axes. */
  size: Vec3
}

/** A flat panel for cues and posters: width and height, facing its own +Z. */
export interface PlaneNode extends ShapeCommon, Placement {
  type: 'plane'
  size: Vec2
}

/** A cylinder along its own +Y axis. */
export interface CylinderNode extends ShapeCommon, Placement {
  type: 'cylinder'
  radius: number
  height: number
}

export interface SphereNode extends ShapeCommon, Placement {
  type: 'sphere'
  radius: number
}

/** An upright wall on the floor plan, along the line between two points [x, z] of its middle. */
export interface WallNode extends ShapeCommon {
  type: 'wall'
  from: Vec2
  to: Vec2
  height: number
  /** Default 1 cm. */
  thickness?: number
  /** Height of its lower edge; default 0. */
  base?: number
}

/** Moves and turns its children together. */
export interface GroupNode extends NodeCommon, Placement {
  type: 'group'
  children: SceneNode[]
}

export type ShapeNode = BoxNode | PlaneNode | CylinderNode | SphereNode | WallNode
export type SceneNode = ShapeNode | GroupNode
export type NodeType = SceneNode['type']

export const NODE_TYPES = ['box', 'plane', 'cylinder', 'sphere', 'wall', 'group'] as const satisfies readonly NodeType[]

export interface Spawn {
  /** The feet. */
  position: Vec3
  /** Degrees, 0 looks down -Z; default 0. */
  heading?: number
}

/**
 * A named volume the task reacts to. The agent is in it while the point on its axis 1.15 cm above
 * its feet is (ADR-0001 R1). Boxes only, so far.
 */
export interface Zone {
  /** The box's centre. */
  position: Vec3
  size: Vec3
  /** Turn about +Y, degrees; default 0. */
  yaw?: number
  /**
   * Sides that stand where a setting of the task says (format 1.1), so that the operator can move them: the line
   * at which a trial ends. `position` and `size` are those with the value that the setting starts as in the file.
   * Not in a zone that is turned.
   */
  edges?: Partial<Record<ZoneEdge, EdgePlace>>
}

/** The sides of a zone: the axis, and at which end of it. */
export const ZONE_EDGES = ['-x', '+x', '-y', '+y', '-z', '+z'] as const
export type ZoneEdge = (typeof ZONE_EDGES)[number]

/** A side stands at the value of a variable times a number, in length units, on its axis of the world. */
export interface EdgePlace {
  /** A variable with a `setting`, which no action of the task sets. */
  var: Id
  /** Default 1. */
  times?: number
}

// ---- task ----

/** A value of a variable, a factor or a parameter. */
export type Scalar = string | number | boolean
/**
 * Where to read a value: a task variable, a parameter (of the trial's block or, where the block has
 * none of that name, of the current world, World.taskParams) or a trial factor.
 */
export type Source = { var: Id } | { param: Id } | { factor: Id }
/** A value, or where to read it. */
export type Operand = Scalar | Source
/** An operand where only a number makes sense: seconds, an amount, what is added. */
export type NumberOperand = number | Source

export interface Task {
  variables?: Record<Id, Variable>
  /** What the operator can press while a session runs, in the order in which they are shown (format 1.1). */
  buttons?: Record<Id, Button>
  guards?: Record<Id, Guard>
  trials?: Trials
  stateMachine: StateMachine
  end?: End
  record?: {
    /**
     * What goes into the trials table when a trial ends: variables, factors and parameters by their
     * names. The columns `trial`, `block`, `outcome` and `world` are there for every trial anyway; to
     * list them is allowed and adds nothing.
     */
    perTrial?: Id[]
  }
}

export type Variable = PlainVariable | TrialCount

/** A value that the task keeps until an action sets another one. */
export interface PlainVariable {
  /** The allowed values; without it, any value of the type of `initial`. */
  enum?: Scalar[]
  initial: Scalar
  /** Back to `initial` when a trial starts; default false. */
  resetEachTrial?: boolean
  /** The operator can change it, before a session starts and while it runs (format 1.1). Numbers only. */
  setting?: Setting
}

/**
 * A number that goes by itself (format 1.1): how many of the last `inLast` trials ended with `countOf`. It
 * begins at 0 and takes in every trial as that is ended with an outcome, by the task or by an operator; of
 * fewer trials it counts those there are. One that ends without an outcome, because the next one was started,
 * is no trial to it. It is read like any other number. The only thing that can be set is 0, which forgets all
 * trials so far.
 */
export interface TrialCount {
  /** An outcome that the task gives, or several. */
  countOf: Id | Id[]
  /** 1 to MOST_IN_LAST. */
  inLast: number
  /** Only trials that ended with one of these outcomes count as trials; default: all that ended with one. */
  among?: Id[]
}
/** The most trials that a variable can count over; the schema says it too. */
export const MOST_IN_LAST = 1000

/** The most characters of a label and of a unit: they stand on a button and beside a number field. */
export const LONGEST_LABEL = 40
export const LONGEST_UNIT = 10

/**
 * How a variable is offered to the person who runs the session. The limits hold for that person, not for
 * the task, whose own actions may give the variable any value.
 */
export interface Setting {
  /** What it is called, 1 to 40 characters. */
  label: string
  /** Up to 10 characters; default none. */
  unit?: string
  min: number
  /** Above `min`; `initial` lies between the two. */
  max: number
  /**
   * When a change counts that the operator makes while a session runs: 'atOnce' (default), or 'nextTrial', from the
   * start of the next trial on, so that no trial has two values of it.
   */
  applies?: 'atOnce' | 'nextTrial'
}

export interface Button {
  /** What it says, 1 to 40 characters. */
  label: string
  /** Done in order when it is pressed, at least one: as the entry of a state, whatever state the task is in. */
  do: Action[]
}

export const COMPARISONS = ['eq', 'ne', 'lt', 'le', 'gt', 'ge'] as const
export type Comparison = (typeof COMPARISONS)[number]

/**
 * One source on the left and one comparison on the right: {"var": "choice", "eq": "left"}. The schema
 * holds a file to exactly one comparison. The type has all six as optional keys, so that code can look
 * each of them up by its name; where there are several, all of them have to hold.
 */
export type Compare = Source & { [K in Comparison]?: Operand }

export type Guard = { all: GuardRef[] } | { any: GuardRef[] } | { not: GuardRef } | Compare
/** A guard, or the id of one of the task's `guards`. */
export type GuardRef = Guard | Id

export interface StateMachine {
  initial: Id
  states: Record<Id, State>
}

export interface State {
  /** Done when the state is entered, in order. */
  entry?: Action[]
  /** Done when the state is left, before the transition's `do`. */
  exit?: Action[]
  /**
   * Transitions by event: `enter:<zone>`, `exit:<zone>`, `timer:<timer>` and, from format 1.1 on,
   * `world:switched`; the first whose guard holds is taken.
   */
  on?: Record<string, Transition[]>
  /**
   * Transitions that need no event. They are tried after `entry` and after every event that did not
   * leave the state, again and again until none of their guards holds: one that holds for good must
   * leave the state or change what its guard reads.
   */
  always?: Transition[]
}

export interface Transition {
  if?: GuardRef
  do?: Action[]
  /** The state to go to; without it the state stays (no exit, no entry). */
  goto?: Id
}

/** The actions of the format (schema/vocabulary.json, phase 1): an object with one key. */
export type Action =
  /** An amount read from somewhere: format 1.1. */
  | { reward: { durationMs: NumberOperand } | { volumeUl: NumberOperand } }
  /** To a spawn of the current world. */
  | { teleport: Id }
  | { freeze: boolean }
  | { display: 'blank' | 'on' }
  /** The duration is in seconds or, from format 1.1 on, in ms. */
  | { timer: TimerStart | { cancel: Id } }
  | { trial: 'start' | { end: Id } }
  /** Gives variables their values or, from format 1.1 on, adds to numbers: {"laps": {"add": 1}}. */
  | { set: Record<Id, Operand | { add: NumberOperand }> }
  | { endSession: Record<string, never> }
  /** Format 1.1. A world's id alone is a cut to its spawn `start`. */
  | { switchWorld: Id | SwitchWorld }

/** Starts a timer. In ms it can run as long as the pulse of a reward: both can read the same variable. */
export type TimerStart = { start: Id, duration: NumberOperand } | { start: Id, durationMs: NumberOperand }

/** Puts the animal into another world, or the same one again (ADR-0005, Amendment 2026-12-24). */
export interface SwitchWorld {
  /** The world's id, or where to read it. */
  world: Id | Source
  /**
   * 'pose': the animal stays where it is and looks where it looked, by the coordinates of that world, on the
   * floor that is there. If it has no room there, it goes to `spawn`. Default 'none'.
   */
  keep?: 'none' | 'pose'
  /** A spawn of that world; default `start`. */
  spawn?: Id
  /** Default: a cut. */
  transition?: WorldTransition
}

export type WorldTransition =
  /** The next frame shows the new world. */
  | { type: 'cut' }
  /**
   * 'blank': one colour for `duration`, then the new world. 'fade': the old world fades to the colour
   * and the new one out of it, half of `duration` each.
   */
  | {
    type: 'blank' | 'fade'
    /** Seconds. */
    duration: number
    /** Default "#000000". */
    color?: Color
    /**
     * 'freeze' (default): running no longer moves the animal until the transition has ended.
     * 'continue': it does, in the new world.
     */
    motion?: 'freeze' | 'continue'
  }

export interface Trials {
  /** 0 to 2^53 - 1; required when a factor draws at random (ADR-0005 F8). */
  seed?: number
  /**
   * Every session draws a seed of its own (format 1.1); the one in the file is then for rehearsals, and for
   * whoever starts the experiment without giving one. Default false: every session has the same trials.
   */
  seedPerSession?: boolean
  factors?: Record<Id, Factor>
  blocks?: Block[]
}

export type Factor =
  /** A number drawn uniformly from [low, high). */
  | { uniform: Vec2 }
  /** One of the values per trial, drawn with the given weights (default: equal). */
  | { choice: Scalar[], weights?: number[] }
  /**
   * Every value equally often per block (as far as the trials divide), in random order. `maxRun` (format
   * 1.1): never more than so many of one value in a row, also from one block to the next.
   */
  | { balancedShuffle: Scalar[], maxRun?: number }

export interface Block {
  id: Id
  trials: number
  params?: Record<Id, Scalar>
}

export interface End {
  maxTrials?: number
  /** Seconds. */
  maxDuration?: number
  /** End when the last block is done; default true when there are blocks. */
  whenBlocksDone?: boolean
}
