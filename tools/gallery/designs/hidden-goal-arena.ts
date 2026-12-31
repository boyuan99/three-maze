// The water maze of Morris (1981, 1984) without water: a round arena in which one place, marked by nothing,
// has to be found from four sides and stayed in. All the mouse has to go by is the skyline above the wall,
// whose mountains are different in every direction and too far away to change as it walks.
//
// Wall and floor are the same all round. The ring has 40 straight pieces, and two bars of the wall's
// pattern fit on each, so that no piece differs from the others by a bar that is cut. The specks on the floor
// lie so that it looks the same after every quarter turn: at all four starts, and at the goal as in the three
// other quarters. Otherwise they alone would tell the mouse where it starts.
//
// The goal lies half way between the middle and the wall. In the first block it is enough to cross it; after
// that neither running round nor stopping everywhere will do:
// - The mouse has to stay there, for 1 s in the second block and 2.5 s in the third. Whoever runs in circles
//   at the right distance from the wall is through it sooner, unless it is slower than 16 cm/s, or 6 in the
//   third block.
// - The same place in the other three quarters is a zone as well, and to stay there as long ends the trial.
//   So whoever knows only the distance from the wall, and stops everywhere on the way round, is right in one
//   trial out of four.
//
// What is left is to learn four ways by heart, one from each start. A probe tells that from knowing the place:
// after every twenty trials comes one from a start that the mouse has in no other trial, as is usual for this
// reason (Vorhees & Williams 2006). It begins in the middle, as far from the goal as from the three other
// places and with the goal behind. For 30 s no place has a reward in it, and the log tells how long the mouse is
// in each. Then the goal has one again, as with a platform that rises at the end of a probe (da Silva, Bast &
// Morris 2014): were a start in the middle never paid, the mouse would soon know that, and sit down there. The
// start that was drawn for a probe (`startPlace`) is not used.
//
// Morris 1981, Learn Motiv 12:239, doi:10.1016/0023-9690(81)90020-5
// Morris 1984, J Neurosci Methods 11:47, doi:10.1016/0165-0270(84)90007-4
// Vorhees & Williams 2006, Nat Protoc 1:848, doi:10.1038/nprot.2006.116
// da Silva, Bast & Morris 2014, Learn Mem 21:28, doi:10.1101/lm.032169.113
import type { Action, BoxNode, Id, State, Task } from '../../../src/experiment/types.ts'
import { spawnAt, zoneInArm } from '../../../src/designer/generators/scene.ts'
import {
  cancelTimer, createLooks, defineDesign, endTrial, generated, go, GREY, reward, set, startTimer, startTrial, when,
} from '../helpers.ts'
import { panoramaExr } from '../panorama.ts'
import { nodeOf, SHOW, specksAllRound } from '../worlds.ts'

const SIZE = 120, PIECES = 40, WALL = 7
/** Width of a wall piece, cm. */
const PIECE = SIZE * Math.tan(Math.PI / PIECES)
/** How far from the middle the mouse starts: 14 cm off the wall, over which it still sees the mountains. */
const AWAY = SIZE / 2 - 14
/** From the middle to that of the goal, and the side of the square that it is, cm. */
const OUT = SIZE / 4, GOAL = 16
/** The headings from the middle to the goal and to the same place in the other quarters. */
const PLACES = { goal: -45, northWest: 45, southWest: 135, southEast: -135 }
const OTHERS = Object.keys(PLACES).filter(place => place !== 'goal')
const SKY = 'assets/mountains-in-the-morning.exr'
/** The floor and the specks on it. */
const FLOOR = ['#a79f8c', '#bfb7a4'] as const

/** The start places by the factor that draws them, with their spawns, each looking at the middle. */
const STARTS = {
  south: { id: 'start', spawn: spawnAt(0, AWAY) },
  west: { id: 'startWest', spawn: spawnAt(-AWAY, 0, -90) },
  north: { id: 'startNorth', spawn: spawnAt(0, -AWAY, 180) },
  east: { id: 'startEast', spawn: spawnAt(AWAY, 0, 90) },
}
/** Where a probe begins, and which way the mouse looks there: away from the goal. */
const PROBE_START = { id: 'startMiddle', spawn: spawnAt(0, 0, PLACES.southWest) }

/** For how long a trial goes on at most, and for how much of it a probe gives no reward, s. */
const SEARCH = 60, UNPAID = 30
/** Block by block, s: how long the mouse has to stay in the goal, and how long it may stay in another place. */
const STAYS = [{ stay: 0.3, stray: SEARCH }, { stay: 1, stray: 1 }, { stay: 2.5, stray: 2.5 }]
/** Twenty trials, then a probe: where the mouse searches in it shows what it knows. */
const blocks = STAYS.flatMap((stays, i) => [
  { id: `learning${i + 1}`, trials: 20, params: { probe: false, ...stays } },
  { id: `probe${i + 1}`, trials: 1, params: { probe: true, ...stays } },
])

/** Black, and the mouse held still, for some seconds after a trial; the next one begins in the dark. */
const pause: State = {
  entry: [{ display: 'blank' }, { freeze: true }, startTimer('interval', 4)],
  on: { 'timer:interval': [go('setOut')] },
}
const comeToGoal: Action = startTimer('stayTime', { param: 'stay' })
/** Leaves a place before the time there is up. */
const leave = [go('search', cancelTimer('stayTime'))]
const outOfTime = [go('pause', cancelTimer('stayTime'), endTrial('notFound'))]
const task: Task = {
  variables: { isInGoal: { initial: false, resetEachTrial: true } },
  guards: { probe: { param: 'probe', eq: true } },
  trials: { seed: 5, seedPerSession: true, factors: { startPlace: { balancedShuffle: Object.keys(STARTS) } }, blocks },
  stateMachine: {
    initial: 'setOut',
    states: {
      // Where a trial starts is known only once it has started: it does so before the world is seen
      setOut: {
        entry: [{ display: 'blank' }, { freeze: true }, startTrial, startTimer('searchTime', SEARCH)],
        always: [
          when('probe', 'begin', { teleport: PROBE_START.id }),
          ...Object.entries(STARTS).map(([startPlace, { id }]) =>
            when({ factor: 'startPlace', eq: startPlace }, 'begin', { teleport: id })),
        ],
      },
      begin: {
        always: [when('probe', 'unpaid', ...SHOW, startTimer('unpaidTime', UNPAID)), go('search', ...SHOW)],
      },
      // The first part of a probe: whatever the mouse does, nothing comes of it
      unpaid: {
        on: {
          'enter:goal': [{ do: [set({ isInGoal: true })] }], 'exit:goal': [{ do: [set({ isInGoal: false })] }],
          'timer:unpaidTime': [when({ var: 'isInGoal', eq: true }, 'stay', comeToGoal), go('search')],
        },
      },
      search: {
        on: {
          'enter:goal': [go('stay', comeToGoal)],
          ...Object.fromEntries(OTHERS.map(place =>
            [`enter:${place}`, [go('stray', startTimer('stayTime', { param: 'stray' }))]])),
          'timer:searchTime': [go('pause', endTrial('notFound'))],
        },
      },
      stay: {
        on: {
          'timer:stayTime': [go('pause', reward(80), endTrial('found'))],
          'exit:goal': leave, 'timer:searchTime': outOfTime,
        },
      },
      stray: {
        on: {
          'timer:stayTime': [go('pause', endTrial('wrongPlace'))],
          ...Object.fromEntries(OTHERS.map(place => [`exit:${place}`, leave])), 'timer:searchTime': outOfTime,
        },
      },
      pause,
    },
  },
  end: { maxDuration: 5400 },
  record: { perTrial: ['startPlace', 'probe'] satisfies Id[] },
}

export default defineDesign({
  id: 'hidden-goal-arena',
  title: 'Arena with a hidden goal',
  lead: 'Somewhere in a round arena is a place that nothing marks; the mouse has to find it and stay there for '
    + 'a moment.',
  about: 'A virtual form of the Morris water maze: the mouse starts from four sides in random order, so only '
    + 'the place relative to the mountains on the horizon leads to the reward. To stay at the same place in '
    + 'another quarter of the arena ends the trial. After every 20 trials comes a probe, from a new start in '
    + 'the middle: for 30 seconds no place has a reward, and where the mouse searches shows what it knows.',
  family: 'Open fields',
  order: 2,
  words: ['water maze', 'Morris', 'hidden platform', 'spatial memory', 'probe trial', 'skyline', 'round', 'allocentric'],
  view: { at: [0, 34], heading: 8 },
  build() {
    const { world, images } = generated('openField', {
      shape: 'round', size: SIZE, sides: PIECES, wallHeight: WALL, cueCard: false, goal: 'none',
      wallLook: {
        kind: 'grating', period: Number((PIECE / 2).toFixed(4)), orientation: 90, colors: [GREY.bone, '#c3beb3'],
      },
      floor: { kind: 'plain', color: FLOOR[0] },
    })
    const looks = createLooks(images), floor = nodeOf(world.objects, 'floor') as BoxNode
    specksAllRound(looks, 'floor', FLOOR, floor.size[0], 4)
    looks.images[SKY] = panoramaExr({
      sky: [[90, '#5f7f9a'], [40, '#9db4bd'], [14, '#e2d6c0'], [0, '#f0dcb8']],
      ground: [[0, '#b7ab8e'], [-10, '#968c74'], [-90, '#6e6757']],
      ranges: [
        { seed: 44, high: 19, low: 3, peaks: 3, color: '#7f959b' },
        { seed: 17, high: 13, low: 2, peaks: 5, color: '#587079' },
        { seed: 8, high: 6.5, low: 1, peaks: 9, color: '#33484d' },
      ],
    })
    return {
      worlds: {
        arena: {
          ...world,
          environment: { background: '#c9c4b4', skybox: { image: SKY } },
          textures: { ...world.textures, ...looks.textures },
          materials: { ...world.materials, ...looks.materials },
          spawns: Object.fromEntries([...Object.values(STARTS), PROBE_START].map(({ id, spawn }) => [id, spawn])),
          // Each turned to the middle: whoever goes round passes them all in the same way
          zones: Object.fromEntries(Object.entries(PLACES).map(([place, heading]) =>
            [place, zoneInArm(heading, GOAL, OUT - GOAL / 2, OUT + GOAL / 2, WALL)])),
        },
      },
      task,
      images: looks.images,
      version: '1.1',
    }
  },
})
