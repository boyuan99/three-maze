// Training by small steps (shaping): a corridor that grows from 60 to 120 to 240 cm as soon as the animal
// is ready for more. Head-fixed mice are often brought to long tracks in this way: Pinto et al. 2018 made the
// maze longer from stage to stage, Plitt & Giocomo 2021 the way to the next reward with every quick run.
//
// The corridor grows at the end where the animal starts. Its last 60 cm, with the blue dots and the blue
// wall behind the reward, are the same in all three worlds, so what was learned in the shortest one still
// holds in the longest: the new stretch only leads up to it. Each stretch has a pattern of its own, and
// gates every 30 cm show how fast one runs.
//
// Ready means five rewards in a row. A run that takes longer than the time limit ends without a reward, and
// the count begins again: the variable `inARow` goes back to 0. The guard `worldDone` asks for five and for
// a longer corridor to go to. What differs between the worlds stands in their taskParams: the one that comes
// next, the time limit and the size of the reward, which grows with the way. The change is a cut in the
// blank interval between two runs, so the animal finds a longer way before it and nothing else to wonder at.
//
// Pinto et al. 2018, Front Behav Neurosci 12:36, doi:10.3389/fnbeh.2018.00036
// Plitt & Giocomo 2021, Nat Neurosci 24:705, doi:10.1038/s41593-021-00816-6
import type { Id, Task, World } from '../../../src/experiment/types.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import {
  floorBox, group, pick, rect, spawnAt, stretch, wallsAlong, zoneOver,
} from '../../../src/designer/generators/scene.ts'
import {
  ACCENT, cancelTimer, createLooks, defineDesign, endTrial, go, GREY, set, startTimer, startTrial, when,
} from '../helpers.ts'
import {
  block, changeWorld, count, evenSky, interval, LIGHT_FROM_ABOVE, LIT, NEXT, shaded, SHOW, terrazzo,
} from '../worlds.ts'
import type { Images } from '../worlds.ts'

const WIDTH = 14, W = WIDTH / 2, WALL = { height: 8, thickness: 1 }

/** The stretches of the longest corridor, from the reward back to its start. */
const STRETCHES: Array<{ id: Id, length: number, look: PatternSpec }> = [
  {
    id: 'last', length: 60,
    look: { kind: 'dots', period: 20, diameter: 2.5, coverage: 0.35, seed: 5, colors: [GREY.chalk, ACCENT.reward] },
  },
  { id: 'middle', length: 60, look: { kind: 'grating', period: 6, colors: [GREY.chalk, GREY.slate] } },
  {
    id: 'first', length: 120,
    look: { kind: 'grating', period: 4.2426, orientation: 45, colors: [GREY.chalk, GREY.ash] },
  },
]

interface Step {
  /** How many of the stretches the corridor has. */
  stretches: number
  next: Id
  longest: boolean
  /** Seconds a run may take, and the reward: more of both for a longer way. */
  limit: number
  rewardMs: number
}

const STEPS: Record<Id, Step> = {
  corridor60: { stretches: 1, next: 'corridor120', longest: false, limit: 30, rewardMs: 40 },
  corridor120: { stretches: 2, next: 'corridor240', longest: false, limit: 45, rewardMs: 55 },
  corridor240: { stretches: 3, next: 'corridor240', longest: true, limit: 60, rewardMs: 70 },
}

function corridor({ stretches, ...params }: Step, images: Images): World {
  const looks = createLooks(images), parts = STRETCHES.slice(0, stretches)
  const length = parts.reduce((sum, part) => sum + part.length, 0)
  for (const { id, look } of parts) looks.material(id, look, LIT)
  shaded(looks, 'startWall', GREY.stone)
  shaded(looks, 'rewardWall', ACCENT.reward)
  looks.material('gates', { kind: 'plain', color: GREY.bone }, LIT)
  terrazzo(looks, 'floor', ['#8a877f', '#a5a198', '#76736c', '#97938a'], 3)
  // The reward stays where it is, at z = 0, and the start moves away from it
  const side = (which: 'Left' | 'Right') => parts.map(part => stretch(`${part.id}${which}`, part.id, part.length))
  const walls = wallsAlong([[-W, 0], [W, 0], [W, length], [-W, length]], [
    [stretch('rewardWall', 'rewardWall')], side('Right'),
    [stretch('startWall', 'startWall')], side('Left').reverse(),
  ], WALL)
  return {
    fall: 'none',
    environment: { background: GREY.stone, skybox: evenSky(looks, '#8ea3b4', '#dde3e4') },
    lights: LIGHT_FROM_ABOVE,
    textures: looks.textures, materials: looks.materials,
    objects: [
      floorBox('floor', rect(-W - 1, -1, W + 1, length + 1), 'floor'),
      ...parts.map(({ id }) => group(id, pick(walls, `${id}Left`, `${id}Right`))),
      ...pick(walls, 'startWall', 'rewardWall'),
      group('gates', Array.from({ length: length / 30 }, (_, i) => 15 + 30 * i).flatMap((z, i) => [
        block(`gate${i + 1}Left`, [-W - 2, z], [2, 14, 2], 'gates', { on: -1 }),
        block(`gate${i + 1}Right`, [W + 2, z], [2, 14, 2], 'gates', { on: -1 }),
        block(`gate${i + 1}Beam`, [0, z], [WIDTH + 8, 1.6, 2.4], 'gates', { on: 13 }),
      ])),
    ],
    spawns: { start: spawnAt(0, length - 6) },
    zones: { reward: zoneOver(rect(-W, 0, W, 12), WALL.height) },
    taskParams: params,
  }
}

const task: Task = {
  variables: { inARow: { initial: 0 } },
  guards: { worldDone: { all: [{ var: 'inARow', ge: 5 }, { param: 'longest', eq: false }] } },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [...SHOW, startTrial, startTimer('limit', { param: 'limit' })],
        on: {
          'enter:reward': [go(
            'interval', cancelTimer('limit'),
            { reward: { durationMs: { param: 'rewardMs' } } }, count('inARow'), endTrial('rewarded'),
          )],
          'timer:limit': [go('interval', set({ inARow: 0 }), endTrial('tooLate'))],
        },
      },
      interval: interval(2, [when('worldDone', 'changeWorld'), go('run')], { backTo: 'start' }),
      changeWorld: changeWorld({ world: NEXT }, 'run', [set({ inARow: 0 })]),
    },
  },
  end: { maxTrials: 150, maxDuration: 2700 },
  record: { perTrial: ['inARow'] },
}

export default defineDesign({
  id: 'longer-corridor',
  title: 'A corridor that grows',
  lead: 'The mouse runs to the blue wall for its reward; after five rewards in a row the way there gets longer.',
  about: 'Shaping for the first days on the ball: each animal goes on to 120 and 240 cm at its own pace, '
    + 'with nobody at the keyboard.',
  family: 'Several worlds',
  order: 6,
  words: ['shaping', 'training', 'habituation', 'corridor', 'progressive', 'first days', 'criterion', 'automatic'],
  switching: 'after 5 rewards in a row',
  picture: { world: 'corridor120', keep: ['gates'] },
  build() {
    const images = {}
    const worlds = Object.fromEntries(Object.entries(STEPS).map(([id, step]) => [id, corridor(step, images)]))
    return { worlds, task, images, version: '1.1' }
  },
})
