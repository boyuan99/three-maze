// Three rooms in a row, each a world of its own; the animal walks from one into the next through a dark
// doorway, and back: connected places, and the change of a map at a threshold. Rooms that look alike may be
// mapped alike: a part of the place cells had like fields in two boxes joined by a corridor (Skaggs &
// McNaughton 1998), most of them in all of four compartments (Spiers et al. 2015). The rooms here differ, so
// that every threshold leads into another place.
//
// The rooms differ in form, size and colour, and in the thing beside which the reward lies: a grey square
// one with a striped column, a blue octagon with a ball, and a long red one with a flight of steps. Every
// visit to a room is a trial and is worth one reward: to get the next one the animal has to go into another
// room. Nothing is ever blank and the animal is never held: it walks through all of it.
//
// The clock ends the session, after 45 minutes, and not a number of visits: an animal that finds the doors
// before it finds the rewards goes through sixty of them in two minutes, and has learned nothing yet.
//
// A door is an opening into a black passage of 20 cm. Twelve centimetres into it, where nothing can be seen
// any more, a cut puts the animal into the passage of the next room, 7 cm before its mouth: there is light
// ahead, and the room opens as it walks out. The doors are called alike in all rooms (`farDoor` ahead,
// `nearDoor` behind), and each room says in its taskParams which room lies behind them: `next` and
// `previous`. So two states are enough for every change, and a fourth room needs no change of the task. The
// spawns `nearDoor` and `farDoor` stand 5 cm before the zone of their door: whoever turns round in the
// passage walks back into the room it came from, but nobody does so by a step back.
//
// Skaggs & McNaughton 1998, J Neurosci 18:8455, doi:10.1523/JNEUROSCI.18-20-08455.1998
// Spiers et al. 2015, Cereb Cortex 25:10, doi:10.1093/cercor/bht198
import type { Color, Id, SceneNode, Spawn, Task, Vec2, World, Zone } from '../../../src/experiment/types.ts'
import { colorOf, lightOf } from '../../../src/designer/generators/color.ts'
import type { Rgb } from '../../../src/designer/generators/color.ts'
import {
  backedCorner, floorBox, group, outward, rect, spawnAt, tidy, wallBehind, wallOn, zoneOver,
} from '../../../src/designer/generators/scene.ts'
import { ACCENT, createLooks, defineDesign, endTrial, go, GREY, reward, startTrial } from '../helpers.ts'
import type { Looks } from '../helpers.ts'
import { ball, block, changeWorld, column, evenSky, LIGHT_FROM_ABOVE, LIT, shaded, terrazzo } from '../worlds.ts'
import type { Images } from '../worlds.ts'

const WALL = { height: 14, thickness: 1 }
/**
 * A door: its free width and height, the length of the passage behind it, that of the zone at its end, and
 * how far from the mouth an animal stands that has come through it.
 */
const DOOR = { width: 9, height: 7.5, passage: 20, zone: 8, arrival: 7 }
const D = DOOR.width / 2

/** Where a door is: in the far wall, at z = -half, or in the near one, at z = half. */
type Side = 'far' | 'near'
const outwards = (side: Side) => (side === 'far' ? -1 : 1)

/** The black passage behind a door, from the outer face of the wall on. */
function passage(side: Side, half: number): SceneNode {
  const s = outwards(side), from = s * (half + 1), to = from + s * DOOR.passage, id = `${side}Passage`
  const size = { height: DOOR.height, thickness: 1 }
  return group(id, [
    floorBox(`${id}Floor`, rect(-D - 1, Math.min(from, to + s), D + 1, Math.max(from, to + s)), 'dark'),
    wallOn(`${id}Left`, [-D - 0.5, from], [-D - 0.5, to], size, 'dark'),
    wallOn(`${id}Right`, [D + 0.5, from], [D + 0.5, to], size, 'dark'),
    wallOn(`${id}End`, [-D - 1, to + s / 2], [D + 1, to + s / 2], size, 'dark'),
    block(`${id}Roof`, [0, (from + to + s) / 2], [DOOR.width + 2, 1, DOOR.passage + 1], 'dark', { on: DOOR.height }),
  ])
}

/** A wall from x = -reach to reach with a door in its middle, and a frame around the door. */
function doorWall(side: Side, half: number, reach: number): SceneNode[] {
  const s = outwards(side), z = s * (half + 0.5), over = { height: WALL.height - DOOR.height, thickness: 1 }
  /** A strip of the frame, 0.3 cm before the wall: only to be looked at. */
  const strip = (part: string, x: number, [w, h]: Vec2, on: number) =>
    block(`${side}Frame${part}`, [x, s * (half - 0.15)], [w, h, 0.3], 'frame', { on, collider: 'none' })
  return [
    wallOn(`${side}WallLeft`, [-reach, z], [-D, z], WALL, 'wall'),
    wallOn(`${side}WallRight`, [D, z], [reach, z], WALL, 'wall'),
    { ...wallOn(`${side}Lintel`, [-D, z], [D, z], over, 'lintel'), base: DOOR.height },
    group(`${side}Frame`, [
      strip('Left', -D - 0.6, [1.2, DOOR.height], 0), strip('Right', D + 0.6, [1.2, DOOR.height], 0),
      strip('Top', 0, [DOOR.width + 2.4, 1.2], DOOR.height),
    ]),
  ]
}

/** The walls of a rectangular room; `doors` says which of its short sides have one. */
function rectangle(width: number, half: number, doors: Side[]): SceneNode[] {
  const x = width / 2
  const across = (side: Side): SceneNode[] => {
    const z = outwards(side) * (half + 0.5)
    return doors.includes(side) ? doorWall(side, half, x + 1)
      : [wallOn(`${side}Wall`, [-x - 1, z], [x + 1, z], WALL, 'wall')]
  }
  return [
    ...across('far'), ...across('near'),
    wallOn('leftWall', [-x - 0.5, half], [-x - 0.5, -half], WALL, 'wall'),
    wallOn('rightWall', [x + 0.5, -half], [x + 0.5, half], WALL, 'wall'),
  ]
}

/** The walls of an eight-sided room with a door in its far and one in its near side. */
function octagon(half: number): SceneNode[] {
  const radius = half / Math.cos(Math.PI / 8), reach = tidy(radius * Math.sin(Math.PI / 8))
  /** The corners to the right, from the one on the left of the far side on. */
  const heading = (i: number) => 22.5 - 45 * i, corner = (i: number): Vec2 => outward(heading(i), radius)
  return [
    ...doorWall('far', half, reach), ...doorWall('near', half, reach),
    ...[1, 2, 3, 5, 6, 7].map(i => wallBehind(`side${i}`, corner(i), corner(i + 1), WALL, 'wall')),
    group('posts', Array.from({ length: 8 }, (_, i) =>
      backedCorner(`post${i + 1}`, corner(i), outward(heading(i), 1), WALL, 'wall'))),
  ]
}

interface Room {
  /** Half the way from the near wall to the far one, and half the width of the floor, cm. */
  half: number
  floorHalf: number
  doors: Side[]
  walls: SceneNode[]
  wall: Color
  floor: Color[]
  /** What the reward lies beside, and where that is. */
  thing(looks: Looks): SceneNode
  reward: Vec2
  behind: { next?: Id, previous?: Id }
}

const ROOMS: Record<Id, Room> = {
  greyRoom: {
    half: 27, floorHalf: 28, doors: ['far'], walls: rectangle(54, 27, ['far']),
    wall: '#d6d2c8', floor: ['#a39f95', '#b9b5aa', '#8e8a81', '#aeaaa0'],
    thing(looks) {
      const colors: [Color, Color] = [GREY.chalk, GREY.graphite]
      looks.material('stripes', { kind: 'stripes', period: 4, orientation: 0, colors }, LIT)
      return column('stripedColumn', [-17, -8], 3.5, 13, 'stripes')
    },
    reward: [-15, -6], behind: { next: 'blueRoom' },
  },
  blueRoom: {
    half: 32, floorHalf: 35, doors: ['far', 'near'], walls: octagon(32),
    wall: '#6f8aa3', floor: ['#7e8890', '#949ea6', '#6b757d', '#8a949c'],
    thing(looks) {
      looks.material('chalk', { kind: 'plain', color: GREY.chalk }, LIT)
      const at: Vec2 = [17, -8]
      return group('ballOnFoot', [column('ballFoot', at, 2.5, 4, 'chalk'), ball('ball', at, 5, 'chalk', { on: 4 })])
    },
    reward: [15, -6], behind: { previous: 'greyRoom', next: 'redRoom' },
  },
  redRoom: {
    half: 45, floorHalf: 20, doors: ['near'], walls: rectangle(38, 45, ['near']),
    wall: '#a8654a', floor: ['#94867a', '#aa9c90', '#7f7267', '#a09286'],
    thing(looks) {
      looks.material('sand', { kind: 'plain', color: ACCENT.sand }, LIT)
      return group('steps', [0, 1, 2].map(i =>
        block(`step${i + 1}`, [0, -36.5 - 3 * i], [16 - 4 * i, 3 + 3 * i, 3], 'sand')))
    },
    reward: [0, -30], behind: { previous: 'blueRoom' },
  },
}

function build(room: Room, images: Images): World {
  const { half, floorHalf, doors, walls, wall, floor, thing, reward: [rx, rz], behind } = room
  const looks = createLooks(images)
  shaded(looks, 'wall', wall)
  // Over a door the wall has only its upper half, whose light is a little less than that of its top
  looks.material('lintel', { kind: 'plain', color: colorOf(lightOf(wall).map(light => 0.965 * light) as Rgb) }, LIT)
  looks.material('frame', { kind: 'plain', color: GREY.graphite }, LIT)
  // Not lit by any lamp: black from every side
  looks.material('dark', { kind: 'plain', color: '#0c0c0b' })
  terrazzo(looks, 'floor', floor, 8)
  const spawns: Record<Id, Spawn> = { start: spawnAt(0, half - 12) }
  const zones: Record<Id, Zone> = { reward: zoneOver(rect(rx - 8, rz - 8, rx + 8, rz + 8), WALL.height) }
  for (const side of doors) {
    const s = outwards(side), end = half + 1 + DOOR.passage, ends = [s * (end - DOOR.zone), s * end]
    spawns[`${side}Door`] = spawnAt(0, s * (half + 1 + DOOR.arrival), side === 'far' ? 180 : 0)
    zones[`${side}Door`] = zoneOver(rect(-D, Math.min(...ends), D, Math.max(...ends)), DOOR.height)
  }
  return {
    fall: 'none',
    environment: { background: GREY.stone, skybox: evenSky(looks, '#a9b2b6', '#e4e4df') },
    lights: LIGHT_FROM_ABOVE,
    textures: looks.textures, materials: looks.materials,
    objects: [
      floorBox('floor', rect(-floorHalf, -half - 1, floorHalf, half + 1), 'floor'),
      group('walls', walls), thing(looks), ...doors.map(side => passage(side, half)),
    ],
    spawns, zones, taskParams: { ...behind },
  }
}

/** What a door does: the visit is over, and the animal is in the next room or in the one before. */
const throughDoors = (outcome: Id) => ({
  'enter:farDoor': [go('nextRoom', endTrial(outcome))], 'enter:nearDoor': [go('previousRoom', endTrial(outcome))],
})

const task: Task = {
  stateMachine: {
    initial: 'visit',
    states: {
      visit: {
        entry: [startTrial],
        on: { 'enter:reward': [go('rewarded', reward(70))], ...throughDoors('noReward') },
      },
      rewarded: { on: throughDoors('rewarded') },
      nextRoom: changeWorld({ world: { param: 'next' }, spawn: 'nearDoor' }, 'visit'),
      previousRoom: changeWorld({ world: { param: 'previous' }, spawn: 'farDoor' }, 'visit'),
    },
  },
  end: { maxDuration: 2700 },
}

export default defineDesign({
  id: 'three-rooms',
  title: 'Three rooms',
  lead: 'The mouse walks through dark doorways from a grey room into a blue and a red one and back, '
    + 'with one reward in every room it comes into.',
  about: 'Connected environments: how a map changes at a door, what the rooms have in common, '
    + 'and what comes back with the room.',
  family: 'Several worlds',
  order: 11,
  words: [
    'rooms', 'doors', 'doorway', 'connected environments', 'compartments', 'event boundary', 'remapping',
    'exploration',
  ],
  switching: 'at every door',
  picture: { world: 'blueRoom', without: ['nearPassage', 'farPassage', 'nearLintel', 'nearFrame', 'posts'] },
  view: { world: 'redRoom', at: [0, 52] },
  build() {
    const images = {}
    const worlds = Object.fromEntries(Object.entries(ROOMS).map(([id, room]) => [id, build(room, images)]))
    return { worlds, task, images, version: '1.1' }
  },
})
