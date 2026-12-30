// A garden with three ways to the goal; after ten trials a gate closes the short one, and then the same comes
// once more in the mirror image of the garden. It is the simpler half of the detour experiment of Tolman &
// Honzik (1930), in which Alvernhe, Save & Poucet (2011) recorded place cells: their rats were quick to take
// the shorter of the two ways that were left, and kept to it.
//
// From the first junction the straight way is the shortest (90 cm to the second junction). Round the one side
// it is 162 cm along the middle of the paths, the middle way, and round the other 210 cm, the long way. While the
// gate stands open, the animal soon runs straight on. Once it is closed, the question is what the animal does:
// try one way round after the other, or take the shorter of the two at once, as if it had a map of the
// garden. A mere liking for shorter ways would look the same. Tolman and Honzik also closed their maze
// further on, where the short way and the next one had joined again, and the rats went straight to the
// longest; that test of "insight" cannot be made here, where all three ways meet at one junction. The tower
// behind the goal, and the columns, the wall and the trees around, can be seen over the hedges, so there is
// something to make a map of.
//
// Which way round is the shorter one cannot be seen from the junction: on either side there is a path of 36 cm
// to a corner, and only behind it the long way turns away once more. And the larger trees stand on the side of
// the long way: a mouse that is drawn to what is large goes the wrong way in both gardens, and not the right one.
//
// The first run after the gate has closed is the one that tells: later ones may be habit. Who just turns to the
// side it likes is right in half of all cases, so every animal is asked twice: the middle way is on the left in
// the garden and on the right in its mirror image. Who always goes left takes the middle way in the one and the
// long way in the other; who guesses takes the middle way in both one time in four, so it needs several animals.
// An animal can have a map only of ways it has walked: let it explore both gardens on the days before, with their
// gates open. Half of the animals should have the mirror image first; for them let the session start in the world
// `openMirrored`.
//
// Open and closed differ in one thing, the leaf of the gate; its posts stand in both. `runs` counts the trials in
// a world, and each world names the one that follows it (`next`). The change is a cut in the blank interval: the
// animal starts its eleventh run as it did the ten before. For every trial the table has the way round that was
// tried first (`firstTried`), the way by which the goal was reached at last (`way`), and how often the short way
// was tried. The first of these is the answer: who turns back at the corner of the long way and then takes the
// middle one did not know it.
//
// Tolman & Honzik 1930, "Insight" in rats, Univ Calif Publ Psychol 4:215 (it has no DOI)
// Alvernhe, Save & Poucet 2011, Eur J Neurosci 33:1696, doi:10.1111/j.1460-9568.2011.07653.x
import type { Id, SceneNode, Task, Vec2, WallNode, World, Zone } from '../../../src/experiment/types.ts'
import {
  floorBox, group, rect, spawnAt, stretch, wallsAlong, zoneOver,
} from '../../../src/designer/generators/scene.ts'
import { ACCENT, createLooks, defineDesign, endTrial, go, GREY, reward, set, startTrial, when } from '../helpers.ts'
import {
  ball, block, changeWorld, column, count, foliage, grass, interval, LIT, NEXT, SHOW, sunlight, terrazzo, tree,
} from '../worlds.ts'
import type { Images } from '../worlds.ts'

/** Half the width of the paths, and the hedges on both sides of them. */
const W = 6, HEDGE = { height: 7, thickness: 2.5 }
/** The middle lines of the paths: the straight one lies on x = 0, the middle way left of it, the long one right. */
const LEFT = -36, RIGHT = 60, NEAR = 45, FAR = -45
/** The long way begins like the middle one; here it turns away once more, unseen from the junction. */
const BEND = { x: -LEFT, z: 27 }
/** The ends of the start path and of the goal path, and the gate, by z. */
const START = 75, GOAL = -75, GATE = -18

/** A piece of lawn between two lines from near to far and two from left to right. */
const lawn = (id: Id, x0: number, x1: number, z0: number, z1: number): SceneNode =>
  block(id, [(x0 + x1) / 2, (z0 + z1) / 2], [x1 - x0, 0.6, z1 - z0], 'lawn')
/** The hedges around an island between the paths, by its corners from the far left one on; the sides' names. */
const hedgesAround = (island: Id, corners: Vec2[], sides: string[]): WallNode[] =>
  Object.values(wallsAlong(corners, sides.map(side => [stretch(`${island}Hedge${side}`, 'hedge')]), HEDGE))

/** The islands between the paths: a small one on the left, and a large one with room for the bend. */
function islands(): { small: SceneNode[], large: SceneNode[] } {
  const z0 = FAR + W, z1 = NEAR - W, t = HEDGE.thickness, bend = BEND.x - W, beyond = BEND.z - W
  return {
    small: [
      ...hedgesAround('left',
        [[LEFT + W, z0], [LEFT + W, z1], [-W, z1], [-W, z0]], ['Left', 'Near', 'Right', 'Far']),
      lawn('leftLawn', LEFT + W + t, -W - t, z0 + t, z1 - t),
    ],
    large: [
      ...hedgesAround('right', [
        [W, z0], [W, z1], [bend, z1], [bend, beyond], [RIGHT - W, beyond], [RIGHT - W, z0],
      ], ['Left', 'Near', 'Bend', 'BehindBend', 'Right', 'Far']),
      lawn('rightLawn', W + t, RIGHT - W - t, z0 + t, beyond - t),
      lawn('rightLawnNear', W + t, bend - t, beyond - t, z1 - t),
    ],
  }
}

/** The hedges around the whole garden, along its paths. */
function outerHedges(): WallNode[] {
  const l = LEFT - W, r = RIGHT + W, near = NEAR + W, far = FAR - W
  return Object.values(wallsAlong([
    [-W, GOAL], [W, GOAL], [W, far], [r, far],
    [r, BEND.z + W], [BEND.x + W, BEND.z + W], [BEND.x + W, near], [W, near],
    [W, START], [-W, START], [-W, near], [l, near], [l, far], [-W, far],
  ], [
    'goalEnd', 'goalRight', 'farRight', 'rightOuter', 'bendNear', 'bendRight', 'nearRight', 'startRight',
    'startEnd', 'startLeft', 'nearLeft', 'leftOuter', 'farLeft', 'goalLeft',
  ].map(id => [stretch(id, id === 'goalEnd' ? 'goal' : 'hedge')]), HEDGE))
}

/** Lawn on the corners of the garden where no path runs; the slab of the paths lies under everything. */
function cornerLawns(): SceneNode[] {
  const t = HEDGE.thickness, l = LEFT - W - t, r = RIGHT + W + t, near = NEAR + W + t, far = FAR - W - t
  return [
    lawn('lawnNearLeft', l, -W - t, near, START + t), lawn('lawnNearRight', W + t, r, near, START + t),
    lawn('lawnFarLeft', l, -W - t, GOAL - t, far), lawn('lawnFarRight', W + t, r, GOAL - t, far),
    lawn('lawnBend', BEND.x + W + t, r, BEND.z + W + t, near),
  ]
}

function garden(gate: 'open' | 'closed', images: Images): World {
  const looks = createLooks(images)
  grass(looks, 'lawn', ['#768458', '#84925f', '#6a784f', '#909c6b'], 5)
  terrazzo(looks, 'paths', ['#b3ab9b', '#c6bfb0', '#a19987', '#beb6a7'], 4)
  foliage(looks, 'hedge', ['#3a4830', '#4a5a3b', '#58694a', '#435236', '#66774f'], 2)
  const plain = { stone: GREY.chalk, goal: ACCENT.reward, bark: '#5b4a3c', crowns: '#5c6f44' }
  for (const [id, color] of Object.entries(plain)) looks.material(id, { kind: 'plain', color }, LIT)
  if (gate === 'closed') {
    // Pale wood: a red gate would be as dark to a mouse as the hedges are
    const planks = [ACCENT.sand, '#6b4a30'] satisfies [string, string]
    looks.material('planks', { kind: 'stripes', period: 2.75, orientation: 0, duty: 0.16, colors: planks }, LIT)
  }
  const planted = (id: Id, at: Vec2, size: number) => tree(id, at, size, 'bark', 'crowns')
  const t = HEDGE.thickness, { small, large } = islands()
  const over = (x0: number, z0: number, x1: number, z1: number) => zoneOver(rect(x0, z0, x1, z1), HEDGE.height)
  return {
    fall: 'none',
    environment: { background: GREY.stone, skybox: looks.sky('clouds-noon') },
    lights: sunlight([-60, 100, 50]),
    textures: looks.textures, materials: looks.materials,
    objects: [
      // Only to be looked at: nothing can get there, and as a floor it would make the walkable map coarse
      { ...floorBox('ground', rect(-400, -400, 400, 400), 'lawn'), position: [0, -1.5, 0], collider: 'none' },
      floorBox('paths', rect(LEFT - W - t, GOAL - t, RIGHT + W + t, START + t), 'paths'),
      group('lawns', cornerLawns()),
      group('hedges', outerHedges()),
      group('smallIsland', [
        ...small, planted('leftTree1', [-18, 24], 1), planted('leftTree2', [-18, -20], 1.1),
      ]),
      group('largeIsland', [
        ...large,
        column('basin', [30, -4], 11, 2.5, 'stone'), ball('basinBall', [30, -4], 5, 'stone', { on: 2.5 }),
        planted('rightTree1', [18, -28], 1.3), planted('rightTree2', [43, -27], 1.4),
        planted('rightTree3', [18, 26], 1.6), planted('rightTree4', [44, 13], 1.2),
      ]),
      group('gate', [
        block('gatePostLeft', [-W - 1.25, GATE], [3, 13, 3], 'stone'),
        block('gatePostRight', [W + 1.25, GATE], [3, 13, 3], 'stone'),
        ...(gate === 'closed' ? [block('gateLeaf', [0, GATE], [2 * W, 11, 1], 'planks')] : []),
      ]),
      group('goalTower', [
        block('towerShaft', [0, GOAL - 9], [8, 30, 8], 'stone', { on: -1 }),
        block('towerTop', [0, GOAL - 9], [9.5, 6, 9.5], 'goal', { on: 29 }),
      ]),
      group('columns', [-14, 0, 14].map((z, i) =>
        column(`column${i + 1}`, [LEFT - 26, z], 2, 22, 'stone', { on: -1 }))),
      group('steppedWall', [
        block('steppedWallLow', [RIGHT + 26, 10], [6, 12, 26], 'stone', { on: -1 }),
        block('steppedWallHigh', [RIGHT + 26, 4], [6, 10, 12], 'stone', { on: 11 }),
      ]),
    ],
    spawns: { start: spawnAt(0, START - 5) },
    zones: {
      goal: over(-W, GOAL, W, GOAL + 14),
      // Up to the gate itself, so that a try is one entry and not two
      shortWay: over(-W, GATE + 0.5, W, GATE + 24),
      middleWay: over(LEFT - W, -10, LEFT + W, 10),
      longWay: over(RIGHT - W, -10, RIGHT + W, 10),
      // The end of the first path on either side, up to the corner: who gets there has tried this way
      middleTurn: over(LEFT - W, NEAR - W, LEFT + 2 * W, NEAR + W),
      longTurn: over(BEND.x - 2 * W, NEAR - W, BEND.x + W, NEAR + W),
    },
  }
}

/** A garden as a mirror shows it: left is right, and every name stays with its thing. */
function mirrored(world: World): World {
  const across = (x: number) => (x === 0 ? 0 : -x)
  const flip = (node: SceneNode): SceneNode => {
    if (node.type === 'group') return { ...node, children: node.children.map(flip) }
    if (node.type === 'wall') {
      // It is still seen from inside, where its texture begins at the left end
      return { ...node, from: [across(node.to[0]), node.to[1]], to: [across(node.from[0]), node.from[1]] }
    }
    const [x, y, z] = node.position!
    return { ...node, position: [across(x), y, z] }
  }
  const zones = Object.entries(world.zones!).map(([id, { position: [x, y, z], size }]): [Id, Zone] =>
    [id, { position: [across(x), y, z], size }])
  return { ...world, objects: world.objects.map(flip), zones: Object.fromEntries(zones) }
}

const hasTriedNone = { var: 'firstTried', eq: 'none' } as const
const task: Task = {
  variables: {
    runs: { initial: 0 },
    way: { enum: ['none', 'short', 'middle', 'long'], initial: 'none', resetEachTrial: true },
    firstTried: { enum: ['none', 'middle', 'long'], initial: 'none', resetEachTrial: true },
    triesShort: { initial: 0, resetEachTrial: true },
  },
  guards: { worldDone: { var: 'runs', ge: 10 } },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [...SHOW, startTrial],
        on: {
          // The last of them is the way by which the goal is reached
          'enter:shortWay': [{ do: [set({ way: 'short' }), count('triesShort')] }],
          'enter:middleWay': [{ do: [set({ way: 'middle' })] }],
          'enter:longWay': [{ do: [set({ way: 'long' })] }],
          'enter:middleTurn': [{ if: hasTriedNone, do: [set({ firstTried: 'middle' })] }],
          'enter:longTurn': [{ if: hasTriedNone, do: [set({ firstTried: 'long' })] }],
          'enter:goal': [go('interval', reward(70), count('runs'), endTrial('rewarded'))],
        },
      },
      interval: interval(3, [when('worldDone', 'changeWorld'), go('run')], { backTo: 'start' }),
      changeWorld: changeWorld({ world: NEXT }, 'run', [set({ runs: 0 })]),
    },
  },
  end: { maxTrials: 40, maxDuration: 3600 },
  record: { perTrial: ['firstTried', 'way', 'triesShort'] },
}

export default defineDesign({
  id: 'detour',
  title: 'The closed gate',
  lead: 'The mouse runs straight to the goal, until a gate closes the short way and it has to go round; '
    + 'then the same again in the mirror image of the garden.',
  about: "Tolman's detour: whether the animal takes the shorter way round at once, as if it had a map of the "
    + 'garden, or tries one way after the other. From the junction neither looks shorter. The way it tries first '
    + 'in the first run at a closed gate is the one that tells: who always turns to one side is right in one '
    + 'garden only, and who guesses is right in both one time in four. Let the animal explore both gardens on '
    + 'the days before.',
  family: 'Several worlds',
  order: 7,
  words: ['detour', 'Tolman', 'cognitive map', 'shortcut', 'planning', 'flexibility', 'replay', 'garden', 'maze'],
  switching: 'after 10 trials',
  picture: { world: 'closed', without: ['ground'], keep: ['gate', 'hedges', 'smallIsland', 'largeIsland'] },
  view: { world: 'closed', at: [0, 46] },
  build() {
    const images = {}, open = garden('open', images), closed = garden('closed', images)
    const then = (world: World, next: Id): World => ({ ...world, taskParams: { next } })
    return {
      worlds: {
        open: then(open, 'closed'), closed: then(closed, 'openMirrored'),
        openMirrored: then(mirrored(open), 'closedMirrored'), closedMirrored: then(mirrored(closed), 'open'),
      },
      task, images, version: '1.1',
    }
  },
})
