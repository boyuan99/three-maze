// The experiment l_corridor of v0.3 (experiments/l_corridor_experiment.py) as one of v1; ./_v03.ts says how. It is
// the example of docs/adding-scenes-and-experiments.md, which shows it both ways.
import { rect, zoneOver } from '../../../src/designer/generators/scene.ts'
import { defineDesign } from '../helpers.ts'
import { mazeOf, runTo } from './_v03.ts'

export default defineDesign({
  id: 'l-corridor',
  title: 'L corridor',
  lead: 'The mouse runs past a pillar and round a corner to the water, 15 cm before the end of the second arm.',
  about: 'The experiment l_corridor of v0.3, in its own maze: 70 ms of water, at once back to the start, and so on '
    + 'until somebody ends the session.',
  family: 'From v0.3',
  order: 4,
  words: ['l_corridor', 'LCorridor', 'v0.3', 'corner', 'turn', 'bend', 'two arms', 'pillar', 'water', 'example'],
  build() {
    const { world, ...more } = mazeOf('LCorridor')
    return {
      ...more,
      worlds: { corridor: { ...world, zones: { reward: zoneOver(rect(55, -80, 70, -60), 10) } } },
      task: { stateMachine: { initial: 'run', states: { run: runTo(['reward']) } } },
    }
  },
})
