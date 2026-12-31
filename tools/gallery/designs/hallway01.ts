// The experiment hallway01 of v0.3 (experiments/hallway01_experiment.py) as one of v1; ./_v03.ts says how.
import { defineDesign } from '../helpers.ts'
import { walledHallway } from './_v03.ts'

export default defineDesign({
  id: 'hallway01',
  title: 'hallway01',
  lead: 'A 20 cm wide hallway with walls all around and water at both ends.',
  about: 'The experiment of v0.3 in its own maze: a trial ends where the floor turns blue, 70 cm ahead of the start '
    + 'or behind it, with 70 ms of water. Then the mouse is back in the middle, and so on until somebody ends the '
    + 'session.',
  family: 'From v0.3',
  order: 1,
  words: ['hallway01', 'straight70', 'v0.3', 'straight', 'corridor', 'walls', 'narrow', 'both ends', 'water', 'blue'],
  build: () => walledHallway('Hallway01'),
})
