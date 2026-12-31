// A Y-maze whose two arms end in gratings, one with upright and one with level bars: a visual
// discrimination with two choices. Mice that swim to one of two screens learn just this one (Prusky & Douglas
// 2004, with the water tank of Prusky, West & Douglas 2000); Harvey, Coen & Tank 2012 brought mazes with a
// choice to head-fixed mice.
//
// Going to the upright bars is right, wherever they are. The worlds are called after their side: `left` and
// `right`, and the negatives of these two, with black and white exchanged. For every trial one factor draws the
// side, in every forty trials left as often as right and never more than four times in a row, so that a side is
// worth nothing; another one draws whether the bars are the negative ones. The gratings are the only thing
// with contrast in the maze and the only thing that differs between the arms. Both are half black and half
// white, 18 cm wide and high, with bars of 3 cm: 0.13 cycles per degree from the fork. Mice see contrast best
// near 0.2 and tell upright from level bars up to about 0.55 (Prusky & Douglas 2004), so orientation and not
// acuity decides. Give them a finer period to measure acuity.
//
// The negatives are there because the lowest of the level bars is one long stripe along the floor. Were it
// always white, the arm that is darker down there would always be right, and no animal would have to look at
// the bars: rats told triangles from squares by the light in the lower part alone (Minini & Jeffery 2006). With
// the negatives, whatever spot of the pictures an animal goes by is right in one world and wrong in another.
//
// The world is changed by a cut at the end of the blank interval, when its trial starts (the factors can
// be read only then), so the animal never sees the gratings change places. After an error the interval is
// longer: `pause` holds how long.
//
// Always turning to one side would be right in half of the trials for ever. So after an error the same world
// comes again, until the choice is right. The table marks these trials (`correction`). Leave them out of the
// results: whoever changes sides after an error is right in them. What was drawn for such a trial (`side`,
// `isNegative`) does not come in it; `world` says what did.
//
// Prusky, West & Douglas 2000, Vision Res 40:2201, doi:10.1016/S0042-6989(00)00081-X
// Prusky & Douglas 2004, Vision Res 44:3411, doi:10.1016/j.visres.2004.09.001
// Minini & Jeffery 2006, Learn Mem 13:287, doi:10.1101/lm.84406
// Harvey, Coen & Tank 2012, Nature 484:62, doi:10.1038/nature10918
import type { Color, GroupNode, Task, WallNode, World } from '../../../src/experiment/types.ts'
import {
  createLooks, defineDesign, endTrial, generated, go, GREY, reward, set, startTrial, when,
} from '../helpers.ts'
import {
  balancedBlocks, block, evenSky, interval, LIGHT_FROM_ABOVE, nodeOf, shaded, SHOW, terrazzo,
} from '../worlds.ts'
import type { Images } from '../worlds.ts'

/** Side of the square gratings, cm: the width of the arms. The walls of the maze are half as high. */
const SQUARE = 18, WALL = 9

/** On which side the upright bars are, and whether black and white are exchanged. */
const WORLDS = {
  left: ['left', false], right: ['right', false], leftNegative: ['left', true], rightNegative: ['right', true],
} as const

function maze(upright: 'left' | 'right', isNegative: boolean, images: Images): World {
  const { world } = generated('yMaze', {
    stemLength: 45, armLength: 36, armAngle: 90, width: SQUARE, wallHeight: WALL, goalLength: 12, task: false,
  })
  // The maze of the generator with looks of its own; its walls keep their names
  const looks = createLooks(images)
  for (const id of ['stemWalls', 'leftArmWalls', 'rightArmWalls', 'plainWalls']) shaded(looks, id, GREY.stone)
  terrazzo(looks, 'floor', ['#7c7972', '#96928a', '#6a6761', '#88847c'], 3)
  const colors: [Color, Color] = isNegative ? ['#000000', '#ffffff'] : ['#ffffff', '#000000']
  looks.material('uprightBars', { kind: 'grating', period: 6, orientation: 90, colors })
  looks.material('levelBars', { kind: 'grating', period: 6, orientation: 0, colors })
  // The grating is a panel before the end wall of each arm; what is behind it is raised to its height
  for (const side of ['left', 'right'] as const) {
    const arm = nodeOf(world.objects, `${side}Arm`) as GroupNode
    const end = nodeOf(arm.children, `${side}ArmEnd`) as WallNode, face = end.from[1] + 0.5
    end.material = 'plainWalls'
    arm.children.push(
      block(`${side}Screen`, [0, face - 0.5], [SQUARE, SQUARE - WALL, 1], 'plainWalls', { on: WALL }),
      {
        type: 'plane', id: `${side}Grating`, size: [SQUARE, SQUARE], position: [0, SQUARE / 2, face + 0.1],
        material: side === upright ? 'uprightBars' : 'levelBars',
      },
    )
  }
  // The zones are called after what is seen there, so the task need not know the side
  const { goalLeft, goalRight } = world.zones!
  const [atUpright, atLevel] = upright === 'left' ? [goalLeft!, goalRight!] : [goalRight!, goalLeft!]
  return {
    ...world,
    environment: { background: GREY.stone, skybox: evenSky(looks, '#b9bab6', '#dcdbd5') },
    lights: LIGHT_FROM_ABOVE,
    textures: looks.textures, materials: looks.materials,
    zones: { upright: atUpright, level: atLevel },
  }
}

const task: Task = {
  variables: { pause: { initial: 2 }, correction: { initial: false } },
  trials: {
    seed: 180598, seedPerSession: true,
    factors: { side: { balancedShuffle: ['left', 'right'], maxRun: 4 }, isNegative: { balancedShuffle: [false, true] } },
    blocks: balancedBlocks(5, 40),
  },
  stateMachine: {
    // In the dark, until the world of the first trial has been drawn
    initial: 'interval',
    states: {
      changeWorld: {
        entry: [startTrial],
        always: Object.entries(WORLDS).map(([world, [side, isNegative]]) => when(
          { all: [{ factor: 'side', eq: side }, { factor: 'isNegative', eq: isNegative }] }, 'arrive', { switchWorld: world })),
      },
      arrive: { on: { 'world:switched': [go('run')] } },
      run: {
        entry: SHOW,
        on: {
          'enter:upright': [
            go('interval', reward(70), endTrial('correct'), set({ pause: 2, correction: false })),
          ],
          'enter:level': [go('interval', endTrial('error'), set({ pause: 6, correction: true }))],
        },
      },
      interval: interval({ var: 'pause' }, [
        // After an error the gratings stay where they are
        when({ var: 'correction', eq: true }, 'run', { teleport: 'start' }, startTrial), go('changeWorld'),
      ]),
    },
  },
  end: { maxDuration: 3600 },
  record: { perTrial: ['correction'] },
}

export default defineDesign({
  id: 'y-maze-gratings',
  title: 'Upright or level bars',
  lead: 'The mouse runs to a fork, looks at the gratings at the ends of the two arms and goes to the upright bars.',
  about: 'Visual discrimination as a two-choice task, for learning curves. In half of the trials black and white '
    + 'are exchanged, so only the direction of the bars tells the side. A wrong choice is asked again until it '
    + 'is right; such trials are marked. Copies of the worlds with finer bars or less contrast make a '
    + 'psychometric curve of it.',
  family: 'Several worlds',
  order: 4,
  words: [
    'visual discrimination', 'grating', 'orientation', 'Y-maze', 'two-alternative choice', '2AFC', 'psychometric',
    'acuity',
  ],
  switching: 'drawn for every trial',
  view: { at: [0, 14] },
  build() {
    const images = {}
    const worlds = Object.fromEntries(Object.entries(WORLDS).map(([id, [upright, isNegative]]) =>
      [id, maze(upright, isNegative, images)]))
    return { worlds, task, images, version: '1.1' }
  },
})
