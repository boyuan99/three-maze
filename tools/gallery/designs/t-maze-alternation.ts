// Delayed alternation in a T-maze, one of the classic tests of working memory in rodents (reviewed by
// Dudchenko 2004), with a delay that grows from block to block and correction trials. The delay is what takes
// the hippocampus: rats without one alternate as well as others when one run follows the other at once, and
// worse when 2 or 10 s lie between them (Ainge et al. 2007).
//
// The two arms have patterns of the same two greys that are equally dark on the whole, so that neither
// side is the brighter one. They meet in the middle of the wall at the end of the stem, so the mouse has both
// before it, each on its own side, all the way there. The stem is even and the sky holds next to no direction,
// so what tells where to go is only the memory of the last run.
//
// Dudchenko 2004, Neurosci Biobehav Rev 28:699, doi:10.1016/j.neubiorev.2004.09.002
// Ainge et al. 2007, Hippocampus 17:988, doi:10.1002/hipo.20301
import type { Block, Task, WallNode } from '../../../src/experiment/types.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import {
  ACCENT, createLooks, defineDesign, endTrial, generated, go, GREY, pause, reward, set, speckled, startTrial, when,
} from '../helpers.ts'
import { nodeOf } from '../worlds.ts'

const INKS = { colors: [GREY.bone, GREY.graphite] } satisfies Partial<PatternSpec>
const LEFT = { kind: 'dots', period: 20, diameter: 3, coverage: 0.42, seed: 4, ...INKS } satisfies PatternSpec
const RIGHT = { kind: 'stripes', period: 4, orientation: 0, duty: 0.42, ...INKS } satisfies PatternSpec

/** A delay in seconds after a correct choice, and one three times as long after a wrong one. */
const block = (id: string, trials: number, rule: 'either' | 'alternate', delay: number): Block =>
  ({ id, trials, params: { rule, delay, timeOut: 3 * delay } })

const task: Task = {
  variables: {
    choice: { enum: ['none', 'left', 'right'], initial: 'none', resetEachTrial: true },
    // The side with the reward: the other one after a correct choice, the same again after a wrong one
    rewardedSide: { enum: ['either', 'left', 'right'], initial: 'either' },
    correction: { initial: false },
  },
  guards: {
    free: { any: [{ param: 'rule', eq: 'either' }, { var: 'rewardedSide', eq: 'either' }] },
    correct: { any: ['free', { var: 'choice', eq: { var: 'rewardedSide' } }] },
    choseLeft: { var: 'choice', eq: 'left' },
  },
  trials: {
    blocks: [
      block('shaping', 10, 'either', 2), block('delay2', 40, 'alternate', 2),
      block('delay5', 40, 'alternate', 5), block('delay10', 40, 'alternate', 10),
    ],
  },
  stateMachine: {
    initial: 'choose',
    states: {
      choose: {
        entry: [startTrial],
        on: {
          'enter:goalLeft': [go('judge', set({ choice: 'left' }))],
          'enter:goalRight': [go('judge', set({ choice: 'right' }))],
        },
      },
      judge: {
        always: [
          when({ all: ['correct', 'choseLeft'] }, 'delay',
            reward(60), endTrial('correct'), set({ rewardedSide: 'right', correction: false })),
          when('correct', 'delay',
            reward(60), endTrial('correct'), set({ rewardedSide: 'left', correction: false })),
          go('timeOut', endTrial('error'), set({ correction: true })),
        ],
      },
      delay: pause({ seconds: { param: 'delay' }, next: 'choose', at: 'start' }),
      timeOut: pause({ seconds: { param: 'timeOut' }, next: 'choose', at: 'start' }),
    },
  },
  end: { maxDuration: 5400 },
  record: { perTrial: ['choice', 'rewardedSide', 'correction', 'rule', 'delay'] },
}

export default defineDesign({
  id: 't-maze-alternation',
  title: 'T-maze, delayed alternation',
  lead: 'The mouse runs up the stem and turns to the side it did not choose last; only there is the reward.',
  about: 'A classic test of spatial working memory. After ten easy trials the delay before each run grows from '
    + '2 to 5 to 10 seconds. A wrong choice costs three times the delay and is asked again until it is right; '
    + 'such trials are marked.',
  family: 'Choices',
  order: 1,
  words: ['T-maze', 'alternation', 'working memory', 'delay', 'choice', 'left', 'right', 'correction', 'decision'],
  view: { at: [0, 34] },
  build() {
    const looks = createLooks()
    const { world, images } = generated('tMaze', {
      stemLength: 100, armLength: 42, width: 12, wallHeight: 12, goalLength: 12, task: false,
      stemLook: { kind: 'stripes', period: 12, orientation: 0, duty: 0.1, colors: ['#b9b5ab', '#75726b'] },
      leftLook: LEFT, rightLook: RIGHT,
      goalLook: { kind: 'plain', color: ACCENT.reward }, plainLook: { kind: 'plain', color: GREY.stone },
      floor: speckled('#6d6a64', '#858179'),
    })
    // The generator puts a plain wall ahead of the stem; here the far walls of the arms run on and meet there
    for (const [id, end] of [['leftArmFar', 'to'], ['rightArmFar', 'from']] as const) {
      const wall = nodeOf(world.objects, id) as WallNode
      wall[end] = [0, wall[end][1]]
    }
    return {
      worlds: {
        maze: {
          ...world,
          environment: { background: '#8f939b', skybox: looks.sky('overcast') },
          objects: world.objects.filter(({ id }) => id !== 'junctionWall'),
        },
      },
      task,
      images: { ...images, ...looks.images },
    }
  },
})
