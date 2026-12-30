// What an experiment file (ADR-0005) becomes that somebody imports into the list of the control window
// (src/console/mazes.ts, which takes a v0 maze as it is): a maze for each of its worlds, since a session of v0.3 has
// one maze. The compiled world is written as a v0 maze (src/compat/v0/exportV0.ts) and fitted to the stimulus window,
// so that it looks there as it does in the scene designer.
//
// - The sky lights every object in v0.3. Where it does not in the experiment, lights take back what it
//   gives; in three.js a light may have a negative strength.
// - v0.3 draws every material lit, and all in the same light. An unlit one gets the colour that shows as its own in the
//   light that falls on it. Where that cannot be right for all, the light is made even, and what it was is written
//   into the colours of the lit ones (lightingOf()).
// - v0.3 takes the numbers in an image for light instead of decoding them (sRGB), which makes every shade
//   between black and white too light, and repeats an image as often on every face of a box, which
//   stretches it on some. It gets decoded images, and faces of their own where they are needed.
// - A plain background becomes a sky of one colour, and a turned sky an image that is turned.
// - The world stays where it is, wherever its start is, because the Python experiment works with its coordinates.
//
// The images are part of the maze that is written, each once, however many walls it is on: they are the base of
// its paths, which are names there (src/utils/resolveAssetPath.js). So an imported maze goes on showing what was
// imported, wherever the file goes afterwards.
//
// This module is loaded when a file is chosen, so that the pages need no compiler otherwise.
import * as THREE from 'three'
import { EXRExporter } from 'three/examples/jsm/exporters/EXRExporter.js'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import packageJson from '../../package.json'
import { exportV0 } from '../compat/v0/index.ts'
import type { V0ExportedLight, V0Material, V0Maze } from '../compat/v0/index.ts'
import { compileExperiment } from '../compiler/compileExperiment.ts'
import { sceneOf } from '../compiler/ir.ts'
import type {
  CompiledExperiment, CompiledLight, CompiledMaterial, CompiledPrimitive, CompiledWorld, Quat, Vec3
} from '../compiler/ir.ts'
import { readExperiment } from '../experiment/index.ts'
import type { Id, Vec2 } from '../experiment/index.ts'
import { enumerated } from '../experiment/words.ts'
import { exrTexture } from '../render/loaders.ts'
import { resolveAssetPath } from '../utils/resolveAssetPath.js'

/** A maze as the list keeps it. */
export type LoadedMaze = Omit<V0Maze, '_basePath'> & {
  /** The base of its asset paths, or its images in base64, by the names that stand for paths. */
  _basePath: string | Record<string, string>
  /** What the list says of it, in the place of a `description`. */
  _about?: string
  /** No wall is passed between two steps of the physics engine, however fast the animal runs. */
  _ccd?: boolean
}

export interface MazeTextOptions {
  /** The base of the file's asset paths (electron/mazeFiles.cjs). A browser has none: it sees no images beside a file. */
  basePath?: string | null
  /** Reads an image beside the file; default: fetches it from under basePath. */
  read?: (path: string) => Promise<ArrayBuffer>
  /** Makes of an image what v0.3 has to get, as PNG or WebP; default decodedImage(), which needs a browser. */
  decode?: (image: ArrayBuffer, shades: ShadeTables) => Promise<Uint8Array>
}

export interface MazesFromText {
  /** One for each world, the one it starts in first. */
  mazes: LoadedMaze[]
  /** What a session does not show of the experiment, or shows otherwise: plain sentences. */
  notes: string[]
}

/** Reads the text of an experiment; throws an error that says what is wrong with it. */
export async function mazesFromText(text: string, options: MazeTextOptions = {}): Promise<MazesFromText> {
  const { file, diagnostics } = readExperiment(text)
  const rapierVersion = packageJson.dependencies['@dimforge/rapier3d-compat']
  const result = file && compileExperiment(file, { rapierVersion })
  const errors = (result?.diagnostics ?? diagnostics).filter(({ severity }) => severity === 'error')
  if (!result?.ir || errors.length) throw new Error(refusal(errors.map(({ message }) => message), isJson(text)))

  const { ir } = result
  const images = createImages(options)
  const mazes: LoadedMaze[] = [], said = new Map<string, Id[]>()
  for (const id of [ir.initialWorld, ...Object.keys(ir.worlds).filter(id => id !== ir.initialWorld)]) {
    const { maze, notes } = await mazeOf(ir, id, images)
    mazes.push(maze)
    for (const note of notes) said.set(note, [...said.get(note) ?? [], id])
  }
  // What holds for some worlds names them; what holds for all is said once, after that
  const isForAll = ([, ids]: [string, Id[]]) => ids.length === mazes.length
  const sorted = [...said].sort((a, b) => Number(isForAll(a)) - Number(isForAll(b)))
  return { mazes, notes: sorted.map(([note, ids]) => ids.length === mazes.length ? note : `${listed(ids)}: ${note}`) }
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}
function refusal(messages: readonly string[], isJson: boolean): string {
  const first = messages.slice(0, 3).join(' '), others = messages.length - 3
  if (!isJson) return `The file is not valid JSON. ${first}`
  return `The experiment has ${messages.length === 1 ? 'an error' : `${messages.length} errors`}. ${first} ` +
    (others > 0 ? `There ${others === 1 ? 'is 1' : `are ${others}`} more. ` : '') +
    'The scene designer shows where, and helps to repair it.'
}

// ---- one world as a maze ----

async function mazeOf(experiment: CompiledExperiment, id: Id, images: Images) {
  const original = experiment.worlds[id]!
  const missing: string[] = []
  const found = async <T>(path: string, load: Promise<T>): Promise<T | null> => {
    try {
      return await load
    } catch {
      if (!missing.includes(path)) missing.push(path)
      return null
    }
  }

  const { skybox, background } = original.environment
  const sky = (skybox && await found(skybox.image, images.sky(skybox.image, skybox.yaw)))
    ?? (background === '#000000' ? null : await images.evenSky(background))
  const lighting = lightingOf(original, sky, sky !== null && skybox?.lighting === true)
  const { lights, look, isEven } = lighting, world = withPanels(original, lighting)
  const { config } = exportV0(sceneOf({ ...experiment, worlds: { ...experiment.worlds, [id]: world } }, id))
  /** The image on each object, null if there is none, and how the object looks under it. */
  const faces = await Promise.all(config.objects.map(async ({ material }, i) => {
    const { map } = material!, under = look(world.primitives[i]!, true)
    return { under, image: map === undefined ? null : await found(map, images.decoded(map, under.added, under.toBlack)) }
  }))
  const kept = new Map<string, string>()
  /** The name of an image that is kept with the maze. Given in the order of the objects: which image is ready first is chance. */
  const named = (image: string): string => {
    if (!kept.has(image)) kept.set(image, `image ${kept.size + 1}`)
    return kept.get(image)!
  }
  const objects = config.objects.map(({ castShadow, receiveShadow, ...object }, i) => {
    const primitive = world.primitives[i]!, { shape } = primitive, { repeat } = object.material!, { under, image } = faces[i]!
    const { added, toBlack, shades, ...material } = image === null ? look(primitive, false) : under
    return {
      ...object,
      material: {
        ...material, ...(image !== null && { map: named(image), repeat: isDisc(shape) ? topRepeat(world, primitive) : repeat }),
        ...(shades && { map: named(base64(shades)) })
      },
    }
  })

  const { title } = experiment, lead = firstSentence(experiment.description)
  const { first, then } = whatIsLost(sceneOf(experiment, id), isEven)
  if (missing.length) {
    const why = images.isBeside ? 'Images that could not be read' : 'A browser cannot read the images beside a file'
    // The sky first, then in the order of the objects: which one fails first is chance
    const order = config.objects.map(({ material }) => material!.map)
    missing.sort((a, b) => order.indexOf(a) - order.indexOf(b))
    first.unshift(`${why}: ${listed(missing)}.`)
  }
  const maze: LoadedMaze = {
    ...config,
    name: title && Object.keys(experiment.worlds).length > 1 ? `${title} - ${id}` : title || id,
    // An older program would show it over the stimulus all the time, as wide as it is long
    description: undefined,
    _about: first.join(' ') || lead || undefined,
    renderer: { ...config.renderer, shadows: false },
    skybox: sky ? named(sky.image) : undefined,
    // The stimulus window draws none, and the list is not to promise one
    fog: undefined,
    lights,
    objects,
    _basePath: Object.fromEntries([...kept].map(([image, name]) => [name, image])),
    _ccd: true
  }
  return { maze, notes: [...first, ...then] }
}

const firstSentence = (text: string | null): string => text?.match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? text ?? ''

const UP: Readonly<Vec3> = [0, 1, 0]
const vector = (at: Readonly<Vec3>) => new THREE.Vector3(...at)
const quaternion = (rotation: Readonly<Quat>) => new THREE.Quaternion(...rotation)
const about = (axis: Readonly<Vec3>, angle: number) => new THREE.Quaternion().setFromAxisAngle(vector(axis), angle)
/** First b, then a. */
const turned = (a: THREE.Quaternion, b: THREE.Quaternion): Quat => a.clone().multiply(b).toArray()

// ---- surfaces ----

const SIDES: readonly Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
/** How a panel is turned to lie on each side of a box with its image as three.js lays it there (BoxGeometry.js). */
const ONTO = [
  about(UP, Math.PI / 2), about(UP, -Math.PI / 2), about([1, 0, 0], -Math.PI / 2), about([1, 0, 0], Math.PI / 2),
  about(UP, 0), about(UP, Math.PI)
]

type Shape = CompiledPrimitive['shape']
/** A round floor or table: its top is what one sees of it, not its side. */
const isDisc = (shape: Shape): shape is Extract<Shape, { kind: 'cylinder' }> =>
  shape.kind === 'cylinder' && shape.radius > shape.height
const isRound = (shape: Shape): boolean => shape.kind === 'sphere' || (shape.kind === 'cylinder' && !isDisc(shape))

/** A shape with one surface that counts. */
type Surface = Omit<CompiledPrimitive, 'shape'> & { shape: Exclude<Shape, { kind: 'box' }> }

/** The sides of a box as panels that stand `off` in front of them, in the order of SIDES; any other shape as it is. */
function sidesOf(primitive: CompiledPrimitive, off = 0): Surface[] {
  const { id, shape, position, rotation } = primitive
  if (shape.kind !== 'box') return [{ ...primitive, shape }]
  const [w, h, d] = shape.size, box = quaternion(rotation)
  return SIDES.map((side, i): Surface => ({
    ...primitive, id: `${id} side ${i + 1}`, groups: [], solid: false,
    shape: { kind: 'plane', size: i < 2 ? [d, h] : i < 4 ? [w, d] : [w, h] },
    position: vector(side).multiplyScalar(shape.size[i >> 1]! / 2 + off).applyQuaternion(box).add(vector(position)).toArray(),
    rotation: turned(box, ONTO[i]!)
  }))
}

/** A piece of a surface: where it is, which way it looks, and how large it is, cm². */
interface Piece { at: Vec3, normal: Vec3, area: number }

/**
 * A surface in pieces, `across` by `up` of them, in the order of the pixels of an image that lies on it, from the lower
 * left on (PlaneGeometry.js, SphereGeometry.js and CylinderGeometry.js of three.js r169). Of a disc it is the top, in rings.
 */
function piecesOf({ shape, position, rotation }: Surface, across: number, up: number): Piece[] {
  const turn = quaternion(rotation), count = across * up
  return Array.from({ length: count }, (_, i) => {
    const u = (i % across + 0.5) / across, v = (Math.floor(i / across) + 0.5) / up, angle = 2 * Math.PI * u
    const { at, normal, area } = ((): Piece => {
      switch (shape.kind) {
        case 'plane': {
          const [w, h] = shape.size
          return { at: [(u - 0.5) * w, (v - 0.5) * h, 0], normal: [0, 0, 1], area: w * h }
        }
        case 'sphere': {
          const { radius: r } = shape, down = Math.PI * (1 - v), level = Math.sin(down)
          const normal: Vec3 = [-Math.cos(angle) * level, Math.cos(down), Math.sin(angle) * level]
          return { at: vector(normal).multiplyScalar(r).toArray(), normal, area: 2 * Math.PI ** 2 * r * r * level }
        }
        case 'cylinder': {
          const { radius: r, height } = shape, [x, z] = [Math.sin(angle), Math.cos(angle)], out = r * Math.sqrt(v)
          return isDisc(shape)
            ? { at: [out * x, height / 2, out * z], normal: [...UP], area: Math.PI * r * r }
            : { at: [r * x, (v - 0.5) * height, r * z], normal: [x, 0, z], area: 2 * Math.PI * r * height }
        }
      }
    })()
    return {
      at: vector(at).applyQuaternion(turn).add(vector(position)).toArray(), normal: vector(normal).applyQuaternion(turn).toArray(),
      area: area / count
    }
  })
}

/** The eye at the start, 3.7 cm above the feet (ADR-0001 R3). */
function eyeOf(world: CompiledWorld): Vec3 {
  const [x, y, z] = world.spawns.start!.position
  return [x, y + 3.7, z]
}
/** Whether something looks up above the eye, or down below it. */
const isTurnedAway = ([, eye]: Vec3, { at: [, y], normal: [, up] }: Omit<Piece, 'area'>): boolean =>
  Math.abs(up) > 0.7 && up * (eye - y) < 0

/** The sides of a shape in pieces, but for what nobody sees from the start: what is turned away, or below the floor. */
function seenOf(world: CompiledWorld, primitive: CompiledPrimitive): Piece[][] {
  const eye = eyeOf(world), floor = world.spawns.start!.position[1]
  // Near lamps the light changes from place to place
  const fine = world.lights.some(isLamp) ? 3 : 1
  const sides = sidesOf(primitive).map(side => side.shape.kind === 'plane' ? piecesOf(side, fine, fine) : piecesOf(side, 8, 4))
  const seen = sides.map(pieces => pieces.filter(piece =>
    !isTurnedAway(eye, piece) && (piece.at[1] > floor || Math.abs(piece.normal[1]) > 0.7))).filter(pieces => pieces.length)
  return seen.length ? seen : sides
}

const areaOf = (pieces: readonly Piece[]): number => pieces.reduce((sum, { area }) => sum + area, 0)

/** What stands for a shape: the largest of its sides that are seen, and of two alike the one toward the start. */
function mainOf(world: CompiledWorld, primitive: CompiledPrimitive): Piece[] {
  const eye = eyeOf(world)
  const weight = (pieces: Piece[]) => {
    const { at, normal } = pieces[0]!
    return areaOf(pieces) * (vector(eye).sub(vector(at)).dot(vector(normal)) > 0 ? 1.01 : 1)
  }
  return seenOf(world, primitive).reduce((a, b) => weight(b) > weight(a) ? b : a)
}

/** The mean of something over pieces of a surface. */
function overall(pieces: readonly Piece[], value: (piece: Piece) => Rgb): Rgb {
  const all = areaOf(pieces), values = pieces.map(value)
  return each(c => pieces.reduce((sum, { area }, i) => sum + area / all * values[i]![c]!, 0))
}

/** In a world of more shapes than this all sides stay as they are: v0.3 loads the image of each by itself, one after another. */
const MANY = 600
/**
 * How far a panel stands off its box, cm: enough for the depth buffer as far away as 2 m, and half way to a cue that the
 * designer has put on the box (BEFORE in src/designer/viewport/tools/walls.ts).
 */
const OFF = 0.025

function periodOf(world: CompiledWorld, { material }: CompiledPrimitive) {
  const texture = material === null ? null : world.materials[material]!.texture
  return texture === null ? null : world.textures[texture]!.period
}

/**
 * The world with a panel on every side of a box that v0.3 would not draw right, because it has one colour, one image and
 * one number of repeats for all six. It would stretch the image on some, since the exporter counts the repeats for the
 * largest; and in even light a side may be lighter or darker than the one that stands for the box, or have an image of
 * its light. Sides that are turned away or stand against something else have none. A disc is turned about its axis by a
 * quarter turn, by which three.js lays an image otherwise on the end of a cylinder than on the top of a box.
 */
function withPanels(world: CompiledWorld, { look, isEven }: Lighting): CompiledWorld {
  const eye = eyeOf(world), colorOf = (primitive: CompiledPrimitive) => rgb(look(primitive, true).color)
  const isCovered = (point: Vec3) => world.primitives.some(({ shape, position, rotation }) => {
    if (shape.kind !== 'box' && shape.kind !== 'cylinder') return false
    const at = vector(point).sub(vector(position)).applyQuaternion(quaternion(rotation).invert()).toArray()
    // The posts in the corners of a bend stand before the ends of its pieces
    return shape.kind === 'box' ? at.every((v, axis) => Math.abs(v) < shape.size[axis]! / 2)
      : Math.hypot(at[0]!, at[2]!) < shape.radius && Math.abs(at[1]!) < shape.height / 2
  })
  const panels = world.primitives.length > MANY ? [] : world.primitives.flatMap((primitive): CompiledPrimitive[] => {
    const isPatterned = periodOf(world, primitive) !== null, isShaded = isEven && materialOf(world, primitive).shading !== 'unlit'
    if (primitive.shape.kind !== 'box' || (!isPatterned && !isShaded)) return []
    const sides = sidesOf(primitive, OFF), sizes = sides.map(side => (side.shape as { size: Vec2 }).size)
    const largest = sizes.reduce((a, b) => b[0] * b[1] > a[0] * a[1] ? b : a)
    return sides.filter((side, i) => {
      const [middle] = piecesOf(side, 1, 1)
      if (isTurnedAway(eye, middle!) || isCovered(side.position)) return false
      return (isPatterned && sizes[i]!.some((length, axis) => Math.abs(length / largest[axis]! - 1) >= 0.02)) ||
        (isShaded && (carriesLight(world, side) || apart(colorOf(side), colorOf(primitive)) >= HARDLY))
    })
  })
  const primitives = world.primitives.map(primitive => isDisc(primitive.shape)
    ? { ...primitive, rotation: turned(quaternion(primitive.rotation), about(UP, Math.PI / 2)) } : primitive)
  return { ...world, primitives: [...primitives, ...panels] }
}

/** How often an image is repeated across and up the top of a disc; without a period it covers it once. */
function topRepeat(world: CompiledWorld, primitive: CompiledPrimitive): V0Material['repeat'] {
  const period = periodOf(world, primitive), { shape } = primitive
  return period && isDisc(shape) ? { x: 2 * shape.radius / period[0], y: 2 * shape.radius / period[1] } : undefined
}

// ---- light ----

/** Red, green and blue as linear light, the way three.js counts. */
type Rgb = [number, number, number]

const rgb = (color: string | number, by = 1): Rgb => new THREE.Color(color).multiplyScalar(by).toArray() as Rgb
const each = (value: (channel: number) => number): Rgb => [value(0), value(1), value(2)]
const sum = (...colors: Rgb[]): Rgb => each(c => colors.reduce((total, color) => total + color[c]!, 0))
const scaled = (color: Rgb, by: number): Rgb => each(c => by * color[c]!)
const most = (colors: readonly Rgb[]): Rgb => each(c => Math.max(...colors.map(color => color[c]!)))
const within = (value: number): number => Math.min(1, Math.max(0, value))
/** A colour as v0 writes it. v0.3 draws colour 0 white. */
const numberOf = (color: Rgb): number => new THREE.Color(...color).getHex() || 1
const NONE: Rgb = [0, 0, 0]

/** How far two colours are from each other on a screen, in steps of 255. */
const apart = (a: Rgb, b: Rgb): number => {
  const [p, q] = [a, b].map(color => new THREE.Color(...each(c => within(color[c]!))).convertLinearToSRGB().toArray())
  return Math.max(...p!.map((v, c) => 255 * Math.abs(v - q![c]!)))
}

type Material = Pick<CompiledMaterial, 'color' | 'texture' | 'shading' | 'emissive' | 'roughness' | 'metalness'>
/** The look of a shape without a material (src/compiler/ir.ts, CompiledPrimitive). */
const PLAIN: Material = { color: '#ffffff', texture: null, shading: 'unlit', emissive: '#000000', roughness: 1, metalness: 0 }
const materialOf = (world: CompiledWorld, { material }: CompiledPrimitive): Material =>
  (material === null ? null : world.materials[material]) ?? PLAIN
/** Whether it mirrors no more than v0.3's materials do anyway. */
const isRough = ({ shading, roughness, metalness }: Material): boolean =>
  shading !== 'standard' || (roughness === 1 && metalness === 0)

/** White light from everywhere: in it v0.3 shows every matt surface in its own colour. */
const EVEN: readonly CompiledLight[] = [{ type: 'ambient', color: '#ffffff', intensity: Math.PI }]
const isLamp = ({ type }: CompiledLight): boolean => type === 'point'

/** Whether, in even light, a surface gets its light as an image: where it is not the same all over, and no other image is. */
function carriesLight(world: CompiledWorld, surface: Surface): boolean {
  const { shading, texture } = materialOf(world, surface), { shape } = surface
  return shading !== 'unlit' && texture === null && (isRound(shape) || (shape.kind === 'plane' && world.lights.some(isLamp)))
}

/** How much stronger all lights may be written for an unlit colour: what they leave on every surface grows too. */
const STRONGEST = 2
/**
 * What v0.3's materials, all of them standard ones, mirror of the light that is not even, whatever their colour; and
 * what a metal of theirs mirrors of the sky for each share of its colour. For a rough surface, from three.js r169
 * (computeMultiscattering in lights_physical_pars_fragment.glsl.js).
 */
const SHEEN = 0.0165, METAL = 0.4524

interface Look {
  color: number
  roughness: number
  metalness: number
  /** What the image on it has to have added, as light: what the surface gives off, less what v0.3 mirrors. */
  added: Rgb
  /** The same where the image is black. */
  toBlack: Rgb
  /** The image of its light, if it carries one. */
  shades: Uint8Array | null
}

interface Lighting {
  lights: V0ExportedLight[]
  /** How v0.3 has to draw a shape so that it looks as it should under these lights, with an image on it or without. */
  look(primitive: CompiledPrimitive, hasImage: boolean): Look
  /** Whether the light is the same everywhere. */
  isEven: boolean
  /** How far all that is seen is from what it should show, on average, in steps of 255. */
  off: number
}

/** So little that nobody sees it, in steps of 255. */
const HARDLY = 2

/**
 * The lights that v0.3 gets, and the looks that come out right under them. In v0.3 everything gets the same
 * light. Where some things are lit in the experiment and others are not, the experiment's light makes the unlit ones
 * lighter and darker. If that is seen, there is another way: all light is even, and what is lit has the light written
 * into its colours. Then only a pattern on something round or near a lamp has one brightness all over. The way that comes
 * closer is taken.
 */
function lightingOf(world: CompiledWorld, sky: Sky | null, skyLights: boolean): Lighting {
  const evenly = () => lightingBy(EVEN, world, sky, skyLights)
  if (world.primitives.every(primitive => materialOf(world, primitive).shading === 'unlit')) return evenly()
  const asItIs = lightingBy(world.lights, world, sky, skyLights)
  if (asItIs.off < HARDLY) return asItIs
  const other = evenly()
  return other.off < asItIs.off ? other : asItIs
}

/** Light is counted as what a white matt face shows of it: three.js r169 divides its strength by pi (BRDF_Lambert). */
function lightingBy(
  kept: readonly CompiledLight[], world: CompiledWorld, sky: Sky | null, skyLights: boolean,
): Lighting {
  const { primitives } = world, isEven = kept === EVEN
  /** Whether the light of the sky, which v0.3 has it give everything, stays there. */
  const stays = skyLights && !isEven
  const fromSky = (normal: Vec3): Rgb => sky ? sky.light(normal) : NONE

  // An unlit colour among lit ones shows no more than the light on it. So all lights are written stronger and
  // the lit colours darker, up to a point, and even light adds the rest. Near lamps that would drown the
  // difference between light and dark: there an unlit thing is not as bright as it should be
  const asked = (kept.some(isLamp) ? [] : primitives).flatMap((primitive) => {
    const { shading, color } = materialOf(world, primitive), pieces = mainOf(world, primitive)
    return shading !== 'unlit' ? [] : {
      light: overall(pieces, piece => lightAt(kept, piece)),
      needed: overall(pieces, ({ normal }) => stays ? sum(rgb(color), scaled(fromSky(normal), -1)) : rgb(color))
    }
  })
  const strength = Math.min(STRONGEST, Math.max(1, ...asked.flatMap(({ light, needed }) =>
    needed.map((v, c) => v > 0 ? v / light[c]! : 0))))
  const more = each(c => Math.max(0, ...asked.map(({ light, needed }) => needed[c]! - strength * light[c]!)))
  /** What the lights are to give. */
  const byLights = (piece: Omit<Piece, 'area'>): Rgb => sum(scaled(lightAt(kept, piece), strength), more)

  // What the sky gives is taken back by lights from the six sides
  const taken = (side: Vec3): Rgb => stays ? NONE : fromSky(side)
  const square = squareOf(primitives)
  const sides = SIDES.map(side => vector(side).applyQuaternion(square ?? about(UP, 0)).toArray())
  const toSide = (side: Vec3): Rgb => byLights({ at: [0, 0, 0], normal: side })
  // In most mazes every face looks to one of them. There these lights do it all: the even light is that of the brightest
  // side, and the others take from it, so that no light is left that a black wall could mirror. Lamps are something else,
  // and shiny surfaces need the lights where they are
  const isSimple = square && !stays && !kept.some(isLamp) &&
    (isEven || primitives.every(primitive => isRough(materialOf(world, primitive))))
  // Where faces look anywhere, what the sky gives an upright one on average is taken from the even light, so that
  // only the difference between the sides is left to the six, and what looks between two of them comes out right too
  const general = lightAt(kept.filter(light => light.type === 'ambient'), { at: [0, 0, 0], normal: [0, 1, 0] })
  const around = scaled(sum(...sides.filter((_, i) => i >> 1 !== 1).map(taken)), 1 / 4)
  const even = isSimple ? most(sides.map(toSide)) : sum(scaled(general, strength), more, scaled(around, -1))
  const bySide = (side: Vec3): Rgb => sum(isSimple ? sum(toSide(side), scaled(even, -1)) : around, scaled(taken(side), -1))

  /** A light of three.js has one strength for its colour: what it gives and what it takes are two lights. */
  const written = (light: Omit<V0ExportedLight, 'color' | 'intensity'>, share: Rgb): V0ExportedLight[] =>
    [1, -1].flatMap((sign) => {
      const strongest = Math.max(...share.map(v => sign * v))
      if (strongest < 1e-3) return []
      const color = numberOf(each(c => Math.max(0, sign * share[c]! / strongest)))
      return [{ ...light, color, intensity: sign * strongest * Math.PI }]
    })
  const place = ([x, y, z]: Readonly<Vec3>) => ({ x, y, z })
  const lights = [
    ...written({ type: 'ambient' }, even),
    ...(isSimple ? [] : kept).flatMap((light) => {
      const share = rgb(light.color, strength * light.intensity / Math.PI)
      switch (light.type) {
        case 'ambient': return []
        case 'directional': {
          // v0.3 aims them all at the origin
          const position = vector(light.position).sub(vector(light.target)).toArray()
          return written({ type: 'directional', position: place(position) }, share)
        }
        case 'point': {
          const { position, distance, decay } = light
          return written({ type: 'point', position: place(position), distance, decay }, share)
        }
      }
    }),
    ...sides.flatMap(side => written({ type: 'directional', position: place(side) }, bySide(side)))
  ]

  /** What the sky gives a surface in the experiment: something to standard materials, if it lights at all. */
  const skyOn = ({ shading }: Material, { normal }: Piece): Rgb => skyLights && shading === 'standard' ? fromSky(normal) : NONE
  /** All the light that a white matt surface shows here. */
  const given = (piece: Piece): Rgb => sum(byLights(piece), stays ? fromSky(piece.normal) : NONE)
  /** What a shape without an image shows in the experiment, but for what it gives off itself. */
  const wantedOn = (material: Material) => (piece: Piece): Rgb => {
    const bare = rgb(material.color)
    if (material.shading === 'unlit') return bare
    const light = sum(lightAt(world.lights, piece), skyOn(material, piece))
    return each(c => bare[c]! * light[c]!)
  }
  /** What it mirrors here and not in the experiment. A shiny one mirrors there too, and is written as it is. */
  const uneven = world.lights.filter(light => light.type !== 'ambient')
  const sheenOn = (material: Material) => (piece: Piece): Rgb => {
    if (!isRough(material)) return NONE
    const mirroredThere = material.shading === 'standard' ? sum(lightAt(uneven, piece), skyOn(material, piece)) : NONE
    return scaled(sum(given(piece), scaled(even, -1), scaled(mirroredThere, -1)), SHEEN)
  }

  const look = (primitive: CompiledPrimitive, hasImage: boolean): Look => {
    const material = materialOf(world, primitive), isMatt = isRough(material), pieces = mainOf(world, primitive)
    const bare = rgb(material.color), glow = material.shading === 'unlit' ? NONE : rgb(material.emissive)
    const wantedAt = wantedOn(material), sheenAt = sheenOn(material)
    const plain = { roughness: 1, metalness: 0, added: NONE, toBlack: NONE, shades: null }

    const { shape } = primitive
    if (isEven && !hasImage && shape.kind !== 'box' && carriesLight(world, { ...primitive, shape })) {
      const shown = piecesOf({ ...primitive, shape }, ...SHADES).map((piece) => {
        const color = sum(wantedAt(piece), glow, scaled(sheenAt(piece), -1))
        return each(c => within(color[c]!))
      })
      const brightest = most(shown), shares = shown.map(color => each(c => color[c]! / (brightest[c]! || 1)))
      return { ...plain, color: numberOf(brightest), shades: bitmap(SHADES[0], shares) }
    }

    const light = overall(pieces, given), wanted = overall(pieces, wantedAt), sheen = overall(pieces, sheenAt)
    const all = sum(wanted, glow)
    if (sky && !hasImage && all.some((v, c) => v < sheen[c]!) && Math.max(...wanted, ...glow) < 3 * Math.max(...sheen)) {
      // Darker than what a matt surface mirrors. A metal mirrors no more than its colour
      const mirrored = overall(pieces, ({ normal }) => fromSky(normal))
      return { ...plain, color: numberOf(each(c => all[c]! / (METAL * mirrored[c]!))), metalness: 1 }
    }
    const extra = sum(glow, scaled(sheen, -1))
    const needed = each(c => light[c]! > 0 ? Math.max(0, wanted[c]! + (hasImage ? 0 : extra[c]!)) / light[c]! : bare[c]!)
    // Where the light is not enough, the hue at least is right
    const color = numberOf(scaled(needed, 1 / Math.max(1, ...needed)))
    // v0.3 takes roughness 0 for 1
    const surface = isMatt ? plain : { ...plain, roughness: material.roughness || 0.01, metalness: material.metalness }
    if (!hasImage) return { ...surface, color }

    const asShare = (light: Rgb): Rgb => each(c => wanted[c]! > 0 ? light[c]! / wanted[c]! : 0), added = asShare(extra)
    // What is added for a dark side would show on a lighter one, where the image is black
    const least = asShare(sum(glow, scaled(most(seenOf(world, primitive).flat().map(sheenAt)), -1)))
    return { ...surface, color, added, toBlack: each(c => Math.min(added[c]!, Math.max(0, least[c]!))) }
  }

  let off = 0, area = 0
  for (const primitive of primitives) {
    const material = materialOf(world, primitive), wantedAt = wantedOn(material), color = rgb(look(primitive, true).color)
    for (const pieces of seenOf(world, primitive)) {
      area += areaOf(pieces)
      // In even light all is right but what is lit and has an image: that has one brightness on a side
      if (isEven && material.texture === null) continue
      const inAll = overall(pieces, wantedAt)
      for (const piece of pieces) {
        const light = given(piece), shown = isEven ? inAll : each(c => color[c]! * light[c]!)
        off += piece.area * apart(shown, wantedAt(piece))
      }
    }
  }
  return { lights, look, isEven, off: off / (area || 1) }
}

/** The turn that all shapes have in common but for quarter turns, as in most mazes; null if there is none. */
function squareOf(primitives: readonly CompiledPrimitive[]): THREE.Quaternion | null {
  if (!primitives.length) return null
  const turn = quaternion(primitives[0]!.rotation), back = turn.clone().invert()
  const isSquare = primitives.every(({ shape, rotation }) => (shape.kind === 'box' || shape.kind === 'plane') && SIDES.every(side =>
    vector(side).applyQuaternion(quaternion(rotation)).applyQuaternion(back).toArray().every(v => Math.abs(v - Math.round(v)) < 1e-6)))
  return isSquare ? turn : null
}

/** What lights of the experiment give a piece of a surface, as three.js counts it. */
function lightAt(lights: readonly CompiledLight[], { at, normal }: Omit<Piece, 'area'>): Rgb {
  const total: Rgb = [0, 0, 0]
  for (const light of lights) {
    let share = light.intensity / Math.PI
    if (light.type !== 'ambient') {
      const to = vector(light.position).sub(vector(light.type === 'directional' ? light.target : at))
      const distance = to.length() || 1
      share *= Math.max(0, to.dot(vector(normal))) / distance
      if (light.type === 'point') {
        // getDistanceAttenuation in lights_pars_begin.glsl.js
        share /= Math.max(distance ** light.decay, 0.01)
        if (light.distance > 0) share *= Math.max(0, 1 - (distance / light.distance) ** 4) ** 2
      }
    }
    rgb(light.color, share).forEach((v, c) => { total[c]! += v })
  }
  return total
}

// ---- images ----

interface Sky {
  /** The EXR image, in base64. */
  image: string
  /** What v0.3 has it give a face. */
  light(normal: Vec3): Rgb
}

/** What v0.3 has to find in an image, for each of the 256 values of red, green and blue. */
export type ShadeTables = [number[], number[], number[]]

/** From this light on an image is no longer black. */
const DARK = 0.02
/** The values of an image as light, 0 to 255, since v0.3 takes them for that, with something added. */
const shadeTable = (added: number, toBlack: number): number[] => Array.from({ length: 256 }, (_, v) => {
  const [light] = rgb(v * 0x010101)
  return Math.round(255 * within(light + toBlack + (added - toBlack) * Math.min(1, light / DARK)))
})

type Images = ReturnType<typeof createImages>

/** The images of one file as the mazes get them, each made once. */
function createImages({ basePath, read, decode = decodedImage }: MazeTextOptions) {
  const kept = new Map<string, Promise<unknown>>()
  const once = <T>(key: string, make: () => Promise<T>): Promise<T> => {
    if (!kept.has(key)) kept.set(key, make())
    return kept.get(key) as Promise<T>
  }
  const bytesOf = (path: string) => once(`file ${path}`, async () => {
    if (read) return read(path)
    const response = await fetch(resolveAssetPath(path, basePath ?? '') as string)
    // The development server answers an unknown path with the app's page instead of an error
    if (!response.ok || response.headers.get('content-type')?.startsWith('text/html')) throw new Error(`${path} is not there`)
    return response.arrayBuffer()
  })
  return {
    /** Whether there is a place where they could be found. */
    isBeside: !!(basePath || read),
    /** The image of a texture, its colours decoded and something added to them, in base64. */
    decoded(path: string, added: Rgb, toBlack: Rgb) {
      // In steps of half a value, so that things in nearly the same light share an image
      const [steps, dark] = [added, toBlack].map(light => light.map(v => Math.round(v * 510) / 510)) as [Rgb, Rgb]
      return once(`image ${steps.join(' ')} ${dark.join(' ')} ${path}`, async () =>
        base64(await decode(await bytesOf(path), steps.map((v, c) => shadeTable(v, dark[c]!)) as ShadeTables)))
    },
    /** A sky, turned about the vertical axis by `yaw`, rad. */
    sky: (path: string, yaw: number) => once(`sky ${yaw} ${path}`, async () => skyOf(await bytesOf(path), yaw)),
    /** A sky of one colour. */
    evenSky: (color: string) => once(`even ${color}`, async (): Promise<Sky> => {
      // The smallest image that three.js makes light of (PMREMGenerator.js)
      const [width, height] = [64, 32], light = rgb(color)
      const pixels = new Float32Array(width * height * 4).map((_, i) => light[i % 4] ?? 1)
      const image = await exrOf(new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType))
      return { image: base64(image), light: () => light }
    })
  }
}

const exrOf = (texture: THREE.DataTexture): Promise<Uint8Array> => new EXRExporter().parse(texture, { type: THREE.HalfFloatType })

/** Wider skies are made smaller: the program keeps every loaded scene in one file, and reads it in every window. */
const WIDEST = 2048

async function skyOf(bytes: ArrayBuffer, yaw: number): Promise<Sky> {
  const texture = exrTexture(new EXRLoader(), bytes)
  const { width, height } = texture.image
  const pixels = texture.image.data as unknown as Uint16Array
  if (pixels.length !== 4 * width * height) throw new Error('not an image of red, green and blue')
  // three.js finds the picture's column of a direction from its angle, right-hand turns first (equirectUv)
  const columns = ((Math.round(yaw / (2 * Math.PI) * width) % width) + width) % width, times = Math.ceil(width / WIDEST)
  if (!columns && times === 1) return { image: base64(new Uint8Array(bytes)), light: lightOfSky(pixels, width, height) }
  const [w, h] = [Math.floor(width / times), Math.floor(height / times)]
  const drawn = new Uint16Array(4 * w * h).map((_, i) => {
    const x = (i >> 2) % w, y = Math.floor(i / (4 * w))
    const at = (dx: number, dy: number) => pixels[4 * ((times * y + dy) * width + (times * x + dx + columns) % width) + i % 4]!
    if (times === 1) return at(0, 0)
    let sum = 0
    for (let dy = 0; dy < times; dy++) for (let dx = 0; dx < times; dx++) sum += THREE.DataUtils.fromHalfFloat(at(dx, dy))
    return THREE.DataUtils.toHalfFloat(sum / times ** 2)
  })
  const image = await exrOf(new THREE.DataTexture(drawn, w, h, THREE.RGBAFormat, THREE.HalfFloatType))
  return { image: base64(image), light: lightOfSky(drawn, w, h) }
}

/**
 * How far three.js blurs a sky for the light it gives a matt face, rad, as a bell curve. Its own blur (PMREMGenerator.js)
 * is not the same in every direction; this one comes closest to it. For the 28 skies of public/skies and Hallway02's, in 22
 * directions, the light is within 0.06 of what three.js r169 draws with a GPU, and mostly within 0.02 (2026-12-25): a grey
 * wall is right to 1 step of 255, under Hallway02's sky to 3.
 */
const BLUR = 0.56

/**
 * The light of an equirectangular sky (half floats, RGBA, the lowest row first) on a face, as v0.3's materials get
 * it: the mean around the face's direction.
 */
function lightOfSky(pixels: Uint16Array, width: number, height: number): Sky['light'] {
  const [across, up] = [64, 32]
  const patches = Array.from({ length: across * up }, (_, i) => {
    const longitude = ((i % across + 0.5) / across - 0.5) * 2 * Math.PI
    const latitude = ((Math.floor(i / across) + 0.5) / up - 0.5) * Math.PI, level = Math.cos(latitude)
    const [x, y, z] = [level * Math.cos(longitude), Math.sin(latitude), level * Math.sin(longitude)]
    return { x, y, z, size: level, color: [0, 0, 0] as Rgb }
  })
  const share = across * up / (width * height)
  for (let y = 0, i = 0; y < height; y++) {
    const row = across * Math.floor(y * up / height)
    for (let x = 0; x < width; x++, i += 4) {
      const { color } = patches[row + Math.floor(x * across / width)]!
      for (let c = 0; c < 3; c++) color[c]! += share * THREE.DataUtils.fromHalfFloat(pixels[i + c]!)
    }
  }
  const known = new Map<string, Rgb>()
  return (normal) => {
    const key = normal.map(v => v.toFixed(3)).join(' ')
    let light = known.get(key)
    if (!light) {
      const total: Rgb = [0, 0, 0]
      let all = 0
      for (const { x, y, z, size, color } of patches) {
        const angle = Math.acos(Math.max(-1, Math.min(1, x * normal[0] + y * normal[1] + z * normal[2])))
        const weight = angle > 3 * BLUR ? 0 : size * Math.exp(-((angle / BLUR) ** 2) / 2)
        all += weight
        for (let c = 0; c < 3; c++) total[c]! += weight * color[c]!
      }
      known.set(key, light = each(c => total[c]! / all))
    }
    return light
  }
}

/** Images up to this many pixels are written without loss. */
const LOSSLESS = 2 ** 21

async function decodedImage(file: ArrayBuffer, shades: ShadeTables): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([file]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const { width, height } = bitmap
  const canvas = new OffscreenCanvas(width, height)
  const pen = canvas.getContext('2d', { willReadFrequently: true })!
  pen.drawImage(bitmap, 0, 0)
  bitmap.close()
  const image = pen.getImageData(0, 0, width, height), { data } = image
  // Neither program looks at how transparent a pixel is
  for (let i = 0; i < data.length; i++) data[i] = shades[i % 4]?.[data[i]!] ?? 255
  pen.putImageData(image, 0, 0)
  // Not a JPEG: resolveAssetPath() takes its base64, '/9j/...', for a path of the app
  const made = await canvas.convertToBlob({ type: 'image/webp', quality: width * height > LOSSLESS ? 0.95 : 1 })
  return new Uint8Array(await made.arrayBuffer())
}

/** How many pixels an image of light has across and up. */
const SHADES = [64, 32] as const

/**
 * An image of colours, row by row from the lowest up, as a BMP file, which any browser reads and which needs no canvas. A
 * row has to have a multiple of four pixels.
 */
function bitmap(width: number, colors: readonly Rgb[]): Uint8Array {
  const file = new DataView(new ArrayBuffer(54 + 3 * colors.length))
  file.setUint16(0, 0x424d) // "BM"
  const head = { 2: file.byteLength, 10: 54, 14: 40, 18: width, 22: colors.length / width, 26: 24 << 16 | 1 }
  for (const [at, value] of Object.entries(head)) file.setUint32(Number(at), value, true)
  colors.forEach((color, i) => color.forEach((v, c) => file.setUint8(54 + 3 * i + 2 - c, Math.round(255 * v)))) // blue first
  return new Uint8Array(file.buffer)
}

function base64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

// ---- what is different ----

interface Lost {
  /** What a person has to know who runs it there: it stands with the maze in the list. */
  first: string[]
  /** What else looks or works otherwise. */
  then: string[]
}

const shownNumber = (value: number): string => String(+value.toPrecision(5))

/** 'a, b and c', and of many the first three. */
const listed = (names: readonly string[]): string =>
  enumerated(names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names)

/** What a scene of v0.3 cannot show, or shows otherwise. */
function whatIsLost({ world, task, renderer }: CompiledExperiment, isEven: boolean): Lost {
  const first: string[] = [], then: string[] = []
  const { primitives, materials, environment, lights, spawns } = world
  const say = (list: string[], names: readonly string[], one: string, many: string) => {
    if (names.length) list.push(`${listed(names)} ${names.length === 1 ? one : many}.`)
  }
  const wearing = (is: (material: CompiledMaterial) => boolean): string[] =>
    primitives.filter(({ material }) => material !== null && is(materials[material]!)).map(({ id }) => id)

  const { position: [x, y, z], yaw } = spawns.start!, heading = Math.round(yaw * 1800 / Math.PI) / 10
  if (x || y || z || heading % 360) {
    // What an experiment writes into its class (docs/adding-scenes-and-experiments.md)
    const lines = [
      ...x || z ? [`START = (${shownNumber(x)}, ${shownNumber(z)})`] : [],
      ...heading % 360 ? [`START_HEADING = ${shownNumber(yaw)}`] : [],
    ]
    first.push(`The start is at x ${shownNumber(x)}, ${y ? `y ${shownNumber(y)}, ` : ''}z ${shownNumber(z)}, ` +
      `heading ${heading}: ${lines.length ? `write ${lines.join(' and ')} into the Python experiment.`
        : 'the Python experiment has to put the animal there.'}`)
  }
  if (environment.fog) first.push('The fog is not drawn here.')

  if (world.fall === 'none') then.push('The animal can fall off open edges.')
  if (renderer.shadows && lights.some(light => light.type === 'directional' && light.castShadow)) then.push('Shadows are left out.')
  say(then, wearing(({ opacity }) => opacity < 1), 'is drawn opaque', 'are drawn opaque')
  if (environment.skybox && !environment.skybox.lighting) {
    say(then, wearing(({ shading, roughness, metalness }) => shading === 'standard' && (roughness < 1 || metalness > 0)),
      'mirrors the sky', 'mirror the sky')
  }
  const hasLamps = lights.some(isLamp), lit = primitives.filter(primitive => materialOf(world, primitive).shading !== 'unlit')
  if (isEven) {
    const patterned = lit.filter(primitive => materialOf(world, primitive).texture !== null && (hasLamps || isRound(primitive.shape)))
    say(then, patterned.map(({ id }) => id), 'is lit evenly', 'are lit evenly')
  } else if (hasLamps && lit.length) {
    const unlit = primitives.filter(primitive => !lit.includes(primitive))
    say(then, unlit.map(({ id }) => id), 'is only as bright as the light on it', 'are only as bright as the light on them')
  }
  if (renderer.anisotropy > 1 && Object.keys(world.textures).length) then.push('Patterns blur sooner in the distance.')
  if (task) then.push('The task is left out: in v0.3 a Python experiment runs one.')
  return { first, then }
}
