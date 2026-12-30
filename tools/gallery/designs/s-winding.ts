// A canyon that winds to the right and to the left without an end, for the first days on the ball and to measure
// how well an animal steers. Head-fixed mice on a ball follow a winding corridor without training when their
// whiskers touch its walls (Sofroniew et al. 2014), and learn within about six sessions to steer down a virtual
// corridor by what they see (Heindorf, Arber & Keller 2018).
//
// To get through takes no steering: who only runs on slides along the walls and loses next to no time. That will
// do for the first days, and to reward every trial, however it was run, is one way to measure steering (Sofroniew
// et al. 2015). Here steering pays as well. In the middle of every bend lies a pale slab, and each of the four in
// a lap adds to the reward: it is 30 ms without any, and 90 with all. Who slides along the walls misses them, and
// so does who cuts the corners. But who sways from wall to wall runs over them all without a look. So a slab counts
// only for a mouse that has not come against the rock on the way there: on the slanting stretch before every bend
// one wall stands across what is straight ahead, and only who steers keeps off it. Who takes the right turns by
// heart soon misses some, since small errors add up (test/frontend/designer/gallery/habits.test.ts). The table has
// the slabs of every lap; the recording has the rest: how far the mouse was from the middle of the way, and by how
// much its heading was off.
//
// The first bend goes to the right or to the left, drawn for every lap, so that a lap has to begin with a look:
// there are two starts, one bend apart. A lap is 200 cm long, from the slab it starts on to the fourth one after
// it, and ends in the dark. The next one starts where to the last point everything looks as it did there: the
// canyon is the same again after two bends, the mouse never sees farther than 88 cm along it, and 100 cm more are
// built at either end. The layers of the rock are level and lead the eye round the bends.
//
// Sofroniew et al. 2014, J Neurosci 34:9537, doi:10.1523/JNEUROSCI.0712-14.2014
// Sofroniew et al. 2015, eLife 4:e12559, doi:10.7554/eLife.12559
// Heindorf, Arber & Keller 2018, Neuron 99:1040, doi:10.1016/j.neuron.2018.07.046
import type { Id, SceneNode, Task, Transition, Vec2, Zone } from '../../../src/experiment/types.ts'
import { beside, corridorAlong, placeOn, zoneAlong } from '../../../src/designer/generators/bends.ts'
import type { Leg, Way } from '../../../src/designer/generators/bends.ts'
import { floorBox, group, grown, rect, spawnAt, tidy, zoneOver } from '../../../src/designer/generators/scene.ts'
import { createLooks, defineDesign, endTrial, go, set, startTimer, startTrial, when } from '../helpers.ts'
import { block, evenSky, interval, LIT, SHOW, sunlight } from '../worlds.ts'

/** From the middle of a bend to that of the next one: cm along the way, and cm straight ahead. */
const BEAT = 50, AHEAD = 43
/** Every bend is a quarter turn: between two of them the way goes straight, 45 degrees to one side or the other. */
const DIAGONAL = Math.SQRT1_2
const RADIUS = (AHEAD - BEAT * DIAGONAL) / (DIAGONAL * (2 - Math.PI / 2)), STRAIGHT = BEAT - (Math.PI / 2) * RADIUS
/** How far apart the bends to the right and those to the left lie, across. */
const ASIDE = 2 * RADIUS * (1 - DIAGONAL) + STRAIGHT * DIAGONAL
const WIDTH = 14, WALL = { height: 8, thickness: 1.6 }, EDGE = WIDTH / 2 + WALL.thickness
/** Bends in a lap, and how many more are built before the first start and after the last end. */
const LAP = 4, MORE = 2
/** The side of a slab, cm; what each adds to the reward, and what there is without any, ms. */
const SLAB = 8, PER_SLAB = 15, LEAST = 30

/** The middle of a bend; they are counted from the first start on. There the way goes straight ahead. */
const bend = (n: number): Vec2 => [n % 2 ? ASIDE : 0, -AHEAD * n]
/** The way from the middle of one bend to that of another. */
function way(from: number, to: number): Way {
  const legs = Array.from({ length: to - from }, (_, i): Leg[] => {
    const turn = (from + i) % 2 ? 45 : -45
    return [{ turn, radius: RADIUS }, { straight: STRAIGHT }, { turn: -turn, radius: RADIUS }]
  })
  return { start: bend(from), heading: 0, legs: legs.flat() }
}
/** The slabs that count, by their bends: the first four in a lap that begins to the right, else the last. */
const SLABS = Array.from({ length: LAP + 1 }, (_, i) => i + 1)

/** A mouse has come against the rock when its middle is so near, cm: its body has a radius of 0.5. */
const TOUCH = 1
/** How deep a zone has to be for no fast mouse to be missed, cm. */
const DEEP = 7.1
/**
 * Where a mouse comes against the rock on the way to a slab: before the wall that stands across what is straight
 * ahead there, and on into it.
 */
function rock(n: number): Zone {
  const middle = placeOn(way(n - 1, n), BEAT / 2)
  const [x, z] = beside(middle, 0, Math.sign(middle.heading) * (WIDTH / 2 - TOUCH + DEEP / 2))
  return { position: [tidy(x), 1.5, tidy(z)], size: [DEEP, 3, 20], yaw: middle.heading }
}

const goesRight = { factor: 'firstBend', eq: 'right' } as const
const lapEnds: Transition =
  go('interval', { reward: { durationMs: { var: 'rewardMs' } } }, endTrial('rewarded'))
const task: Task = {
  variables: {
    slabs: { initial: 0, resetEachTrial: true },
    rewardMs: { initial: LEAST, resetEachTrial: true },
    // The last slab that counted, or was lost: to run to and fro over one does not pay
    lastSlab: { initial: 0, resetEachTrial: true },
  },
  trials: {
    seed: 7, seedPerSession: true,
    factors: { firstBend: { balancedShuffle: ['right', 'left'] } }, blocks: [{ id: 'laps', trials: 150 }],
  },
  stateMachine: {
    initial: 'setOut',
    states: {
      // Where a lap begins is known only once its trial has started: it does so before the world is seen
      setOut: {
        entry: [{ display: 'blank' }, { freeze: true }, startTrial],
        always: [
          when(goesRight, 'run', { teleport: 'start' }),
          // It stands on the first slab
          go('run', { teleport: 'startLeft' }, set({ lastSlab: 1 })),
        ],
      },
      run: {
        entry: [...SHOW, startTimer('lapTime', 90)],
        on: {
          ...Object.fromEntries(SLABS.flatMap((n) => {
            const isAhead = { var: 'lastSlab', lt: n }
            return [
              [`enter:slab${n}`, [{
                if: isAhead, do: [{ set: { lastSlab: n, slabs: { add: 1 }, rewardMs: { add: PER_SLAB } } }],
              }]],
              // Who has come against the rock on the way to a slab, and goes on, gets nothing for it
              [`exit:rock${n}`, [{ if: isAhead, do: [set({ lastSlab: n })] }]],
            ]
          })),
          'enter:endRight': [{ if: goesRight, ...lapEnds }],
          'enter:endLeft': [lapEnds],
          'timer:lapTime': [go('interval', endTrial('tooSlow'))],
        },
      },
      interval: interval(2, [go('setOut')]),
    },
  },
  end: { maxDuration: 3600 },
  record: { perTrial: ['firstBend', 'slabs'] },
}

/** The rock: its colours, and the layers from the foot of the wall up, by the height where each one ends, cm. */
const ROCK = ['#ead9b8', '#cfa56b', '#9c5a3c']
const LAYERS = [[1.3, 1], [1.8, 0], [3.4, 2], [4.8, 0], [5.3, 1], [6.2, 2], [6.8, 0], [WALL.height, 1]] as const

/** The canyon from one bend to another, on sand of its own, with slabs in some of the bends. */
function canyon(id: Id, from: number, to: number, slabs: readonly number[]): SceneNode {
  const { left, right } = corridorAlong(way(from, to), {
    width: WIDTH, ...WALL, dress: () => ({ material: 'rock' }),
    ids: { left: `${id}Left`, right: `${id}Right` }, nameOf: leg => `${id}${leg + 1}`,
  })
  return group(id, [
    floorBox(`${id}Sand`, rect(-EDGE, -AHEAD * to, ASIDE + EDGE, -AHEAD * from), 'sand'), left, right,
    // A hair higher than the sand, so that the two never flicker
    ...slabs.map((n, i) => block(`${id}Slab${i + 1}`, bend(n), [SLAB, 1, SLAB], 'slabs', { on: -0.96 })),
  ])
}

export default defineDesign({
  id: 's-winding',
  title: 'Winding track',
  lead: 'A canyon winds to the right and to the left without an end, and the mouse steers through it from one '
    + 'pale slab to the next.',
  about: 'For the first days on the ball, and to measure how well an animal steers by what it sees. A mouse that '
    + 'only runs on slides along the rock and gets little. A slab adds to the reward if the mouse has come there '
    + 'without running against the rock, and the table has the slabs of every lap. A lap begins to the right or to '
    + 'the left, at random.',
  family: 'S-shaped tracks',
  order: 2,
  words: [
    's-shaped', 's-track', 'slalom', 'winding', 'bends', 'curves', 'curved', 'serpentine', 'snake', 'meander',
    'steering', 'visually guided', 'habituation', 'training', 'first days', 'spherical treadmill', 'endless', 'canyon',
  ],
  // One lap, without what is there only so that the mouse sees no end
  size: [Math.round(ASIDE + WIDTH), LAP * AHEAD],
  picture: { from: [1, 1.1, 0.8], without: ['before', 'after', 'ends'] },
  // Half way to the first slab
  view: { at: [11, -21.5], heading: -36 },
  build() {
    const looks = createLooks(), first = -MORE, last = LAP + 1 + MORE
    looks.drawing('rock', {
      width: 32, height: 256, colors: ROCK, at: (_, y) => LAYERS.find(([top]) => y * WALL.height <= top)![1],
    }, { ...LIT, period: [4, WALL.height] })
    // Its pattern is, like the canyon, the same again after two bends
    looks.material('sand', {
      kind: 'dots', period: AHEAD / 2, diameter: 0.7, coverage: 0.18, seed: 3, colors: ['#b59a74', '#cdb48e'],
    }, LIT)
    looks.material('slabs', { kind: 'plain', color: '#e6d9bf' }, LIT)
    const slabZone = (n: number) => {
      const [x, z] = bend(n)
      return zoneOver(grown(rect(x, z, x, z), SLAB / 2), WALL.height)
    }
    /** Right behind a slab, all across the way. */
    const lapEnd = (n: number) => zoneAlong(way(n, n + 1), SLAB / 2, SLAB / 2 + 8, WIDTH, WALL.height)
    const end = (id: Id, n: number, beyond: number) => {
      const [x, z] = bend(n)
      return block(id, [x, z + beyond], [2 * EDGE, WALL.height, WALL.thickness], 'rock')
    }
    return {
      worlds: {
        canyon: {
          fall: 'none',
          environment: { background: '#c9b58f', skybox: evenSky(looks, '#4f8fc0', '#efe6cf') },
          // From behind and above: a wall is the lighter the more it stands across the way
          lights: sunlight([0, 100, 100], { sun: 1.5, sky: 2 }),
          textures: looks.textures, materials: looks.materials,
          objects: [
            { ...canyon('before', first, 0, [-1, 0]), label: 'What can be seen behind the first start' },
            canyon('lap', 0, LAP, [1, 2, 3]),
            {
              ...canyon('after', LAP, last, [4, 5, 6]),
              label: 'Where the other lap ends, and what is seen from there',
            },
            group('ends', [end('nearEnd', first, WALL.thickness / 2), end('farEnd', last, -WALL.thickness / 2)]),
          ],
          spawns: { start: spawnAt(...bend(0)), startLeft: spawnAt(...bend(1)) },
          zones: {
            ...Object.fromEntries(SLABS.map(n => [`slab${n}`, slabZone(n)])),
            ...Object.fromEntries(SLABS.map(n => [`rock${n}`, rock(n)])),
            endRight: lapEnd(LAP), endLeft: lapEnd(LAP + 1),
          },
        },
      },
      task, images: looks.images, version: '1.1',
    }
  },
})
