// The experiment hallway02 of v0.3 (experiments/hallway02_experiment.py) as one of v1; ./_v03.ts says how. Its floor
// has no walls: who runs over an edge falls, is held, and is back at the start after 5 s.
//
// A fall begins where the animal leaves the zone `floor`. Its body stands as long as its middle is less than half a cm
// beyond the edge, and sinks by 0.27 cm there. So the zones over the floor are 1 cm wider than the floor, and an
// animal has left `floor` when it has sunk by 0.3 cm, which is a fall in v0.3, too: a zone looks for a point 1.15 cm
// above the feet.
//
// The task does not wait for the zone `below`. The checks of the designer want one under an open edge, but an animal
// can fall through it unnoticed: the longer the body has stood over the edge, the faster it falls from there, after
// 10 s by 5 m from one sample to the next. Nobody would take it back then.
import { DEFAULT_RIG } from '../../../src/designer/analysis/index.ts'
import type { Zone } from '../../../src/experiment/types.ts'
import { defineDesign, endTrial, go, startTimer } from '../helpers.ts'
import { blueEnds, mazeOf, runTo } from './_v03.ts'

const BESIDE = 1
/** A zone over the whole floor, or under it, between two heights. */
const zone = (from: number, to: number): Zone =>
  ({ position: [0, (from + to) / 2, 0], size: [40 + 2 * BESIDE, to - from, 200 + 2 * BESIDE] })
const floor = zone(DEFAULT_RIG.zonePoint - 0.3, 10), below = zone(-6, -1)

export default defineDesign({
  id: 'hallway02',
  title: 'Hallway02, open edges',
  lead: 'The mouse runs along a wide floor without walls, gets water where it turns blue, 70 cm ahead or back, and '
    + 'falls if it runs over an edge.',
  about: 'The experiment hallway02 of v0.3, in its own maze: 70 ms of water at either end. Who falls can no longer '
    + 'run, and is back in the middle after 5 s, without water; the table of trials says that it fell.',
  family: 'From v0.3',
  order: 2,
  words: ['hallway02', 'v0.3', 'straight', 'open', 'edge', 'cliff', 'fall', 'no walls', 'both ends', 'water', 'blue'],
  build() {
    const { world, ...more } = mazeOf('Hallway02')
    return {
      ...more,
      worlds: { hallway: { ...world, zones: { floor, ...blueEnds(world, BESIDE), below } } },
      task: {
        stateMachine: {
          initial: 'run',
          states: {
            run: runTo(['rewardAhead', 'rewardBehind'], { 'exit:floor': [go('falling', endTrial('fell'))] }),
            falling: {
              entry: [{ freeze: true }, startTimer('fall', 5)],
              on: { 'timer:fall': [go('run', { teleport: 'start' }, { freeze: false })] },
            },
          },
        },
      },
    }
  },
})
