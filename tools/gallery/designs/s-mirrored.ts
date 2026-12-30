// The S-shaped track between walls, and after 15 laps its mirror image: is a run that the animal knows steered by
// what it sees, or carried out by heart? Rats that knew a maze by heart ran with all their strength into the ends of
// its alleys when these had been made shorter; and when they were made longer again, tried to turn through the wall
// where the opening had been (Carr & Watson 1908). The mirror image asks the same of the side. In a water maze it
// makes rats unlearn one way and learn another (Williams et al. 2022).
//
// Both worlds are the same but for left and right: the lengths, the patterns of the five stretches, the light, the
// way to the reward. To the last point the one shows what a mirror would show of the other, and the first lane is
// one and the same (test/frontend/designer/gallery/worlds.test.ts). So nothing tells a mouse of the change but the
// bend itself: it can make out which way that goes from about 35 cm before it. The change is a cut in the dark
// interval between two laps, which is as long as any other.
//
// What tells habit from steering in the recording is the first bend of the first lap after a change. Who runs by
// heart turns the ball to the old side and comes up against the wall. Who looks turns it to the new side at once,
// and the lap takes no longer than the one before. Later changes show how soon an animal learns to look. Of a cell
// one asks what of its activity goes with the mirror. In the retrosplenial cortex of rats it went by the progress
// along a route, by the place in the room and by turns to the left or to the right (Alexander & Nitz 2015): here
// the turns change sides, and the progress and the patterns do not.
//
// Only laps with a reward count for the change. One that takes more than 90 s ends without: a mouse that is stuck
// at a wall begins anew, in the same world.
//
// Carr & Watson 1908, J Comp Neurol Psychol 18:27, doi:10.1002/cne.920180103
// Alexander & Nitz 2015, Nat Neurosci 18:1143, doi:10.1038/nn.4058
// Williams et al. 2022, PLoS One 17:e0274007, doi:10.1371/journal.pone.0274007
import type { Color, Id, Task, World } from '../../../src/experiment/types.ts'
import { corridorAlong, zoneAlong } from '../../../src/designer/generators/bends.ts'
import type { Way } from '../../../src/designer/generators/bends.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import { floorBox, rect, spawnAt, stretch, tidy } from '../../../src/designer/generators/scene.ts'
import {
  ACCENT, cancelTimer, createLooks, defineDesign, endTrial, go, GREY, reward, set, startTimer, startTrial, when,
} from '../helpers.ts'
import { changeWorld, count, evenSky, interval, LIT, NEXT, shaded, SHOW, sunlight } from '../worlds.ts'
import type { Images } from '../worlds.ts'

/** Length of every lane and of every bend, cm. */
const PART = 60, RADIUS = tidy(PART / Math.PI)
const WIDTH = 12, WALL = { height: 10, thickness: 1 }
const INKS: { colors: [Color, Color] } = { colors: [GREY.chalk, ACCENT.plum] }
/**
 * What the stretches wear, from the start to the reward: patterns that are their own mirror images. In the bends
 * they are level and lead the eye round.
 */
const STRETCHES: ReadonlyArray<{ id: Id, look: PatternSpec }> = [
  { id: 'firstLane', look: { kind: 'grating', period: 7.5, ...INKS } },
  { id: 'firstBend', look: { kind: 'stripes', period: 5, duty: 0.4, ...INKS } },
  { id: 'middleLane', look: { kind: 'checker', period: 10, ...INKS } },
  { id: 'secondBend', look: { kind: 'stripes', period: 10, duty: 0.5, ...INKS } },
  { id: 'lastLane', look: { kind: 'rings', period: 10, rings: 1, ...INKS } },
]
const LENGTH = STRETCHES.length * PART

/** The S, or with -1 its mirror image. Both begin with the same lane; `hand` is the side of the first bend. */
function track(hand: 1 | -1, next: Id, images: Images): World {
  const looks = createLooks(images)
  const way: Way = {
    start: [-PART / 2, 0], heading: -90,
    legs: [
      { straight: PART }, { turn: 180 * hand, radius: RADIUS }, { straight: PART },
      { turn: -180 * hand, radius: RADIUS }, { straight: PART },
    ],
  }
  for (const { id, look } of STRETCHES) looks.material(id, look, LIT)
  looks.material('floor', { kind: 'checker', period: 6, colors: ['#8f8a86', '#a39e99'] }, LIT)
  shaded(looks, 'startWall', GREY.stone)
  shaded(looks, 'rewardWall', ACCENT.reward)
  const walls = corridorAlong(way, {
    width: WIDTH, ...WALL, nameOf: leg => STRETCHES[leg]!.id,
    dress: leg => ({ material: STRETCHES[leg]!.id, look: STRETCHES[leg]!.look }),
    start: stretch('startWall', 'startWall'), end: stretch('rewardWall', 'rewardWall'),
  })
  return {
    fall: 'none',
    environment: { background: GREY.stone, skybox: evenSky(looks, '#8c93ab', '#e4dfe0') },
    // From behind the start, for either hand the same: the wall of the first bend is lighter where the way goes on
    lights: sunlight([-100, 100, 0], { sun: 1.7, sky: 1.8 }),
    textures: looks.textures, materials: looks.materials,
    objects: [
      // 15 squares and a half deep: so it is its own mirror image as well
      { ...floorBox('floor', rect(-57, -46.5, 57, 46.5), 'floor'), position: [0, -0.5, tidy(-2 * RADIUS * hand)] },
      walls.left, walls.right, ...walls.ends,
    ],
    spawns: { start: spawnAt(6 - PART / 2, 0, -90) },
    zones: { reward: zoneAlong(way, LENGTH - 14, LENGTH, WIDTH, WALL.height) },
    taskParams: { next },
  }
}

const task: Task = {
  variables: { laps: { initial: 0 } },
  guards: { worldDone: { var: 'laps', ge: 15 } },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [...SHOW, startTrial, startTimer('lapTime', 90)],
        on: {
          'enter:reward': [
            go('interval', cancelTimer('lapTime'), reward(70), count('laps'), endTrial('rewarded')),
          ],
          'timer:lapTime': [go('interval', endTrial('tooSlow'))],
        },
      },
      interval: interval(2, [when('worldDone', 'changeWorld'), go('run')], { backTo: 'start' }),
      changeWorld: changeWorld({ world: NEXT }, 'run', [set({ laps: 0 })]),
    },
  },
  end: { maxTrials: 90, maxDuration: 3600 },
  record: { perTrial: ['laps'] },
}

export default defineDesign({
  id: 's-mirrored',
  title: 'S-shaped track and its mirror image',
  lead: 'The mouse runs along an S to its reward; after 15 laps the track is there as in a mirror, and every bend '
    + 'goes the other way.',
  about: 'Tells habit from steering: an animal that runs by heart turns to the old side at first, one that looks '
    + 'turns to the new side at once. And it shows which cells follow the turns and which the progress along the '
    + 'way, since nothing changes but left and right.',
  family: 'S-shaped tracks',
  order: 3,
  words: [
    's-shaped', 's-track', 's-maze', 'mirror image', 'mirrored', 'bends', 'curves', 'hairpin', 'u-turn',
    'serpentine', 'snake', 'habit', 'steering', 'turns', 'left and right', 'route', 'retrosplenial', 'reversal',
    'laps', 'flexibility',
  ],
  switching: 'after 15 laps',
  view: { at: [12, 0] },
  build() {
    const images = {}
    return {
      worlds: { original: track(1, 'mirrored', images), mirrored: track(-1, 'original', images) },
      task, images, version: '1.1',
    }
  },
})
