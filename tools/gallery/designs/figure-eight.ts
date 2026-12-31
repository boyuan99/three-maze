// Continuous alternation in a figure of eight: out through the stem, back round the left or the right
// block, and into the stem again, lap after lap. The mouse is never moved and the screen never goes
// black, so there is one unbroken stream of behaviour. On such a maze two thirds of the hippocampal cells of
// rats fired differently on the shared stem before a turn to the left and one to the right (Wood et al. 2000):
// splitter cells. The stem looks the same on every lap, but the mouse may run it at another speed, heading or
// distance from the walls; these have to be taken into account first, as they were there.
//
// The maze is made for recording and is no test of memory. A running mouse swings out as it turns into the stem,
// to the right when it comes from the left loop. If it then keeps to that side and turns right at the top, it
// alternates without remembering anything: a simulated one was right in 149 laps of 150. A gate that narrows
// the stem does not help, since a little off the middle is enough. And rats without a hippocampus alternate as
// well as others if there is no delay (Ainge et al. 2007). To ask for memory, take ./t-maze-alternation.ts.
//
// No door keeps the mouse on the eight. So the task goes with the lap from zone to zone: the foot of the stem,
// its top, a corner, the way back on either side. A mouse that turns round at the reward and runs back down the
// stem gets no further, and one that leaves the stem by its foot and goes up a way back ends the trial
// (`turnedBack`). So every reward is for a lap, and on every lap the stem is run upwards.
//
// Each loop has a colour and a pattern of its own, and to a mouse both are equally light on the whole, so
// that neither side is the darker one: they differ in red, for which mice have no cones (Jacobs, Williams &
// Fenwick 2004). The stem is even. The generator's blocks are hollow; here they are filled, so that the maze is
// seen as what it is from above as well.
//
// Wood et al. 2000, Neuron 27:623, doi:10.1016/S0896-6273(00)00071-4
// Ainge et al. 2007, Hippocampus 17:988, doi:10.1002/hipo.20301
// Jacobs, Williams & Fenwick 2004, Vision Res 44:1615, doi:10.1016/j.visres.2004.01.016
import type { SceneNode } from '../../../src/experiment/types.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import { group } from '../../../src/designer/generators/scene.ts'
import { ACCENT, createLooks, defineDesign, generated, GREY, speckled } from '../helpers.ts'

const STEM = 80, ARM = 44, WIDTH = 12, HEIGHT = 9
const LEFT = {
  kind: 'grating', period: 6, orientation: 135, colors: ['#d8dfd2', '#2f6b5b'],
} satisfies PatternSpec
const RIGHT = { kind: 'checker', period: 8, colors: ['#f0e3da', '#8a5f3c'] } satisfies PatternSpec

/** The inside of a block: it touches the backs of the walls round it and is lower, so that they stand out. */
function filling(id: string, side: -1 | 1): SceneNode {
  const width = ARM - WIDTH, height = 4
  return {
    type: 'box', id, size: [width - 2, height, STEM - 2],
    position: [(side * (WIDTH + width)) / 2, height / 2, 0], material: 'blocks',
  }
}

export default defineDesign({
  id: 'figure-eight',
  title: 'Figure of eight',
  lead: 'Lap after lap the mouse runs up the middle and back round the left or the right side, in turn.',
  about: 'Alternation without a break: no teleport, no black screen, and a reward only for a whole lap. The stem '
    + 'is the same on every lap, so a cell that fires differently there can tell where the mouse has been or '
    + 'where it is going (a splitter cell), once its speed and its distance from the walls are taken into '
    + 'account. It is no test of memory: the swing of its run alone can make a mouse alternate.',
  family: 'Choices',
  order: 4,
  words: ['figure-eight', 'continuous alternation', 'splitter cells', 'laps', 'theta', 'loop', 'stem'],
  view: { at: [0, -14] },
  build() {
    const { world, images, task } = generated('figureEight', {
      stemLength: STEM, armLength: ARM, width: WIDTH, wallHeight: HEIGHT,
      shaping: 10, trials: 150, rewardMs: 60,
      stemLook: { kind: 'stripes', period: 9, orientation: 0, duty: 0.14, colors: ['#c4c0b6', '#75726b'] },
      leftLook: LEFT, rightLook: RIGHT, rewardLook: { kind: 'plain', color: ACCENT.reward },
      plainLook: { kind: 'plain', color: GREY.stone }, floor: speckled('#6d6a64', '#858179'),
    })
    const looks = createLooks(images)
    looks.material('blocks', { kind: 'plain', color: GREY.ash })
    return {
      worlds: {
        maze: {
          ...world,
          environment: { background: '#5d6377', skybox: looks.sky('dusk') },
          materials: { ...world.materials, ...looks.materials },
          objects: [...world.objects, group('blocks', [filling('leftBlock', -1), filling('rightBlock', 1)])],
        },
      },
      task: { ...task!, end: { maxDuration: 3600 } },
      images: looks.images,
    }
  },
})
