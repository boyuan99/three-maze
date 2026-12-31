// compileExperiment(): an experiment file (ADR-0005) in, the compiled form that everything downstream
// reads out (./ir.ts), with the collider manifest, the hashes for the session record and one list of
// diagnostics (plan item TS-04). It is the only reader of experiment files (ADR-0005 F9): a session
// start, the scene designer and the tools all call it, so what the designer draws and walks is what the
// animal gets.
//
// What it settles, so that nobody after it has to:
// - lengths in cm by their decimal text (F3, ./units.ts), and angles as quaternions and radians, with
//   exact quarter turns (./rotation.ts);
// - groups flattened into world transforms, walls turned into boxes;
// - every default of src/experiment/types.ts written out (DEFAULTS), with ??, so a 0 stays a 0;
// - only what is used: a texture or material that no shape uses is not in the compiled form.
//
// A file with errors is compiled as far as it goes, so that an editor can still draw it: a shape that
// cannot collide is drawn without its collider, a part with an unusable length is left out, a
// reference to nothing becomes the default. Such a result is not ok, has no hashes and never runs.
// Only a world whose form is wrong (a schema error) leaves nothing to draw.
//
// Pure: the same file and options give the same result in every JavaScript engine, the input is not
// changed and nothing in the result is shared with it. No DOM, no three.js, no Rapier. The scene
// designer calls it on every frame of a drag: 100 objects take about 1 ms, reading the hashes not
// counted (test/frontend/compiler/compileExperiment.test.ts).
import { hasErrors, pointer, pointerKeys, sortDiagnostics } from '../experiment/diagnostics.ts'
import type { Diagnostic } from '../experiment/diagnostics.ts'
import { axisOf, isUpper, movedSides } from '../experiment/edges.ts'
import { breaksTheForm, validateExperiment } from '../experiment/index.ts'
import type {
  ExperimentFile, Id, LengthUnit, Light, Material, SceneNode, ShapeNode, Texture, Vec2, Vec3, WallNode, World, Zone,
} from '../experiment/types.ts'
import { movedZone, ZONE_AXES } from '../motion/manifest.ts'
import type { ZoneEdges } from '../motion/manifest.ts'
import { hashJson } from './hash.ts'
import { COMPILED_FORMAT, COMPILED_VERSION, sceneOf } from './ir.ts'
import type {
  CompiledExperiment, CompiledLight, CompiledMaterial, CompiledPrimitive, CompiledSpawn,
  CompiledTexture, CompiledWorld, CompiledZone, CompileOptions, CompileResult, PrimitiveShape, WorldResult,
} from './ir.ts'
import { MAX_PIECES, partitionScene, worldManifest } from './physics/fromScene.ts'
import type { Refusal } from './physics/fromScene.ts'
import { DEFAULT_GRAVITY } from './physics/manifest.ts'
import { MAX_BALL_RADIUS, MAX_EXTENT } from './physics/partition.ts'
import {
  alongRotation, eulerRotation, NO_ROTATION, place, planLength, quaternionOf, radians, WORLD, yawRotation,
} from './rotation.ts'
import type { Transform } from './rotation.ts'
import { compileTask } from './task.ts'
import { densityToCm, fromCm, toCm } from './units.ts'

/**
 * The compiled form's `compiler`: this program and the version of its output. Raise the version whenever
 * the same file gives a different compiled form, so that two hashes from one version always mean two
 * experiments (as BUILDER does for the manifest, ./physics/manifest.ts).
 */
export const COMPILER = 'three-maze scene compiler 3'

/** What an absent key means (src/experiment/types.ts). Lengths are in cm, whatever the file's unit. */
export const DEFAULTS = Object.freeze({
  shadows: false,
  anisotropy: 1,
  antialias: true,
  gravity: DEFAULT_GRAVITY,
  background: '#000000',
  skyYaw: 0,
  skyLighting: false,
  lightColor: '#ffffff',
  intensity: 1,
  lightTarget: Object.freeze([0, 0, 0]) as Readonly<Vec3>,
  castShadow: false,
  lightDistance: 0,
  decay: 2,
  filter: 'trilinear',
  shading: 'unlit',
  color: '#ffffff',
  opacity: 1,
  side: 'front',
  emissive: '#000000',
  roughness: 1,
  metalness: 0,
  wallThickness: 1,
  wallBase: 0,
  edgeTimes: 1,
} as const)

/** Parts of the file without which its world can still be read. */
const APART: ReadonlySet<string | undefined> = new Set(['$schema', 'meta', 'renderer', 'task'])

/** Compiles an experiment file, given as parsed JSON (src/experiment/index.ts reads its text). */
export function compileExperiment(file: unknown, options: CompileOptions): CompileResult {
  const found = validateExperiment(file)
  // The top-level parts that do not have the form the types promise
  const broken = new Set(found.filter(d => breaksTheForm(file, d)).map(d => pointerKeys(d.pointer)[0]))
  if ([...broken].some(part => !APART.has(part))) {
    const diagnostics = sortDiagnostics(found)
    return { ok: false, diagnostics, worlds: {}, ir: null, manifest: null, hashes: null, sources: {}, notes: [] }
  }
  return compileParts(file as ExperimentFile, options, found, broken)
}

function compileParts(
  file: ExperimentFile, options: CompileOptions, found: readonly Diagnostic[],
  broken: ReadonlySet<string | undefined>,
): CompileResult {
  const diagnostics = [...found]
  const report: Report = (next, value = next.pointer) => {
    // What the validator has said about the same value, or in the same words about the whole, is the
    // same problem
    const isKnown = found.some(({ severity, code, pointer: at }) =>
      severity === 'error' && (at === value || (at === next.pointer && code === next.code)))
    if (!isKnown) diagnostics.push(next)
  }

  // Every world on its own, in the order of their ids by character code (F4); if initialWorld names
  // none of them, the validator says so
  const ids = Object.keys(file.worlds).sort((a, b) => (a < b ? -1 : 1))
  const initialWorld = Object.hasOwn(file.worlds, file.initialWorld) ? file.initialWorld : ids[0]!
  /** What a variable starts as in this session, for the sides of zones that follow one. */
  const startOf = (variable: Id): unknown => {
    const chosen = options.variables ?? {}, inFile = broken.has('task') ? {} : file.task?.variables ?? {}
    if (Object.hasOwn(chosen, variable)) return chosen[variable]
    return Object.hasOwn(inFile, variable) && 'initial' in inFile[variable]! ? inFile[variable].initial : undefined
  }
  const parts = new Map(ids.map(id => [id, keptWorld(id, file.worlds[id]!, file.units.length, { ...options, startOf }, report)]))

  let task: CompiledExperiment['task'] = null
  if (file.task !== undefined && !broken.has('task')) {
    const { seed, variables } = options
    const compiled = compileTask(file.task, { seed, variables, worlds: taskWorlds(file), initialWorld })
    for (const d of compiled.diagnostics) report(d)
    task = compiled.task
  } else if (file.task === undefined && Object.keys(options.variables ?? {}).length) {
    report({
      severity: 'error', code: 'TM201', pointer: '',
      message: 'The experiment has no task, so there is no setting whose value could be chosen.',
    })
  }

  const meta = broken.has('meta') ? undefined : file.meta
  const renderer = broken.has('renderer') ? undefined : file.renderer
  const ir: Omit<CompiledExperiment, 'world'> = {
    format: COMPILED_FORMAT,
    version: COMPILED_VERSION,
    formatVersion: file.version,
    compiler: COMPILER,
    sourceUnits: file.units.length,
    title: meta?.title ?? null,
    description: meta?.description ?? null,
    renderer: {
      shadows: renderer?.shadows ?? DEFAULTS.shadows,
      anisotropy: renderer?.anisotropy ?? DEFAULTS.anisotropy,
      antialias: renderer?.antialias ?? DEFAULTS.antialias,
    },
    worlds: Object.fromEntries(ids.map(id => [id, parts.get(id)!.world])),
    initialWorld,
    task,
  }
  const ok = !hasErrors(diagnostics)
  const worlds = Object.fromEntries(ids.map((id): [Id, WorldResult] => {
    const { manifest, sources, notes } = parts.get(id)!
    return [id, { ir: sceneOf(ir, id), manifest, sources, notes }]
  }))
  const manifests = ids.map((id): [Id, unknown] => [id, parts.get(id)!.manifest])
  const isWhole = ok && manifests.every(([, manifest]) => manifest)
  return {
    ok,
    diagnostics: sortDiagnostics(diagnostics),
    worlds,
    ...worlds[initialWorld]!,
    hashes: isWhole ? hashesOf(file, ir, manifests, initialWorld, options.cache !== undefined) : null,
  }
}

/** What the task has to know of the worlds: their own parameters. */
const taskWorlds = ({ worlds }: ExperimentFile) =>
  Object.fromEntries(Object.entries(worlds).map(([id, { taskParams = {} }]) => [id, { taskParams }]))

/** What a world is compiled with. */
type WorldOptions = CompileOptions & { startOf(variable: Id): unknown }

/** A world as it was compiled before, if the cache has it, else compiled now. */
function keptWorld(id: Id, source: World, unit: LengthUnit, options: WorldOptions, report: Report): WorldParts {
  interface Kept { key: string, parts: WorldParts, reports: Array<Parameters<Report>> }
  const starts = Object.values(source.zones ?? {}).flatMap(movedSides).map(([, { var: variable }]) => options.startOf(variable))
  const key = `${id} ${unit} ${options.rapierVersion}${starts.map(start => ` ${start}`).join('')}`
  const known = options.cache?.get(source) as Kept | undefined
  if (known?.key === key) {
    for (const [diagnostic, value] of known.reports) report(diagnostic, value)
    return known.parts
  }
  const reports: Kept['reports'] = []
  const parts = buildWorld(id, source, unit, options, (diagnostic, value) => {
    reports.push([diagnostic, value])
    report(diagnostic, value)
  })
  options.cache?.set(source, { key, parts, reports } satisfies Kept)
  return parts
}

/**
 * The hashes, each computed when it is first read: hashing takes longer than compiling, and a drag in
 * the scene designer compiles on every frame and reads none. What is hashed is fixed now, as text, so
 * a hash is right whenever it is read, whatever becomes of the objects; unless they stay as they are
 * (CompileOptions.cache), for the text of ten large worlds takes longer than compiling the one that has
 * changed.
 */
function hashesOf(
  source: unknown, compiled: unknown, manifests: ReadonlyArray<[Id, unknown]>, initialWorld: Id, staySame: boolean,
): NonNullable<CompileResult['hashes']> {
  const later = (value: unknown) => {
    const text = staySame ? null : JSON.stringify(value)
    let hash: string | null = null
    return () => (hash ??= hashJson(text === null ? value : JSON.parse(text)))
  }
  const ofSource = later(source), ofCompiled = later(compiled)
  const ofManifests = new Map(manifests.map(([id, manifest]) => [id, later(manifest)]))
  return {
    get source() { return ofSource() },
    get compiled() { return ofCompiled() },
    get manifest() { return ofManifests.get(initialWorld)!() },
    get manifests() { return Object.fromEntries([...ofManifests].map(([id, hash]) => [id, hash()])) },
  }
}

// ---- lengths ----

/** A length of the file that is no usable number of cm: the part it belongs to is left out. */
class UnusableLength extends Error {
  readonly pointer: string
  readonly code: string
  readonly fix: Diagnostic['fix']

  /** `problem` completes a sentence about the part: 'The box "a" cannot be built: <problem>.' */
  constructor(at: string, problem: string, more: { code?: string, fix?: Diagnostic['fix'] } = {}) {
    super(problem)
    this.pointer = at
    this.code = more.code ?? 'TM105'
    this.fix = more.fix
  }
}

/** Whether the physics and the graphics can hold a number: they count with 32 bits. */
const isUsable = (value: number): boolean => Number.isFinite(Math.fround(value))
/** Whether something so large has a size for them, also when it is halved. */
const isSize = (value: number): boolean => Math.fround(value / 2) > 0

/** Reads the file's lengths in cm; `at` is the value's JSON Pointer. */
function lengthReader(unit: LengthUnit) {
  const length = (value: number, at: string): number => {
    const cm = toCm(value, unit)
    if (isUsable(cm)) return cm
    throw new UnusableLength(at, `${value} ${unit} is too large to be a number of cm`)
  }
  const size = (value: number, at: string): number => {
    const cm = length(value, at)
    if (isSize(cm)) return cm
    throw new UnusableLength(at, `${value} ${unit} is no size: a size must be greater than 0`)
  }
  const pair = (read: typeof length) => (v: Readonly<Vec2>, at: string): Vec2 =>
    [read(v[0], `${at}/0`), read(v[1], `${at}/1`)]
  const triple = (read: typeof length) => (v: Readonly<Vec3>, at: string): Vec3 =>
    [read(v[0], `${at}/0`), read(v[1], `${at}/1`), read(v[2], `${at}/2`)]
  return {
    length, length2: pair(length), length3: triple(length),
    size, size2: pair(size), size3: triple(size),
  }
}

// ---- the world ----

/** Adds a diagnostic, unless there is an error about the same value (by default the one it points at). */
type Report = (diagnostic: Diagnostic, value?: string) => void

/** What one world compiles to; what is wrong with it goes to a Report. */
interface WorldParts {
  world: CompiledWorld
  manifest: CompileResult['manifest']
  sources: Record<string, string>
  notes: string[]
}

/** Compiles a world and its colliders. What cannot collide is drawn without one; the others keep theirs. */
function buildWorld(
  id: Id, source: World, unit: LengthUnit, options: WorldOptions, report: Report,
): WorldParts {
  const context = createContext(unit, report, options.startOf)
  const world = compileWorld(id, source, context)
  const { parts, refused } = partitionScene(world)
  for (const refusal of refused) {
    const origin = context.origins.get(refusal.id)!
    report(refusalDiagnostic(refusal, origin, unit))
    origin.primitive.solid = false
  }
  const complete = !refused.length && !context.unbuilt.size
  return {
    world,
    manifest: complete ? worldManifest(world, parts, options) : null,
    sources: context.sources,
    notes: parts.notes,
  }
}

/** Where a shape came from, for a diagnostic about its collider. */
interface Origin {
  pointer: string
  node: ShapeNode
  primitive: CompiledPrimitive
  /** The `rotation` keys of the shape and of the groups it is in: what may have tilted it. */
  tilts: string[]
}

/** What the parts of a world are compiled with, and what they leave behind. */
interface Context {
  unit: LengthUnit
  startOf: WorldOptions['startOf']
  read: ReturnType<typeof lengthReader>
  report: Report
  /** Compiles one part, or reports the length that cannot be used and gives null: it is left out. */
  part: <T>(what: string, compile: () => T) => T | null
  /** JSON Pointers by 'object:<id>' and so on (CompileResult.sources). */
  sources: Record<string, string>
  /** The shapes that were compiled, by id. */
  origins: Map<Id, Origin>
  /** The ids of what was left out although it would collide: shapes, and groups with all that is in them. */
  unbuilt: Set<Id>
}

function createContext(unit: LengthUnit, report: Report, startOf: Context['startOf']): Context {
  return {
    unit,
    startOf,
    read: lengthReader(unit),
    report,
    part(what, compile) {
      try {
        return compile()
      } catch (error) {
        if (!(error instanceof UnusableLength)) throw error
        const message = `${what} cannot be used: ${error.message}.`
        report({ severity: 'error', code: error.code, pointer: error.pointer, message })
        return null
      }
    },
    sources: {},
    origins: new Map(),
    unbuilt: new Set(),
  }
}

const lower = (color: string): string => color.toLowerCase()

function compileWorld(id: Id, source: World, context: Context): CompiledWorld {
  const { unit, read, part, sources } = context
  const root = pointer('worlds', id)

  /**
   * A named collection, in the order of its ids by character code, since the order of the keys in a
   * file means nothing (F4). Every item gets its place in `sources`; only the wanted ones are compiled.
   */
  const collect = <S, T>(
    kind: 'material' | 'texture' | 'spawn' | 'zone', items: Record<Id, S> | undefined,
    compile: (item: S, at: string) => T, wanted: ReadonlySet<Id | null> | null = null,
  ): Record<Id, T> => {
    const compiled: Record<Id, T> = {}
    for (const [name, item] of Object.entries(items ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const at = `${root}/${kind}s/${name}`
      sources[`${kind}:${name}`] = at
      if (wanted && !wanted.has(name)) continue
      const made = part(`The ${kind} "${name}"`, () => compile(item, at))
      if (made !== null) compiled[name] = made
    }
    return compiled
  }

  const primitives = compileObjects(source.objects, `${root}/objects`, context)
  const materials = collect('material', source.materials, compileMaterial,
    new Set(primitives.map(p => p.material)))
  const textures = collect('texture', source.textures, (item, at) => compileTexture(item, at, read),
    new Set(Object.values(materials).map(m => m.texture)))
  // A reference to nothing (an error the validator reports) becomes the default: white, no texture
  for (const p of primitives) {
    if (p.material !== null && !Object.hasOwn(materials, p.material)) p.material = null
  }
  for (const m of Object.values(materials)) {
    if (m.texture !== null && !Object.hasOwn(textures, m.texture)) m.texture = null
  }

  const lights = (source.lights ?? []).flatMap((light, i) => {
    const at = `${root}/lights/${i}`
    sources[`light:${i}`] = at
    return part(`Light ${i + 1}`, () => compileLight(light, at, read)) ?? []
  })

  const { background, skybox } = source.environment ?? {}
  return {
    id,
    fall: source.fall,
    gravity: part('The gravity', () => {
      if (source.gravity === undefined) return DEFAULTS.gravity
      const at = `${root}/gravity`
      const gravity = read.length(source.gravity, at)
      if (gravity < 0) return gravity
      throw new UnusableLength(at, 'it is 0 in cm/s², and must be below 0')
    }) ?? DEFAULTS.gravity,
    environment: {
      background: lower(background ?? DEFAULTS.background),
      fog: part('The fog', () => compileFog(source, `${root}/environment/fog`, read, unit)),
      skybox: skybox ? {
        image: skybox.image, yaw: radians(skybox.yaw ?? DEFAULTS.skyYaw),
        lighting: skybox.lighting ?? DEFAULTS.skyLighting,
      } : null,
    },
    lights,
    textures,
    materials,
    primitives,
    spawns: collect('spawn', source.spawns, (spawn, at): CompiledSpawn => ({
      position: read.length3(spawn.position, `${at}/position`), yaw: radians(spawn.heading ?? 0),
    })),
    zones: collect('zone', source.zones, (zone, at) => compileZone(zone, at, context)),
  }
}

function compileZone(zone: Zone, at: string, { read, unit, startOf }: Context): CompiledZone {
  const position = read.length3(zone.position, `${at}/position`), size = read.size3(zone.size, `${at}/size`)
  const compiled = { position, size, rotation: quaternionOf(yawRotation(zone.yaw ?? 0)) }
  const moved = movedSides(zone)
  // One of which the validator says that it cannot move stays where the file has it
  if (!moved.length || zone.yaw || moved.some(([, place]) => typeof startOf(place.var) !== 'number')) return compiled
  const edges: ZoneEdges = {}
  for (const [side, { var: variable, times = DEFAULTS.edgeTimes }] of moved) {
    const axis = axisOf(side), half = size[axis] / 2
    // Without the digits that the halving of decimal numbers adds
    const still = (place: number) => Number(place.toPrecision(12))
    const sides = edges[ZONE_AXES[axis]] ??= [still(position[axis] - half), still(position[axis] + half)]
    sides[isUpper(side) ? 1 : 0] = { var: variable, times: read.length(times, `${at}/edges/${side}/times`) }
  }
  const box = movedZone(edges, variable => startOf(variable) as number)
  if (!box.every(({ middle, extent }) => isUsable(middle) && isUsable(extent) && isSize(extent))) return compiled
  for (const { axis, middle, extent } of box) [position[axis], size[axis]] = [middle, extent]
  return { ...compiled, edges }
}

function compileFog(
  { environment }: World, at: string, read: Context['read'], unit: LengthUnit,
): CompiledWorld['environment']['fog'] {
  const fog = environment?.fog
  if (!fog) return null
  const color = lower(fog.color)
  if (fog.type === 'linear') {
    const near = read.length(fog.near, `${at}/near`), far = read.size(fog.far, `${at}/far`)
    if (near < far) return { type: 'linear', color, near, far }
    throw new UnusableLength(`${at}/far`, 'it is complete before it begins', { code: 'TM405' })
  }
  const density = densityToCm(fog.density, unit)
  if (isUsable(density)) return { type: 'exp2', color, density }
  throw new UnusableLength(`${at}/density`, `${fog.density} per ${unit} is too large to be a number per cm`)
}

function compileMaterial(m: Material): CompiledMaterial {
  return {
    shading: m.shading ?? DEFAULTS.shading,
    color: lower(m.color ?? DEFAULTS.color),
    texture: m.texture ?? null,
    opacity: m.opacity ?? DEFAULTS.opacity,
    side: m.side ?? DEFAULTS.side,
    emissive: lower(m.emissive ?? DEFAULTS.emissive),
    roughness: m.roughness ?? DEFAULTS.roughness,
    metalness: m.metalness ?? DEFAULTS.metalness,
  }
}

function compileTexture(t: Texture, at: string, read: Context['read']): CompiledTexture {
  return {
    image: t.image,
    period: t.period ? read.size2(t.period, `${at}/period`) : null,
    filter: t.filter ?? DEFAULTS.filter,
  }
}

function compileLight(light: Light, at: string, read: Context['read']): CompiledLight {
  const color = lower(light.color ?? DEFAULTS.lightColor)
  const intensity = light.intensity ?? DEFAULTS.intensity
  if (light.type === 'ambient') return { type: 'ambient', color, intensity }
  const position = read.length3(light.position, `${at}/position`)
  if (light.type === 'directional') {
    return {
      type: 'directional', color, intensity, position,
      target: light.target ? read.length3(light.target, `${at}/target`) : [...DEFAULTS.lightTarget],
      castShadow: light.castShadow ?? DEFAULTS.castShadow,
    }
  }
  const { distance } = light
  return {
    type: 'point', color, intensity, position,
    distance: distance === undefined ? DEFAULTS.lightDistance : read.length(distance, `${at}/distance`),
    decay: light.decay ?? DEFAULTS.decay,
  }
}

// ---- objects ----

const nameOf = (node: SceneNode): string => `${node.type} "${node.id}"`

/** The groups a node is in: where they stand, their ids and their `rotation` keys. */
interface Inside {
  frame: Transform
  groups: readonly Id[]
  tilts: readonly string[]
}

/** The node tree as one list of shapes in world coordinates, depth first. */
function compileObjects(nodes: readonly SceneNode[], root: string, context: Context): CompiledPrimitive[] {
  const { read, part, report, sources, origins, unbuilt } = context
  const primitives: CompiledPrimitive[] = []

  const compileShape = (node: ShapeNode, at: string, { frame, groups, tilts }: Inside) => {
    const solid = node.type !== 'plane' && (node.collider ?? 'auto') === 'auto'
    try {
      const { shape, ...own } = shapeOf(node, at, read)
      const { position, rotation } = inParent(frame, own, at)
      const primitive: CompiledPrimitive = {
        id: node.id, groups: [...groups], shape, position, rotation: quaternionOf(rotation),
        material: node.material ?? null, solid,
      }
      primitives.push(primitive)
      origins.set(node.id, { pointer: at, node, primitive, tilts: [...tilts] })
    } catch (error) {
      if (!(error instanceof UnusableLength)) throw error
      if (solid) unbuilt.add(node.id)
      // A collider that cannot be built is a problem of the object, as those the partitioner refuses
      // are, though it never sees this one. Of a shape that is only drawn, the number is what is wrong
      const about = solid
        ? { code: 'TM404', pointer: at, ...(error.pointer === at ? {} : { related: [error.pointer] }) }
        : { code: error.code, pointer: error.pointer }
      report({
        severity: 'error', ...about, message: `The ${nameOf(node)} cannot be built: ${error.message}.`,
        ...(error.fix ? { fix: error.fix } : {}),
      }, error.pointer)
    }
  }

  const visit = (list: readonly SceneNode[], path: string, inside: Inside) => {
    list.forEach((node, i) => {
      const at = `${path}/${i}`
      const name = `object:${node.id}`
      // Of two objects with one id (an error the validator reports) the first keeps it. A second group
      // still holds its children; a second shape is left out, since an id names one shape and collider
      const known = Object.hasOwn(sources, name)
      if (!known) sources[name] = at
      const tilts = node.type !== 'wall' && node.rotation ? [...inside.tilts, `${at}/rotation`] : inside.tilts
      if (node.type === 'group') {
        const frame = part(`The ${nameOf(node)}`, () => inParent(inside.frame, placementOf(node, at, read), at))
        if (frame) visit(node.children, `${at}/children`, { frame, groups: [...inside.groups, node.id], tilts })
        else unbuilt.add(node.id)
      } else if (!known) {
        compileShape(node, at, { ...inside, tilts })
      }
    })
  }
  visit(nodes, root, { frame: WORLD, groups: [], tilts: [] })
  return primitives
}

/** A node's frame in the world; a sum of positions can be too large although each of them is not. */
function inParent(parent: Transform, own: Transform, at: string): Transform {
  const frame = place(parent, own.position, own.rotation)
  if (frame.position.every(isUsable)) return frame
  throw new UnusableLength(at, 'it stands too far away for a number of cm')
}

/** Position and rotation of a node in its parent's frame; a wall has neither, its points say where. */
function placementOf(node: Exclude<SceneNode, WallNode>, at: string, read: Context['read']): Transform {
  return {
    position: node.position ? read.length3(node.position, `${at}/position`) : [0, 0, 0],
    rotation: node.rotation ? eulerRotation(node.rotation) : node.yaw ? yawRotation(node.yaw) : NO_ROTATION,
  }
}

type PlacedShape = Transform & { shape: PrimitiveShape }

function shapeOf(node: ShapeNode, at: string, read: Context['read']): PlacedShape {
  switch (node.type) {
    case 'box': {
      const size = read.size3(node.size, `${at}/size`)
      return { shape: { kind: 'box', size }, ...placementOf(node, at, read) }
    }
    case 'plane': {
      const size = read.size2(node.size, `${at}/size`)
      return { shape: { kind: 'plane', size }, ...placementOf(node, at, read) }
    }
    case 'cylinder': {
      const radius = read.size(node.radius, `${at}/radius`), height = read.size(node.height, `${at}/height`)
      return { shape: { kind: 'cylinder', radius, height }, ...placementOf(node, at, read) }
    }
    case 'sphere': {
      const radius = read.size(node.radius, `${at}/radius`)
      return { shape: { kind: 'sphere', radius }, ...placementOf(node, at, read) }
    }
    case 'wall':
      return wallOf(node, at, read)
  }
}

/** A wall as a box: length, height and thickness along its own x, y and z axes, +x from `from` to `to`. */
function wallOf(node: WallNode, at: string, read: Context['read']): PlacedShape {
  const from = read.length2(node.from, `${at}/from`), to = read.length2(node.to, `${at}/to`)
  const dx = to[0] - from[0], dz = to[1] - from[1]
  const length = planLength(dx, dz)
  if (!isSize(length)) {
    throw new UnusableLength(`${at}/to`, 'its two points are the same, so it has no length',
      { fix: { label: 'Delete the wall', patch: [{ op: 'remove', path: at }] } })
  }
  if (!isUsable(length)) {
    throw new UnusableLength(`${at}/to`, 'its two points are too far apart for a number of cm')
  }
  const { thickness, base } = node
  const height = read.size(node.height, `${at}/height`)
  const deep = thickness === undefined ? DEFAULTS.wallThickness : read.size(thickness, `${at}/thickness`)
  const foot = base === undefined ? DEFAULTS.wallBase : read.length(base, `${at}/base`)
  return {
    shape: { kind: 'box', size: [length, height, deep] },
    position: [(from[0] + to[0]) / 2, foot + height / 2, (from[1] + to[1]) / 2],
    rotation: alongRotation(dx, dz),
  }
}

// ---- shapes that cannot collide (ADR-0001 R5, docs/movement-and-collision-limits.md) ----

const RAMP = Math.cos(Math.PI / 6) - 1e-6 // as WALKABLE in ./physics/partition.ts
const degrees = (rad: number): number => (rad * 180) / Math.PI
/** A number for a message, without the digits that rounding adds. */
const shown = (value: number, digits = 6): string => String(Number(value.toPrecision(digits)))

/** A diagnostic about an object the partitioner refuses, on the object, with a repair. */
function refusalDiagnostic({ field, reason, pieces }: Refusal, origin: Origin, unit: LengthUnit): Diagnostic {
  const { pointer: at, node, tilts, primitive: { shape, rotation: [x, y, z, w] } } = origin
  const the = `The ${nameOf(node)}`
  const diagnostic = (code: string, message: string, related: string[]): Diagnostic => ({
    severity: 'error', code, pointer: at, message,
    ...(related.length ? { related } : {}),
    fix: {
      label: 'Keep it visible, without a collider',
      patch: [{ op: 'add', path: `${at}/collider`, value: 'none' }],
    },
  })
  /** A length for a message: in cm, and as the file writes it where that differs. */
  const cm = (value: number): string =>
    `${shown(value)} cm${unit === 'cm' ? '' : ` (${shown(fromCm(value, unit))} ${unit})`}`

  if (field === 'rotation') {
    const ramp = (tilt: number, does: string, face: string, repair: string) => {
      const advice = tilt < 0.1 ? 'write quarter turns exactly (90, not 89.99)'
        : `${repair}, or tilt it by more than 30°`
      return diagnostic('TM401', `${the} ${does} by ${shown(tilt, 3)}°, so ${face} is a slope the animal `
        + `could walk up, which this version does not support: ${advice}.`, tilts)
    }
    // The y component of each local axis (a column of the rotation matrix): 1 is vertical, 0 is level
    const [ux, uy, uz] = [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)]
      .map(v => Math.min(1, Math.abs(v)))
    const tilt = (up: number) => degrees(Math.acos(up))
    if (shape.kind === 'box') return ramp(tilt(Math.max(ux, uy, uz)), 'is tilted', 'its top', 'set it level')
    if (uy >= RAMP) return ramp(tilt(uy), 'leans', 'its top', 'stand it upright')
    return ramp(90 - tilt(uy), 'slopes', 'its side', 'lay it level')
  }
  if (shape.kind === 'cylinder' && field.startsWith('shape.')) {
    const over = [
      { size: 2 * shape.radius, is: 'across', key: 'radius' },
      { size: shape.height, is: 'high', key: 'height' },
    ].filter(extent => extent.size > MAX_EXTENT)
    return diagnostic('TM402', `${the} is ${over.map(o => `${cm(o.size)} ${o.is}`).join(' and ')}: a cylinder `
      + `that collides can be at most ${cm(MAX_EXTENT)} across and high.`, over.map(o => `${at}/${o.key}`))
  }
  if (shape.kind === 'sphere' && field.startsWith('shape.')) {
    return diagnostic('TM403', `${the} has a radius of ${cm(shape.radius)}: a ball that collides can have a `
      + `radius of at most ${cm(MAX_BALL_RADIUS)}.`, [`${at}/radius`])
  }
  if (shape.kind === 'box' && pieces !== undefined) {
    // By far the most likely reason for a wall of kilometres is the unit
    const count = (n: number) => n.toLocaleString('en-US')
    return diagnostic('TM404', `${the} of ${shape.size.map(v => shown(v)).join(' × ')} cm is too large to `
      + `collide: it would take ${count(pieces)} pieces of ${MAX_EXTENT} cm, and a world can have `
      + `${count(MAX_PIECES)}. Is the unit of the file, ${unit}, right?`, ['/units/length'])
  }
  return diagnostic('TM404', `${the} cannot be a collider: ${reason}.`, [])
}
