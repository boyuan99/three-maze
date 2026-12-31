// An open field with four objects that have nothing in common: a striped pillar, a ball, a stepped block
// and a gate one can run through. They differ in outline, height, pattern and brightness, and none of
// them stands where another one would by symmetry.
//
// Reward falls anywhere, as crumbs do that somebody throws in, which since Muller, Kubie & Ranck 1987 has kept
// animals running all over a field: for every crumb one of sixteen squares of the field is drawn, and the
// mouse gets it when it next runs into that square. Every square has its turn as often as every other, so a
// mouse that covers the whole field finds the most.
//
// A copy with one object exchanged tests object recognition (Ennaceur & Delacour 1988), one with an object
// moved object location memory (Ennaceur, Neave & Aggleton 1997; ./object-moved.ts). Object-vector cells fire
// at a certain distance and direction from an object, whichever it is (Høydal et al. 2019).
//
// Muller, Kubie & Ranck 1987, J Neurosci 7:1935, doi:10.1523/JNEUROSCI.07-07-01935.1987
// Ennaceur & Delacour 1988, Behav Brain Res 31:47, doi:10.1016/0166-4328(88)90157-X
// Ennaceur, Neave & Aggleton 1997, Exp Brain Res 113:509, doi:10.1007/PL00005603
// Høydal et al. 2019, Nature 568:400, doi:10.1038/s41586-019-1077-7
import type { SceneNode, Task, Vec2, Vec3 } from '../../../src/experiment/types.ts'
import { group, rect, spawnAt, zoneOver } from '../../../src/designer/generators/scene.ts'
import {
  ACCENT, createLooks, defineDesign, endTrial, generated, go, GREY, reward, speckled, startTrial, when,
} from '../helpers.ts'

const SIZE = 100, SQUARE = SIZE / 4, WALL_HEIGHT = 10
/** The squares by their names: a to d from the left, 1 to 4 from the far side. */
const SQUARES = ['a', 'b', 'c', 'd'].flatMap((letter, column) => [1, 2, 3, 4].map((number) => {
  const x = column * SQUARE - SIZE / 2, z = (number - 1) * SQUARE - SIZE / 2
  return { id: `${letter}${number}`, zone: zoneOver(rect(x, z, x + SQUARE, z + SQUARE), WALL_HEIGHT) }
}))

const task: Task = {
  trials: {
    seed: 9, seedPerSession: true,
    factors: { crumb: { balancedShuffle: SQUARES.map(square => square.id) } },
    blocks: [{ id: 'foraging', trials: 160 }],
  },
  stateMachine: {
    initial: 'forage',
    states: {
      forage: {
        entry: [startTrial],
        on: Object.fromEntries(SQUARES.map(({ id }) =>
          [`enter:${id}`, [when({ factor: 'crumb', eq: id }, 'forage', reward(40), endTrial('found'))]])),
      },
    },
  },
  end: { maxDuration: 2400 },
  record: { perTrial: ['crumb'] },
}

/** A block of an object, `base` above the floor. */
const block = (id: string, [x, z]: Vec2, size: Vec3, material: string, base = 0): SceneNode =>
  ({ type: 'box', id, size, position: [x, base + size[1] / 2, z], material })
const PILLAR: Vec2 = [-19, -24], BALL: Vec2 = [26, -18], STEPS: Vec2 = [21, 17], GATE: Vec2 = [-24, 20]
/** The free width of the gate, and the thickness of its posts. */
const PASSAGE = 8, POST = 3

export default defineDesign({
  id: 'object-field',
  title: 'Open field with objects',
  lead: 'The mouse explores a square field with four different objects and finds small rewards scattered all '
    + 'over it.',
  about: 'Free foraging for place, grid, border and object-vector cells: the scattered reward keeps the mouse '
    + 'running through the whole field. In a copy, exchange one object to test object recognition, or move one '
    + 'to test object location.',
  family: 'Open fields',
  order: 1,
  words: ['open field', 'foraging', 'objects', 'object-vector cells', 'grid cells', 'exploration', 'novel object'],
  view: { at: [4, 44], heading: 3 },
  build() {
    const { world, images } = generated('openField', {
      shape: 'square', size: SIZE, wallHeight: WALL_HEIGHT, cueCard: false, goal: 'none',
      wallLook: { kind: 'plain', color: '#bdb9af' }, sideLook: { kind: 'plain', color: '#a8a499' },
      floor: speckled('#8b877e', '#a5a198'),
    })
    const looks = createLooks(images)
    looks.material('pillar', { kind: 'grating', period: 5, orientation: 0, colors: [GREY.chalk, GREY.graphite] })
    looks.material('ball', { kind: 'plain', color: ACCENT.clay })
    looks.material('stepsDark', { kind: 'plain', color: ACCENT.teal })
    looks.material('stepsLight', { kind: 'plain', color: '#7ea6a2' })
    looks.material('gatePosts', { kind: 'plain', color: GREY.ink })
    looks.material('gateLintel', { kind: 'plain', color: ACCENT.ochre })
    const post = (id: string, side: -1 | 1): SceneNode =>
      block(id, [GATE[0] + (side * (PASSAGE + POST)) / 2, GATE[1]], [POST, 11, POST], 'gatePosts')
    return {
      worlds: {
        field: {
          ...world,
          environment: { background: '#8f939b', skybox: looks.sky('overcast') },
          textures: { ...world.textures, ...looks.textures },
          materials: { ...world.materials, ...looks.materials },
          objects: [
            ...world.objects,
            group('objects', [
              {
                type: 'cylinder', id: 'pillar', radius: 4, height: 17.5, position: [PILLAR[0], 8.75, PILLAR[1]],
                material: 'pillar',
              },
              // Sunk a little into the floor, as if it lay in a hollow: it does not look as if it would roll
              { type: 'sphere', id: 'ball', radius: 6, position: [BALL[0], 5.8, BALL[1]], material: 'ball' },
              group('steppedBlock', [
                block('stepsFoot', STEPS, [14, 4, 14], 'stepsDark'),
                block('stepsMiddle', STEPS, [9.6, 4, 9.6], 'stepsLight', 4),
                block('stepsTop', STEPS, [5.2, 4, 5.2], 'stepsDark', 8),
              ]),
              group('gate', [
                post('gateLeft', -1), post('gateRight', 1), block('gateLintel', GATE, [16, 3, 4], 'gateLintel', 11),
              ]),
            ]),
          ],
          spawns: { start: spawnAt(0, SIZE / 2 - 6) },
          zones: Object.fromEntries(SQUARES.map(({ id, zone }) => [id, zone])),
        },
      },
      task,
      images: looks.images,
      version: '1.1',
    }
  },
})
