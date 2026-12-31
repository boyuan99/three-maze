// The radial maze: eight arms round a hub, each with one reward per round (Olton & Samuelson 1976, whose rats
// went into more than seven different arms with their first eight choices, on average). The arms are open
// tracks with a low rim, over which the mouse sees four landmarks on the horizon. They are alike to the last
// speck on the floor, and so is the floor of the hub before each of them. Where it has been already the mouse has
// to know by itself.
//
// Were all arms open at once, always taking the next one on the right would do, without any memory. So a round
// has two halves, as in the delayed win-shift of Myroshnychenko et al. 2017. First four arms are open and the
// others are closed by a board. Then, after a delay in the dark, all eight are open, and the reward is in
// those that were closed. Which four come first is drawn for every round, so that every arm is as often among
// the first as among the others. The second half is over after four choices, right or wrong: a wrong one
// costs a reward. On average a habit, a route or a favourite arm finds two of the four.
//
// The sets of four are chosen so that there is no rule to find in them. Every three arms are open together in
// exactly one of the fourteen sets (a Steiner system; there is none with fewer sets), so what the mouse knows of
// two arms tells it as little of a third as if all seventy sets of four arms came. With eight sets one of two
// neighbours was open in every round: "after an empty arm the next one" then paid without a memory.
//
// The worlds are the maze with the boards of each set of arms, and the one without boards. After the delay
// the mouse faces another arm than at first, which is drawn too, so that it has to remember places and not
// turns: by its turns it finds fewer than two of the four. (Did it face the same arm now and then, as if by
// chance, turns would pay more than half.) A choice is over when it is back in the hub: to shuffle to and fro at
// the end of an arm is no return.
//
// The hub is a disc, a hair higher than the arms that end under it, so that the two never lie in one
// plane; that is far below the height of a step for the agent (0.28 cm).
//
// Olton & Samuelson 1976, J Exp Psychol Anim Behav Process 2:97, doi:10.1037/0097-7403.2.2.97
// Myroshnychenko et al. 2017, Cereb Cortex 27:5331, doi:10.1093/cercor/bhx184
import type {
  Action, Compare, Id, SceneNode, Task, Transition, Variable, World,
} from '../../../src/experiment/types.ts'
import {
  group, outward, rect, spawnAt, tidy, turnedGroup, zoneInArm, zoneOver,
} from '../../../src/designer/generators/scene.ts'
import {
  ACCENT, createLooks, defineDesign, endTrial, go, GREY, reward, set, speckled, startTrial, when,
} from '../helpers.ts'
import { arches, panoramaExr, pyramid, tower, tree } from '../panorama.ts'
import { balancedBlocks, changeWorld, count, interval, SHOW, specksAllRound } from '../worlds.ts'
import type { Images } from '../worlds.ts'

const ARMS = 8, HALF = 4.5, HUB = 18, END = 66
const RIM = { height: 1.6, thickness: 0.8 }
/** Height of the board that closes an arm: above the eye, so that the arm behind it is not seen. */
const BOARD = 5
/** Length of the dish at the end of every arm, where the reward is. */
const DISH = 10
/** How much higher the hub is than the arms. */
const LIFT = 0.04
const SKY = 'assets/four-landmarks-by-day.exr'

const NAMES = Array.from({ length: ARMS }, (_, i) => `arm${i + 1}`)
/** The heading of an arm, clockwise from the one ahead, from -180 to 180 degrees. */
const yawOf = (i: number) => tidy((i > ARMS / 2 ? 360 : 0) - (360 * i) / ARMS)

/** Seven sets of four arms, and with the opposite of each all fourteen. Never are four side by side open. */
const SETS = ['1235', '1248', '1267', '1346', '1378', '1457', '1568']
/** The arms that are open in the first half of a round, by their world. */
const FIRST: Record<Id, number[]> = Object.fromEntries(SETS.flatMap((four) => {
  const all = [...NAMES.keys()], isIn = (i: number) => four.includes(String(i + 1))
  return [all.filter(isIn), all.filter(i => !isIn(i))]
}).map(open => [`open${open.map(i => i + 1).join('')}`, open]))
const ALL_OPEN = 'allOpen'
/** The ways in which the mouse can face in the second half, from arm to arm: not north, as in the first. */
const FACING = ['northEast', 'east', 'southEast', 'south', 'southWest', 'west', 'northWest']
/** The spawn for each. */
const facingTo = (way: string): Id => `start${way[0]!.toUpperCase()}${way.slice(1)}`

/** How many arms the mouse goes into in each half. */
const VISITS = 4
const visited = (arm: string) => `${arm}Visited`
const isFresh = (arm: string): Compare => ({ var: visited(arm), eq: false })
/** What comes of an arm where the mouse has not been in this round. */
const first = (arm: string, ms: number): Action[] =>
  [reward(ms), set({ [visited(arm)]: true, fromHub: false }), count('visits')]
const atEveryEnd = (transitions: (arm: string) => Transition[]) =>
  Object.fromEntries(NAMES.map(arm => [`enter:${arm}End`, transitions(arm)]))
const fromNew = (initial: number | boolean): Variable => ({ initial, resetEachTrial: true })

const task: Task = {
  variables: {
    ...Object.fromEntries(NAMES.map(arm => [visited(arm), fromNew(false)])),
    visits: fromNew(0), returns: fromNew(0),
    // Whether the mouse has been in the hub since its last visit: only then is the next one a choice
    fromHub: fromNew(false),
  },
  guards: { halfIsOver: { var: 'visits', ge: VISITS }, isChoice: { var: 'fromHub', eq: true } },
  trials: {
    seed: 58092, seedPerSession: true,
    factors: { firstArms: { balancedShuffle: Object.keys(FIRST) }, facing: { balancedShuffle: FACING } },
    // Every set twice, and every way of facing four times
    blocks: balancedBlocks(1, 2 * Object.keys(FIRST).length),
  },
  stateMachine: {
    // In the dark, until the first four arms have been drawn
    initial: 'interval',
    states: {
      changeWorld: changeWorld({ world: { factor: 'firstArms' } }, 'firstHalf', [startTrial]),
      firstHalf: {
        entry: SHOW,
        on: atEveryEnd(arm => [{ if: isFresh(arm), do: first(arm, 40) }]),
        always: [when('halfIsOver', 'delay', set({ visits: 0, fromHub: true }))],
      },
      delay: interval(5, [go('openAll')]),
      openAll: {
        entry: [{ switchWorld: ALL_OPEN }],
        on: {
          'world:switched': FACING.map(way =>
            when({ factor: 'facing', eq: way }, 'secondHalf', { teleport: facingTo(way) }, ...SHOW)),
        },
      },
      secondHalf: {
        on: {
          'enter:hub': [{ do: [set({ fromHub: true })] }],
          ...atEveryEnd(arm => [
            { if: { all: ['isChoice', isFresh(arm)] }, do: first(arm, 80) },
            { if: 'isChoice', do: [set({ fromHub: false }), count('returns'), count('visits')] },
          ]),
        },
        always: [
          when({ all: ['halfIsOver', { var: 'returns', eq: 0 }] }, 'interval', endTrial('perfect')),
          when('halfIsOver', 'interval', endTrial('withReturns')),
        ],
      },
      interval: interval(8, [go('changeWorld')]),
    },
  },
  end: { maxDuration: 5400 },
  record: { perTrial: ['firstArms', 'facing', 'returns'] },
}

/** Half the width of an arm with its rims, and how far from the middle the rims meet the hub's edge. */
const OUTSIDE = HALF + RIM.thickness, MOUTH = Math.sqrt(HUB ** 2 - OUTSIDE ** 2)

/** An arm, built along -Z: its floor from under the hub to the dish, the dish, the rims, and the board. */
function arm(name: string, i: number, isOpen: boolean): SceneNode {
  /** A part from one height to another; the floor is at 0. */
  const box = (
    part: string, [x0, x1]: number[], [from, to]: number[], [base, top]: number[], material: string,
  ): SceneNode => {
    const height = top! - base!
    return {
      type: 'box', id: `${name}${part}`, size: [tidy(x1! - x0!), height, tidy(to! - from!)],
      position: [tidy((x0! + x1!) / 2), tidy(base! + height / 2), tidy(-(from! + to!) / 2)], material,
    }
  }
  const across = [-OUTSIDE, OUTSIDE], rimmed = [MOUTH - 0.6, END], end = END + RIM.thickness
  const floor = [-1, 0], rim = [0, RIM.height]
  return turnedGroup(name, yawOf(i), [
    box('Floor', across, [HUB - 3, END - DISH], floor, 'arms'),
    box('Dish', across, [END - DISH, end], floor, 'dishes'),
    box('RimLeft', [-OUTSIDE, -HALF], rimmed, rim, 'rims'),
    box('RimRight', [HALF, OUTSIDE], rimmed, rim, 'rims'),
    box('RimEnd', across, [END, end], rim, 'rims'),
    ...(isOpen ? [] : [box('Board', [-HALF, HALF], [HUB + 0.2, HUB + 1], [0, BOARD], 'boards')]),
  ])
}

/** The rim of the hub between an arm and the next one: a chord of the disc from corner to corner. */
function chord(i: number): SceneNode {
  const half = Math.PI / ARMS - Math.asin((HALF + 0.2) / HUB), yaw = -(360 * (i + 0.5)) / ARMS
  const [x, z] = outward(yaw, HUB * Math.cos(half) - RIM.thickness / 2)
  return {
    type: 'box', id: `hubRim${i + 1}`, size: [tidy(2 * HUB * Math.sin(half)), RIM.height, RIM.thickness],
    position: [tidy(x), RIM.height / 2, tidy(z)], yaw: tidy(yaw < -180 ? yaw + 360 : yaw), material: 'rims',
  }
}

/** The maze with some of its arms open. */
function maze(open: readonly number[], images: Images): World {
  const looks = createLooks(images), isOpen = (i: number) => open.includes(i)
  looks.images[SKY] ??= panoramaExr({
    sky: [[90, '#6f8fa3'], [35, '#a9bcc0'], [10, '#d9d8ca'], [0, '#ebe0c8']],
    ground: [[0, '#a8a285'], [-12, '#8d8a70'], [-90, '#6f6d5a']],
    ranges: [
      { seed: 12, high: 9, low: 2.5, peaks: 7, color: '#a9b9bb' },
      { seed: 31, high: 5, low: 1, peaks: 11, color: '#8a9c97' },
    ],
    landmarks: [
      tower({ azimuth: 0, color: '#3d4a4a' }), tree({ azimuth: 90, color: '#46584a' }),
      pyramid({ azimuth: 180, color: '#6b4f41' }), arches({ azimuth: -90, color: '#45485a' }),
    ],
  })
  looks.material('arms', speckled('#a19b8c', '#b9b3a4'))
  specksAllRound(looks, 'hub', ['#8d8779', '#a29c8d'], 2 * HUB, 8)
  looks.material('rims', { kind: 'plain', color: GREY.chalk })
  looks.material('dishes', { kind: 'plain', color: ACCENT.reward })
  if (open.length < ARMS) looks.material('boards', { kind: 'plain', color: '#7a5a48' })
  return {
    fall: 'none',
    environment: { background: '#c9cbc2', skybox: { image: SKY } },
    textures: looks.textures, materials: looks.materials,
    objects: [
      {
        type: 'cylinder', id: 'hub', radius: HUB, height: 1 + LIFT, position: [0, tidy((LIFT - 1) / 2), 0],
        material: 'hub',
      },
      ...NAMES.map((name, i) => arm(name, i, isOpen(i))),
      group('hubRims', NAMES.map((_, i) => chord(i))),
    ],
    spawns: {
      start: spawnAt(0, 0),
      ...Object.fromEntries(open.length < ARMS ? []
        : FACING.map((way, i) => [facingTo(way), spawnAt(0, 0, yawOf(i + 1))])),
    },
    zones: {
      // A little more than the hub, so that no way from one arm to another leads past it
      hub: zoneOver(rect(-HUB, -HUB, HUB, HUB), 5),
      ...Object.fromEntries(NAMES.flatMap((name, i) =>
        (isOpen(i) ? [[`${name}End`, zoneInArm(yawOf(i), 2 * HALF, END - DISH, END, 5)]] : []))),
    },
  }
}

export default defineDesign({
  id: 'radial-eight-arm',
  title: 'Radial maze, eight arms',
  lead: 'First four arms are open, then all eight, and now the other four hold the reward: the mouse has to '
    + 'remember where it has been.',
  about: 'Spatial working memory after Olton and Samuelson, as a delayed win-shift. The first four arms are '
    + 'drawn for every round, so neither a fixed route nor going on from arm to arm helps. The arms are all '
    + 'alike; only the four landmarks on the horizon tell them apart. Four choices without a return into an '
    + 'emptied arm count as perfect.',
  family: 'Choices',
  order: 3,
  words: [
    'radial maze', 'Olton', 'working memory', 'delay', 'foraging', 'landmarks', 'win-shift', 'elevated',
  ],
  switching: 'after the first four arms',
  // From outside as it is in the second half; what the mouse sees is taken in the first, with the boards
  picture: { world: ALL_OPEN },
  view: { at: [0, 11] },
  build() {
    const images = {}, every = NAMES.map((_, i) => i)
    const worlds = Object.fromEntries(Object.entries({ ...FIRST, [ALL_OPEN]: every })
      .map(([id, open]) => [id, maze(open, images)]))
    return { worlds, task, images, version: '1.1' }
  },
})
