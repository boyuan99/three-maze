// The experiment hallway04 of v0.3 (experiments/hallway04_experiment.py) as one of v1; ./_v03.ts says how.
import { defineDesign } from '../helpers.ts'
import { walledHallway } from './_v03.ts'

export default defineDesign({
  id: 'hallway04',
  title: 'hallway04',
  lead: 'A 40 cm wide hallway with walls all around and water at both ends.',
  about: 'The experiment of v0.3 in its own maze: hallway01 at twice the width. A trial ends where the floor turns '
    + 'blue, 70 cm ahead of the start or behind it, with 70 ms of water.',
  family: 'From v0.3',
  order: 3,
  words: ['hallway04', 'wide70', 'v0.3', 'straight', 'corridor', 'walls', 'wide', 'both ends', 'water', 'blue'],
  build: () => walledHallway('Hallway04'),
})
