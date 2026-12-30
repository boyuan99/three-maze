// A v0 maze (public/mazes/*.json) as an experiment file of format 1.0 (plan item TS-10; ADR-0005 F3
// and F6: v0's vectors, radians and integer colours reach the format only through here).
//
// What is written is what v0.3's experiment scene drew and collided (./README.md), which is not
// always what the v0 file says: colour 0 was drawn white, a point light reached 50 whatever its
// `distance`, a size of 0 became 1. Each such case, each assumption and each key that is left out,
// whether v0.3 knew it or not, gives a note, so nothing is lost silently. So does what changes on
// purpose: a collider stands where its object is drawn (v0.3 dropped the rotation; ADR-0001 R5) and
// does not move, the agent starts beside the origin if something is in its way there (./standing.ts),
// shadows are off, the colours of images are decoded as sRGB (owner decision D7 a), and an image has the
// same scale on every face of an object.
//
// A value v0.3 could not have worked with (a word where a length belongs, an object without a
// geometry) is an error: the maze is then not converted, instead of converted with a guess.
import { Color } from 'three'
import { eulerRotation, radians } from '../../compiler/rotation.ts'
import { fromCm } from '../../compiler/units.ts'
import { pointer } from '../../experiment/diagnostics.ts'
import type { Severity } from '../../experiment/diagnostics.ts'
import { EXPERIMENT_FORMAT, LENGTH_UNITS, LONGEST_NAME } from '../../experiment/types.ts'
import type {
  AssetPath, Environment, ExperimentFile, Id, LengthUnit, Light, Material, ShapeNode, Texture, Vec2, Vec3
} from '../../experiment/types.ts'
import { V0_GRAVITY, V0_PLAYER } from './physics.ts'
import {
  V0_CAMERA, V0_CAMERA_HEIGHT_IN_RIG, V0_DEFAULT_LIGHTS, V0_POINT_LIGHT, V0_RIG_HEIGHT
} from './scene.ts'
import { BODY_HEIGHT, FARTHEST, findStart } from './standing.ts'

/** One thing to know about a conversion from v0 (this file) or to it (./exportV0.ts). */
export interface MigrationNote {
  /**
   * 'error': the maze could not be converted. 'warning': the result looks or behaves differently
   * from what v0.3 showed or from what the v0 file says, or something that counts is left out.
   * 'info': an assumption, or a key that changed nothing in v0.3's experiment scene.
   */
  severity: Severity
  /** JSON Pointer (RFC 6901) into the v0 file (the one read, or the one written); '' for the whole file. */
  pointer: string
  message: string
  /** The other places in the v0 file that the same note is about. */
  related?: string[]
}

export interface MigrateOptions {
  /** The unit of the maze's lengths, which a v0 file does not state. */
  units: LengthUnit
}

export interface Migration {
  /** Null with an error note. */
  file: ExperimentFile | null
  /** Errors first, then warnings and infos, each in the order in which they were found. */
  notes: MigrationNote[]
}

/** Converts a v0 maze, given as parsed JSON. An unknown unit throws; what is wrong with the maze is a note. */
export function migrateV0(config: unknown, options: MigrateOptions): Migration {
  const { units } = options
  if (!LENGTH_UNITS.includes(units)) {
    throw new TypeError(`migrateV0: units must be ${LENGTH_UNITS.join(', ')} (got ${String(units)})`)
  }
  const notes = createNotes()
  const file = isMaze(config, notes) ? convert(config, units, notes) : null
  return { file: notes.failed() ? null : file, notes: notes.sorted() }
}

// ---- notes ----

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 }

/** Collects notes. The same sentence about several places is one note with `related` places. */
export function createNotes() {
  const list: MigrationNote[] = []
  const add = (severity: Severity) => (at: string, message: string): void => {
    const same = list.find(note => note.severity === severity && note.message === message)
    if (!same) list.push({ severity, pointer: at, message })
    else if (same.pointer !== at && !same.related?.includes(at)) (same.related ??= []).push(at)
  }
  return {
    info: add('info'),
    warning: add('warning'),
    error: add('error'),
    failed: () => list.some(note => note.severity === 'error'),
    sorted: () => [...list].sort((a, b) => RANK[a.severity] - RANK[b.severity])
  }
}

export type Notes = ReturnType<typeof createNotes>

/** A number as a note shows it, to 6 significant digits. */
export const shownNumber = (value: number): string => String(+value.toPrecision(6))

/** Two lengths as a note shows them, side by side: '350 \u00d7 0.714'. Three digits say how large they are. */
export const shownSize = (lengths: Readonly<Vec2>): string => lengths
  .map(length => String(length < 100 ? +length.toPrecision(3) : Math.round(length))).join(' \u00d7 ')

/** 'a', 'a and b', 'a, b and c'. */
export const listed = (items: readonly string[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

/** A value of the v0 file as a note shows it. */
function shown(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value)
  return text.length > 40 ? `${text.slice(0, 37)}...` : text
}

// ---- numbers and angles ----

/** A computed number without its last digits' rounding (12 significant digits): 100, not 99.99999999999999. */
export const tidy = (value: number): number => +value.toPrecision(12) + 0

/**
 * Radians as the degrees an author would write: rounded to 1e-9 degrees where that is the same angle
 * but for a few units in the last place (0.7853981633974483 is 45), else to the last digit.
 */
export function degreesOf(angle: number): number {
  const degrees = (angle * 180) / Math.PI
  const round = Math.round(degrees * 1e9) / 1e9
  const same = Math.abs(radians(round) - angle) <= 4 * Number.EPSILON * Math.max(1, Math.abs(angle))
  return (same ? round : degrees) + 0
}

/**
 * The whole degrees that an angle typed to a few digits stands for, or null if it is none: 1.5708 is
 * 90.0002 degrees, and such a tilt would make a floor a ramp, which no collider can be
 * (src/compiler/physics/partition.ts). It must be right to its last digit, rounded or cut off, and have
 * four decimals at least: then the difference is under 0.006 degrees, too little to see.
 */
function typedDegrees(angle: number): number | null {
  const decimals = String(angle).split('.')[1]?.length ?? 0
  const whole = Math.round((angle * 180) / Math.PI) + 0
  return decimals >= 4 && Math.abs(radians(whole) - angle) < 10 ** -decimals ? whole : null
}

// ---- shapes ----

/** The axes across and up a box face normal to x, y or z, as three.js's BoxGeometry lays an image on it. */
const FACE_AXES = [[2, 1], [0, 2], [0, 1]] as const
const FACE_NAMES = [['-X', '+X'], ['-Y', '+Y'], ['-Z', '+Z']] as const

/** Width and height of a box's faces normal to an axis (0 x, 1 y, 2 z). */
export const faceSize = (size: Readonly<Vec3>, axis: number): Vec2 =>
  [size[FACE_AXES[axis]![0]]!, size[FACE_AXES[axis]![1]]!]

/** The axis of a box's largest pair of faces; of equal pairs the first in the order x, z, y. */
export function mainAxis(size: Readonly<Vec3>): 0 | 1 | 2 {
  const area = (axis: number) => faceSize(size, axis)[0] * faceSize(size, axis)[1]
  return ([0, 2, 1] as const).reduce((best, axis) => area(axis) > area(best) * (1 + 1e-9) ? axis : best)
}

/** Where an unrotated box begins and ends; null for any other shape. */
export type Extent = { min: Vec3, max: Vec3 } | null

export const boxExtent = (position: Readonly<Vec3>, size: Readonly<Vec3>): Extent => ({
  min: position.map((p, i) => p - size[i]! / 2) as Vec3,
  max: position.map((p, i) => p + size[i]! / 2) as Vec3
})

/** Two faces closer than this touch, in the maze's unit. */
const TOUCH = 1e-6

/**
 * Whether the boxes standing against a face of box `index` cover it completely, so that nobody sees
 * it. Shapes other than unrotated boxes cover nothing and count as seen from all sides.
 */
function isCovered(boxes: readonly Extent[], index: number, axis: number, side: 0 | 1): boolean {
  const box = boxes[index]
  if (!box) return false
  const plane = side ? box.max[axis]! : box.min[axis]!
  const covers = boxes.filter((other, i): other is NonNullable<Extent> => {
    if (i === index || !other) return false
    const low = other.min[axis]!, high = other.max[axis]!
    return side ? low <= plane + TOUCH && high > plane + TOUCH : high >= plane - TOUCH && low < plane - TOUCH
  })
  // Their edges cut the face into cells, each of which must lie in one of them
  const [u, v] = [0, 1, 2].filter(a => a !== axis) as [number, number]
  const cells = (a: number): number[] => {
    const cuts = [box, ...covers].flatMap(({ min, max }) => [min[a]!, max[a]!])
      .filter(cut => cut >= box.min[a]! && cut <= box.max[a]!)
      .sort((p, q) => p - q)
    return cuts.slice(1).flatMap((cut, i) => cut - cuts[i]! > TOUCH ? [(cut + cuts[i]!) / 2] : [])
  }
  const inside = ({ min, max }: NonNullable<Extent>, a: number, at: number) => min[a]! <= at && at <= max[a]!
  return cells(u).every(p => cells(v).every(q =>
    covers.some(cover => inside(cover, u, p) && inside(cover, v, q))))
}

/**
 * The visible faces of a box, by name, on which `repeat` images across and up, as v0 lays them on every
 * face alike, do not have the lengths `period`, and the lengths they have there. `boxes[index]` is
 * the box itself.
 */
export function stretchedFaces(
  size: Readonly<Vec3>, repeat: Readonly<Vec2>, period: Readonly<Vec2>, boxes: readonly Extent[], index: number
): Array<{ faces: string[], tile: Vec2 }> {
  return [0, 1, 2].flatMap(axis => {
    const tile = faceSize(size, axis).map((extent, i) => extent / repeat[i]!) as Vec2
    if (tile.every((length, i) => Math.abs(length / period[i]! - 1) < 1e-6)) return []
    const faces = ([1, 0] as const).filter(side => !isCovered(boxes, index, axis, side))
      .map(side => FACE_NAMES[axis]![side])
    return faces.length ? [{ faces, tile }] : []
  })
}

type Turnable = { kind: 'box', size: Readonly<Vec3> } | { kind: 'cylinder' } | { kind: 'sphere' }

/**
 * Whether v0.3's collider, which ignored the rotation (README.md, quirk 1), filled another space than
 * the drawn shape. It did not for a ball, a cylinder turned about its own axis and a box turned onto
 * itself. `turn` is the rotation matrix, row by row.
 */
export function rotationMatters(shape: Turnable, turn: readonly number[]): boolean {
  if (shape.kind === 'sphere') return false
  if (shape.kind === 'cylinder') return Math.abs(turn[4]!) < 1 - 1e-12
  const { size } = shape
  return [0, 1, 2].some(row => {
    const axis = turn.slice(3 * row, 3 * row + 3).findIndex(entry => Math.abs(entry) > 1 - 1e-12)
    return axis < 0 || Math.abs(size[axis]! / size[row]! - 1) > 1e-9
  })
}

// ---- ids and names ----

const ID = new RegExp(`^[A-Za-z][A-Za-z0-9_]{0,${LONGEST_NAME - 1}}$`)

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** The words of a name: 'leftFrontBlue wall-2' is left, Front, Blue, wall, 2. */
const wordsOf = (name: string): string[] =>
  name.normalize('NFKD').replace(/\p{M}/gu, '').match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g) ?? []

/** Words as one id, 'blueWall'; '' where they give none (no Latin letters, a digit first). */
function camel(words: readonly string[]): string {
  const id = words.map((word, i) => i === 0 ? word.toLowerCase() : capital(word)).join('').slice(0, LONGEST_NAME)
  return ID.test(id) ? id : ''
}

/** Gives out ids that differ in more than letter case (ADR-0005 F4): wall, wall2, wall3, ... */
function createIds() {
  const taken = new Set<string>()
  const isFree = (id: string) => !taken.has(id.toLowerCase())
  return {
    isFree,
    take(base: string): Id {
      const start = base.slice(0, LONGEST_NAME - 5) // with room for a number
      const stem = /[0-9]$/.test(start) ? `${start}_` : start
      let id = base.slice(0, LONGEST_NAME)
      for (let n = 2; !isFree(id); n++) id = `${stem}${n}`
      taken.add(id.toLowerCase())
      return id
    }
  }
}

/** The words that all names have in common, in the order of the first; numbers do not count. */
function commonWords(names: readonly string[]): string[] {
  const [first = [], ...others] = names.map(wordsOf)
  const has = (words: string[], word: string) => words.some(w => w.toLowerCase() === word.toLowerCase())
  return first.filter(word => !/^[0-9]/.test(word) && others.every(words => has(words, word)))
}

const BASIC_COLORS = [
  'black', 'white', 'gray', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink', 'brown'
] as const

/**
 * What to call a colour: its CSS name, or the basic colour nearest to it. Gray lies in the middle of all of them, so it
 * would be the nearest to many a plain blue or red: it counts only for a colour that is nearly gray.
 */
function colorName(hex: string): string {
  const channels = (value: number) => [value >> 16, (value >> 8) & 255, value & 255]
  const value = parseInt(hex.slice(1), 16)
  const exact = Object.entries(Color.NAMES).find(([, named]) => named === value)
  if (exact) return exact[0]
  const distance = (name: (typeof BASIC_COLORS)[number]) =>
    Math.hypot(...channels(Color.NAMES[name]).map((c, i) => c - channels(value)[i]!))
  const isGrayish = Math.max(...channels(value)) - Math.min(...channels(value)) <= 64
  return BASIC_COLORS.filter(name => isGrayish || name !== 'gray')
    .reduce((best, name) => distance(name) < distance(best) ? name : best)
}

/** Ids for things that objects share: `base`, and `more` behind it where several have the same `base`. */
function sharedIds(names: ReadonlyArray<{ base: string, more: string }>): Id[] {
  const ids = createIds()
  const count = (base: string) => names.filter(name => name.base.toLowerCase() === base.toLowerCase()).length
  return names.map(({ base, more }) => ids.take(count(base) > 1 ? base + capital(more) : base))
}

// ---- reading v0 values ----

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reads values as v0.3 did, and notes what it could not read or took for something else. */
function createReader(notes: Notes) {
  /** A block of keys; null where v0.3 found nothing to read: no value, or one without keys. */
  function block(value: unknown, at: string): Json | null {
    if (isObject(value)) return value
    if (value !== undefined && value !== null) {
      notes.warning(at, `Left out: ${shown(value)} is not a block of keys, so v0.3 read nothing from it.`)
    }
    return null
  }

  /** Notes every key but the `used` ones: those in `dropped` with their sentence, the others as unknown. */
  function keys(record: Json, at: string, used: readonly string[], dropped: Readonly<Record<string, string>> = {}) {
    for (const key of Object.keys(record)) {
      if (used.includes(key)) continue
      if (Object.hasOwn(dropped, key)) notes.info(at + pointer(key), dropped[key]!)
      else notes.warning(at + pointer(key), `Unknown key '${key}', left out: v0.3 did not read it either.`)
    }
  }

  /** A number; undefined where there is none, which v0.3 replaced by its default. */
  function number(record: Json, key: string, at: string): number | undefined {
    const value = record[key]
    if (value === undefined || value === null) return undefined
    if (typeof value === 'number' && Number.isFinite(value)) return value
    notes.error(at + pointer(key), `Must be a number, not ${shown(value)}.`)
    return undefined
  }

  /** A number that must lie between two limits; one that does not is written as the limit. */
  function limited(record: Json, key: string, at: string, low: number, high = Infinity): number | undefined {
    const value = number(record, key, at)
    if (value === undefined || (value >= low && value <= high)) return value
    const limit = value < low ? low : high
    notes.warning(at + pointer(key),
      `${shownNumber(value)} is ${value < low ? 'under' : 'over'} the limit of ${limit}, which is written.`)
    return limit
  }

  /** {x, y, z} as [x, y, z]; what is missing is 0, as in v0.3. */
  function vector(value: unknown, at: string): Vec3 {
    const record = block(value, at)
    if (!record) return [0, 0, 0]
    keys(record, at, ['x', 'y', 'z'])
    return ['x', 'y', 'z'].map(key => (number(record, key, at) ?? 0) + 0) as Vec3
  }

  /** A colour as three.js r169 read it; white where there is none, or where it made nothing of it. */
  function color(value: unknown, at: string): string {
    if (value === undefined || value === null) return '#ffffff'
    if (typeof value === 'number' && Number.isFinite(value)) {
      const hex = `#${(Math.floor(value) & 0xffffff).toString(16).padStart(6, '0')}`
      if (!Number.isInteger(value) || value < 0 || value > 0xffffff) {
        notes.warning(at, `${value} is not a colour from 0 to 16777215. v0.3 drew ${hex}, which is written.`)
      }
      return hex
    }
    // three.js prints a warning for a name it does not know, so ask its table first
    if (typeof value === 'string' && (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ||
        /^(rgb|hsl)a?\(/.test(value) || Object.hasOwn(Color.NAMES, value.toLowerCase()))) {
      return `#${new Color(value).getHexString()}`
    }
    notes.warning(at, `${shown(value)} is not a colour that v0.3 could read. It drew white, which is written.`)
    return '#ffffff'
  }

  return { block, keys, number, limited, vector, color }
}

/** What every part of the conversion needs. */
interface Context {
  notes: Notes
  read: ReturnType<typeof createReader>
  units: LengthUnit
  /**
   * Where v0.3's scene store found the maze's files (its _basePath): their folder under the served root
   * ('mazes/Hallway04/'), or the base URL of a maze from another folder; '' if unknown.
   */
  base: string
  /** The path that is written for each image: the maze's own by themselves, others by the v0 path. */
  images: Map<string, AssetPath>
}

/** A v0 asset path relative to the maze's folder, or null for a file outside it. */
function pathInside(text: string, base: string): AssetPath | null {
  const given = text.replace(/\\/g, '/')
  if (/^[a-z][a-z0-9+.-]*:/i.test(given)) return null
  // As src/utils/resolveAssetPath.js: '/' and the older '@/' begin at the served root
  const fromRoot = /^@?\//.test(given) ? given.replace(/^@/, '') : null
  if (fromRoot !== null && !(base && fromRoot.startsWith(`/${base}`))) return null
  const parts: string[] = []
  for (const part of (fromRoot === null ? given : fromRoot.slice(base.length + 1)).split('/')) {
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }
  return parts.length && parts[0] !== '..' ? parts.join('/') : null
}

/** The images that a maze reads from its own folder. */
function ownImages({ skybox, objects }: Json & { objects: unknown[] }, base: string): AssetPath[] {
  const materials = objects.map(object => isObject(object) ? object.material : null)
  return [skybox, ...materials.map(material => isObject(material) ? material.map : null)]
    .flatMap(image => typeof image === 'string' && image ? pathInside(image, base) ?? [] : [])
}

/**
 * A v0 asset path as an experiment file writes it: relative to its own folder (ADR-0005 F9), which is
 * the maze's. A file elsewhere cannot be named, so the note says where to copy it: under its own name,
 * with a number if another image has that name.
 */
function assetPath(text: string, at: string, { base, images, notes }: Context): AssetPath {
  const inside = pathInside(text, base)
  if (inside !== null) return inside
  let path = images.get(text)
  if (path === undefined) {
    const file = text.split(/[?#]/)[0]!.split(/[\\/]/).filter(part => part && part !== '..').at(-1) ?? 'image'
    const [, stem = file, ending = ''] = /^(.+)(\.[^.]*)$/.exec(file) ?? []
    const taken = [...images.values()]
    path = `assets/${file}`
    for (let n = 2; taken.includes(path); n++) path = `assets/${stem}${n}${ending}`
    images.set(text, path)
  }
  notes.warning(at, `v0.3 read ${shown(text)} from outside the maze's folder, which an experiment file cannot. ` +
    `Copy it to ${path} next to the experiment file.`)
  return path
}

// ---- the maze ----

/** Whether v0.3 would have taken this for a maze: it asked for these fields and no more. */
function isMaze(config: unknown, notes: Notes): config is Json & { objects: unknown[] } {
  if (!isObject(config)) {
    const what = Array.isArray(config) ? 'a list' : shown(config)
    notes.error('', `Not a v0 maze: the file holds ${what} instead of an object.`)
  } else if (config.format === EXPERIMENT_FORMAT) {
    notes.error('/format', 'Not a v0 maze: this is an experiment file already.')
  } else if (!Array.isArray(config.objects)) {
    const stored = isObject(config.config) && Array.isArray(config.config.objects)
    notes.error(config.objects === undefined ? '' : '/objects', 'Not a v0 maze: it has no list of objects.' +
      (stored ? " (An entry of the app's stored scenes? The maze is its 'config' block.)" : ''))
  }
  return !notes.failed()
}

const ONLY_PHYSICS_TAB = "Left out: only v0.3's physics tab read it, not its experiment scene."
const OWN_FOLDER = "Left out: image paths are relative to the experiment file's folder."
const SHADOW_FLAG = 'Left out: an object no longer says whether it casts or receives shadows.'
const OWN_SHAPE = "Left out: a collider always has its object's own shape and size, as in v0.3's experiment scene."
const NO_FORCES = 'Left out: the animal is moved by measured displacements, not by forces, so it has no effect.'

/** Keys that v0.3 knew and the experiment file has no place for. */
const DROPPED = {
  maze: { basePath: OWN_FOLDER, _basePath: OWN_FOLDER },
  object: { castShadow: SHADOW_FLAG, receiveShadow: SHADOW_FLAG },
  physics: {
    shape: OWN_SHAPE, colliderScale: OWN_SHAPE, friction: NO_FORCES, restitution: NO_FORCES,
    mass: NO_FORCES, linearDamping: NO_FORCES, angularDamping: NO_FORCES
  }
} as const

function convert(config: Json & { objects: unknown[] }, units: LengthUnit, notes: Notes): ExperimentFile {
  const read = createReader(notes)
  const base = [config._basePath, config.basePath]
    .find((folder): folder is string => typeof folder === 'string' && folder !== '') ?? ''
  const images = new Map(ownImages(config, base).map(path => [path, path]))
  const context: Context = { notes, read, units, base, images }

  notes.info('', `Lengths are read as ${units}: a v0 file does not state its unit.`)
  notes.info('', `The animal falls off open edges, as in v0.3, but at -981 cm/s\u00b2 instead of ${V0_GRAVITY[1]}.`)
  notes.info('', 'A v0 maze has no task: a Python experiment ran it. Zones and a task are still to be added.')
  read.keys(config, '', [
    'name', 'description', 'camera', 'renderer', 'skybox', 'fog', 'lights', 'objects', 'player', 'controls'
  ], DROPPED.maze)

  const title = ['string', 'number'].includes(typeof config.name) ? String(config.name) : ''
  if (!title) {
    notes.warning(config.name === undefined ? '' : '/name',
      'The maze has no name, without which v0.3 did not load it.')
  }
  const description = typeof config.description === 'string' ? config.description : ''
  if (config.description && !description) {
    notes.warning('/description', `Left out: ${shown(config.description)} is not a text.`)
  }
  noteCamera(config.camera, context)
  if (config.renderer !== undefined) {
    notes.info('/renderer',
      "Left out: v0.3's experiment scene ignored it. An experiment has settings of its own for the picture.")
  }
  notePlayer(config.player, context)
  if (config.controls !== undefined) notes.info('/controls', ONLY_PHYSICS_TAB)

  const environment = readEnvironment(config, context)
  const lights = readLights(config.lights, context)
  const { objects, places, textures, materials } = readObjects(config.objects, context)
  const id = ID.test(title) ? title : camel(wordsOf(title)) || 'maze'
  const meta = { ...(title ? { title } : {}), ...(description ? { description } : {}) }
  const filled = (record: object) => Object.keys(record).length > 0
  return {
    format: EXPERIMENT_FORMAT,
    version: '1.0', // the lowest that has what a v0 maze needs, whatever later versions add (ADR-0005 F6)
    ...(filled(meta) ? { meta } : {}),
    units: { length: units },
    worlds: {
      [id]: {
        fall: 'gravity',
        ...(filled(environment) ? { environment } : {}),
        ...(lights.length ? { lights } : {}),
        ...(filled(textures) ? { textures } : {}),
        ...(filled(materials) ? { materials } : {}),
        objects,
        spawns: { start: { position: startAmong(objects, places, context), heading: 0 } }
      }
    },
    initialWorld: id
  }
}

/** The camera belongs to the rig (its height, ADR-0001 R3) and to the display (its projection, ADR-0005 F2). */
function noteCamera(value: unknown, { read, notes }: Context): void {
  const camera = read.block(value, '/camera')
  if (!camera) return
  const { defaultFov, near, far } = V0_CAMERA
  read.keys(camera, '/camera', ['position', 'fov', 'near', 'far'])
  if (camera.position !== undefined) {
    const at = read.vector(camera.position, '/camera/position').map(shownNumber).join(', ')
    const eye = shownNumber(V0_PLAYER.position[1] + V0_RIG_HEIGHT + V0_CAMERA_HEIGHT_IN_RIG)
    notes.info('/camera/position', `Left out: the camera position (${at}). v0.3's experiment scene ignored it ` +
      `and put the eye ${eye} above the floor; the eye height now comes from the rig file.`)
  }
  const fov = read.number(camera, 'fov', '/camera') || defaultFov
  if (fov !== defaultFov) {
    notes.warning('/camera/fov', `v0.3 drew this maze with a field of view of ${shownNumber(fov)} degrees. ` +
      `The projection belongs to the display now, not to the experiment, and is ${defaultFov} degrees.`)
  } else if (camera.fov !== undefined) {
    notes.info('/camera/fov', 'Left out: the projection belongs to the display now, not to the experiment. ' +
      `It is ${defaultFov} degrees, as in v0.3.`)
  }
  for (const key of ['near', 'far']) {
    if (camera[key] === undefined) continue
    notes.info(`/camera/${key}`,
      `Left out: v0.3's experiment scene ignored it. It drew from ${near} to ${far}, as is drawn now.`)
  }
}

function notePlayer(value: unknown, { read, notes }: Context): void {
  if (value === undefined) return
  notes.info('/player', ONLY_PHYSICS_TAB)
  if (!isObject(value) || !isObject(value.position)) return
  const [x, y, z] = read.vector(value.position, '/player/position')
  if (x === 0 && z === 0) return
  notes.warning('/player/position', `Only v0.3's physics tab started at (${[x, y, z].map(shownNumber).join(', ')}). ` +
    'Its experiment scene started at the origin.')
}

/** Where the agent starts: at the origin, as in v0.3, or beside it if it could not stand there. */
function startAmong(objects: readonly ShapeNode[], places: readonly string[], { notes, units }: Context): Vec3 {
  const { inTheWay, free } = findStart(objects, units)
  if (!inTheWay.length) {
    notes.info('', "The animal starts at the origin facing -Z, as in v0.3's experiment scene.")
    return [0, 0, 0]
  }
  const length = (cm: number) => shownNumber(fromCm(cm, units))
  const start = (free ?? [0, 0, 0]).map(cm => fromCm(cm, units)) as Vec3
  const outcome = free ? `It starts at the nearest free place, (${start.map(shownNumber).join(', ')}).`
    : `There is no free place within ${length(FARTHEST)} ${units}: move the object, or the start.`
  for (const i of inTheWay) {
    notes.warning(places[i]!, 'The object is where the animal stood in v0.3, at the origin. Its body is taller now ' +
      `(${length(BODY_HEIGHT)} ${units}), and nothing gives way to it, so that it could not move there. ${outcome}`)
  }
  return start
}

function readEnvironment(config: Json, context: Context): Environment {
  const { read, notes } = context
  const { skybox } = config
  const environment: Environment = {}
  if (typeof skybox === 'string' && skybox) {
    environment.skybox = { image: assetPath(skybox, '/skybox', context), lighting: true }
    notes.info('/skybox', 'The sky also lights the objects, as in v0.3.')
  } else if (skybox) {
    notes.warning('/skybox', `Left out: ${shown(skybox)} is not the path of an EXR image.`)
  }
  const fog = readFog(read.block(config.fog, '/fog'), context)
  return fog ? { ...environment, fog } : environment
}

/** Fog as v0.3's gallery drew it, the only place that did; the defaults are its (src/worlds/BaseWorld.js). */
function readFog(fog: Json | null, { read, notes }: Context): Environment['fog'] | null {
  if (!fog) return null
  if (!fog.enabled) {
    notes.info('/fog', 'Left out: the fog is switched off (enabled is not true).')
    return null
  }
  const seen = "v0.3's experiment scene did not draw this fog, only its gallery did. It is kept, so it is seen now: " +
    'set Fog to Off on the sheet of the world for what the animal saw.'
  const color = read.color(fog.color, '/fog/color')
  if (fog.type === 'exponential') {
    const instead = 'Left out: exponential fog has a density instead.'
    read.keys(fog, '/fog', ['enabled', 'type', 'color', 'density'], { near: instead, far: instead })
    notes.warning('/fog', seen)
    return { type: 'exp2', color, density: read.limited(fog, 'density', '/fog', 0) ?? 0.01 }
  }
  read.keys(fog, '/fog', ['enabled', 'type', 'color', 'near', 'far'], {
    density: 'Left out: only exponential fog has a density.'
  })
  if (fog.type !== undefined && fog.type !== 'linear') {
    notes.info('/fog/type', `Type ${shown(fog.type)} is linear fog, as v0.3's gallery drew it.`)
  }
  const near = read.limited(fog, 'near', '/fog', 0) ?? 10
  const far = read.number(fog, 'far', '/fog') ?? 100
  if (far <= near) {
    const [end, begin] = [far, near].map(shownNumber)
    notes.warning('/fog', `Left out: fog cannot end at ${end} when it begins at ${begin}.`)
    return null
  }
  notes.warning('/fog', seen)
  return { type: 'linear', color, near, far }
}

// ---- lights ----

/** cm per length unit: a point light's intensity counts distances in cm (src/experiment/types.ts). */
const CM: Record<LengthUnit, number> = { cm: 1, mm: 0.1, m: 100 }

function readLights(value: unknown, context: Context): Light[] {
  const { notes } = context
  if (!value) {
    const [ambient, directional] = V0_DEFAULT_LIGHTS.map(({ intensity }) => intensity)
    notes.info('', 'The maze has no lights: the two that v0.3 added are written out ' +
      `(ambient ${ambient}, directional ${directional}).`)
    return V0_DEFAULT_LIGHTS.flatMap(light => readLight({ ...light }, null, context))
  }
  if (!Array.isArray(value)) {
    notes.error('/lights', `Must be a list, not ${shown(value)}.`)
    return []
  }
  if (value.length) {
    notes.info('/lights', "Each light is written once, as v0.3's experiment scene drew it. " +
      'The gallery and the physics tab added every light twice, so they looked brighter.')
  }
  return value.flatMap((light: unknown, i) => {
    if (isObject(light)) return readLight(light, pointer('lights', i), context)
    notes.error(pointer('lights', i), `Must be a light, not ${shown(light)}.`)
    return []
  })
}

/** One light, or none where v0.3 drew none. `at` is null for a light that is not in the file. */
function readLight(light: Json, at: string | null, { read, notes, units }: Context): Light[] {
  const where = (key: string) => at === null ? '' : at + pointer(key)
  const { type } = light
  if (type !== 'ambient' && type !== 'directional' && type !== 'point') {
    const gallery = String(type).toLowerCase() === 'spot' ? ' (its gallery did)' : ''
    notes.warning(where('type'),
      `Left out: v0.3's experiment scene drew no light of type ${shown(type)}${gallery}.`)
    return []
  }
  read.keys(light, at ?? '', ['type', 'color', 'intensity', 'position', 'castShadow', 'distance', 'decay'])
  const color = read.color(light.color, where('color'))
  const intensity = read.limited(light, 'intensity', at ?? '', 0) ?? 1
  const look = { ...(color === '#ffffff' ? {} : { color }), intensity }
  if (type === 'ambient') return [{ type, ...look }]

  // Without a position v0.3 left three.js's: the origin, or for a directional light straight above it
  const position: Vec3 = light.position ? read.vector(light.position, where('position'))
    : [0, type === 'directional' ? 1 : 0, 0]
  if (!light.position) {
    const place = type === 'directional' ? 'it shines straight down' : 'it is at the origin'
    notes.info(at ?? '', `The light has no position: ${place}, as in v0.3.`)
  } else if (isObject(light.position)) {
    const missing = ['x', 'y', 'z'].filter(axis => ((light.position as Json)[axis] ?? null) === null)
    if (missing.length) {
      notes.warning(where('position'), `Without ${listed(missing)} v0.3 could not place the light. 0 is taken.`)
    }
  }
  if (type === 'directional') {
    if (!light.castShadow) return [{ type, ...look, position }]
    notes.warning(where('castShadow'),
      "v0.3 drew this light's shadows. They are off now: Shadows, on the sheet of the world, switches them on.")
    return [{ type, ...look, position, castShadow: true }]
  }
  if (light.castShadow) {
    notes.warning(where('castShadow'), "v0.3 drew this point light's shadows. Point lights cast none now.")
  }
  for (const key of ['distance', 'decay'] as const) {
    const asked = read.number(light, key, at ?? '')
    if (asked === undefined || asked === V0_POINT_LIGHT[key]) continue
    notes.warning(where(key), `The file says ${key} ${shownNumber(asked)}, but v0.3's experiment scene gave every ` +
      `point light ${V0_POINT_LIGHT[key]}, which is written.`)
  }
  const factor = CM[units] ** V0_POINT_LIGHT.decay
  if (factor === 1) return [{ type, ...look, position, ...V0_POINT_LIGHT }]
  notes.info(at ?? '', `The intensity is written times ${shownNumber(factor)}, because it now counts distances ` +
    'in cm: the light is as bright as in v0.3.')
  return [{ type, ...look, intensity: tidy(intensity * factor), position, ...V0_POINT_LIGHT }]
}

// ---- objects ----

/** What an object looks like, as v0.3 drew it: objects that look alike share one material. */
interface Look {
  color: string
  roughness: number
  metalness: number
  texture: { image: AssetPath, period: Vec2 | null } | null
}

interface Part {
  source: Json
  /** Pointer to the object in the v0 file. */
  at: string
  node: ShapeNode
  /** Where it stands, for judging which faces are seen. */
  extent: Extent
}

interface Objects {
  objects: ShapeNode[]
  /** The place of each object in the v0 file, a JSON Pointer. */
  places: string[]
  textures: Record<Id, Texture>
  materials: Record<Id, Material>
}

function readObjects(list: readonly unknown[], context: Context): Objects {
  const { notes } = context
  if (!list.length) notes.warning('/objects', 'The maze has no objects.')
  const names = nameObjects(list)
  const parts = list.flatMap((source, i): Part[] => {
    const at = pointer('objects', i)
    if (!isObject(source)) {
      notes.error(at, `Must be an object of the maze, not ${shown(source)}.`)
      return []
    }
    return readObject(source, at, names[i]!, context)
  })
  const extents = parts.map(part => part.extent)

  // Objects of one look, and looks with one image, in the order of the maze
  const looks = groupBy(parts, (part, i) => readLook(part, i, extents, context))
  const images = groupBy(looks.filter(({ key }) => key.texture), ({ key }) => key.texture!)
  const nameOf = ({ node }: Part) => node.label ?? node.id
  const textureIds = sharedIds(images.map(({ key, items }) => ({
    base: camel(wordsOf(key.image.split('/').at(-1)!.replace(/\.[^.]*$/, ''))) || 'image',
    more: camel(commonWords(items.flatMap(look => look.items.map(nameOf))))
  })))
  const textureOf = (look: (typeof looks)[number]): Id | undefined =>
    textureIds[images.findIndex(({ items }) => items.includes(look))]
  const materialIds = sharedIds(looks.map(look => {
    const users = look.items.map(nameOf)
    const words = camel(users.length === 1 ? wordsOf(users[0]!) : commonWords(users))
    const color = colorName(look.key.color)
    const texture = textureOf(look)
    return texture ? { base: texture, more: words } : words ? { base: words, more: color } : { base: color, more: '' }
  }))

  const materials: Record<Id, Material> = {}
  for (const [i, look] of looks.entries()) {
    const { color, roughness, metalness } = look.key
    const texture = textureOf(look)
    materials[materialIds[i]!] = {
      shading: 'standard',
      ...(texture && color === '#ffffff' ? {} : { color }),
      ...(texture ? { texture } : {}),
      ...(roughness === 1 ? {} : { roughness }),
      ...(metalness === 0 ? {} : { metalness })
    }
    for (const { node } of look.items) node.material = materialIds[i]!
  }
  const textures = Object.fromEntries(images.map(({ key: { image, period } }, i) =>
    [textureIds[i]!, { image, ...(period ? { period } : {}) }]))
  return { objects: parts.map(part => part.node), places: parts.map(part => part.at), textures, materials }
}

/** The items by equal keys (compared as JSON), in the order in which each key first comes. */
function groupBy<T, K>(items: readonly T[], keyOf: (item: T, index: number) => K): Array<{ key: K, items: T[] }> {
  const groups = new Map<string, { key: K, items: T[] }>()
  for (const [i, item] of items.entries()) {
    const key = keyOf(item, i)
    const text = JSON.stringify(key)
    const group = groups.get(text)
    if (group) group.items.push(item)
    else groups.set(text, { key, items: [item] })
  }
  return [...groups.values()]
}

/** An id for every object: its name where that is a valid id, else one made from it, with the name as label. */
function nameObjects(list: readonly unknown[]): Array<{ id: Id, label?: string }> {
  const ids = createIds()
  const names = list.map(object => isObject(object) && object.name ? String(object.name) : '')
  // Names that are ids come first, so that no id made from another name takes one of them
  const kept = names.map(name => ID.test(name) && ids.isFree(name) ? ids.take(name) : null)
  return names.map((name, i) => {
    const id = kept[i]
    if (id) return { id }
    const object = list[i]
    const type = isObject(object) && isObject(object.geometry) ? String(object.geometry.type) : ''
    const made = ids.take(ID.test(name) ? name : camel(wordsOf(name)) || camel(wordsOf(type)) || 'object')
    return name ? { id: made, label: name } : { id: made }
  })
}

/** One object without its material, or none where v0.3 drew none. */
function readObject(source: Json, at: string, { id, label }: { id: Id, label?: string }, context: Context): Part[] {
  const { read, notes } = context
  read.keys(source, at, ['name', 'geometry', 'material', 'position', 'rotation', 'physics'], DROPPED.object)
  const shape = readShape(source.geometry, at, context)
  if (!shape) return []
  if (label !== undefined) {
    const problem = ID.test(label) ? 'Another object has this name (letter case does not count)'
      : `This is no valid id (letters, digits and _, a letter first, at most ${LONGEST_NAME} characters)`
    notes.info(`${at}/name`, `${problem}: the id is made from it, and the name is kept as the label.`)
  } else if (!source.name) {
    notes.info(at, 'The object has no name: its id is made from its kind.')
  }
  const position = read.vector(source.position, `${at}/position`)
  const angles = readAngles(source.rotation, `${at}/rotation`, context)
  const [x, y, z] = angles
  const solid = collides(source.physics, `${at}/physics`, context)
  const node = {
    ...shape,
    id,
    ...(label === undefined ? {} : { label }),
    position,
    ...(x || z ? { rotation: angles } : y ? { yaw: y } : {}),
    ...(solid ? {} : { collider: 'none' })
  } as ShapeNode
  const turnable: Turnable = shape.type === 'box' ? { kind: 'box', size: shape.size } : { kind: shape.type }
  if (solid && rotationMatters(turnable, eulerRotation(angles))) {
    notes.warning(`${at}/rotation`, "v0.3's collider ignored this rotation. It now stands where the object is drawn.")
  }
  const straight = shape.type === 'box' && !(x || y || z)
  return [{ source, at, node, extent: straight ? boxExtent(position, shape.size) : null }]
}

type Shape =
  | { type: 'box', size: Vec3 }
  | { type: 'sphere', radius: number }
  | { type: 'cylinder', radius: number, height: number }

function readShape(value: unknown, objectAt: string, { read, notes }: Context): Shape | null {
  const at = `${objectAt}/geometry`
  if (value === undefined || value === null) {
    notes.error(objectAt, 'The object has no geometry: v0.3 could not load such a maze.')
    return null
  }
  const geometry = isObject(value) ? value : {}
  /** v0.3 took 1 for a size that is 0 or missing. */
  const size = (key: string): number => {
    const length = read.number(geometry, key, at)
    if (length === undefined) {
      if (geometry[key] === undefined) notes.info(at, `The ${key} is missing. v0.3 drew 1, which is written.`)
      return 1
    }
    if (length > 0) return length
    notes.warning(at + pointer(key), length === 0 ? 'v0.3 drew a size of 0 as 1, which is written.'
      : 'v0.3 drew a negative size inside out. It is written without its sign.')
    return Math.abs(length) || 1
  }
  switch (geometry.type) {
    case 'box':
      read.keys(geometry, at, ['type', 'width', 'height', 'depth'])
      return { type: 'box', size: [size('width'), size('height'), size('depth')] }
    case 'sphere':
      read.keys(geometry, at, ['type', 'radius'], {
        segments: 'Left out: how finely a ball is drawn is up to the renderer.'
      })
      return { type: 'sphere', radius: size('radius') }
    case 'cylinder': {
      read.keys(geometry, at, ['type', 'radiusTop', 'radiusBottom', 'height'])
      const radius = size('radiusTop'), bottom = size('radiusBottom')
      if (radius !== bottom) {
        notes.warning(`${at}/radiusBottom`, `v0.3 drew a cone, of radius ${shownNumber(radius)} at the top and ` +
          `${shownNumber(bottom)} at the bottom. A cylinder has one radius now: the top one is written, ` +
          'which v0.3 used for the collider.')
      }
      return { type: 'cylinder', radius, height: size('height') }
    }
    default:
      notes.warning(geometry.type === undefined ? at : `${at}/type`,
        `The object is left out: v0.3 drew nothing for geometry type ${shown(geometry.type)}.`)
      return null
  }
}

/** The turns about x, y and z in degrees. */
function readAngles(value: unknown, at: string, { read, notes }: Context): Vec3 {
  return read.vector(value, at).map((angle, i) => {
    const degrees = degreesOf(angle)
    const typed = typedDegrees(angle)
    if (typed === null || typed === degrees) return degrees
    notes.info(at + pointer('xyz'.charAt(i)),
      `${angle} rad is ${degrees.toFixed(5)} degrees. It is written as ${typed}, which it stands for.`)
    return typed
  }) as Vec3
}

/** Whether v0.3 gave the object a collider. */
function collides(value: unknown, at: string, { read, notes }: Context): boolean {
  const physics = read.block(value, at)
  if (!physics) return false
  read.keys(physics, at, ['enabled', 'type'], DROPPED.physics)
  if (!physics.enabled) return false
  const { type } = physics
  if (type === 'dynamic') {
    // Only fixed colliders in v1.0 (ADR-0001, amendment of 2026-10-09, item 5; plan decision D11 v)
    notes.warning(`${at}/type`, "v0.3's collider for this object fell and could be pushed, while the drawn object " +
      'stayed. It is fixed now, where the object is drawn.')
  } else if (type === undefined) {
    notes.info(at, "The physics has no type: the object is fixed, as in v0.3's experiment scene " +
      '(its gallery let it fall).')
  } else if (type !== 'static') {
    notes.info(`${at}/type`, `Type ${shown(type)} is fixed, as in v0.3's experiment scene.`)
  }
  return true
}

// ---- looks ----

/** What the format reads (src/experiment/types.ts, Texture). */
const IMAGE_FILE = /\.(png|jpe?g|webp)$/i

/** How `parts[index]` looks. v0.3 took white for colour 0, and 1 for roughness 0. */
function readLook({ source, at: objectAt, node }: Part, index: number, extents: readonly Extent[],
  context: Context): Look {
  const { read, notes } = context
  const at = `${objectAt}/material`
  const material = read.block(source.material, at) ?? {}
  read.keys(material, at, ['color', 'metalness', 'roughness', 'map', 'repeat'])
  const black = material.color === 0, smooth = material.roughness === 0
  if (black) {
    notes.warning(`${at}/color`,
      'v0.3 drew colour 0 (black) white, so #ffffff is written. Write #000000 if black was meant.')
  }
  if (smooth) notes.warning(`${at}/roughness`, 'v0.3 drew roughness 0 as 1, which is written.')
  const look = {
    color: black ? '#ffffff' : read.color(material.color, `${at}/color`),
    roughness: smooth ? 1 : read.limited(material, 'roughness', at, 0, 1) ?? 1,
    metalness: read.limited(material, 'metalness', at, 0, 1) ?? 0
  }
  const { map } = material
  if (typeof map !== 'string' || !map) {
    if (map) notes.warning(`${at}/map`, `Left out: ${shown(map)} is not the path of an image.`)
    else if (material.repeat !== undefined) notes.info(`${at}/repeat`, 'Left out: there is no image to repeat.')
    return { ...look, texture: null }
  }

  const image = assetPath(map, `${at}/map`, context)
  if (!IMAGE_FILE.test(image)) {
    notes.warning(`${at}/map`, `${shown(image)} has to be converted: only PNG, JPEG and WebP images are read now.`)
  }
  notes.warning(`${at}/map`, 'The colours of images are decoded as sRGB now. v0.3 did not decode them, so it drew ' +
    'every shade between black and white too light.')
  const repeat = readRepeat(material.repeat, `${at}/repeat`, context)
  const period = repeat && periodOf(node, repeat, `${at}/repeat`, index, extents, context)
  if (node.type === 'cylinder') {
    // three.js lays it along z there (CylinderGeometry), src/render/sceneContent.ts along x, as on a box
    notes.warning(`${at}/map`, 'On the flat ends of a cylinder the image is turned by a quarter turn now' +
      `${period ? ', and as large as around the cylinder' : ''}.`)
  }
  return { ...look, texture: { image, period } }
}

/** How often v0.3 laid the image across and up each face; null for once, stretched to fit. */
function readRepeat(value: unknown, at: string, { read, notes }: Context): Vec2 | null {
  const repeat = read.block(value, at)
  if (!repeat) return null
  read.keys(repeat, at, ['x', 'y'])
  const [x, y] = ['x', 'y'].map(key => {
    const times = read.number(repeat, key, at)
    if (times === undefined) {
      if (repeat[key] === undefined) {
        notes.warning(at, `The ${key} is missing, without which v0.3 could not draw the image. 1 is taken.`)
      }
      return 1
    }
    if (times === 0) {
      notes.warning(at + pointer(key),
        'v0.3 drew one line of the image all over the object, which a texture cannot say. 1 is taken.')
      return 1
    }
    if (times < 0) {
      notes.warning(at + pointer(key),
        'v0.3 drew the image mirrored, which a texture cannot say. It is not mirrored now.')
    }
    return Math.abs(times)
  }) as Vec2
  return x === 1 && y === 1 ? null : [x, y]
}

/**
 * The world length of one image, from how often v0.3 laid it across a face. The length is the same on
 * every face now, where v0.3 stretched the image to fit each: a box's largest faces decide.
 */
function periodOf(node: ShapeNode, repeat: Vec2, at: string, index: number, extents: readonly Extent[],
  { notes, units }: Context): Vec2 {
  const period = ([across, up]: Vec2): Vec2 => [tidy(across / repeat[0]), tidy(up / repeat[1])]
  if (node.type === 'box') {
    const axis = mainAxis(node.size)
    const lengths = period(faceSize(node.size, axis))
    const others = stretchedFaces(node.size, repeat, lengths, extents, index)
    if (others.length) {
      const [low, high] = FACE_NAMES[axis]
      notes.warning(at, `One image covers ${shownSize(lengths)} ${units} on every face now, as v0.3 drew it on the ` +
        `largest faces (${high} and ${low}). v0.3 stretched it on the others: ` +
        `${others.map(({ faces, tile }) => `${shownSize(tile)} on ${listed(faces)}`).join(', ')}.`)
    }
    return lengths
  }
  const { radius } = node as Extract<ShapeNode, { radius: number }>
  // Around a ball at its middle, and along it from the lowest to the highest point
  return period([2 * Math.PI * radius, node.type === 'cylinder' ? node.height : Math.PI * radius])
}
