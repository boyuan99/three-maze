// The experiment l_corridor of v0.3 (experiments/l_corridor_experiment.py) as one of v1; ./_v03.ts says how. It is
// the example of docs/adding-scenes-and-experiments.md, which shows it both ways.
import { rect, zoneOver } from '../../../src/designer/generators/scene.ts'
import { defineDesign } from '../helpers.ts'
import { mazeOf, settings, walled } from './_v03.ts'

export default defineDesign({
  id: 'l-corridor',
  title: 'l_corridor',
  lead: 'An L-shaped corridor with a pillar, and water at the end of the second arm.',
  about: 'The experiment of v0.3 in its own maze: a trial ends 15 cm before the wall at the end, with 70 ms of water. '
    + 'Then the mouse is back at the start, and so on until somebody ends the session.',
  family: 'From v0.3',
  order: 4,
  words: ['l_corridor', 'LCorridor', 'v0.3', 'corner', 'turn', 'bend', 'two arms', 'pillar', 'water', 'example'],
  build() {
    const { world, ...more } = mazeOf('LCorridor')
    const reward = { ...zoneOver(rect(55, -80, 70, -60), 10), edges: { '-x': { var: 'trialEndCm' } } }
    return {
      ...more, version: '1.1',
      worlds: { corridor: { ...world, zones: { reward } } },
      task: walled(['reward'], settings(55, 'Trial ends at x', 65)),
    }
  },
})
