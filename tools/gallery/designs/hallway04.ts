// The experiment hallway04 of v0.3 (experiments/hallway04_experiment.py) as one of v1; ./_v03.ts says how.
import { defineDesign } from '../helpers.ts'
import { walledHallway } from './_v03.ts'

export default defineDesign({
  id: 'hallway04',
  title: 'Hallway04, 40 cm wide',
  lead: 'The mouse runs along a wide hallway between walls, ahead or back, and gets water where the floor turns blue, '
    + '70 cm from the start.',
  about: 'The experiment hallway04 of v0.3, in its own maze: hallway01 at twice the width. 70 ms of water at either '
    + 'end, at once back to the middle, and so on until somebody ends the session.',
  family: 'From v0.3',
  order: 3,
  words: ['hallway04', 'wide70', 'v0.3', 'straight', 'corridor', 'walls', 'wide', 'both ends', 'water', 'blue'],
  build: () => walledHallway('Hallway04'),
})
