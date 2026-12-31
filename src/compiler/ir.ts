// The compiled experiment (ADR-0005 F9; plan item TS-04): what compileExperiment() makes of an
// experiment file and the only form that the render content (src/render/sceneContent.ts), the
// collider manifest (./physics/fromScene.ts), the task engine (src/task/engine.ts) and the scene
// designer's viewport read. Types, and sceneOf() to look at one of several worlds.
//
// Everything is resolved: lengths in cm (F3), rotations as world quaternions, groups flattened into
// world transforms, walls turned into boxes, and every default written out, since only the compiler
// applies defaults. Plain JSON: its canonical form (src/compiler/hash.ts) is hashed for the session
// record, so nothing here may depend on the order of keys in the source file or on when or where it
// was compiled. (What the operator sees in a list keeps the order of the file; the canonical form has none.)
// Where a value came from is not part of it: WorldResult.sources says that.
import { movedZone } from '../motion/manifest.ts'
import type { ColliderManifest, FallMode, Quat, Vec3, ZoneEdges } from '../motion/manifest.ts'
import type { Diagnostic } from '../experiment/diagnostics.ts'
import type {
  Action, Color, Guard, Id, LengthUnit, Scalar, Setting, SHADINGS, SwitchWorld, TEXTURE_FILTERS, Vec2,
} from '../experiment/types.ts'

export type { Quat, Vec2, Vec3 }

export const COMPILED_FORMAT = 'three-maze-compiled-experiment'
export const COMPILED_VERSION = 1

export interface CompiledExperiment {
  format: typeof COMPILED_FORMAT
  version: typeof COMPILED_VERSION
  /** Format version of the source ('1.0' or '1.1'), and the name and version of the compiler. */
  formatVersion: string
  compiler: string
  /** The source's length unit, for the record; every length here is in cm. */
  sourceUnits: LengthUnit
  title: string | null
  description: string | null
  renderer: { shadows: boolean, anisotropy: number, antialias: boolean }
  /** Every world by its id, in the order of the ids by character code. */
  worlds: Record<Id, CompiledWorld>
  /** The world a session starts in. */
  initialWorld: Id
  /** Null for an experiment without a task. */
  task: CompiledTask | null
  /**
   * The world this value is about: what draws, checks or walks one world reads it here. A shortcut
   * into `worlds` and not enumerable, so neither the JSON form nor its hash holds a world twice; a
   * spread copy loses it. sceneOf() gives the same experiment seen from another world.
   */
  readonly world: CompiledWorld
}

export interface CompiledWorld {
  id: Id
  fall: FallMode
  /** cm/s², negative. */
  gravity: number
  environment: {
    background: Color
    fog: { type: 'linear', color: Color, near: number, far: number } | { type: 'exp2', color: Color, density: number } | null
    /** yaw: how far it is turned about +Y, rad, positive to the left seen from above. */
    skybox: { image: string, yaw: number, lighting: boolean } | null
  }
  lights: CompiledLight[]
  /** The textures and materials the primitives use, by id. */
  textures: Record<Id, CompiledTexture>
  materials: Record<Id, CompiledMaterial>
  /** Every drawn shape, in the order of the node tree (depth first). */
  primitives: CompiledPrimitive[]
  spawns: Record<Id, CompiledSpawn>
  zones: Record<Id, CompiledZone>
}

export type CompiledLight =
  | { type: 'ambient', color: Color, intensity: number }
  | { type: 'directional', color: Color, intensity: number, position: Vec3, target: Vec3, castShadow: boolean }
  | { type: 'point', color: Color, intensity: number, position: Vec3, distance: number, decay: number }

export interface CompiledTexture {
  image: string
  /** cm per image tile [across, up]; null: the image covers each face once. */
  period: Vec2 | null
  filter: (typeof TEXTURE_FILTERS)[number]
}

export interface CompiledMaterial {
  shading: (typeof SHADINGS)[number]
  color: Color
  texture: Id | null
  opacity: number
  side: 'front' | 'back' | 'double'
  emissive: Color
  roughness: number
  metalness: number
}

export type PrimitiveShape =
  | { kind: 'box', size: Vec3 }
  | { kind: 'plane', size: Vec2 }
  | { kind: 'cylinder', radius: number, height: number }
  | { kind: 'sphere', radius: number }

export interface CompiledPrimitive {
  /** Id of the source node; one node gives at most one primitive. */
  id: Id
  /** The groups it is in, outermost first. */
  groups: Id[]
  shape: PrimitiveShape
  /** World position of its centre and world rotation, a unit quaternion; quarter turns are exact. */
  position: Vec3
  rotation: Quat
  /** Null: the default material (white, unlit). */
  material: Id | null
  /** Whether it becomes a collider (`collider: auto` on a shape with volume). */
  solid: boolean
}

export interface CompiledSpawn {
  /** The feet. */
  position: Vec3
  /** Heading, rad (ADR-0001 R1). */
  yaw: number
}

export interface CompiledZone {
  position: Vec3
  size: Vec3
  /** Turn about +Y as a unit quaternion. */
  rotation: Quat
  /**
   * The sides that move with settings of the task, cm; `position` and `size` are those with which the session starts.
   * Absent where none does, so that a file without one compiles to what it always did.
   */
  edges?: ZoneEdges
}

// ---- task ----

/** A source of a value, or the value itself ({ value }). */
export type CompiledOperand = { value: Scalar } | { var: Id } | { param: Id } | { factor: Id }

/** What is seen while the world is switched. */
export type CompiledWorldTransition =
  | { type: 'cut' }
  /** duration: s, above 0. motion: whether the agent's running moves it meanwhile. */
  | { type: 'blank' | 'fade', duration: number, color: Color, motion: 'freeze' | 'continue' }

export interface CompiledSwitch {
  world: SwitchWorld['world']
  /**
   * The agent stays where it is, if it has room there; else it goes to the spawn. Not there if it does not: a
   * file of before it compiles to what it always did.
   */
  keep?: 'pose'
  spawn: Id
  transition: CompiledWorldTransition
}

/** An action as the file has it; a switch to another world in full. */
export type CompiledAction = Exclude<Action, { switchWorld: unknown }> | { switchWorld: CompiledSwitch }

/** What the operator can press. */
export interface CompiledButton { label: string, do: CompiledAction[] }

/** What the task has to know of a world. */
export interface TaskWorldFacts {
  /** What {param} reads in it where the trial's block has no such parameter. */
  taskParams: Record<Id, Scalar>
}

export interface CompiledSetting extends Omit<Setting, 'applies'> {
  /** '' if the file names none. */
  unit: string
  /** A change counts from the next trial on. Absent where it counts at once: such a file compiles to what it always did. */
  applies?: 'nextTrial'
}

export interface CompiledVariable {
  /** Null: any value of the type of `initial`. */
  enum: Scalar[] | null
  initial: Scalar
  resetEachTrial: boolean
  /** With it the operator can change the variable. */
  setting: CompiledSetting | null
  /**
   * Only of a variable that counts over the last trials by itself (src/experiment/types.ts TrialCount), which
   * is a number that begins at 0. among: null for every trial that ends with an outcome.
   */
  count?: { countOf: Id[], inLast: number, among: Id[] | null }
}

export interface CompiledTask {
  /** Every world of the experiment, by its id. */
  worlds: Record<Id, TaskWorldFacts>
  /** The world a session starts in. */
  initialWorld: Id
  /** In the order of the file if one of them is a setting. */
  variables: Record<Id, CompiledVariable>
  /** In the order of the file. */
  buttons: Record<Id, CompiledButton>
  /** The named guards; `if` may also hold a guard itself. */
  guards: Record<Id, Guard>
  initial: Id
  states: Record<Id, CompiledState>
  end: { maxTrials: number | null, maxDuration: number | null, whenBlocksDone: boolean }
  recordPerTrial: Id[]
  trials: TrialTable | null
}

export interface CompiledState {
  entry: CompiledAction[]
  exit: CompiledAction[]
  on: Record<string, CompiledTransition[]>
  always: CompiledTransition[]
}

export interface CompiledTransition {
  if: Guard | Id | null
  do: CompiledAction[]
  goto: Id | null
}

/** The planned trials, expanded from the seed before a session starts (ADR-0005 F8). */
export interface TrialTable {
  /** Null when nothing is drawn at random and the file gives none. */
  seed: number | null
  trials: PlannedTrial[]
}

export interface PlannedTrial {
  /** From 1. */
  trial: number
  block: Id
  params: Record<Id, Scalar>
  factors: Record<Id, Scalar>
}

// ---- result ----

/** What compileExperiment() keeps about worlds between calls; give the same one every time. */
export type CompileCache = WeakMap<object, unknown>

/** One world of a CompileResult. */
export interface WorldResult {
  /** The compiled experiment seen from this world; null when the file cannot be read as scenes at all. */
  ir: CompiledExperiment | null
  /** Null when `ir` is, or when a collider of this world cannot be built (a TM4xx error says which). */
  manifest: ColliderManifest | null
  /** JSON Pointers into the source: 'object:<id>', 'zone:<id>', 'spawn:<id>', 'material:<id>', 'texture:<id>', 'light:<index>'. */
  sources: Record<string, string>
  /** What the partitioner did (splits, merged floors), one line each. */
  notes: string[]
}

export interface CompileOptions {
  /** RAPIER.version() of the build the manifests are for (ADR-0001 R8); the compiler loads no Rapier. */
  rapierVersion: string
  /**
   * Keeps the compiled worlds by their source objects. Only for a caller that never changes a file or a
   * result in place, such as the scene designer's document, whose snapshots are frozen: a world that is
   * the same object is then taken as compiled before, and the hashes are those of what is there when they
   * are read.
   */
  cache?: CompileCache
  /** Replaces the file's seed (ADR-0005 F8). */
  seed?: number
  /** Replaces what these settings start as in the file: what the operator has chosen for the first trial. */
  variables?: Readonly<Record<Id, number>>
}

/**
 * `ir`, `manifest`, `sources` and `notes` are those of the world a session starts in; `worlds` has
 * them for every world.
 */
export interface CompileResult extends WorldResult {
  /** No diagnostic is an error: the experiment can run. */
  ok: boolean
  /** From the schema, the references, the compiler and the collider partitioner, for the whole file. */
  diagnostics: Diagnostic[]
  /**
   * With only reference or collider errors the compiled form is there, without the parts in error, so
   * that an editor can still draw it.
   */
  worlds: Record<Id, WorldResult>
  /**
   * SHA-256 of the canonical JSON of the source, of the compiled form and of each world's manifest
   * (`manifest`: the first world's); null with an error.
   */
  hashes: { source: string, compiled: string, manifest: string, manifests: Record<Id, string> } | null
}

/**
 * A world with the sides of its zones where some values of the task's variables have them (CompiledZone.edges), for
 * whatever draws one of a session that runs: the same object if that is where they stand. The motion worker moves its
 * colliders by the same numbers (src/motion/zones.ts).
 */
export function worldWith(world: CompiledWorld, values: Readonly<Record<Id, unknown>>): CompiledWorld {
  const moved = Object.entries(world.zones).flatMap(([id, zone]): Array<[Id, CompiledZone]> => {
    if (!zone.edges) return []
    const position: Vec3 = [...zone.position], size: Vec3 = [...zone.size]
    for (const { axis, middle, extent } of movedZone(zone.edges, (variable) => Number(values[variable]))) {
      [position[axis], size[axis]] = [middle, extent]
    }
    const isSame = position.every((place, axis) => place === zone.position[axis]) && size.every((extent, axis) => extent === zone.size[axis])
    return isSame || !size.every((extent) => extent > 0) ? [] : [[id, { ...zone, position, size }]]
  })
  return moved.length ? { ...world, zones: { ...world.zones, ...Object.fromEntries(moved) } } : world
}

/** The compiled experiment seen from a world of it that worldWith() has changed, or from one that it has not. */
export const sceneWith = (ir: Omit<CompiledExperiment, 'world'>, world: CompiledWorld): CompiledExperiment =>
  sceneOf(ir.worlds[world.id] === world ? ir : { ...ir, worlds: { ...ir.worlds, [world.id]: world } }, world.id)

/** The compiled experiment seen from one of its worlds, by default the one a session starts in. */
export function sceneOf(ir: Omit<CompiledExperiment, 'world'>, world: Id = ir.initialWorld): CompiledExperiment {
  if (!Object.hasOwn(ir.worlds, world)) throw new Error(`the experiment has no world ${JSON.stringify(world)}`)
  return Object.defineProperty({ ...ir }, 'world', { value: ir.worlds[world], enumerable: false }) as CompiledExperiment
}
