// One track in two contexts, A, B and A again, run as laps: a test of remapping. When the surroundings
// change, place cells fire at other places (Muller & Kubie 1987; on a virtual track Sheffield, Adoff &
// Dombeck 2017) or at the same places with another rate (Leutgeb et al. 2005).
//
// What stays the same is everything the animal does: the length and the width of the track, where it
// starts, where the reward is, and the blank interval between two laps. What changes is everything it
// sees: the patterns on the walls, the towers behind them, the floor and the sky. Each of the four stretches
// of the walls has a pattern of its own, so that every place of the track can be told from every other in
// either context.
//
// To a mouse both contexts are equally light, within 3 %: the walls, the floor, and the view ahead over a
// whole run (test/frontend/designer/gallery/light.test.ts). Their green and their blue are the same on
// average, and only the red is not, for which mice have no cones (Jacobs, Williams & Fenwick 2004); it
// makes B warm for a person, and a little lighter. To the sides and behind, where screens may reach on a rig,
// the photographed skies differ by up to a tenth. So a change of activity is not one of brightness, provided
// that the display of the rig has been measured.
//
// The change is a cut inside the ordinary interval between two laps. The animal gets no other sign of it:
// after the 15th lap it is dark for two seconds, as always, and then it stands in the other context. The
// return to A tells remapping from drift: what comes back with the context was remapping.
//
// Muller & Kubie 1987, J Neurosci 7:1951, doi:10.1523/JNEUROSCI.07-07-01951.1987
// Leutgeb et al. 2005, Science 309:619, doi:10.1126/science.1114037
// Sheffield, Adoff & Dombeck 2017, Neuron 96:490, doi:10.1016/j.neuron.2017.09.029
// Jacobs, Williams & Fenwick 2004, Vision Res 44:1615, doi:10.1016/j.visres.2004.01.016
import type { Color, Id, SceneNode, Task, World } from '../../../src/experiment/types.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import {
  floorBox, group, pick, rect, spawnAt, stretch, wallsAlong, zoneOver,
} from '../../../src/designer/generators/scene.ts'
import { createLooks, defineDesign, endTrial, go, GREY, reward, startTrial, when } from '../helpers.ts'
import { block, changeWorld, column, count, interval, LIGHT_FROM_ABOVE, LIT, NEXT, shaded, SHOW } from '../worlds.ts'
import type { Images } from '../worlds.ts'

const LENGTH = 180, WIDTH = 14, END = LENGTH / 2, W = WIDTH / 2
/** Four stretches of six periods each; the walls are one period high, so that no figure is cut off. */
const STRETCHES = ['first', 'second', 'third', 'fourth'], STRETCH = LENGTH / 4, PERIOD = 7.5
const WALL = { height: PERIOD, thickness: 1 }
/** The period of slanted bars that meet the floor every PERIOD cm. */
const SLANTED = 5.3033

interface Context {
  sky: string
  /** By how much it is turned to the left, degrees. */
  skyYaw: number
  /** The patterns of the four stretches, from the start to the reward. */
  walls: PatternSpec[]
  floor: PatternSpec
  /** Of the plain walls behind the start and behind the reward; the towers have the second one too. */
  start: Color
  end: Color
  /** Behind the walls, on alternate sides; those of B stand where A has none. */
  towers: SceneNode[]
  next: Id
}

// Mixed for a mouse (../light.ts): over the four walls, and on the floors square for bar, the green and the blue
// of both contexts are the same, and the red is not
const COOL: [Color, Color] = ['#dee5d9', '#234a3e'], WARM: [Color, Color] = ['#f5e4d9', '#6b4430']

/** A tower at each of the three places where two stretches meet, the first one on the given side. */
const towers = (firstSide: 1 | -1, tower: (id: Id, side: number, z: number) => SceneNode): SceneNode[] =>
  [45, 0, -45].map((z, i) => tower(`tower${i + 1}`, i % 2 === 0 ? firstSide : -firstSide, z))

const CONTEXTS: Record<Id, Context> = {
  contextA: {
    sky: 'clouds-noon', skyYaw: -35,
    walls: [
      { kind: 'grating', period: PERIOD, colors: COOL },
      { kind: 'dots', period: 22.5, diameter: 3, coverage: 0.28, seed: 2, colors: COOL },
      { kind: 'grating', period: SLANTED, orientation: 45, colors: COOL },
      { kind: 'checker', period: PERIOD, colors: COOL },
    ],
    floor: { kind: 'checker', period: 4, colors: ['#8c9a8a', '#a1af9e'] },
    start: COOL[0], end: COOL[1],
    towers: towers(-1, (id, side, z) => block(id, [side * (W + 4), z], [4, 18, 4], 'towers', { on: -1 })),
    next: 'contextB',
  },
  contextB: {
    sky: 'sunset', skyYaw: 5,
    walls: [
      { kind: 'stripes', period: PERIOD / 2, orientation: 0, duty: 0.5, colors: WARM },
      { kind: 'triangles', period: PERIOD, colors: WARM },
      { kind: 'grating', period: SLANTED, orientation: 135, colors: WARM },
      { kind: 'rings', period: PERIOD, rings: 1, colors: WARM },
    ],
    floor: { kind: 'stripes', period: 4, orientation: 0, duty: 0.5, colors: ['#b29a8a', '#c9af9e'] },
    start: WARM[0], end: WARM[1],
    towers: towers(1, (id, side, z) => column(id, [side * (W + 5), z], 3, 16, 'towers', { on: -1 })),
    next: 'contextA',
  },
}

function track(context: Context, images: Images): World {
  const looks = createLooks(images)
  STRETCHES.forEach((name, i) => looks.material(name, context.walls[i]!, LIT))
  looks.material('floor', context.floor, LIT)
  shaded(looks, 'startWall', context.start)
  shaded(looks, 'endWall', context.end)
  looks.material('towers', { kind: 'plain', color: context.end }, LIT)
  const side = (which: 'Left' | 'Right') => STRETCHES.map(name => stretch(`${name}${which}`, name, STRETCH))
  const walls = wallsAlong([[-W, -END], [W, -END], [W, END], [-W, END]], [
    [stretch('endWall', 'endWall')], side('Right').reverse(), [stretch('startWall', 'startWall')], side('Left'),
  ], WALL)
  return {
    fall: 'none',
    environment: { background: GREY.stone, skybox: { ...looks.sky(context.sky), yaw: context.skyYaw } },
    lights: LIGHT_FROM_ABOVE,
    textures: looks.textures, materials: looks.materials,
    objects: [
      floorBox('floor', rect(-W - 1, -END - 1, W + 1, END + 1), 'floor'),
      ...STRETCHES.map(name => group(name, pick(walls, `${name}Left`, `${name}Right`))),
      ...pick(walls, 'startWall', 'endWall'),
      group('towers', context.towers),
    ],
    spawns: { start: spawnAt(0, END - 6) },
    zones: { reward: zoneOver(rect(-W, -END, W, -END + 15), WALL.height) },
    taskParams: { next: context.next },
  }
}

const task: Task = {
  variables: { laps: { initial: 0 } },
  guards: { worldDone: { var: 'laps', ge: 15 } },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [...SHOW, startTrial],
        on: { 'enter:reward': [go('interval', reward(70), count('laps'), endTrial('rewarded'))] },
      },
      interval: interval(2, [when('worldDone', 'changeWorld'), go('run')], { backTo: 'start' }),
      changeWorld: changeWorld({ world: NEXT }, 'run', [{ set: { laps: 0 } }]),
    },
  },
  end: { maxTrials: 45, maxDuration: 3600 },
  record: { perTrial: ['laps'] },
}

export default defineDesign({
  id: 'context-a-b-a',
  title: 'Contexts A, B, A',
  lead: 'The mouse runs 15 laps on a track, 15 on one that looks different in everything, and 15 on the first again.',
  about: 'A standard test of remapping: which cells change their fields with the context, '
    + 'and which fields come back with it. Both contexts are equally light to a mouse.',
  family: 'Several worlds',
  order: 1,
  words: ['context', 'remapping', 'global remapping', 'place cells', 'ABA', 'linear track', 'laps', 'blocks'],
  switching: 'after 15 laps',
  view: { world: 'contextB' },
  build() {
    const images = {}
    const worlds = Object.fromEntries(Object.entries(CONTEXTS).map(([id, context]) => [id, track(context, images)]))
    return { worlds, task, images, version: '1.1' }
  },
})
