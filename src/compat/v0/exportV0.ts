// A compiled experiment (src/compiler/ir.ts) as a v0 maze, for the scenes of v0.3 (plan item TS-10;
// the scene designer's export). The result is a maze of v0.3 (`name` and `objects`),
// written so that v0.3's experiment scene (src/scenes/serial/PythonCustomScene.vue) shows and
// collides the same as far as it can, quirks included (./README.md):
//
// - black is written as 1, since v0.3 draws colour 0 white, and roughness 0 as 0.01, since v0.3
//   takes 0 for 1;
// - a box that stands across (a quarter turn, as half the walls of a maze) is written unrotated with
//   its sizes swapped, because v0.3's colliders ignore rotation;
// - `repeat` is computed from the image's world length for the largest pair of faces; v0 stretches
//   the image on the others;
// - v0.3 draws every material lit. If nothing in the experiment is, one white ambient light of
//   intensity pi takes the place of the lights: a matt surface then shows exactly its own colour
//   (three.js r169 divides ambient light by pi: BRDF_Lambert in lights_physical_pars_fragment).
//
// What v0 cannot say gives a note. A note's pointer is a place in the maze written here; an object's
// name there is its id in the experiment.
import type {
  CompiledExperiment, CompiledLight, CompiledMaterial, CompiledPrimitive, CompiledTexture, PrimitiveShape, Quat
} from '../../compiler/ir.ts'
import { sceneOf } from '../../compiler/ir.ts'
import { radians } from '../../compiler/rotation.ts'
import { pointer } from '../../experiment/diagnostics.ts'
import type { Id, Vec2, Vec3 } from '../../experiment/types.ts'
import type { V0Geometry, V0LightConfig, V0Material, V0Object, V0SceneConfig, V0Vector } from './config.ts'
import {
  boxExtent, createNotes, degreesOf, faceSize, listed, mainAxis, rotationMatters, shownNumber, shownSize, stretchedFaces, tidy
} from './migrate.ts'
import type { Extent, MigrationNote, Notes } from './migrate.ts'
import { V0_GRAVITY } from './physics.ts'
import { V0_CAMERA, V0_POINT_LIGHT } from './scene.ts'
import { EYE_HEIGHT } from './standing.ts'

/** Depth of the box that stands for a flat panel, cm. */
const PANEL_DEPTH = 0.01

/** A light with the keys that v0.3's gallery reads and its experiment scene does not. */
export type V0ExportedLight = V0LightConfig & { distance?: number, decay?: number }

/** Fog as v0.3's gallery reads it (src/worlds/BaseWorld.js, setupFog). */
export type V0Fog = { enabled: true, color: number } &
  ({ type: 'linear', near: number, far: number } | { type: 'exponential', density: number })

/** What exportV0() writes: V0SceneConfig and the keys that only v0.3's gallery reads. */
export interface V0Maze extends V0SceneConfig {
  name: string
  camera: { position: V0Vector, fov: number, near: number, far: number }
  renderer: { shadows: boolean, antialias: boolean }
  fog?: V0Fog
  lights: V0ExportedLight[]
  objects: V0Object[]
}

export interface V0Export {
  config: V0Maze
  /** Warnings first, then infos. */
  notes: MigrationNote[]
}

export interface ExportV0Options {
  /** The world to write, since a v0 maze is one world; default: the one that `ir` is seen from. */
  world?: Id
}

/** Writes one world of a compiled experiment as a v0 maze. */
export function exportV0(experiment: CompiledExperiment, options: ExportV0Options = {}): V0Export {
  const ir = options.world === undefined ? experiment : sceneOf(experiment, options.world)
  const { world, renderer } = ir
  const { skybox } = world.environment
  const notes = createNotes()
  if (ir.sourceUnits !== 'cm') {
    notes.info('', `Lengths are written in cm; the experiment is in ${ir.sourceUnits}.`)
  }
  noteWhatIsLeftOut(ir, notes)
  const fog = fogOf(ir, notes)
  const parts = world.primitives.map(primitive => partOf(primitive, ir))
  const allUnlit = parts.length > 0 && parts.every(({ material }) => material.shading === 'unlit')
  const extents = parts.map(({ shape, position, turn }): Extent =>
    shape.kind === 'box' && isUnturned(turn) ? boxExtent(position, shape.size) : null)
  const config: V0Maze = {
    // Several worlds share one title, and v0.3's gallery tells mazes apart by their names
    name: ir.title && Object.keys(ir.worlds).length > 1 ? `${ir.title}, ${world.id}` : ir.title || world.id,
    ...(ir.description && { description: ir.description }),
    camera: {
      position: vector(eyeOverStart(ir, notes)), fov: V0_CAMERA.defaultFov, near: V0_CAMERA.near, far: V0_CAMERA.far
    },
    renderer: { shadows: renderer.shadows, antialias: renderer.antialias },
    ...(skybox && { skybox: skybox.image }),
    ...(fog && { fog }),
    lights: allUnlit ? [unlitLight(world.lights.length, notes)] : lightsOf(ir, notes),
    objects: parts.map((part, i) => objectOf(part, i, extents, allUnlit, renderer.shadows, notes))
  }
  return { config, notes: notes.sorted() }
}

const vector = ([x, y, z]: Readonly<Vec3>) => ({ x, y, z })
const colorNumber = (hex: string): number => parseInt(hex.slice(1), 16)

/** The parts of an experiment that no v0 maze has. */
function noteWhatIsLeftOut({ world, worlds, task, renderer }: CompiledExperiment, notes: Notes): void {
  const others = Object.keys(worlds).filter(id => id !== world.id)
  if (others.length) {
    notes.warning('', `Only the world ${world.id} is written, since a v0 maze is one world. Left out: ` +
      `${listed(others)}, ${others.length > 1 ? 'each of ' : ''}which can be written as a maze of its own.`)
  }
  if (task) notes.warning('', 'The task is left out: in v0.3 a Python experiment runs it.')
  const zones = Object.keys(world.zones)
  if (zones.length) {
    notes.warning('', `Zones are left out (${listed(zones)}): in v0.3 the Python experiment compares positions ` +
      'itself.')
  }
  const spawns = Object.keys(world.spawns).filter(id => id !== 'start')
  if (spawns.length) notes.warning('', `Spawn points other than start are left out (${listed(spawns)}).`)
  if (world.fall === 'none') {
    notes.warning('', 'The animal falls off open edges in v0.3, where it cannot be told to stay.')
  }
  if (world.gravity !== V0_GRAVITY[1]) {
    notes.info('', `Gravity is ${V0_GRAVITY[1]} cm/s\u00b2 in v0.3's experiment scene, whatever the maze says ` +
      `(here: ${shownNumber(world.gravity)}).`)
  }
  const { background, skybox } = world.environment
  if (!skybox && background !== '#000000') {
    notes.warning('', `The background ${background} is left out: v0.3's is black.`)
  }
  if (skybox && skybox.yaw !== 0) {
    notes.warning('/skybox', `The sky stands as its image has it: v0.3 cannot turn it (here: by ` +
      `${shownNumber(degreesOf(skybox.yaw))} degrees).`)
  }
  if (skybox && !skybox.lighting) {
    notes.warning('/skybox',
      'In v0.3 the sky also lights every object, so they look brighter than in the experiment.')
  }
  if (renderer.anisotropy !== 1) notes.info('/renderer', 'Anisotropic filtering is left out: v0.3 has none.')
  if (!renderer.antialias) {
    notes.info('/renderer/antialias', "v0.3's experiment scene draws with antialiasing, whatever the maze says.")
  }
}

/** The camera of v0.3's gallery: at eye height over the start spawn. */
function eyeOverStart({ world }: CompiledExperiment, notes: Notes): Vec3 {
  const { position: [x, y, z], yaw } = world.spawns.start ?? { position: [0, 0, 0] as Vec3, yaw: 0 }
  const heading = degreesOf(yaw)
  if (x !== 0 || y !== 0 || z !== 0 || heading % 360 !== 0) {
    const feet = [x, y, z].map(shownNumber).join(', ')
    notes.warning('/camera/position', `v0.3's experiment scene starts at the origin facing -Z, not at (${feet}) ` +
      `with heading ${shownNumber(heading)}: its Python experiment has to put the animal there (START, START_HEADING).`)
  }
  return [x, tidy(y + EYE_HEIGHT), z]
}

function fogOf({ world }: CompiledExperiment, notes: Notes): V0Fog | null {
  const { fog } = world.environment
  if (!fog) return null
  notes.warning('/fog', 'v0.3 draws fog in its gallery only, not in its experiment scene.')
  const color = colorNumber(fog.color)
  return fog.type === 'linear' ? { enabled: true, type: 'linear', color, near: fog.near, far: fog.far }
    : { enabled: true, type: 'exponential', color, density: fog.density }
}

// ---- lights ----

/** The light under which v0.3 shows a maze of unlit materials in their own colours. */
function unlitLight(lightCount: number, notes: Notes): V0ExportedLight {
  notes.info('/lights/0', 'v0.3 draws every material lit, and nothing in the experiment is. Under this one light ' +
    'v0.3 shows every colour as it is: add no other.' +
    (lightCount ? " The experiment's own lights light nothing and are left out." : ''))
  return { type: 'ambient', color: 0xffffff, intensity: Math.PI }
}

function lightsOf({ world, renderer }: CompiledExperiment, notes: Notes): V0ExportedLight[] {
  return world.lights.map((light: CompiledLight, i): V0ExportedLight => {
    const common = { type: light.type, color: colorNumber(light.color), intensity: light.intensity }
    switch (light.type) {
      case 'ambient':
        return common
      case 'directional': {
        // v0.3's target stays at the origin, and only the direction counts
        const { target, castShadow } = light
        const from = light.position.map((p, axis) => target[axis] ? tidy(p - target[axis]!) : p) as Vec3
        return { ...common, position: vector(from), ...(renderer.shadows && castShadow && { castShadow: true }) }
      }
      case 'point': {
        const { distance, decay } = light
        if (distance !== V0_POINT_LIGHT.distance || decay !== V0_POINT_LIGHT.decay) {
          notes.warning(pointer('lights', i), "v0.3's experiment scene gives every point light a range of " +
            `${V0_POINT_LIGHT.distance} cm and a decay of ${V0_POINT_LIGHT.decay}, whatever the maze says.`)
        }
        return { ...common, position: vector(light.position), distance, decay }
      }
    }
  })
}

// ---- where objects stand ----

type V0Drawn = Exclude<PrimitiveShape, { kind: 'plane' }>

/** An object of the experiment as v0 can draw it. */
interface Part {
  id: string
  solid: boolean
  /** Whether it was a flat panel. */
  panel: boolean
  shape: V0Drawn
  position: Vec3
  /** Rotation matrix, row by row. */
  turn: readonly number[]
  /** Whether its sizes are swapped, for a turn that is not written. */
  swapped: boolean
  material: CompiledMaterial
  texture: CompiledTexture | null
}

/** The look of a shape without a material (src/compiler/ir.ts, CompiledPrimitive). */
const DEFAULT_MATERIAL: CompiledMaterial = {
  shading: 'unlit', color: '#ffffff', texture: null, opacity: 1, side: 'front', emissive: '#000000', roughness: 1,
  metalness: 0
}

const NO_TURN: readonly number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1]
const isUnturned = (turn: readonly number[]) => turn.every((entry, i) => entry === NO_TURN[i])

function partOf({ id, solid, shape, position, rotation, material: materialId }: CompiledPrimitive,
  { world }: CompiledExperiment): Part {
  const material = (materialId !== null && world.materials[materialId]) || DEFAULT_MATERIAL
  const texture = (material.texture !== null && world.textures[material.texture]) || null
  const turn = matrixOf(rotation)
  const common = { id, solid, material, texture }
  if (shape.kind !== 'box' && shape.kind !== 'plane') {
    return { ...common, panel: false, shape, position, turn, swapped: false }
  }
  const panel = shape.kind === 'plane'
  const size: Vec3 = shape.kind === 'plane' ? [...shape.size, PANEL_DEPTH] : shape.size
  // The box of a panel lies behind the panel's surface, which stays where it is
  const at = panel ? position.map((p, row) => tidy(p - (PANEL_DEPTH / 2) * turn[3 * row + 2]!)) as Vec3 : position
  const straight = straightened(size, turn, texture !== null)
  return {
    ...common, panel, shape: { kind: 'box', size: straight ?? size }, position: at, turn: straight ? NO_TURN : turn,
    swapped: straight !== null && straight.some((extent, axis) => extent !== size[axis])
  }
}

/** Rotation matrix of a unit quaternion, row by row; entries within 1e-12 of 0 and +-1 are those. */
function matrixOf([x, y, z, w]: Quat): number[] {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)
  ].map(entry => (Math.abs(entry - Math.round(entry)) < 1e-12 ? Math.round(entry) : entry) + 0)
}

/**
 * The sizes of the unrotated box that fills the same space as a box turned by quarter turns, or null
 * where the turn has to be written: at another angle, and where the box carries an image that would lie
 * otherwise. Its sides all carry it upright, so a wall may stand across; on a floor it would turn.
 */
function straightened(size: Readonly<Vec3>, turn: readonly number[], textured: boolean): Vec3 | null {
  if (isUnturned(turn) || !turn.every(Number.isInteger)) return null
  const axisOf = (row: number) => turn.slice(3 * row, 3 * row + 3).findIndex(entry => entry !== 0)
  const swapped = [0, 1, 2].map(row => size[axisOf(row)]!) as Vec3
  if (!textured) return swapped
  // Turned onto itself it collides right as it is
  const needed = swapped.some((extent, axis) => extent !== size[axis])
  return needed && turn[4] === 1 && mainAxis(swapped) !== 1 ? swapped : null
}

/** The angles about x, y and z, rad, that give a rotation matrix in three.js's order XYZ (Euler.js). */
function eulerOf(turn: readonly number[]): Vec3 {
  const at = (i: number) => turn[i]!
  const level = Math.hypot(at(0), at(1))
  // A turn about the vertical axis alone stays one angle, also beyond 90 degrees
  const angles = at(4) === 1 ? [0, Math.atan2(at(2), at(0)), 0]
    : level > 1e-9 ? [Math.atan2(-at(5), at(8)), Math.atan2(at(2), level), Math.atan2(-at(1), at(0))]
      : [Math.atan2(at(7), at(4)), Math.atan2(at(2), level), 0]
  return angles.map(angle => radians(degreesOf(angle))) as Vec3
}

// ---- what is written for them ----

function objectOf(part: Part, index: number, extents: readonly Extent[], allUnlit: boolean, shadows: boolean,
  notes: Notes): V0Object {
  const { id, solid, shape, position, turn, material } = part
  const at = pointer('objects', index)
  if (part.panel) {
    notes.info(`${at}/geometry`, `A flat panel is written as a box ${PANEL_DEPTH} cm deep that the animal passes ` +
      'through. It is seen from both sides.')
  } else if (material.side !== 'front') {
    notes.warning(`${at}/material`, `v0.3 draws an object from outside only (here: side ${material.side}).`)
  }
  if (part.swapped) {
    const image = part.texture ? ' On its top and bottom the image is not turned with it.' : ''
    notes.info(`${at}/geometry`, 'Turned by a quarter turn in the experiment: written unrotated with its sizes ' +
      `swapped, because v0.3's colliders ignore rotation.${image}`)
  } else if (solid && rotationMatters(shape, turn)) {
    notes.warning(`${at}/rotation`,
      "v0.3's collider ignores the rotation: the animal collides with the object as if it stood straight.")
  }
  const angles = eulerOf(turn)
  return {
    name: id,
    geometry: geometryOf(shape),
    material: materialOf(part, `${at}/material`, index, extents, allUnlit, notes),
    position: vector(position),
    ...(angles.some(angle => angle !== 0) && { rotation: vector(angles) }),
    ...(shadows && { castShadow: true, receiveShadow: true }),
    physics: solid ? { enabled: true, type: 'static' } : { enabled: false }
  }
}

function geometryOf(shape: V0Drawn): V0Geometry {
  switch (shape.kind) {
    case 'box':
      return { type: 'box', width: shape.size[0], height: shape.size[1], depth: shape.size[2] }
    case 'cylinder':
      return { type: 'cylinder', radiusTop: shape.radius, radiusBottom: shape.radius, height: shape.height }
    case 'sphere':
      return { type: 'sphere', radius: shape.radius }
  }
}

function materialOf(part: Part, at: string, index: number, extents: readonly Extent[], allUnlit: boolean,
  notes: Notes): V0Material {
  const { material, texture, shape } = part
  const standard = material.shading === 'standard'
  if (material.shading === 'unlit' && !allUnlit) {
    notes.warning(at, 'Unlit in the experiment. v0.3 draws every material lit, so its brightness depends on the ' +
      "maze's lights.")
  } else if (material.shading === 'lambert') {
    notes.info(at, "Written as v0.3's only kind of material, a standard one: at roughness 1 it looks much like " +
      'lambert.')
  }
  if (material.opacity < 1) notes.warning(at, 'v0.3 draws the object opaque.')
  if (material.shading !== 'unlit' && material.emissive !== '#000000') {
    notes.warning(at, 'The light the material gives off by itself is left out.')
  }

  let color = colorNumber(material.color)
  if (color === 0) {
    color = 1
    notes.info(`${at}/color`, 'Black is written as 1 (#000001), because v0.3 draws colour 0 white.')
  }
  let roughness = standard ? material.roughness : 1
  if (roughness === 0) {
    roughness = 0.01
    notes.info(`${at}/roughness`,
      'Roughness 0 is written as 0.01, which looks the same, because v0.3 takes 0 for 1.')
  }
  const written: V0Material = { color, metalness: standard ? material.metalness : 0, roughness }
  if (!texture) return written

  written.map = texture.image
  notes.warning(`${at}/map`,
    'v0.3 does not decode image colours as sRGB: it draws every shade between black and white too light.')
  if (texture.filter !== 'trilinear') {
    notes.warning(`${at}/map`, `v0.3 smooths every image (here: filter ${texture.filter}).`)
  }
  if (!texture.period) return written
  const { period } = texture
  const repeat = repeatOf(shape, period)
  written.repeat = { x: repeat[0], y: repeat[1] }
  if (shape.kind === 'cylinder') {
    notes.warning(`${at}/repeat`,
      'v0.3 lays the image otherwise on the flat ends of a cylinder: turned by a quarter turn, and stretched.')
  } else if (shape.kind === 'box' && !part.panel) {
    const others = stretchedFaces(shape.size, repeat, period, extents, index)
      .map(({ faces, tile }) => `${shownSize(tile)} on ${listed(faces)}`)
    if (others.length) {
      notes.warning(`${at}/repeat`, 'v0.3 stretches the image where a face has another size than the largest ones. ' +
        `One image covers ${shownSize(period)} cm there, but ${others.join(', and ')}.`)
    }
  }
  return written
}

/** How often v0 lays an image across and up the largest faces (around a cylinder or a ball) for its length. */
function repeatOf(shape: V0Drawn, period: Readonly<Vec2>): Vec2 {
  const extent: Vec2 = shape.kind === 'box' ? faceSize(shape.size, mainAxis(shape.size))
    : [2 * Math.PI * shape.radius, shape.kind === 'cylinder' ? shape.height : Math.PI * shape.radius]
  return extent.map((length, i) => tidy(length / period[i]!)) as Vec2
}
