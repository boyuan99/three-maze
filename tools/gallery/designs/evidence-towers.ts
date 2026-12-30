// Accumulating evidence: towers stand on both sides of the stem of a T-maze, and the reward is on the side
// that had more of them, after the accumulating-towers task of Pinto et al. 2018. In that one the towers stand
// at random places along 200 cm, each appears when the mouse is 10 cm away and is gone after 200 ms, and 100
// cm without towers follow.
//
// Here a tower stands every 26 cm, on one side or the other: seven in all, in ten orders, one of 6 to 1, four
// of 5 to 2 and five of 4 to 3. Each order and its mirror image are a world, twenty together, and only the count
// is right in all of them:
// - Every tower, from the first to the last, stands on the wrong side in three orders or more. So whoever goes
//   by one of them alone, whichever it is, is wrong in three worlds out of ten at least. So is whoever goes by
//   the first two or three, by the last two or three, or by the first or the last two that stand side by side.
//   Seven right choices in ten do not show counting yet.
// - There are seven in every world, so neither their number nor the light they give says anything. To count
//   those on one side is enough; that is counting too.
// - A mouse can come to know the worlds by heart in the end. Twenty are enough that it does not pay to do so
//   with few towers: who knows all that ever follows from three of them, whichever, is right in eight worlds out
//   of ten, as if it had counted those. (With twelve worlds three towers were enough for all of them.)
// The stem has 25 cm to start in, 180 cm of cues and 55 cm without, over which the count is held in mind.
//
// The fog makes it a matter of time: a tower comes out of it only 48 cm ahead, so the animal meets them one
// after the other and never sees more than two at once. The towers stand behind the walls and rise above
// them, where the animal cannot run into them.
//
// The trial's factor draws the world, each of the twenty once in every block of twenty. The world is changed
// by a cut at the end of the blank interval, when its trial starts. What is right differs from world to
// world, and each world says so itself in its taskParams: `side`. The guard `correct` compares the choice
// with it, and no other part of the task has to know the worlds.
//
// Always turning to one side would be right in half of the trials for ever. So after an error the same world
// comes again, until the choice is right. The table marks these trials (`correction`). Leave them out of the
// results: whoever changes sides after an error is right in them. The world that was drawn for such a trial
// (`drawnWorld`) does not come in it; `world` is the one that did.
//
// Pinto et al. 2018, Front Behav Neurosci 12:36, doi:10.3389/fnbeh.2018.00036
import type { Id, Task, World } from '../../../src/experiment/types.ts'
import { group } from '../../../src/designer/generators/scene.ts'
import {
  ACCENT, createLooks, defineDesign, endTrial, generated, go, reward, set, startTrial, when,
} from '../helpers.ts'
import {
  balancedBlocks, block, changeWorld, drawn, DRAWN, interval, LIGHT_FROM_ABOVE, LIT, shaded, SHOW, terrazzo,
} from '../worlds.ts'
import type { Images } from '../worlds.ts'

/** The stretches of the stem, cm: before the towers, with them, and without them again. */
const START = 25, CUES = 180, DELAY = 55
const WIDTH = 14, W = WIDTH / 2, STEM = START + CUES + DELAY
const FOG = '#2a3644'

/** Where a tower stands, cm into the cue stretch, whatever its side. */
const PLACES = [12, 38, 64, 90, 116, 142, 168]
/** The sides of the towers as the animal meets them: + is the side with more of them. The easiest first. */
const ORDERS = [
  '-++++++', '-+-++++', '++++-+-', '+--++++', '+++++--', '--++++-', '++--++-', '--++-++', '+++---+', '++--+-+',
]

type Side = 'left' | 'right'
interface Layout { id: Id, side: Side, order: string }

/** How many towers an order has on the side with more of them. */
const most = (order: string) => [...order].filter(side => side === '+').length
/** Every world by what stands in it: left6right1, left1right6, left5right2a, left2right5a, left5right2b, ... */
const WORLDS: Layout[] = ORDERS.flatMap((order) => {
  const more = most(order), fewer = PLACES.length - more, alike = ORDERS.filter(other => most(other) === more)
  const letter = alike.length > 1 ? 'abcde'[alike.indexOf(order)] : ''
  return [
    { id: `left${more}right${fewer}${letter}`, side: 'left', order },
    { id: `left${fewer}right${more}${letter}`, side: 'right', order },
  ]
})

function maze({ side, order }: Layout, images: Images): World {
  const { world } = generated('tMaze', {
    stemLength: STEM, armLength: 32, width: WIDTH, wallHeight: 6, goalLength: 14, task: false,
  })
  // The maze of the generator with looks of its own; both arms look the same
  const looks = createLooks(images)
  for (const id of ['stemWalls', 'leftArmWalls', 'rightArmWalls', 'plainWalls']) shaded(looks, id, '#7a868f')
  shaded(looks, 'goalWalls', ACCENT.reward)
  terrazzo(looks, 'floor', ['#717a81', '#8c959b', '#5c656c', '#7f888f'], 9)
  looks.material('towers', { kind: 'plain', color: '#f6e4c0' }, LIT)
  /** Where the cue stretch begins; and how far from the middle the towers stand, just clear of the walls. */
  const first = W + STEM - START, aside = W + 2.7
  const towers = (where: Side) => {
    const x = where === 'left' ? -aside : aside
    const places = PLACES.filter((_, i) => (order[i] === '+') === (where === side))
    return group(`${where}Towers`, places.map((at, i) =>
      block(`${where}Tower${i + 1}`, [x, first - at], [2.5, 16, 2.5], 'towers', { on: -1 })))
  }
  return {
    ...world,
    environment: { background: FOG, fog: { type: 'linear', color: FOG, near: 12, far: 48 } },
    lights: LIGHT_FROM_ABOVE,
    textures: looks.textures, materials: looks.materials,
    objects: [...world.objects, towers('left'), towers('right')],
    taskParams: { side },
  }
}

const task: Task = {
  variables: {
    choice: { enum: ['none', 'left', 'right'], initial: 'none', resetEachTrial: true },
    pause: { initial: 3 },
    correction: { initial: false },
  },
  guards: { correct: { var: 'choice', eq: { param: 'side' } } },
  trials: {
    // The side that is right comes six times in a row in most sessions, and rarely ten times. To limit that one would
    // have to draw it by itself; then the worlds of a side no longer come equally often, and to know some of
    // them by heart pays more in a lucky order (test/frontend/designer/gallery/habits.test.ts)
    seed: 59435, seedPerSession: true, factors: drawn(WORLDS.map(({ id }) => id)), blocks: balancedBlocks(12, WORLDS.length),
  },
  stateMachine: {
    // In the dark, until the world of the first trial has been drawn
    initial: 'interval',
    states: {
      changeWorld: changeWorld({ world: DRAWN }, 'run', [startTrial]),
      run: {
        entry: SHOW,
        on: {
          'enter:goalLeft': [go('judge', set({ choice: 'left' }))],
          'enter:goalRight': [go('judge', set({ choice: 'right' }))],
        },
      },
      judge: {
        always: [
          when('correct', 'interval', reward(70), endTrial('correct'), set({ pause: 3, correction: false })),
          go('interval', endTrial('error'), set({ pause: 12, correction: true })),
        ],
      },
      interval: interval({ var: 'pause' }, [
        // After an error the same towers once more
        when({ var: 'correction', eq: true }, 'run', { teleport: 'start' }, startTrial), go('changeWorld'),
      ]),
    },
  },
  end: { maxDuration: 3600 },
  record: { perTrial: ['choice', 'correction'] },
}

export default defineDesign({
  id: 'evidence-towers',
  title: 'More towers',
  lead: 'The mouse passes towers that come out of the fog on its left and on its right, '
    + 'and turns to the side that had more.',
  about: 'Accumulating evidence over space and time: a decision that builds up from single cues, '
    + 'with a delay before the choice. No single tower gives the side away, only the count. A wrong choice is '
    + 'asked again until it is right; such trials are marked.',
  family: 'Several worlds',
  order: 5,
  words: [
    'evidence accumulation', 'towers', 'decision making', 'T-maze', 'working memory', 'psychometric', 'fog',
    'navigation',
  ],
  switching: 'drawn for every trial',
  picture: { world: 'left4right3e', keep: ['leftTowers', 'rightTowers'] },
  view: { world: 'left4right3e', at: [0, 170] },
  build() {
    const images = {}
    const worlds = Object.fromEntries(WORLDS.map(layout => [layout.id, maze(layout, images)]))
    return { worlds, task, images, version: '1.1' }
  },
})
