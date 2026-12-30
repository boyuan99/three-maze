// The experiment hallway01 of v0.3 (experiments/hallway01_experiment.py) as one of v1; ./_v03.ts says how.
import { defineDesign } from '../helpers.ts'
import { walledHallway } from './_v03.ts'

export default defineDesign({
  id: 'hallway01',
  title: 'Hallway01, 20 cm wide',
  lead: 'The mouse runs along a hallway between walls, ahead or back, and gets water where the floor turns blue, 70 cm '
    + 'from the start.',
  about: 'The experiment hallway01 of v0.3, in its own maze: 70 ms of water at either end, at once back to the middle, '
    + 'and so on until somebody ends the session.',
  family: 'From v0.3',
  order: 1,
  words: ['hallway01', 'straight70', 'v0.3', 'straight', 'corridor', 'walls', 'narrow', 'both ends', 'water', 'blue'],
  build: () => walledHallway('Hallway01'),
})
