// A track in the form of the letter S: three lanes and two round bends, each 70 cm long, and a reward at both
// ends. The mouse runs to and fro, as rats did in a maze of this form (Howe et al. 2013), and with the same rule:
// no second reward at the same end.
//
// On a straight track the place, the direction and the distance run always go together. Here they come apart. The
// first lane and the last are run the same way, at other places and after other distances, and the one between
// them the other way. And the S is the same again when it is turned by half a circle, so the way back asks the
// legs for just what the way out did: a lane, a bend to the left, a lane, a bend to the right, a lane. Cells that
// follow the progress along a route, whatever its place and direction, as in the parietal cortex of rats (Nitz
// 2006), can be told by that from cells that know the place. The landmarks keep to the same symmetry: at the same
// distance on the way out and on the way back something stands at the same spot beside the mouse, but never the
// same thing.
//
// In the maze of Howe et al. one end held more than the other, and dopamine in the striatum rose higher on the way
// there, though the turns and the lengths were the same both ways. To ask that, change one reward in the task.
//
// The rims are lower than the eye, and the mouse has one landscape before it in all three lanes. Walls would make
// this another experiment: in a hairpin maze the maps of grid cells and place cells broke up at the turns and were
// alike in all lanes that were run the same way, but not when rats ran such a way without walls (Derdikman et al.
// 2009).
//
// Nitz 2006, Neuron 49:747, doi:10.1016/j.neuron.2006.01.037
// Derdikman et al. 2009, Nat Neurosci 12:1325, doi:10.1038/nn.2396
// Howe et al. 2013, Nature 500:575, doi:10.1038/nature12475
import type { GroupNode, Id, SceneNode, State, Task } from '../../../src/experiment/types.ts'
import { corridorAlong, placeOn, zoneAlong } from '../../../src/designer/generators/bends.ts'
import type { Way } from '../../../src/designer/generators/bends.ts'
import { group, spawnAt, tidy } from '../../../src/designer/generators/scene.ts'
import {
  ACCENT, createLooks, defineDesign, endTrial, go, GREY, reward, set, speckled, startTrial,
} from '../helpers.ts'
import { ball, block, column, LIT, sunlight, terrazzo } from '../worlds.ts'

/** The way out, stretch by stretch, and the length of each, cm. */
const STRETCHES = ['firstLane', 'firstBend', 'middleLane', 'secondBend', 'lastLane'], PART = 70
const LENGTH = STRETCHES.length * PART, RADIUS = tidy(PART / Math.PI)
const WIDTH = 10, RIM = { height: 2.4, thickness: 0.8 }
/** Length of a reward site, from the end board on. */
const SITE = 12
/** The track stands on the ground, and so does everything beside it. */
const GROUND = -5, on = { on: GROUND }

/** Seen from above the letter S, with its middle at 0. */
const WAY: Way = {
  start: [-PART / 2, 2 * RADIUS], heading: -90,
  legs: [
    { straight: PART }, { turn: 180, radius: RADIUS }, { straight: PART }, { turn: -180, radius: RADIUS },
    { straight: PART },
  ],
}

/**
 * Slabs to a bend, so many that their corners stay well inside the rims, and by how much every other one lies
 * lower, cm: where they overlap, none flickers.
 */
const FAN = 13, HAIR = 0.006

/** A slab of the floor in the middle of a stretch of the way; its edges lie under the rims. */
function slab(id: Id, from: number, to: number, material: Id, { long = to - from, low = 0 } = {}): SceneNode {
  const { at, heading } = placeOn(WAY, (from + to) / 2)
  return block(id, at, [WIDTH + 0.6, 1, long], material, { on: -1 - low, yaw: tidy(heading) })
}
/** The floor of a bend is a fan: every slab is as long as its part of the outer rim. */
function fan(name: Id, from: number): GroupNode {
  const step = PART / FAN, long = (2 * RADIUS + WIDTH + 0.6) * Math.tan(Math.PI / FAN / 2)
  return group(name, Array.from({ length: FAN }, (_, i) =>
    slab(`${name}${i + 1}`, from + i * step, from + (i + 1) * step, 'track', { long, low: i % 2 ? 0 : HAIR })))
}
/** The board across an end, half a centimetre beyond it. */
function board(id: Id, along: number): SceneNode {
  const { at, heading } = placeOn(WAY, along)
  return block(id, at, [WIDTH + 2 * RIM.thickness, 8 - GROUND, 1], 'endBoards', { ...on, yaw: heading })
}

/** A run to one end: rewarded there, and over; the next one begins when the mouse sets out again. */
function run(end: 'farEnd' | 'nearEnd', direction: 'out' | 'back', rest: string): State {
  return {
    entry: [startTrial, set({ direction })],
    on: { [`enter:${end}`]: [go(rest, reward(60), endTrial('rewarded'))] },
  }
}

const task: Task = {
  variables: { direction: { enum: ['out', 'back'], initial: 'out' } },
  stateMachine: {
    initial: 'runOut',
    states: {
      runOut: run('farEnd', 'out', 'atFarEnd'),
      atFarEnd: { on: { 'exit:farEnd': [go('runBack')] } },
      runBack: run('nearEnd', 'back', 'atNearEnd'),
      atNearEnd: { on: { 'exit:nearEnd': [go('runOut')] } },
    },
  },
  end: { maxTrials: 120, maxDuration: 2700 },
  record: { perTrial: ['direction'] },
}

export default defineDesign({
  id: 's-track',
  title: 'S-shaped track',
  lead: 'The mouse runs to and fro on a track in the form of an S, 350 cm long, with a reward at both ends.',
  about: 'Tells apart what always goes together on a straight track: the place, the direction and the distance '
    + 'run. Two lanes are run the same way, the one between them the other way. And the way back asks for the '
    + 'same turns as the way out, at other places: so cells that follow the route can be told from cells that '
    + 'know the place.',
  family: 'S-shaped tracks',
  order: 1,
  words: [
    's-shaped', 's-track', 's-maze', 'bends', 'curves', 'curved', 'hairpin', 'u-turn', 'serpentine', 'snake',
    'zigzag', 'place cells', 'grid cells', 'route', 'parietal', 'shuttle', 'landmarks', 'snow',
  ],
  view: { at: [22, 44.2], heading: -82 },
  build() {
    const looks = createLooks()
    terrazzo(looks, 'track', ['#8f8b83', '#a39f96', '#7f7b73', '#99958c'], 3)
    looks.material('sites', speckled(ACCENT.reward, '#4b7cae'), LIT)
    looks.material('endBoards',
      { kind: 'dots', period: 12, diameter: 2.4, coverage: 0.3, seed: 2, colors: [ACCENT.reward, '#d5dfe8'] }, LIT)
    looks.material('stripes',
      { kind: 'grating', period: 5, orientation: 0, colors: [GREY.chalk, GREY.graphite] }, LIT)
    const plain = { rims: ACCENT.sand, pole: GREY.slate, clay: ACCENT.clay }
    for (const [id, color] of Object.entries(plain)) looks.material(id, { kind: 'plain', color }, LIT)
    const rims = corridorAlong(WAY, {
      width: WIDTH, height: RIM.height - GROUND, thickness: RIM.thickness, dress: () => ({ material: 'rims' }),
      ids: { left: 'leftRim', right: 'rightRim' }, nameOf: leg => STRETCHES[leg]!,
    })
    const over = (from: number, to: number) => zoneAlong(WAY, from, to, WIDTH, 6)
    return {
      worlds: {
        track: {
          fall: 'none',
          environment: { background: '#c9cdd2', skybox: looks.sky('snow') },
          lights: sunlight([-60, 100, 50], { sun: 1.1, sky: 2.2 }),
          textures: looks.textures, materials: looks.materials,
          objects: [
            group('floor', [
              slab('firstLaneFloor', SITE, PART, 'track'), fan('firstBendFloor', PART),
              slab('middleLaneFloor', 2 * PART, 3 * PART, 'track'), fan('secondBendFloor', 3 * PART),
              slab('lastLaneFloor', 4 * PART, LENGTH - SITE, 'track'),
            ]),
            // The rims reach down to the ground, and the floor lies between them
            { ...group('rims', [rims.left, rims.right]), position: [0, GROUND, 0] },
            group('nearSite', [slab('nearSiteFloor', 0, SITE, 'sites'), board('nearBoard', -0.5)]),
            group('farSite', [
              slab('farSiteFloor', LENGTH - SITE, LENGTH, 'sites'), board('farBoard', LENGTH + 0.5),
            ]),
            // One in the middle of either bend, and one farther out between the same two lanes
            group('landmarks', [
              column('stripedColumn', [PART / 2, RADIUS], 3, 25, 'stripes', on),
              group('ballOnPole', [
                column('pole', [-PART / 2, -RADIUS], 0.7, 16, 'pole', on),
                ball('ball', [-PART / 2, -RADIUS], 5, 'clay', { on: GROUND + 15 }),
              ]),
              group('threeColumns', [-28, -22, -16].map((x, i) =>
                column(`column${i + 1}`, [x, RADIUS], 1.4, 14 + 5 * i, 'clay', on))),
              group('gate', [
                block('gateLeft', [15, -RADIUS], [2.4, 18, 2.4], 'clay', on),
                block('gateRight', [29, -RADIUS], [2.4, 18, 2.4], 'clay', on),
                block('gateBeam', [22, -RADIUS], [19, 3, 3], 'clay', { on: GROUND + 18 }),
              ]),
            ]),
          ],
          spawns: { start: spawnAt(6 - PART / 2, 2 * RADIUS, -90) },
          zones: { farEnd: over(LENGTH - SITE, LENGTH), nearEnd: over(0, SITE) },
        },
      },
      task,
      images: looks.images,
    }
  },
})
