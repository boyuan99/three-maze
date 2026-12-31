// Every mistake of a maze file at once, each with its place in the file and what to do about it. The app
// itself asks a maze only for `name` and `objects`; any other mistake shows in a session, if at all.
//
// The rules are what a session makes of the file (src/compat/v0, src/console/body.ts), which is not always
// what the file says: src/compat/v0/README.md lists the differences, and docs/adding-scenes-and-experiments.md
// tells authors what to do. `npm run check:maze` prints the problems (tools/check/maze.ts). No DOM, no
// three.js and no files here, so that a page of the app can show them too.
import { V0_PLAYER, v0Physics } from '../compat/v0/physics.ts'
import type { V0Shape, Vec3 } from '../compat/v0/physics.ts'

export interface MazeProblem {
  /** 'error': the file has to be changed. 'warning': a session runs, but perhaps not as it was meant */
  severity: 'error' | 'warning'
  /** JSON Pointer to the value that is wrong, or to the block that lacks one; '' for the whole file */
  pointer: string
  /** What is wrong and what to do; it begins with the name of the object that it is about */
  message: string
}

/** The keys of every block: those that a session reads, and those that only other scenes of v0.3 have read */
const KEYS: Record<string, [string[], string[]?]> = {
  maze: [['name', 'description', 'lights', 'objects', 'skybox', 'camera'], ['renderer', 'fog', 'player', 'controls', 'basePath']],
  camera: [['fov'], ['position', 'near', 'far']],
  light: [['type', 'color', 'intensity', 'position', 'castShadow'], ['distance', 'decay']],
  object: [['name', 'geometry', 'material', 'position', 'rotation', 'physics', 'castShadow', 'receiveShadow']],
  material: [['color', 'map', 'repeat', 'metalness', 'roughness']],
  physics: [['enabled', 'type', 'friction', 'restitution'], ['shape', 'colliderScale']],
  position: [['x', 'y', 'z']],
  rotation: [['x', 'y', 'z']],
  repeat: [['x', 'y']],
  box: [['type', 'width', 'height', 'depth']],
  sphere: [['type', 'radius', 'segments']],
  cylinder: [['type', 'radiusTop', 'radiusBottom', 'height']]
}
const SIZES = { box: ['width', 'height', 'depth'], sphere: ['radius'], cylinder: ['radiusTop', 'radiusBottom', 'height'] }
const LIGHTS = ['ambient', 'directional', 'point']
/** What every point light gets, whatever the file says (src/compat/v0/scene.ts, V0_POINT_LIGHT) */
const POINT_LIGHT = { distance: 50, decay: 2 }

/** The eye above the floor in a session, cm (src/compat/v0/README.md, quirk 7) */
export const EYE = 3.7
/** The animal's body is a ball of 1 cm */
const BODY = 2 * V0_PLAYER.shape.radius
/**
 * How near its middle gets to a wall, and how far over the edge of a floor. In the app's physics it squeezes
 * through gaps of more than 0.6 cm when it runs, and falls into such slots or gets stuck there when it walks
 */
const REACH = 0.3
/** Running, it gets up steps of up to this height */
const STEP = 0.5
/** After a deeper drop than this it gets under the floor that it came from, if that is 1 thick */
const DROP = 1.8
/** The floor under the start may end this far from y = 0 */
const LEVEL = 0.1

type Block = Record<string, unknown>
type Say = (pointer: string, message: string) => void
interface Box { low: Vec3, high: Vec3 }

/** An object as it is drawn, its quarter turns carried out; `low` and `high` are the box around it */
interface Thing extends Box {
  pointer: string
  /** How problems begin that are about it: 'leftWall: ' */
  who: string
  position: Vec3
  shape: V0Shape
  solid: boolean
  /** Different for objects that do not look alike */
  look: string
}

const isBlock = (value: unknown): value is Block => typeof value === 'object' && value !== null && !Array.isArray(value)
const missing = (value: unknown): value is undefined | null => value === undefined || value === null
const shown = (value: number) => String(+value.toFixed(2))
const quoted = (value: unknown) => JSON.stringify(value).replace(/^([^]{40})[^]+$/, '$1...')
const boxAt = (middle: Vec3, half: Vec3): Box => ({ low: middle.map((m, i) => m - half[i]!) as Vec3, high: middle.map((m, i) => m + half[i]!) as Vec3 })
/** Whether boxes have more than 0.2 cm of x and of z in common */
const meet = (...boxes: Box[]) => ([0, 2] as const).every(axis =>
  Math.min(...boxes.map(({ high }) => high[axis])) - Math.max(...boxes.map(({ low }) => low[axis])) > 0.2)
const listed = (words: string[], last = 'and') => words.length < 2 ? words.join() : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`

/** The problems of a maze, given as parsed JSON; `assetExists` is asked for each path as the maze writes it */
export function checkMaze(maze: unknown, assetExists: (path: string) => boolean): MazeProblem[] {
  const problems: MazeProblem[] = []
  /** 'leftWall: ' while that object is read */
  let who = ''
  /** The first solid object that is turned so that it fits no box: with one, nothing here can say where the animal can go */
  let crooked: { pointer: string, who: string } | null = null
  const error: Say = (pointer, message) => { problems.push({ severity: 'error', pointer, message: who + message }) }
  const warn: Say = (pointer, message) => { problems.push({ severity: 'warning', pointer, message: who + message }) }

  /** What a block holds, misspelt keys under the names they should have; {} if there is none */
  function read(value: unknown, at: string, kind: string): Block {
    if (missing(value)) return {}
    if (!isBlock(value)) {
      error(at, `This must be a block { ... } and is ${quoted(value)}.`)
      return {}
    }
    const [used, elsewhere = []] = KEYS[kind]!
    const block: Block = {}
    for (const [key, entry] of Object.entries(value)) {
      if (key.startsWith('_')) continue // a note of the author
      const meant = closest(key, [...used, ...elsewhere])
      if (meant !== key) {
        const pointer = `${at}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`
        if (meant) error(pointer, `'${key}' is not read: write '${meant}'.`)
        else warn(pointer, `'${key}' is not read; the keys here are ${listed(used)}.`)
      }
      if (meant && (meant === key || !(meant in value))) block[meant] = entry
    }
    return block
  }

  function number(block: Block, key: string, at: string): number | undefined {
    const value = block[key]
    if (missing(value)) return undefined
    if (typeof value === 'number') return value
    error(`${at}/${key}`, `This must be a number and is ${quoted(value)}.`)
    return Number.isFinite(Number(value)) ? Number(value) : undefined
  }

  /** A position, a rotation or a repeat; NaN for what is missing in it */
  function numbers(block: Block, key: 'position' | 'rotation' | 'repeat', at: string): number[] | undefined {
    const value = block[key]
    const [axes] = KEYS[key]!
    if (missing(value)) return undefined
    if (Array.isArray(value)) {
      const pairs = axes.map((axis, i) => `"${axis}": ${JSON.stringify(value[i] ?? 0)}`)
      error(`${at}/${key}`, `The app reads no list here: write { ${pairs.join(', ')} }.`)
      return axes.map((_, i) => Number(value[i] ?? 0) || 0)
    }
    const found = read(value, `${at}/${key}`, key)
    return axes.map(axis => number(found, axis, `${at}/${key}`) ?? NaN)
  }

  function color(block: Block, at: string, black: string): void {
    const value = block.color
    if (missing(value)) return
    const known = typeof value === 'number' ? Number.isInteger(value) && value >= 0 && value <= 0xffffff
      : typeof value === 'string' && (COLOR.test(value) || COLOR_NAMES.has(value.toLowerCase()))
    if (value === 0) error(`${at}/color`, black)
    else if (!known) error(`${at}/color`, `${quoted(value)} is no colour: write "#rrggbb".`)
  }

  function asset(block: Block, key: string, at: string, endings: RegExp, kind: string, without: string): void {
    const file = block[key]
    if (!file) return
    if (typeof file !== 'string' || !endings.test(file)) error(`${at}/${key}`, `This must be the path of ${kind}, and ${without}.`)
    else if (!assetExists(file)) {
      error(`${at}/${key}`, `There is no file '${file}', and ${without}: paths start in the maze's folder, and letter case counts.`)
    }
  }

  function readLights(lights: unknown[], sky: boolean): void {
    let shines = sky
    for (const [i, value] of lights.entries()) {
      const at = `/lights/${i}`
      const light = read(value, at, 'light')
      if (!LIGHTS.includes(light.type as string)) {
        const [pointer, what] = missing(light.type) ? [at, 'a light without a type']
          : [`${at}/type`, `the light ${quoted(light.type)}`]
        error(pointer, `The app leaves out ${what}: write "type": ${listed(LIGHTS.map(name => `"${name}"`), 'or')}.`)
        continue
      }
      color(light, at, 'A black light gives no light: write another colour.')
      if ((number(light, 'intensity', at) ?? 1) > 0 && light.color !== 0) shines = true
      if (light.type === 'ambient') continue
      const position = numbers(light, 'position', at)
      if (!position) warn(at, `The light has no position, so it ${light.type === 'point' ? 'lies on the floor at the start' : 'shines straight down'}: add one.`)
      else if (position.some(Number.isNaN)) error(`${at}/position`, 'A light needs x, y and z: add what is missing.')
      if (light.type !== 'point') continue
      for (const [key, fixed] of Object.entries(POINT_LIGHT)) {
        const asked = number(light, key, at) ?? fixed
        if (asked !== fixed) warn(`${at}/${key}`, `A session gives every point light a ${key} of ${fixed}, not ${asked}: write ${fixed}.`)
      }
    }
    if (!shines) error('/lights', 'Nothing shines, so everything is black: add { "type": "ambient", "intensity": 1 }.')
  }

  function readMaterial(value: unknown, at: string): void {
    const material = read(value, at, 'material')
    color(material, at, 'The app draws the colour 0 white: write "#000000" for black.')
    asset(material, 'map', at, /\.(jpe?g|png|webp|gif|bmp|avif)$/i, 'a JPG, PNG or WebP image', 'without it the object has a plain colour')
    if (numbers(material, 'repeat', at)?.some(times => !times)) error(`${at}/repeat`, 'An image needs x and y, neither of them 0.')
    for (const key of ['metalness', 'roughness']) {
      const share = number(material, key, at) ?? 1
      if (share < 0 || share > 1) error(`${at}/${key}`, `${share} is not between 0 and 1.`)
      else if (share === 0 && key === 'roughness') error(`${at}/${key}`, 'The app takes 0 for 1: write 0.01.')
    }
  }

  /** The object as it is drawn; null if it is not drawn, if it moves, or if it is turned so that it fits no box */
  function readObject(object: Block, at: string): Thing | null {
    readMaterial(object.material, `${at}/material`)

    const physics = object.physics === true ? { enabled: 'yes' } : read(object.physics, `${at}/physics`, 'physics')
    const solid = !!physics.enabled
    const moves = solid && physics.type === 'dynamic'
    if (object.physics && typeof physics.enabled !== 'boolean') {
      error(`${at}/physics`, 'Write { "enabled": true, "type": "static" } for an object that stands in the way.')
    }
    if (moves) warn(`${at}/physics/type`, 'The object falls and can be pushed, but its picture stays where it is: write "static".')
    else if (solid && !missing(physics.type) && physics.type !== 'static') {
      warn(`${at}/physics/type`, `A session takes ${quoted(physics.type)} for "static", so the object stands still: write "static".`)
    }

    if (!isBlock(object.geometry)) {
      error(at, 'The app cannot open a maze with an object that has no "geometry": { "type": "box", ... }.')
      return null
    }
    const { type: asked } = object.geometry
    const type = closest(String(asked), Object.keys(SIZES)) as keyof typeof SIZES | undefined
    if (!type || type !== asked) {
      const [pointer, what] = missing(asked) ? [`${at}/geometry`, 'a shape without a type']
        : [`${at}/geometry/type`, `the shape ${quoted(asked)}`]
      error(pointer, `The app leaves out ${what}, drawn and solid: write "type": ${type ? `"${type}"` : '"box", "sphere" or "cylinder"'}.`)
    }
    if (!type) return null
    const geometry = read(object.geometry, `${at}/geometry`, type)
    const sizes: Record<string, number> = {}
    for (const key of SIZES[type]) {
      const size = number(geometry, key, `${at}/geometry`)
      if (missing(geometry[key])) error(`${at}/geometry`, `A ${type} needs '${key}': without it the app takes 1.`)
      else if (size !== undefined && size <= 0) error(`${at}/geometry/${key}`, `${size} is no size: write a number above 0.`)
      sizes[key] = Math.abs(size ?? 1)
    }
    if (solid && geometry.radiusBottom && sizes.radiusTop !== sizes.radiusBottom) {
      warn(`${at}/geometry/radiusBottom`, `The object stands in the way as if its radius were ${sizes.radiusTop} (radiusTop) from top to bottom: make both the same.`)
    }

    const [x, y, z] = (numbers(object, 'position', at) ?? [0, 0, 0]).map(value => value || 0) as Vec3
    let turns = (numbers(object, 'rotation', at) ?? [0, 0, 0]).map(value => value || 0) as Vec3
    const degrees = turns.find(turn => Math.abs(turn) > 2 * Math.PI)
    if (degrees !== undefined) {
      error(`${at}/rotation`, `Angles are in radians: write ${(degrees * Math.PI / 180).toFixed(4)} for ${degrees} degrees.`)
      turns = turns.map(turn => turn * Math.PI / 180) as Vec3
    }
    const [{ position, shape }] = v0Physics({ objects: [{ geometry: { type, ...sizes }, position: { x, y, z }, physics: { enabled: true } }] }).solids
    const turned = turn(shape, turns)
    if (solid && !moves && !turned) crooked ??= { pointer: `${at}/rotation`, who }
    if (moves || !turned) return null
    const look = JSON.stringify(object.material ?? {})
    // The same image on two objects does not begin at the same place
    return { pointer: at, who, position, shape: turned, solid, look: look.includes('"map"') ? look + at : look, ...boxAt(position, halfSizes(turned)) }
  }

  if (!isBlock(maze)) {
    error('', 'A maze is one block { "name": "...", "objects": [ ... ] }.')
    return problems
  }
  if (maze.format === 'three-maze-experiment') {
    error('/format', 'This is an experiment file, not a maze.')
    return problems
  }
  const scene = read(maze, '', 'maze')
  if (!scene.name) error(missing(scene.name) ? '' : '/name', 'The app opens no maze without a name: add "name": "...".')
  asset(scene, 'skybox', '', /\.exr$/i, 'an EXR image', 'without its sky no session begins')
  const fov = number(read(scene.camera, '/camera', 'camera'), 'fov', '/camera') ?? 75
  if (fov <= 0 || fov >= 180) error('/camera/fov', `${fov} is no angle of view: write degrees between 1 and 179; 75 is usual.`)
  if (isBlock(scene.fog) && scene.fog.enabled) warn('/fog', 'A session draws no fog: switch it off, or judge the maze without it.')
  const start = isBlock(scene.player) && isBlock(scene.player.position) ? scene.player.position : {}
  if (start.x || start.z) warn('/player/position', 'A session starts at x 0, z 0 whatever stands here: move the maze instead.')

  if (Array.isArray(scene.lights)) readLights(scene.lights, !!scene.skybox)
  else if (scene.lights) error('/lights', 'This must be a list [ ... ].')

  if (!Array.isArray(scene.objects)) {
    error(scene.objects ? '/objects' : '', 'A maze needs "objects": [ ... ] with a floor at least.')
    return problems
  }
  const things: Thing[] = []
  for (const [i, value] of scene.objects.entries()) {
    who = `${isBlock(value) && value.name ? value.name : `object ${i}`}: `
    const thing = readObject(read(value, `/objects/${i}`, 'object'), `/objects/${i}`)
    if (thing) things.push(thing)
  }
  who = ''
  checkSpace(things, crooked, error, warn)
  return problems
}

/** What shows only when all objects are in place: the floor, the start, the ways out and the view */
function checkSpace(things: Thing[], crooked: { pointer: string, who: string } | null, error: Say, warn: Say): void {
  const solids = things.filter(thing => thing.solid)
  // What ends at 0 is a floor however thick it is; what ends a little higher only if it is flat
  const ground = solids.filter(({ low, high }) => low[0] <= 0 && 0 <= high[0] && low[2] <= 0 && 0 <= high[2] &&
    (high[1] <= LEVEL || (high[1] <= BODY && high[1] - low[1] < Math.min(high[0] - low[0], high[2] - low[2]))))
    .sort((a, b) => b.high[1] - a.high[1])[0]
  if (!ground && !crooked) {
    error('/objects', 'There is no floor under the start (x 0, z 0), so the animal falls: put a solid box there with its top at y = 0.')
  } else if (ground && Math.abs(ground.high[1]) > LEVEL) {
    error(ground.pointer, `${ground.who}The floor under the start ends at y = ${shown(ground.high[1])} and must end at 0: ` +
      `write "y": ${shown(ground.position[1] - ground.high[1])} in its position.`)
  }
  const around = solids.filter(thing => thing !== ground && distance(thing, V0_PLAYER.position) < REACH)
  for (const { pointer, who } of around) error(pointer, `${who}The animal starts inside this object: keep x 0, z 0 free above the floor.`)

  if (crooked) {
    warn(crooked.pointer, `${crooked.who}Nobody has looked for open edges, gaps and low walls in this maze, because this ` +
      'object is turned at an odd angle: look for them yourself.')
  }
  if (!ground || crooked || around.length) return
  const walk = explore(solids)
  if (!walk) {
    warn('/objects', 'This maze has too many solid objects to look for open edges, gaps and low walls in it: look for them yourself.')
    return
  }
  const { reached, fall } = walk
  if (fall) {
    warn('/objects', `The animal can walk off the floor near x ${shown(fall[0])}, z ${shown(fall[1])}, and falls: ` +
      'close the maze with solid walls, or build the experiment on FallingHallwayExperiment.')
  }
  const across = (axis: 0 | 2) => reached.reduce((far, { high }) => Math.max(far, high[axis]), 0) -
    reached.reduce((far, { low }) => Math.min(far, low[axis]), 0)
  if (across(0) < 10 && across(2) < 10) {
    warn('/objects', `The animal can move only ${shown(across(0))} by ${shown(across(2))} cm: make room around the start, ` +
      'or multiply all lengths by 100 if they are metres.')
  }

  for (const [i, thing] of things.entries()) {
    const { pointer, who, position, shape, look, low, high } = thing
    const flat = high[1] <= STEP && things.slice(0, i).find(other => other.look !== look && Math.abs(other.high[1] - high[1]) < 0.01 &&
      meet(thing, other) && reached.some(area => meet(area, thing, other)))
    if (flat) {
      warn(pointer, `${who}The floor flickers where this object and ${flat.who.slice(0, -2)} overlap, because both end at the same height: ` +
        'cut one of them back, or raise one by 0.05.')
    }
    const blocks = thing.solid && low[1] < BODY
    // A round object does not fill the box around it
    const inside = boxAt(position, halfSizes(shape).map(half => shape.kind === 'cuboid' ? half : 0.57 * half) as Vec3)
    const entered = !blocks && inside.low[1] < EYE && EYE < inside.high[1] && reached.some(area => meet(area, inside))
    if (entered && low[1] < BODY) {
      warn(pointer, `${who}The animal can walk into this object: write "physics": { "enabled": true, "type": "static" } ` +
        'if it is to stand in the way.')
    } else if (entered) {
      warn(pointer, `${who}The animal's eye, ${EYE} above the floor, goes through this object: raise it.`)
    } else if (blocks && high[1] > 1.5 && high[1] < EYE && looksOut(thing, reached, things)) {
      warn(pointer, `${who}The animal looks over this wall and out of the maze, for its eye is ${EYE} above the floor: raise its top from ${
        shown(high[1])} to 5 or more.`)
    }
  }
}

/**
 * Where the animal gets to from the start: rectangles for the middle of its body, and the nearest place where
 * it falls. null for a maze with so many different edges that it would take seconds.
 */
function explore(solids: Thing[]): { reached: Box[], fall: [number, number] | null } | null {
  const grown = ({ low, high }: Box): Box => ({ low: low.map(v => v - REACH) as Vec3, high: high.map(v => v + REACH) as Vec3 })
  const floors = solids.filter(({ high }) => high[1] >= -DROP && high[1] <= STEP).map(grown)
  const walls = solids.filter(({ low, high }) => high[1] > STEP && low[1] < BODY).map(grown)
  // Their edges cut the plane into cells, each of which is wall, floor or neither as a whole
  const cuts = (axis: 0 | 2) => {
    const edges = new Set([...floors, ...walls].flatMap(({ low, high }) => [low[axis], high[axis]]))
    return [-Infinity, ...[...edges].sort((a, b) => a - b), Infinity]
  }
  const xs = cuts(0), zs = cuts(2), row = zs.length - 1
  if (xs.length * zs.length > 4e6) return null
  const cells = new Uint8Array((xs.length - 1) * row)
  const NOTHING = 0, FLOOR = 1, WALL = 2, REACHED = 3
  for (const [boxes, kind] of [[floors, FLOOR], [walls, WALL]] as const) {
    for (const { low, high } of boxes) {
      const first = zs.indexOf(low[2]), end = zs.indexOf(high[2])
      for (let i = xs.indexOf(low[0]); xs[i] !== high[0]; i++) cells.fill(kind, i * row + first, i * row + end)
    }
  }

  let fall: [number, number] | null = null
  const open = [(xs.findIndex(x => x > 0) - 1) * row + zs.findIndex(z => z > 0) - 1]
  cells[open[0]!] = REACHED
  while (open.length) {
    const cell = open.pop()!
    const i = Math.floor(cell / row), j = cell % row
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const next = cell + di * row + dj
      if (cells[next] === FLOOR) {
        cells[next] = REACHED
        open.push(next)
      } else if (cells[next] === NOTHING) {
        // The point nearest to the start of the edge between the two
        const near = (edges: number[], k: number, step: number) => step ? edges[step > 0 ? k + 1 : k]! - step * REACH
          : Math.min(Math.max(0, edges[k]!), edges[k + 1]!)
        const place: [number, number] = [near(xs, i, di), near(zs, j, dj)]
        if (!fall || Math.hypot(...place) < Math.hypot(...fall)) fall = place
      }
    }
  }
  const reached: Box[] = []
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0, first = 0; j < row; j++) {
      if (cells[i * row + j] !== REACHED) first = j + 1
      else if (cells[i * row + j + 1] !== REACHED) reached.push({ low: [xs[i]!, 0, zs[first]!], high: [xs[i + 1]!, 0, zs[j + 1]!] })
    }
  }
  return { reached, fall }
}

/** Whether a low wall stands between the animal and the outside, with nothing behind it as high as the eye */
function looksOut(wall: Thing, reached: Box[], things: Thing[]): boolean {
  return ([0, 2] as const).some(axis => [1, -1].some(side => {
    const along = axis === 0 ? 2 : 0
    const area = reached.find(({ low, high }) => high[along] > wall.low[along] && low[along] < wall.high[along] &&
      Math.abs(side > 0 ? high[axis] - (wall.low[axis] - REACH) : low[axis] - (wall.high[axis] + REACH)) < 1e-6)
    if (!area) return false
    const middle = (Math.max(area.low[along], wall.low[along]) + Math.min(area.high[along], wall.high[along])) / 2
    const behind = things.filter(({ low, high }) => low[along] <= middle && middle <= high[along] &&
      (side > 0 ? high[axis] > wall.high[axis] + 0.1 : low[axis] < wall.low[axis] - 0.1))
    return !behind.some(({ solid, low, high }) => (solid && high[1] < wall.high[1]) || (low[1] < EYE && high[1] > EYE))
  }))
}

// --- Shapes ---

/** Half the size of the box around a shape */
const halfSizes = (shape: V0Shape): Vec3 => shape.kind === 'cuboid' ? shape.halfExtents
  : [shape.radius, shape.kind === 'ball' ? shape.radius : shape.halfHeight, shape.radius]

/** How far a point is from an object; 0 or less inside */
function distance({ position, shape }: Thing, point: Vec3): number {
  const [x, y, z] = point.map((p, i) => Math.abs(p - position[i]!)) as Vec3
  if (shape.kind === 'ball') return Math.hypot(x, y, z) - shape.radius
  if (shape.kind === 'cylinder') return Math.hypot(Math.max(Math.hypot(x, z) - shape.radius, 0), Math.max(y - shape.halfHeight, 0))
  return Math.hypot(...[x, y, z].map((p, i) => Math.max(p - shape.halfExtents[i]!, 0)))
}

/**
 * A shape turned about x, y and z (radians) as three.js draws it: the shape itself if it looks the same, a box
 * after quarter turns, null if it fits no box
 */
function turn(shape: V0Shape, turns: Vec3): V0Shape | null {
  const quarters = turns.map(angle => Math.round(angle / (Math.PI / 2)))
  const [aboutX, aboutY, aboutZ] = quarters.map(quarter => quarter % 2 !== 0)
  const exact = turns.map((angle, i) => Math.abs(angle - quarters[i]! * Math.PI / 2) < 1e-3)
  if (shape.kind === 'ball' || (shape.kind === 'cylinder' && exact[0] && exact[2] && !aboutX && !aboutZ)) return shape
  if (!exact.every(Boolean)) return null
  let [x, y, z] = halfSizes(shape)
  // three.js turns about z first, then y, then x
  if (aboutZ) [x, y] = [y, x]
  if (aboutY) [x, z] = [z, x]
  if (aboutX) [y, z] = [z, y]
  const same = [x, y, z].every((half, i) => Math.abs(half - halfSizes(shape)[i]!) < 1e-6)
  return same ? shape : { kind: 'cuboid', halfExtents: [x, y, z] }
}

// --- Words ---

/** The word itself if it is known, else the one that was probably meant: at most a third of its letters are wrong */
function closest(word: string, known: string[]): string | undefined {
  if (known.includes(word)) return word
  const apart = known.map(other => lettersApart(word.toLowerCase(), other.toLowerCase()))
  const best = apart.indexOf(Math.min(...apart))
  return apart[best]! <= known[best]!.length / 3 ? known[best] : undefined
}

/** Letters to add, leave out, replace or swap with their neighbour to turn one word into the other */
function lettersApart(a: string, b: string): number {
  let before: number[] = []
  let last = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]
      row.push(Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + Number(a[i - 1] !== b[j - 1]),
        swapped ? before[j - 2]! + 1 : Infinity))
    }
    before = last
    last = row
  }
  return last[b.length]!
}

// --- Colours ---

/** The texts that three.js reads as a colour, besides the names below */
const COLOR = /^(#([0-9a-fA-F]{3}){1,2}|rgba?\(\s*\d+(%?)\s*,\s*\d+\3\s*,\s*\d+\3\s*(,[\d.\s]+)?\)|hsla?\([\d.\s]+(,[\d.\s]+%\s*){2}(,[\d.\s]+)?\))$/

/** Its Color.NAMES, copied because this file does without three.js. It takes white for any other word */
const COLOR_NAMES = new Set((
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
  'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod ' +
  'darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon ' +
  'darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray ' +
  'dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green ' +
  'greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon ' +
  'lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon ' +
  'lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta ' +
  'maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen ' +
  'mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive ' +
  'olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru ' +
  'pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen ' +
  'seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato ' +
  'turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '))
