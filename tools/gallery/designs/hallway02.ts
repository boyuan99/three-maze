// The experiment hallway02 of v0.3 (experiments/hallway02_experiment.py) as one of v1; ./_v03.ts says how. Its floor
// has no walls: who runs over an edge falls, is held, and is back at the start after 5 s. The same trial goes on then,
// and the table of trials says how often the animal has fallen in each.
//
// A fall begins as the animal comes into the zone `below`, all that is under the floor. Its body stands as long as its
// middle is less than half a cm beyond an edge, and sinks by 0.27 cm there; the zone begins where it has sunk by 0.3 cm,
// which is a fall in v0.3, too. Until then the animal goes on running, and can come back. The zone reaches so far down
// that nobody falls through it in the 5 s: so an animal leaves it only if the operator puts it back to the start, and
// then the fall is over at once.
//
// All zones are larger than the floor on every side, because an animal is beyond an edge before it falls. In v0.3 a trial
// ends beyond the line wherever that is, also with the step that leads over an edge as well: then it has fallen and gets
// its water. So the two ends reach down below the floor, too.
import { V0_GRAVITY } from '../../../src/compat/v0/index.ts'
import { DEFAULT_RIG } from '../../../src/designer/analysis/index.ts'
import type { Action, Zone } from '../../../src/experiment/types.ts'
import { cancelTimer, defineDesign, go, set, startTimer, startTrial } from '../helpers.ts'
import { blueEnds, intoWater, mazeOf, PER_TRIAL, settings, water } from './_v03.ts'

/** Under this the point that zones look for is that of an animal that falls. */
const SUNK = DEFAULT_RIG.zonePoint - 0.3
/** How far beyond an edge, or below it, an animal can be that has just begun to fall, cm. A sample at 140 cm/s is 7 cm. */
const FIRST_STEP = 10
/** An animal falls 63 m in 5 s, and 65 m if a sample comes every 50 ms. */
const DEEP = 8000

const GO_ON: Action[] = [{ teleport: 'start' }, { freeze: false }]

export default defineDesign({
  id: 'hallway02',
  title: 'hallway02',
  lead: 'A 40 cm wide hallway with open edges and water at both ends: the mouse can fall off and goes back to the '
    + 'start after 5 s.',
  about: 'The experiment of v0.3 in its own maze: a trial ends where the floor turns blue, 70 cm ahead of the start or '
    + 'behind it, with 70 ms of water. A fall does not end it: it goes on at the start, and the table of trials says '
    + 'how often the mouse fell.',
  family: 'From v0.3',
  order: 2,
  words: ['hallway02', 'v0.3', 'straight', 'open', 'edge', 'cliff', 'fall', 'no walls', 'both ends', 'water', 'blue'],
  build() {
    const { world, ...more } = mazeOf('Hallway02'), { ahead, behind } = blueEnds(world, FIRST_STEP, -FIRST_STEP)
    const below: Zone = {
      position: [0, (SUNK - DEEP) / 2, 0], size: [40 + 2 * FIRST_STEP, SUNK + DEEP, 200 + 2 * FIRST_STEP],
    }
    return {
      ...more, version: '1.1',
      worlds: {
        hallway: { ...world, gravity: V0_GRAVITY[1], zones: { rewardAhead: ahead, rewardBehind: behind, below } },
      },
      task: {
        variables: { ...settings(70, 'Trial ends at', 90), falls: { initial: 0, resetEachTrial: true } },
        stateMachine: {
          initial: 'begin',
          states: {
            // A state of its own, because the animal comes back to `run` after a fall as well
            begin: { entry: [startTrial], always: [go('run')] },
            run: { on: { ...intoWater(['rewardAhead', 'rewardBehind']), 'enter:below': [go('falling')] } },
            falling: {
              entry: [{ freeze: true }, set({ falls: { add: 1 } }), startTimer('fall', 5)],
              on: {
                ...intoWater(['rewardAhead', 'rewardBehind'], cancelTimer('fall')),
                'exit:below': [go('run', cancelTimer('fall'), ...GO_ON)],
                'timer:fall': [go('run', ...GO_ON)],
              },
            },
            water: water('begin', { freeze: false }),
          },
        },
        record: { perTrial: [...PER_TRIAL, 'falls'] },
      },
    }
  },
})
