// The cross maze that asks what an animal has learned: a place or a turn (Tolman, Ritchie & Kalish 1946). It
// starts in the south or in the north arm, drawn for every trial. In the first block the reward is always in
// the east, whichever way the mouse has to turn; in the second it is always to its right, wherever that is.
// Rats need the hippocampus to go by the place and the dorsolateral striatum to go by the turn (Packard &
// McGaugh 1996), and the medial prefrontal cortex to change from one to the other (Ragozzino, Detrick &
// Kesner 1999).
//
// The four arms are one and the same, turned: walls, floor and the specks on it; and the floor in the middle
// looks the same from all four. So only the sky tells them apart. It has four dark shapes, all of them equally
// high and wide, and each stands between two arms. Behind
// the arm with the reward a shape would be a beacon: to run to it takes no knowledge of the place, and rats
// learn such a thing with the caudate nucleus and without the fornix (Packard & McGaugh 1992). Here a mouse
// that runs to a shape comes to stand between two arms, and has to know on which side of it the reward is.
//
// The walls end 1.8 cm above the eye. In the direction of a shape that is 12 degrees up for a mouse in the
// middle of an arm, and the shapes reach from 7 to 41 degrees: it sees all four of them there, and beside a wall
// still those over the other one.
//
// Tolman, Ritchie & Kalish 1946, J Exp Psychol 36:221, doi:10.1037/h0060262
// Packard & McGaugh 1992, Behav Neurosci 106:439, doi:10.1037/0735-7044.106.3.439
// Packard & McGaugh 1996, Neurobiol Learn Mem 65:65, doi:10.1006/nlme.1996.0007
// Ragozzino, Detrick & Kesner 1999, J Neurosci 19:4585, doi:10.1523/JNEUROSCI.19-11-04585.1999
import type { Id, SceneNode, State, Task } from '../../../src/experiment/types.ts'
import {
  floorBox, rect, spawnAt, turnedGroup, wallBehind, zoneInArm,
} from '../../../src/designer/generators/scene.ts'
import type { CueSky } from '../../../src/designer/skies/index.ts'
import {
  createLooks, defineDesign, endTrial, go, reward, set, speckled, startTimer, startTrial, when,
} from '../helpers.ts'
import { specksAllRound } from '../worlds.ts'

const ARM = 48, HALF = 6, END = HALF + ARM
const WALLS = { height: 5.5, thickness: 1 }
const GOAL = 12
/** The floor and the specks on it. */
const FLOOR = ['#7d7a73', '#969289'] as const

/** The arms with the headings that look into them from the middle. */
const ARMS = [
  { name: 'north', heading: 0 }, { name: 'east', heading: -90 },
  { name: 'south', heading: 180 }, { name: 'west', heading: 90 },
] as const
/** The shapes with their directions, each half way between two arms. */
const SHAPES = [
  { shape: 'bars', azimuth: 45 }, { shape: 'triangle', azimuth: -45 },
  { shape: 'cross', azimuth: -135 }, { shape: 'disc', azimuth: 135 },
] as const
const SKY: CueSky = {
  zenith: '#8296a3', horizon: '#e3dccb', ground: '#8f8a7c', nadir: '#5f5b51',
  cues: SHAPES.map(cue => ({ ...cue, elevation: 24, width: 34, height: 34, color: '#2f3a44' })),
}

/** An arm as it lies to the north, turned to its place. Its right wall closes the corner to the next arm. */
function arm({ name, heading }: (typeof ARMS)[number]): SceneNode {
  const outside = HALF + WALLS.thickness
  return turnedGroup(`${name}Arm`, heading, [
    floorBox(`${name}Floor`, rect(-outside, -END - 1, outside, -outside), 'floor'),
    wallBehind(`${name}Left`, [-HALF, -outside], [-HALF, -END - 1], WALLS, 'walls'),
    wallBehind(`${name}Right`, [HALF, -END], [HALF, -HALF], WALLS, 'walls'),
    wallBehind(`${name}Wall`, [-HALF, -END], [outside, -END], WALLS, 'walls'),
  ])
}

/** Black for some seconds after a trial; the next one begins in the dark. */
const dark = (seconds: number): State => ({
  entry: [{ display: 'blank' }, { freeze: true }, startTimer('interval', seconds)],
  on: { 'timer:interval': [go('setOut')] },
})
const right = (choice: Id) => go('pause', set({ choice }), reward(60), endTrial('correct'))
const wrong = (choice: Id) => go('timeOut', set({ choice }), endTrial('error'))

const task: Task = {
  variables: { choice: { enum: ['none', ...ARMS.map(({ name }) => name)], initial: 'none', resetEachTrial: true } },
  guards: {
    fromSouth: { factor: 'startArm', eq: 'south' },
    byPlace: { param: 'rule', eq: 'place' },
    // The east is right by its place; by the turn it is so only for a mouse that comes from the south
    eastIsRight: { any: ['byPlace', 'fromSouth'] },
  },
  trials: {
    seed: 21, seedPerSession: true,
    factors: { startArm: { balancedShuffle: ['south', 'north'] } },
    blocks: [
      { id: 'place', trials: 60, params: { rule: 'place' } },
      { id: 'response', trials: 60, params: { rule: 'response' } },
    ],
  },
  stateMachine: {
    initial: 'setOut',
    states: {
      // Where a trial starts is known only once it has started: it does so before the world is seen
      setOut: {
        entry: [{ display: 'blank' }, { freeze: true }, startTrial],
        always: [when('fromSouth', 'run', { teleport: 'start' }), go('run', { teleport: 'startNorth' })],
      },
      run: {
        entry: [{ display: 'on' }, { freeze: false }],
        on: {
          'enter:eastEnd': [{ if: 'eastIsRight', ...right('east') }, wrong('east')],
          'enter:westEnd': [{ if: 'eastIsRight', ...wrong('west') }, right('west')],
          // Straight on, into the other start arm, is wrong; back into one's own is not a choice
          'enter:northEnd': [{ if: 'fromSouth', ...wrong('north') }],
          'enter:southEnd': [{ if: { not: 'fromSouth' }, ...wrong('south') }],
        },
      },
      pause: dark(3),
      timeOut: dark(8),
    },
  },
  end: { maxDuration: 5400 },
  record: { perTrial: ['rule', 'startArm', 'choice'] },
}

export default defineDesign({
  id: 'plus-maze',
  title: 'Plus maze, place or response',
  lead: 'The mouse starts in the south or the north arm and finds the reward by its place, later by the turn it '
    + 'takes.',
  about: 'Tolman\u2019s cross maze: animals that know the place turn right from one side and left from the other, '
    + 'animals that learned a response always turn the same way. In rats the first takes the hippocampus and '
    + 'the second the striatum; after 60 trials the rule changes from the one to the other. The landmarks stand '
    + 'between the arms, so none of them marks the reward.',
  family: 'Choices',
  order: 2,
  words: [
    'cross maze', 'place learning', 'response learning', 'strategy', 'striatum', 'hippocampus', 'landmarks',
    'rule switch',
  ],
  view: { at: [-4, 16], heading: -35 },
  build() {
    const looks = createLooks(), outside = HALF + WALLS.thickness
    looks.material('floor', speckled(...FLOOR))
    specksAllRound(looks, 'middle', FLOOR, 2 * outside, 4)
    looks.material('walls',
      { kind: 'stripes', period: WALLS.height, orientation: 0, duty: 0.16, colors: ['#a8a499', '#56544e'] })
    return {
      worlds: {
        maze: {
          fall: 'none',
          environment: { background: '#a9a8a5', skybox: looks.sky('four-shapes', SKY) },
          textures: looks.textures,
          materials: looks.materials,
          objects: [
            floorBox('middleFloor', rect(-outside, -outside, outside, outside), 'middle'), ...ARMS.map(arm),
          ],
          spawns: { start: spawnAt(0, END - 6), startNorth: spawnAt(0, 6 - END, 180) },
          zones: Object.fromEntries(ARMS.map(({ name, heading }) =>
            [`${name}End`, zoneInArm(heading, 2 * HALF, END - GOAL, END, WALLS.height)])),
        },
      },
      task,
      images: looks.images,
      version: '1.1',
    }
  },
})
