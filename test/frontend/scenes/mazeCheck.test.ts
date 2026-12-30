// The check of maze files (src/scenes/mazeCheck.ts) and its command (tools/check/maze.ts): every mistake is
// named with its place and what to do, nothing is said about a maze that is right, and what the check says
// about the ways out is what the physics of a session does.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Box3, BoxGeometry, Color, Mesh, Vector3 } from 'three'
import ts from 'typescript'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { V0_CAMERA_HEIGHT_IN_RIG, V0_PLAYER, V0_POINT_LIGHT, V0_RIG_HEIGHT } from '../../../src/compat/v0/index.ts'
import { createBody } from '../../../src/console/body.ts'
import { checkMaze, EYE } from '../../../src/scenes/mazeCheck.ts'
import type { MazeProblem } from '../../../src/scenes/mazeCheck.ts'
import { allMazes, readMaze, REPO_ROOT, shippedMazes } from '../v0Reference/harness.ts'

// --- Mazes to begin with ---

type Any = Record<string, any>
type Place = [number, number, number]
const PHYSICS = { enabled: true, type: 'static' }
/** More keys for an object that is only a picture */
const PICTURE = { physics: undefined }
const box = (name: string, [width, height, depth]: Place, [x, y, z]: Place, more: Any = {}): Any =>
  ({ name, geometry: { type: 'box', width, height, depth }, position: { x, y, z }, physics: PHYSICS, ...more })
const pillar = (name: string, radius: number, height: number, [x, y, z]: Place, more: Any = {}): Any =>
  ({ name, geometry: { type: 'cylinder', radiusTop: radius, radiusBottom: radius, height }, position: { x, y, z }, physics: PHYSICS, ...more })
const ball = (name: string, radius: number, [x, y, z]: Place, more: Any = {}): Any =>
  ({ name, geometry: { type: 'sphere', radius }, position: { x, y, z }, ...more })
const floorAt = (name: string, w: number, d: number, x: number, z: number, more?: Any) => box(name, [w, 1, d], [x, -0.5, z], more)
const paint = (color: unknown) => ({ material: { color } })

/** A floor and four walls, 20 wide and 100 long: objects 0 to 4 */
const room = (): Any => ({
  name: 'Room',
  objects: [
    floorAt('floor', 20, 100, 0, 0),
    box('left', [1, 10, 100], [-10.5, 5, 0]),
    box('right', [1, 10, 100], [10.5, 5, 0]),
    box('ahead', [20, 10, 1], [0, 5, -50.5]),
    box('behind', [20, 10, 1], [0, 5, 50.5])
  ]
})
const having = (change: (maze: Any, objects: Any[]) => void) => { const maze = room(); change(maze, maze.objects); return maze }
const plus = (...objects: Any[]) => having(maze => maze.objects.push(...objects))
/** Its floor ends at z = -10, and goes on so much lower; the walls reach down to that */
const stepDown = (deep: number) => having((_, objects) => {
  objects.splice(0, 1, floorAt('upper', 20, 60, 0, 20), box('lower', [20, 1, 40], [0, -deep - 0.5, -30]))
  for (const wall of objects.slice(2)) { wall.geometry.height = 14; wall.position.y = 3 }
})
/** A closed field of 900 by 900 with pillars at that many different places */
const forest = (pillars: number): Any => ({
  name: 'Forest',
  objects: [floorAt('floor', 900, 900, 0, 0), ...[-451.5, 451.5].flatMap(at => [box(`x ${at}`, [3, 10, 906], [at, 5, 0]), box(`z ${at}`, [900, 10, 3], [0, 5, at])]),
    ...Array.from({ length: pillars }, (_, i) => pillar(`${i}`, 1, 10, [20 + (i * 7.31) % 400, 5, 20 + (i * 3.77) % 400]))]
})

const FILES = ['assets/wall.jpg', '/assets/sky.exr']
/** The problems of a maze as it is read from its file */
const check = (maze: unknown) => checkMaze(JSON.parse(JSON.stringify(maze)), file => FILES.includes(file))

// --- Mistakes ---

const error = (pointer: string, message: string): MazeProblem => ({ severity: 'error', pointer, message })
const warning = (pointer: string, message: string): MazeProblem => ({ severity: 'warning', pointer, message })
const leaves = (x: number, z: number) => warning('/objects', `The animal can walk off the floor near x ${x}, z ${z}, and falls: ` +
  'close the maze with solid walls, or build the experiment on FallingHallwayExperiment.')
const noFile = (file: string, without: string) =>
  `There is no file '${file}', and ${without}: paths start in the maze's folder, and letter case counts.`
const PLAIN = 'without it the object has a plain colour', NO_SESSION = 'without its sky no session begins'
const NO_FLOOR = error('/objects', 'There is no floor under the start (x 0, z 0), so the animal falls: ' +
  'put a solid box there with its top at y = 0.')
const NOTHING_SHINES = error('/lights', 'Nothing shines, so everything is black: add { "type": "ambient", "intensity": 1 }.')
const SOLID = 'Write { "enabled": true, "type": "static" } for an object that stands in the way.'
const AT_ODD_ANGLE = 'Nobody has looked for open edges, gaps and low walls in this maze, because this object is turned at an odd angle: ' +
  'look for them yourself.'
const WALK_IN = 'The animal can walk into this object: write "physics": { "enabled": true, "type": "static" } if it is to stand in the way.'
const INSIDE = 'The animal starts inside this object: keep x 0, z 0 free above the floor.'
const THROUGH_THE_EYE = "The animal's eye, 3.7 above the floor, goes through this object: raise it."

const MISTAKES: Record<string, [unknown, ...MazeProblem[]]> = {
  // The file
  'no object': [[room()], error('', 'A maze is one block { "name": "...", "objects": [ ... ] }.')],
  'an experiment file': [{ format: 'three-maze-experiment', worlds: {} }, error('/format', 'This is an experiment file, not a maze.')],
  'no name': [having(maze => { delete maze.name }), error('', 'The app opens no maze without a name: add "name": "...".')],
  'an empty name': [having(maze => { maze.name = '' }), error('/name', 'The app opens no maze without a name: add "name": "...".')],
  'no objects': [{ name: 'x' }, error('', 'A maze needs "objects": [ ... ] with a floor at least.')],
  'objects that are no list': [{ name: 'x', objects: {} }, error('/objects', 'A maze needs "objects": [ ... ] with a floor at least.')],
  // Keys and values
  'a misspelt key': [having((_, [, , , , behind]) => { behind.postion = behind.position; delete behind.position }),
    error('/objects/4/postion', "behind: 'postion' is not read: write 'position'.")],
  'another letter case': [having((_, [, , , ahead]) => { ahead.Physics = PHYSICS; delete ahead.physics }),
    error('/objects/3/Physics', "ahead: 'Physics' is not read: write 'physics'.")],
  'swapped letters': [having((_, [floor]) => { floor.geometry = { type: 'box', widht: 20, heigth: 1, depth: 100 } }),
    error('/objects/0/geometry/widht', "floor: 'widht' is not read: write 'width'."),
    error('/objects/0/geometry/heigth', "floor: 'heigth' is not read: write 'height'.")],
  'a key of another format': [having((_, [, left]) => { left.material = { color: '#808080', emissive: 255 } }),
    warning('/objects/1/material/emissive', "left: 'emissive' is not read; the keys here are color, map, repeat, metalness and roughness.")],
  'a word that only resembles a key': [plus({ ...box('post', [2, 10, 2], [5, 5, 5]), geometry: { type: 'box', width: 2, height: 10, length: 2 } }),
    warning('/objects/5/geometry/length', "post: 'length' is not read; the keys here are type, width, height and depth."),
    error('/objects/5/geometry', "post: A box needs 'depth': without it the app takes 1.")],
  'a key with a slash': [having(maze => { maze['a/b~c'] = 1 }),
    warning('/a~1b~0c', "'a/b~c' is not read; the keys here are name, description, lights, objects, skybox and camera.")],
  'a list for a place': [having((_, [, , , ahead]) => { ahead.position = [0, 5, -50.5] }),
    error('/objects/3/position', 'ahead: The app reads no list here: write { "x": 0, "y": 5, "z": -50.5 }.')],
  'a word or a list for a block': [having((_, [, left, right]) => { left.material = 'red'; right.material = Array(50).fill(1) }),
    error('/objects/1/material', 'left: This must be a block { ... } and is "red".'),
    error('/objects/2/material', `right: This must be a block { ... } and is [${'1,'.repeat(19)}1....`)],
  'a number in quotes': [having((_, [, left]) => { left.geometry.height = '10' }),
    error('/objects/1/geometry/height', 'left: This must be a number and is "10".')],
  'no angle of view': [having(maze => { maze.camera = { fov: 0 } }),
    error('/camera/fov', '0 is no angle of view: write degrees between 1 and 179; 75 is usual.')],
  // What only other scenes of v0.3 did
  'fog': [having(maze => { maze.fog = { enabled: true, near: 1, far: 50 } }),
    warning('/fog', 'A session draws no fog: switch it off, or judge the maze without it.')],
  'a start of its own': [having(maze => { maze.player = { position: { x: 0, y: 0.5, z: -20 } } }),
    warning('/player/position', 'A session starts at x 0, z 0 whatever stands here: move the maze instead.')],
  // Lights
  'no light': [having(maze => { maze.lights = [] }), NOTHING_SHINES],
  'lights that are no list': [having(maze => { maze.lights = { type: 'ambient' } }), error('/lights', 'This must be a list [ ... ].')],
  'a spot light': [having(maze => { maze.lights = [{ type: 'ambient' }, { type: 'spot' }, {}] }),
    error('/lights/1/type', 'The app leaves out the light "spot": write "type": "ambient", "directional" or "point".'),
    error('/lights/2', 'The app leaves out a light without a type: write "type": "ambient", "directional" or "point".')],
  'lights without a place': [having(maze => { maze.lights = [{ type: 'point', position: { x: 0, y: 5 } }, { type: 'directional' }] }),
    error('/lights/0/position', 'A light needs x, y and z: add what is missing.'),
    warning('/lights/1', 'The light has no position, so it shines straight down: add one.')],
  'the range of a point light': [having(maze => { maze.lights = [{ type: 'point', position: { x: 0, y: 5, z: 0 }, distance: 60, decay: 2 }] }),
    warning('/lights/0/distance', 'A session gives every point light a distance of 50, not 60: write 50.')],
  'a black light': [having(maze => { maze.lights = [{ type: 'ambient', color: 0 }] }),
    error('/lights/0/color', 'A black light gives no light: write another colour.'), NOTHING_SHINES],
  // Looks
  'black as a number': [having((_, [, left]) => { Object.assign(left, paint(0)) }),
    error('/objects/1/material/color', 'left: The app draws the colour 0 white: write "#000000" for black.')],
  'colours that are none': [having((_, objects) => {
    ['0xff0000', 0x1000000, [255, 0, 0], '#ff00'].forEach((color, i) => Object.assign(objects[i]!, paint(color)))
  }),
  error('/objects/0/material/color', 'floor: "0xff0000" is no colour: write "#rrggbb".'),
  error('/objects/1/material/color', 'left: 16777216 is no colour: write "#rrggbb".'),
  error('/objects/2/material/color', 'right: [255,0,0] is no colour: write "#rrggbb".'),
  error('/objects/3/material/color', 'ahead: "#ff00" is no colour: write "#rrggbb".')],
  'a mirror': [having((_, [, left]) => { left.material = { roughness: 0, metalness: 100 } }),
    error('/objects/1/material/metalness', 'left: 100 is not between 0 and 1.'),
    error('/objects/1/material/roughness', 'left: The app takes 0 for 1: write 0.01.')],
  'images that are not there': [having((maze, [floor]) => { maze.skybox = 'sky.exr'; floor.material = { map: 'assets/Wall.jpg', repeat: { x: 2, y: 2 } } }),
    error('/skybox', noFile('sky.exr', NO_SESSION)), error('/objects/0/material/map', `floor: ${noFile('assets/Wall.jpg', PLAIN)}`)],
  'images of another kind': [having((maze, [floor]) => { maze.skybox = 'assets/wall.jpg'; floor.material = { map: '/assets/sky.exr', repeat: 2 } }),
    error('/skybox', `This must be the path of an EXR image, and ${NO_SESSION}.`),
    error('/objects/0/material/map', `floor: This must be the path of a JPG, PNG or WebP image, and ${PLAIN}.`),
    error('/objects/0/material/repeat', 'floor: This must be a block { ... } and is 2.'),
    error('/objects/0/material/repeat', 'floor: An image needs x and y, neither of them 0.')],
  'an image that fits no times': [having((_, [floor]) => { floor.material = { map: 'assets/wall.jpg', repeat: { x: 0, y: 1 } } }),
    error('/objects/0/material/repeat', 'floor: An image needs x and y, neither of them 0.')],
  // Shapes
  'shapes that are left out': [plus({ name: 'sign', geometry: { type: 'plane', width: 5, height: 5 } }, { name: 'gap', geometry: {} },
    { name: 'hat', geometry: { type: 'Sphere', radius: 1 }, position: { x: 0, y: 8, z: 9 } }),
  error('/objects/5/geometry/type', 'sign: The app leaves out the shape "plane", drawn and solid: write "type": "box", "sphere" or "cylinder".'),
  error('/objects/6/geometry', 'gap: The app leaves out a shape without a type, drawn and solid: write "type": "box", "sphere" or "cylinder".'),
  error('/objects/7/geometry/type', 'hat: The app leaves out the shape "Sphere", drawn and solid: write "type": "sphere".')],
  'no shape': [plus({ name: 'x' }),
    error('/objects/5', 'x: The app cannot open a maze with an object that has no "geometry": { "type": "box", ... }.')],
  'sizes that are none': [having((_, objects) => {
    delete objects[1]!.geometry.height
    objects[2]!.geometry.depth = -100
    objects.push(pillar('post', 0, 10, [5, 5, 5]))
  }),
  error('/objects/1/geometry', "left: A box needs 'height': without it the app takes 1."),
  error('/objects/2/geometry/depth', 'right: -100 is no size: write a number above 0.'),
  error('/objects/5/geometry/radiusTop', 'post: 0 is no size: write a number above 0.'),
  error('/objects/5/geometry/radiusBottom', 'post: 0 is no size: write a number above 0.'),
  leaves(-10, 0)],
  'a cylinder with one radius': [plus({ ...pillar('post', 2, 10, [5, 5, 5]), geometry: { type: 'cylinder', radius: 2, height: 10 } }),
    error('/objects/5/geometry/radius', "post: 'radius' is not read: write 'radiusTop'."),
    error('/objects/5/geometry', "post: A cylinder needs 'radiusBottom': without it the app takes 1.")],
  'a cone in the way': [plus({ ...pillar('post', 2, 10, [5, 5, 5]), geometry: { type: 'cylinder', radiusTop: 2, radiusBottom: 3, height: 10 } }),
    warning('/objects/5/geometry/radiusBottom',
      'post: The object stands in the way as if its radius were 2 (radiusTop) from top to bottom: make both the same.')],
  // Turned objects. What the check cannot look for, it says
  'a wall at an odd angle': [having((_, objects) => { objects[1]!.rotation = { y: 0.2 } }), warning('/objects/1/rotation', `left: ${AT_ODD_ANGLE}`)],
  'two of them': [having((_, objects) => { objects[2]!.rotation = { y: 0.2 }; objects[4]!.rotation = { x: 0.1 } }),
    warning('/objects/2/rotation', `right: ${AT_ODD_ANGLE}`)],
  'a floor at an odd angle': [having((_, [floor]) => { floor.rotation = { x: 0.05 } }), warning('/objects/0/rotation', `floor: ${AT_ODD_ANGLE}`)],
  'degrees': [plus(box('sign', [4, 4, 0.1], [0, 8, -20], { ...PICTURE, rotation: { y: 45 } })),
    error('/objects/5/rotation', 'sign: Angles are in radians: write 0.7854 for 45 degrees.')],
  'a few degrees': [plus(box('sign', [4, 4, 0.1], [0, 8, -20], { ...PICTURE, rotation: { y: 10 } })),
    error('/objects/5/rotation', 'sign: Angles are in radians: write 0.1745 for 10 degrees.')],
  // Solid or not
  'physics without enabled': [having((_, objects) => { objects[1]!.physics = { type: 'static' }; objects[2]!.physics = true }),
    error('/objects/1/physics', `left: ${SOLID}`), error('/objects/2/physics', `right: ${SOLID}`),
    leaves(-10, 0), warning('/objects/1', `left: ${WALK_IN}`)],
  'physics put aside with an underscore': [plus({ ...box('gate', [20, 10, 1], [0, 5, -20], PICTURE), _physics: PHYSICS }), warning('/objects/5', `gate: ${WALK_IN}`)],
  'an object that falls': [plus(box('crate', [2, 2, 2], [5, 5, 5], { physics: { enabled: true, type: 'dynamic' } })),
    warning('/objects/5/physics/type', 'crate: The object falls and can be pushed, but its picture stays where it is: write "static".')],
  'a wall that falls': [having((_, objects) => { objects[1]!.physics = { enabled: true, type: 'dynamic' } }),
    warning('/objects/1/physics/type', 'left: The object falls and can be pushed, but its picture stays where it is: write "static".'), leaves(-10, 0)],
  'another type of physics': [having((_, objects) => { objects[1]!.physics = { enabled: true, type: 'kinematic' } }),
    warning('/objects/1/physics/type', 'left: A session takes "kinematic" for "static", so the object stands still: write "static".')],
  'a wall that is not solid': [plus(box('gate', [20, 10, 1], [0, 5, -20], PICTURE)), warning('/objects/5', `gate: ${WALK_IN}`)],
  // The start
  'no floor': [having((_, objects) => { objects.shift() }), NO_FLOOR],
  'a floor that is not solid': [having((_, [floor]) => { delete floor.physics }), NO_FLOOR],
  'a floor whose middle is at 0': [having((_, [floor]) => { floor.position.y = 0 }),
    error('/objects/0', 'floor: The floor under the start ends at y = 0.5 and must end at 0: write "y": -0.5 in its position.')],
  'a floor that is too low': [having((_, [floor]) => { floor.position.y = -1.5 }),
    error('/objects/0', 'floor: The floor under the start ends at y = -1 and must end at 0: write "y": -0.5 in its position.')],
  'a floor that is a little too high': [having((_, [floor]) => { floor.position.y = -0.3 }),
    error('/objects/0', 'floor: The floor under the start ends at y = 0.2 and must end at 0: write "y": -0.5 in its position.')],
  'a hurdle at the start': [plus(box('hurdle', [12, 2, 1], [0, 0, 0])), error('/objects/5', `hurdle: ${INSIDE}`)],
  'a start in a pillar': [plus(pillar('post', 2, 10, [1, 5, 1])), error('/objects/5', `post: ${INSIDE}`)],
  'a wall without a place': [having((_, objects) => { delete objects[4]!.position }), error('/objects/4', `behind: ${INSIDE}`)],
  // The ways out
  'a wall that is too short': [having((_, objects) => { objects[1] = box('left', [1, 10, 99], [-10.5, 5, 0.5]) }), leaves(-10, -49.3)],
  'a wall that hangs': [having((_, [, , , ahead]) => { ahead.position.y = 6.5 }),
    leaves(0, -50), warning('/objects/3', `ahead: ${THROUGH_THE_EYE}`)],
  'a rim that a running animal gets over': [having((_, objects) => { objects[1] = box('left', [1, 0.4, 100], [-10.5, 0.2, 0]) }), leaves(-11, 0)],
  'a deep step down': [stepDown(2), leaves(0, -10)],
  'a slot in the floor': [having((_, objects) => { objects.splice(0, 1, floorAt('near', 20, 60, 0, 20), floorAt('far', 20, 39, 0, -30.5)) }),
    leaves(0, -10)],
  'a cage': [plus(box('front', [20, 10, 1], [0, 5, -5]), box('back', [20, 10, 1], [0, 5, 5]),
    box('side', [1, 10, 10], [-5, 5, 0]), box('other side', [1, 10, 10], [5, 5, 0])),
  warning('/objects', 'The animal can move only 8.4 by 8.4 cm: make room around the start, or multiply all lengths by 100 if they are metres.')],
  'more pillars than it can try': [forest(1100),
    warning('/objects', 'This maze has too many solid objects to look for open edges, gaps and low walls in it: look for them yourself.')],
  // The view
  'floors in one plane': [having((_, objects) => {
    Object.assign(objects[0]!, paint('#808080'))
    objects.push(floorAt('goal', 20, 20, 0, -40, paint('#ff0000')), box('mark', [2, 0.02, 2], [5, -0.01, 20], { ...PICTURE, ...paint('#ff0000') }))
  }),
  ...['goal', 'mark'].map((name, i) => warning(`/objects/${5 + i}`, `${name}: The floor flickers where this object and floor overlap, ` +
    'because both end at the same height: cut one of them back, or raise one by 0.05.'))],
  'the same image twice in one plane': [having((_, objects) => {
    objects[0]!.material = { map: 'assets/wall.jpg' }
    objects.push(floorAt('goal', 20, 20, 0, -40, { material: { map: 'assets/wall.jpg' } }))
  }),
  warning('/objects/5', 'goal: The floor flickers where this object and floor overlap, because both end at the same height: ' +
    'cut one of them back, or raise one by 0.05.')],
  // It is not named besides as a wall that the animal looks over, for there is floor behind it
  'an open platform with a hurdle': [{ name: 'Platform', objects: [floorAt('floor', 20, 100, 0, 0), box('hurdle', [20, 2, 3], [0, 1, -20])] }, leaves(10, 0)],
  'walls in metres': [having((_, objects) => { for (const wall of objects.slice(1)) { wall.geometry.height = 2.5; wall.position.y = 1.25 } }),
    ...['left', 'right', 'ahead', 'behind'].map((name, i) => warning(`/objects/${i + 1}`,
      `${name}: The animal looks over this wall and out of the maze, for its eye is 3.7 above the floor: raise its top from 2.5 to 5 or more.`))],
  'a lamp in the way': [plus(ball('lamp', 1, [0, 4, -20])), warning('/objects/5', `lamp: ${THROUGH_THE_EYE}`)]
}

describe('a mistake', () => {
  it.each(Object.entries(MISTAKES))('is named, and nothing else: %s', (_what, [maze, ...problems]) => {
    expect(check(maze)).toEqual(problems)
  })

  it('is named with all others of the file, at a place that is there', () => {
    const maze = having((maze, [floor, left, right, ahead]) => {
      Object.assign(maze, { skybox: 'none.exr', camera: { fov: '75' }, lights: [{ type: 'spot' }, { type: 'ambient', colour: 255 }] })
      floor.position.y = 0
      left.material = { color: 0, map: 'none.jpg' }
      right.geometry = { type: 'box', width: 1, height: 10, deph: 100 }
      ahead.rotation = { y: 1 }
      maze.objects.push({ geometry: { type: 'cone' } }, pillar('post', 1, 2.5, [0, 1.25, 0]))
    })
    expect(check(maze).map(({ pointer }) => pointer)).toEqual(['/skybox', '/camera/fov', '/lights/0/type', '/lights/1/colour',
      '/objects/1/material/color', '/objects/1/material/map', '/objects/2/geometry/deph', '/objects/5/geometry/type',
      '/objects/0', '/objects/6', '/objects/3/rotation'])
    for (const wrong of [maze, ...Object.values(MISTAKES).map(([maze]) => maze)]) {
      for (const { pointer } of check(wrong)) {
        const keys = pointer.split('/').slice(1).map(key => key.replaceAll('~1', '/').replaceAll('~0', '~'))
        expect(keys.reduce((block: any, key) => block?.[key], wrong), pointer).toBeDefined()
      }
    }
  })
})

// --- Mazes that are right ---

/** A maze of squares of 10 cm: '#' is a wall, 'S' the start, '.' floor */
function plan(...rows: string[]): Any {
  const z0 = rows.findIndex(row => row.includes('S')), x0 = rows[z0]!.indexOf('S')
  const squares = rows.flatMap((row, j) => [...row].map((square, i) => ({ square, x: 10 * (i - x0), z: 10 * (j - z0) })))
  return {
    name: 'Plan',
    objects: squares.filter(({ square }) => square !== ' ').map(({ square, x, z }, i) =>
      square === '#' ? box(`wall ${i}`, [10, 10, 10], [x, 5, z]) : floorAt(`floor ${i}`, 10, 10, x, z))
  }
}

/** Those that a wandering animal is sent through below */
const CLOSED: Record<string, Any> = {
  'a room': room(),
  'a T maze': plan('#######', '#.....#', '###.###', '  #.#  ', '  #S#  ', '  ###  '),
  'a plus maze': plan('  ###  ', '  #.#  ', '###.###', '#..S..#', '###.###', '  #.#  ', '  ###  '),
  'a ring': plan('######', '#....#', '#.##.#', '#.##.#', '#S...#', '######'),
  'a round arena of pillars': {
    name: 'Arena',
    objects: [pillar('floor', 45, 1, [0, -0.5, 0]), ...Array.from({ length: 36 }, (_, i) => (i * Math.PI) / 18)
      .map((angle, i) => pillar(`post ${i}`, 4, 10, [40 * Math.cos(angle), 5, 40 * Math.sin(angle)]))]
  },
  'a room of cubes': {
    name: 'Cubes',
    objects: [-20, -10, 0, 10, 20].flatMap(x => [-20, -10, 0, 10, 20].map(z =>
      box(`${x} ${z}`, [10, 10, 10], [x, Math.max(Math.abs(x), Math.abs(z)) === 20 ? 5 : -5, z])))
  },
  'a cellar under the floor': plus(box('cellar', [40, 1, 120], [0, -2.5, 0])),
  'a floor in pieces': having((_, objects) => {
    objects.splice(0, 1, floorAt('a', 20, 50, 0, 25), floorAt('b', 20, 49.5, 0, -25.25), floorAt('c', 20, 0.2, 0, -0.25))
  }),
  'a low step': plus(box('step', [20, 0.2, 20], [0, 0.1, -30])),
  'a step down': stepDown(1),
  'a low hurdle': plus(box('hurdle', [12, 2, 1], [-4, 1, -20])),
  'a window with a wall behind it': having((_, objects) => {
    objects[3] = box('sill', [20, 2, 1], [0, 1, -50.5])
    objects.push(box('view', [60, 20, 1], [0, 10, -80], PICTURE))
  }),
  'thin walls, and solid pictures on them': having((_, objects) => {
    objects[1] = box('left', [0.1, 10, 100], [-10.05, 5, 0])
    objects.push(box('cue', [0.2, 10, 6], [-9.9, 5, -20]), box('cue ahead', [6, 4, 0.1], [0, 3, -49.95]))
  }),
  'a lying pillar': plus(pillar('log', 1, 10, [0, 1, -20], { rotation: { z: Math.PI / 2 } })),
  'a turned wall': having((_, objects) => { objects[3] = box('ahead', [1, 10, 20], [0, 5, -50.5], { rotation: { x: 0, y: 1.5708, z: 0 } }) }),
  'turns that change nothing': having((_, objects) => {
    objects[1]!.rotation = { x: 0, y: 3.14159, z: 0 }
    objects.push(box('post', [2, 10, 2], [5, 5, -20], { rotation: { y: 1.5708 } }), pillar('pillar', 2, 10, [-5, 5, -20], { rotation: { y: 0.4 } }),
      ball('ball', 2, [0, 2, -30], { rotation: { x: 1, y: 2, z: 3 }, physics: PHYSICS }))
  })
}

const RIGHT: Record<string, Any> = {
  ...CLOSED,
  'a slab under the whole maze': having((_, objects) => { objects[0] = floorAt('slab', 200, 200, 0, 0) }),
  'floors that overlap but look alike, or under a wall': having((_, objects) => {
    objects[0] = floorAt('floor', 22, 100, 0, 0, paint('#808080'))
    objects.push(floorAt('more', 20, 60, 0, 0, paint('#808080')), floorAt('outside', 20, 60, 20, 0, paint('#ff0000')))
  }),
  'a platform with a kerb': having((_, objects) => { for (const wall of objects.slice(1)) { wall.geometry.height = 0.7; wall.position.y = 0.35 } }),
  'pictures on the walls': plus(box('left cue', [0.2, 4, 6], [-9.9, 5, -20], PICTURE), box('cue ahead', [6, 4, 0.2], [0, 5, -49.9], PICTURE)),
  'a thin solid sign above the animal': plus(box('sign', [10, 4, 0.2], [0, 8, -20])),
  'turned pictures behind the walls': plus(box('sign', [20, 10, 0.5], [30, 20, -60], { ...PICTURE, rotation: { x: 0.1, y: 0.7, z: 0 } }),
    pillar('tower', 5, 60, [-40, 30, 0], { ...PICTURE, rotation: { z: 0.2 } })),
  'a cone behind the walls': plus({ geometry: { type: 'cylinder', radiusTop: 0.1, radiusBottom: 10, height: 40 }, position: { x: 40, y: 20, z: 0 } }),
  'a round tower that stops short of a corner': plus(pillar('tower', 8, 40, [16, 20, 56], PICTURE)),
  'a ceiling and a lamp': plus(box('ceiling', [22, 1, 102], [0, 10.5, 0]), ball('lamp', 1, [0, 8, 0])),
  'colours of every kind': having((_, objects) => {
    ['#000000', '#0af', 'steelblue', 'rgb(10, 20, 30)', 0xffffff].forEach((color, i) => { objects[i]!.material = { color, metalness: 0, roughness: 0.5 } })
  }),
  'images, and no light but the sky': having((maze, [floor]) => {
    Object.assign(maze, { skybox: '/assets/sky.exr', lights: [] })
    floor.material = { map: 'assets/wall.jpg', repeat: { x: 0.2, y: 1 } }
  }),
  'lights of every kind': having(maze => {
    maze.lights = [{ type: 'ambient', color: '#ffffff', intensity: 1 }, { type: 'directional', position: { x: 5, y: 5, z: 5 }, castShadow: true },
      { type: 'point', color: 0xffffff, intensity: 300, position: { x: 0, y: 8, z: -20 }, distance: 50, decay: 2 }]
  }),
  'blocks for the other scenes of v0.3, and a note': having((maze, [floor]) => {
    Object.assign(maze, {
      _note: 'for the pilot', description: 'A room', basePath: 'mazes/Room/', renderer: { shadows: true }, fog: { enabled: false }, controls: { speed: 35 },
      camera: { fov: 90, position: { x: 0, y: 2, z: 0 }, near: 0.1, far: 1000 }, player: { radius: 0.5, position: { x: 0, y: 0.5, z: 0 } }
    })
    floor.physics = { enabled: true, type: 'static', shape: 'cuboid', friction: 0.8, restitution: 0 }
  }),
  'decoration on the floor': plus(box('mat', [10, 0.02, 10], [0, 0.01, -20], { physics: { enabled: false } }),
    box('block', [1, 1, 1], [3, 0.5, -20], { physics: null })),
  '400 pillars': forest(400),
  // Every tile is compared with all others, which must not take the 5 s that a test has
  'a floor of 2,025 tiles': having((_, objects) => {
    const middles = Array.from({ length: 45 }, (_, i) => 4 * (i - 22))
    objects.splice(0, 5, ...middles.flatMap((x, i) => middles.map((z, j) => floorAt(`${i} ${j}`, 4, 4, x, z, paint((i + j) % 2 ? '#fff' : '#000')))),
      ...[-91.5, 91.5].flatMap(at => [box(`x ${at}`, [3, 10, 186], [at, 5, 0]), box(`z ${at}`, [180, 10, 3], [0, 5, at])]))
  }),
  'a long track': {
    name: 'Track',
    objects: [floorAt('floor', 10, 2000, 0, -900), ...[-5.5, 5.5].map(x => box(`side ${x}`, [1, 20, 2000], [x, 10, -900])),
      ...[-1900.5, 100.5].map(z => box(`end ${z}`, [12, 20, 1], [0, 10, z]))]
  }
}

describe('a maze that is right', () => {
  it.each(Object.entries(RIGHT))('has no problem: %s', (_what, maze) => {
    expect(check(maze)).toEqual([])
  })

  it.each(allMazes())('in public/mazes, $name has no error', maze => {
    expect(checkMaze(readMaze(maze), () => true).filter(({ severity }) => severity === 'error')).toEqual([])
  })
})

// --- The ways out, in the physics of a session ---

const FRAMES_PER_S = 60
const FRAMES_PER_SAMPLE = 3

/** Whether an animal falls out of a maze within some time; `steer` gives the direction it goes in with each sample */
async function falls(maze: Any, seconds: number, steer: (x: number, z: number) => [number, number], cmPerS = 40): Promise<boolean> {
  const animal = await createBody(maze)
  for (let frame = 0; frame < seconds * FRAMES_PER_S && animal.place.y > -5; frame++) {
    if (frame % FRAMES_PER_SAMPLE === 0) {
      const at = animal.place
      const [dx, dz] = steer(at.x, at.z)
      const speed = cmPerS / (Math.hypot(dx, dz) || 1)
      animal.run({ x: dx * speed, y: null, z: dz * speed })
    }
    animal.step()
  }
  const fell = animal.place.y <= -5
  animal.free()
  return fell
}

/** A walk that turns a little with every sample, the same in every run */
function wandering(seed: number) {
  let state = seed, angle = 0
  return (): [number, number] => {
    state = (state * 48271) % 2147483647
    angle += (state / 2147483647 - 0.5) * 1.2
    return [Math.cos(angle), Math.sin(angle)]
  }
}

describe('the ways out', () => {
  it.each(Object.entries(CLOSED))('are none, and an animal that wanders for two minutes stays in: %s', async (what, maze) => {
    expect(await falls(maze, 120, wandering(what.length))).toBe(false)
  })

  it('are where the check says: an animal that goes there falls', async () => {
    const open = [...['a wall that is too short', 'a wall that hangs', 'a slot in the floor'].map(what => MISTAKES[what]![0] as Any),
      ...shippedMazes().filter(({ name }) => name === 'Hallway02' || name === 'Hallway_fog').map(readMaze),
      having((_, objects) => { objects.splice(1, 1) }), having((_, objects) => { objects[3]!.geometry.width = 18 })]
    for (const maze of open) {
      const [, x, z] = checkMaze(maze, () => true).map(({ message }) => /off the floor near x (\S+), z (\S+),/.exec(message)).find(Boolean)!.map(Number)
      let there = false // then on through the opening
      expect(await falls(maze, 20, (atX, atZ) => {
        there ||= Math.hypot(x! - atX, z! - atZ) < 1.5
        return there ? [x!, z!] : [x! - atX, z! - atZ]
      }, 10), `${maze.name}: ${x}, ${z}`).toBe(true)
    }
  })

  it('are none in the maze that authors copy, also for an animal that runs straight at its walls', async () => {
    const maze = readMaze(allMazes().find(({ name }) => name === 'LCorridor')!)
    const ahead = (): [number, number] => [0, -1]
    const roundTheCorner = (x: number, z: number): [number, number] => z > -70 && x < 1 ? [0, -1] : [1, 0]
    for (let cmPerS = 40; cmPerS <= 80; cmPerS += 2) {
      for (const way of [ahead, roundTheCorner]) expect(await falls(maze, 5, way, cmPerS), `${way.name} at ${cmPerS} cm/s`).toBe(false)
    }
  })

  it('lead under a floor of 1 cm if there is a deep step down from it', async () => {
    expect(await falls(stepDown(2), 60, wandering(1))).toBe(true)
  })

  it('begin with a gap of about 0.6, which an animal that runs at 40 cm/s squeezes through now and then', async () => {
    const gap = (width: number) => having((_, objects) => {
      objects.splice(3, 1, ...[-1, 1].map(side => box(`${side}`, [10 - width / 2, 10, 1], [side * (5 + width / 4), 5, -50.5])))
    })
    const widths = [0.5, 0.7, 0.9], speeds = [36, 37, 38, 39, 40, 41, 42]
    expect(widths.map(width => check(gap(width)).length)).toEqual([0, 1, 1])
    const through = await Promise.all(widths.map(width => Promise.all(speeds.map(speed => falls(gap(width), 3, () => [0, -1], speed)))))
    expect(through.map(falls => falls.some(Boolean))).toEqual([false, true, true])
  })
})

// --- The module and the command ---

describe('the module', () => {
  it('needs no DOM, no three.js and no Node: a page can show the problems', () => {
    const seen = new Set<string>()
    const visit = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      for (const { fileName } of ts.preProcessFile(readFileSync(file, 'utf8')).importedFiles) {
        expect(fileName, file).toMatch(/^\.\.?\//)
        visit(path.resolve(path.dirname(file), fileName))
      }
    }
    visit(path.join(REPO_ROOT, 'src', 'scenes', 'mazeCheck.ts'))
    expect([...seen].map(file => path.basename(file)).sort()).toEqual(['config.ts', 'mazeCheck.ts', 'physics.ts'])
  })

  it('knows every key that the scene reads, and no other', () => {
    const code = ['scenes/serial/PythonCustomScene.vue', 'compat/v0/scene.ts', 'compat/v0/physics.ts']
      .map(file => readFileSync(path.join(REPO_ROOT, 'src', file), 'utf8')).join('\n')
    const names: Record<string, string> = { config: 'sceneConfig', object: 'objConfig', geometry: 'objConfig.geometry' }
    const read = [...code.matchAll(/\b(sceneConfig|config|lightConfig|objConfig|object|geometry)((?:\??\.(?!ts\b)\w+)+)/g)]
      .map(([, block, keys]) => (names[block!] ?? block) + keys!.replaceAll('?', ''))
    // What begins with _ the program writes itself (src/services/mazeText.ts)
    const readIn = (block: string) => read.filter(name => name.startsWith(`${block}.`) && !/\._\w+$/.test(name))
      .map(name => name.slice(block.length + 1).split('.')[0]!)

    // The check answers an unknown key with those of its block
    const zzz = { zzz: 0 }
    const known = (maze: Any) => check({ name: 'x', objects: [], ...maze })
      .flatMap(({ message }) => /the keys here are (.*)\.$/.exec(message)?.[1]!.split(/, | and /) ?? [])
    const inLight = (more: Any) => known({ lights: [{ type: 'point', ...more }] })
    const inObject = (more: Any) => known({ objects: [{ geometry: { type: 'box', width: 1, height: 1, depth: 1 }, ...more }] })
    const blocks: Record<string, string[]> = {
      'sceneConfig': known(zzz),
      'sceneConfig.camera': known({ camera: zzz }),
      'lightConfig': inLight(zzz),
      'lightConfig.position': inLight({ position: { x: 0, y: 0, z: 0, ...zzz } }),
      'objConfig': inObject(zzz),
      'objConfig.geometry': ['box', 'sphere', 'cylinder'].flatMap(type => inObject({ geometry: { type, ...zzz } })),
      'objConfig.material': inObject({ material: zzz }),
      'objConfig.material.repeat': inObject({ material: { repeat: zzz } }),
      'objConfig.physics': inObject({ physics: zzz }),
      'objConfig.position': inObject({ position: zzz }),
      'objConfig.rotation': inObject({ rotation: zzz })
    }
    for (const [block, keys] of Object.entries(blocks)) {
      expect([...new Set(keys)].sort(), block).toEqual([...new Set(readIn(block))].sort())
    }
  })

  it('turns a box as three.js does', () => {
    const [width, height, depth] = [2, 4, 8]
    for (const x of [0, 1, 2, 3]) for (const y of [0, 1, 2, 3]) for (const z of [0, 1, 2, 3]) {
      const [rx, ry, rz] = [x, y, z].map(quarters => quarters * Math.PI / 2) as Place
      const mesh = new Mesh(new BoxGeometry(width, height, depth))
      mesh.rotation.set(rx, ry, rz)
      const size = new Box3().setFromObject(mesh, true).getSize(new Vector3()).toArray().map(Math.round)
      // The start is in it as long as it is not 0.3 beside or above the start
      const holdsStart = (axis: number, off: number) => {
        const at = [...V0_PLAYER.position] as Place
        at[axis]! += size[axis]! / 2 + off
        return check(plus(box('post', [width, height, depth], at, { rotation: { x: rx, y: ry, z: rz } }))).some(({ message }) => message === `post: ${INSIDE}`)
      }
      for (const axis of [0, 1, 2]) expect([holdsStart(axis, 0.29), holdsStart(axis, 0.31)], `${x} ${y} ${z}, axis ${axis}`).toEqual([true, false])
    }
  })

  it('takes for a colour what three.js does', () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const texts = ['SteelBlue', 'lightred', 'none', 'ffffff', '#ffffff', '#0Af', '#ffff', '0xffffff', 'rgb(1, 2, 3)', 'rgba(1,2,3,0.5)',
      'rgb(10%, 20%, 30%)', 'rgb(1, 2%, 3)', 'rgb(1 2 3)', 'RGB(1,2,3)', 'rgb(red)', 'hsl(120, 50%, 50%)', 'hsl(120, 50, 50)']
    for (const text of [...Object.keys(Color.NAMES), ...texts]) {
      const read = new Color(0.1, 0.2, 0.3).set(text).r !== 0.1 // it stays as it was if three.js cannot read the text
      expect(check(having((_, [, left]) => { Object.assign(left, paint(text)) })), text).toHaveLength(read ? 0 : 1)
    }
    quiet.mockRestore()
  })

  it('knows the numbers of the scene', () => {
    expect(EYE).toBeCloseTo(V0_PLAYER.position[1] + V0_RIG_HEIGHT + V0_CAMERA_HEIGHT_IN_RIG)
    expect(V0_POINT_LIGHT).toEqual({ distance: 50, decay: 2 })
  })
})

describe('npm run check:maze', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'three-maze-check-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  const run = (...names: string[]) => {
    const [node, ...args] = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).scripts['check:maze'].split(' ')
    expect(node).toBe('node')
    const { status, stdout, stderr } = spawnSync(process.execPath, [...args, ...names],
      { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, INIT_CWD: folder } })
    expect(stderr).toBe('')
    return { status, lines: stdout.trimEnd().split('\n') }
  }

  it('checks every maze of public/mazes if none is named', () => {
    const { lines } = run()
    expect(lines.filter(line => !line.startsWith(' ')).map(line => line.split(':')[0])).toEqual(allMazes().map(({ file }) => file))
    expect(lines.filter(line => line.startsWith('  error'))).toEqual([]) // an image that is not there, too
  })

  it('ends without an error code if there are only warnings', () => {
    const { status, lines } = run('Hallway04', 'Hallway_fog')
    expect(status).toBe(0)
    expect(lines.slice(0, 2)).toEqual(['public/mazes/Hallway04/Hallway04.json: ok', 'public/mazes/Hallway_fog/Hallway_fog.json: 2 warnings'])
  })

  it('takes names, files and folders, looks for images letter by letter, and says what it cannot read', () => {
    mkdirSync(path.join(folder, 'Room', 'assets'), { recursive: true })
    const maze = having((_, objects) => {
      ['./assets/a.jpg', 'assets/A.jpg', '/assets/Chess_Pattern.jpg', '../b.jpg', 'assets'].forEach((map, i) => { objects[i]!.material = { map } })
      objects.push(...['@/assets/Chess_Pattern.jpg', 'https://example.org/a.jpg', '/assets/a.jpg'].map((map, i) =>
        box(`sign ${i}`, [2, 2, 1], [0, 8, -20 - i], { ...PICTURE, material: { map } })))
    })
    for (const file of ['Room/assets/a.jpg', 'b.jpg', 'broken.json']) writeFileSync(path.join(folder, file), '{\n  "name": "x",\n}')
    writeFileSync(path.join(folder, 'Room', 'Room.json'), `\uFEFF${JSON.stringify(maze)}`)

    const { status, lines } = run('Hallway01', 'Room', 'broken.json', 'Hallway4')
    expect(status).toBe(1)
    expect(lines).toEqual([
      'public/mazes/Hallway01/Hallway01.json: ok',
      'Room: 4 errors',
      `  error    /objects/1/material/map  left: ${noFile('assets/A.jpg', PLAIN)}`,
      `  error    /objects/3/material/map  ahead: ${noFile('../b.jpg', PLAIN)}`,
      `  error    /objects/4/material/map  behind: This must be the path of a JPG, PNG or WebP image, and ${PLAIN}.`,
      `  error    /objects/7/material/map  sign 2: ${noFile('/assets/a.jpg', PLAIN)}`,
      'broken.json: 1 error',
      expect.stringMatching(/^ {2}error {4}the file {2}This is not JSON: .*\(line 3 column 1\)$/),
      'Hallway4: 1 error',
      expect.stringContaining('  error    the file  There is no file Hallway4, and public/mazes has neither Hallway4/Hallway4.json nor ' +
        'Hallway4.json. Its mazes are Example01, ')
    ])
  })
})
