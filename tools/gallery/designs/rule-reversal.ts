// A rule that turns round whenever the animal has learned it: what is on the walls tells the side with the
// reward, and after a while the same tells the other side. After the switching task of Arlt et al. 2022, in
// which mice ran through a Y-maze with upright or level bars on its walls; mazes with a choice for head-fixed
// mice came with Harvey, Coen & Tank 2012.
//
// The two worlds are one maze with two prints on its walls, `reeds` and `waves`, drawn anew for every trial.
// Under rule A the waves mean left and the reeds right, under rule B it is the other way round. Each world says
// in its taskParams which side is right under either rule (`sideInA`, `sideInB`), and the variable `rule` says
// which of them holds. Nothing shows that it has turned but a choice without a reward, and after it four dark
// seconds instead of two (`pause`), as in the paper.
//
// The rule turns with the right choice that makes 8 of the last 10. The variable `correctLately` counts them by
// itself, and begins anew with every turn, or the right choices under one rule would count for the next one, too.
// In the paper a rule held for 75 trials at least and turned when 85 % of the last 30 were right, two or three
// times in a session. Eight of ten is quickly seen at work, but guessing comes to it as well, once in 70 trials
// on average; to 26 of 30 it comes once in 100 000. So ask for more before you record from an animal.
//
// The table has the rule, the choice and the count of every trial. What to look at are the trials after a turn. An
// animal that takes each print for itself goes wrong once with either of them, and gets 80 % of the rewards;
// one that has understood that both turn together goes wrong once, and gets 89 %.
//
// One print is the other turned by a quarter: the same stripes, as wide and as close. To a person the reeds are
// red and the waves are green, but there is as much green and blue in both, and mice have no cones for red
// (Jacobs, Williams & Fenwick 2004): to a mouse they are equally light.
//
// Arlt et al. 2022, eLife 11:e76051, doi:10.7554/eLife.76051
// Harvey, Coen & Tank 2012, Nature 484:62, doi:10.1038/nature10918
// Jacobs, Williams & Fenwick 2004, Vision Res 44:1615, doi:10.1016/j.visres.2004.01.016
import type { Color, Id, Scalar, Task, World } from '../../../src/experiment/types.ts'
import {
  ACCENT, createLooks, defineDesign, endTrial, generated, go, GREY, reward, set, startTrial, when,
} from '../helpers.ts'
import {
  balancedBlocks, changeWorld, drawn, DRAWN, evenSky, interval, LIGHT_FROM_ABOVE, LIT, shaded, SHOW, terrazzo,
} from '../worlds.ts'
import type { Images } from '../worlds.ts'

/** cm from one stripe to the next, and from one bend of a stripe to the next one to the same side. */
const STRIPE = 5, BEND = 15
/** How far a stripe swings to either side, as a share of the way to the next one. */
const SWING = 0.22
/** The walls with a print on them, by the materials that the generator gives them. */
const PRINTED = ['stemWalls', 'leftArmWalls', 'rightArmWalls']

interface Print {
  isUpright: boolean
  /** The ground, the stripes, and the line along each of them; one print's have the other's green and blue. */
  colors: Color[]
  params: Record<Id, Scalar>
}

const PRINTS: Record<Id, Print> = {
  reeds: {
    isUpright: true, colors: ['#e8dccd', '#a86b62', '#744640'], params: { sideInA: 'right', sideInB: 'left' },
  },
  waves: {
    isUpright: false, colors: ['#cddccd', '#2f6b62', '#174640'], params: { sideInA: 'left', sideInB: 'right' },
  },
}

/** Which of the colours a point has, by its place across the stripes and along them, in shares of a tile. */
function stripes(across: number, along: number): number {
  const at = across + SWING * Math.sin(2 * Math.PI * along), share = at - Math.floor(at)
  return share < 0.42 ? 1 : share < 0.5 ? 2 : 0
}

function maze(id: Id, { isUpright, colors, params }: Print, images: Images): World {
  const { world } = generated('yMaze', {
    stemLength: 90, armLength: 45, armAngle: 110, width: 14, wallHeight: 10, goalLength: 12, task: false,
  })
  const looks = createLooks(images)
  looks.drawing(id, {
    width: isUpright ? 128 : 512, height: isUpright ? 512 : 128, colors,
    at: (x, y) => (isUpright ? stripes(x, y) : stripes(y, x)),
  }, { ...LIT, period: isUpright ? [STRIPE, BEND] : [BEND, STRIPE] })
  // One material for all walls with a print, so there is one picture to change
  for (const node of world.objects) {
    for (const wall of node.type === 'group' ? node.children : []) {
      if (wall.type === 'wall' && PRINTED.includes(wall.material!)) wall.material = id
    }
  }
  shaded(looks, 'plainWalls', GREY.bone)
  shaded(looks, 'goalWalls', ACCENT.reward)
  terrazzo(looks, 'floor', ['#8d877c', '#a8a297', '#777268', '#999388'], 5)
  return {
    ...world,
    environment: { background: GREY.stone, skybox: evenSky(looks, '#aebac1', '#e8e4da') },
    lights: LIGHT_FROM_ABOVE,
    textures: looks.textures, materials: looks.materials,
    taskParams: params,
  }
}

const task: Task = {
  variables: {
    choice: { enum: ['none', 'left', 'right'], initial: 'none', resetEachTrial: true },
    rule: { enum: ['A', 'B'], initial: 'A' },
    correctLately: { countOf: 'correct', inLast: 10 },
    // How long it is dark before the next trial, s
    pause: { initial: 2 },
  },
  guards: {
    correct: {
      any: [
        { all: [{ var: 'rule', eq: 'A' }, { var: 'choice', eq: { param: 'sideInA' } }] },
        { all: [{ var: 'rule', eq: 'B' }, { var: 'choice', eq: { param: 'sideInB' } }] },
      ],
    },
    learned: { var: 'correctLately', ge: 8 },
  },
  trials: {
    // Never five trials with one print: as often as it changes, a side pays no more than a coin, whether it is always the
    // same, both in turn, or the other one after an error
    seed: 59435, seedPerSession: true, factors: drawn(Object.keys(PRINTS), 4), blocks: balancedBlocks(12, 20),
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
          when('correct', 'turnRule', reward(70), endTrial('correct'), set({ pause: 2 })),
          go('interval', endTrial('error'), set({ pause: 4 })),
        ],
      },
      turnRule: {
        always: [
          when({ all: ['learned', { var: 'rule', eq: 'A' }] }, 'interval', set({ rule: 'B', correctLately: 0 })),
          when('learned', 'interval', set({ rule: 'A', correctLately: 0 })),
          go('interval'),
        ],
      },
      interval: interval({ var: 'pause' }, [go('changeWorld')]),
    },
  },
  end: { maxDuration: 3600 },
  record: { perTrial: ['rule', 'choice', 'correctLately'] },
}

export default defineDesign({
  id: 'rule-reversal',
  title: 'Rule reversal',
  lead: 'Reeds or waves on the walls tell the mouse which arm has the reward, and once it has learned that, the '
    + 'rule turns round.',
  about: 'For flexible behaviour: the rule turns whenever 8 of the last 10 choices were right, and nothing shows it '
    + 'but the missing reward. The table has the rule of every trial. Both prints are equally light to a mouse. '
    + 'Guessing comes to 8 of 10 as well, once in 70 trials on average: ask for more before you record, such as '
    + '26 of 30.',
  family: 'Choices',
  order: 5,
  words: [
    'reversal learning', 'rule switch', 'flexibility', 'criterion', 'Y-maze', 'association', 'two-alternative choice',
    'belief', 'parietal', 'retrosplenial',
  ],
  switching: 'drawn for every trial',
  view: { world: 'waves', at: [0, 11] },
  build() {
    const images = {}
    const worlds = Object.fromEntries(Object.entries(PRINTS).map(([id, print]) => [id, maze(id, print, images)]))
    return { worlds, task, images, version: '1.1' }
  },
})
