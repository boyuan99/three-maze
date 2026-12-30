// The one-way corridor of head-fixed imaging: every lap leads past the same stretches of wall, each with
// its own pattern, to a reward site, and at the end the screen goes black and the next lap begins, as for the
// mice of Plitt & Giocomo 2021 and Sun et al. 2025 (those of Dombeck et al. 2010 still ran back and forth).
// Over days such a corridor shows how the cells of a map change (Hainmueller & Bartos 2018).
//
// The corridor goes on beyond the lap, behind the start with the last stretches of a lap and beyond the end
// with the first ones, and mist hides what is more than 145 cm away. So the mouse sees no end, whichever
// way it looks, and what comes next always comes from the same distance. All patterns but that of the
// reward site are grey, and all are bold (6 to 16 cm to a period): beside the mouse they are plain to see.
// Farther on the walls are seen at a slant, and at 0.5 cycles per degree (src/designer/ui/look/seen.ts) the
// mouse makes the patterns out 20 to 40 cm ahead, the level lines of the first stretch much farther.
//
// Dombeck et al. 2010, Nat Neurosci 13:1433, doi:10.1038/nn.2648
// Hainmueller & Bartos 2018, Nature 558:292, doi:10.1038/s41586-018-0191-2
// Plitt & Giocomo 2021, Nat Neurosci 24:705, doi:10.1038/s41593-021-00816-6
// Sun et al. 2025, Nature 640:165, doi:10.1038/s41586-024-08548-w
import type { SceneNode, Task } from '../../../src/experiment/types.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import { floorBox, group, rect, spawnAt, wallBehind, zoneOver } from '../../../src/designer/generators/scene.ts'
import {
  ACCENT, createLooks, defineDesign, endTrial, go, GREY, pause, reward, speckled, startTimer, startTrial,
} from '../helpers.ts'

const WIDTH = 12
const WALLS = { height: 12, thickness: 1 }
/** A stretch with its pattern, and the dark joint at its end that marks where the next one begins. */
const STRETCH = 50, JOINT = 2
const MIST = '#55534e'

const INKS = { colors: [GREY.bone, GREY.graphite] } satisfies Partial<PatternSpec>
/** The stretches of a lap in order; tiles divide their 48 cm, so both walls of the corridor look alike. */
const STRETCHES: ReadonlyArray<{ name: string, look: PatternSpec }> = [
  { name: 'plain', look: { kind: 'stripes', period: 12, duty: 0.12, colors: ['#97938a', GREY.graphite] } },
  { name: 'bars', look: { kind: 'grating', period: 6, ...INKS } },
  { name: 'dots', look: { kind: 'dots', period: 16, diameter: 3, coverage: 0.42, seed: 4, ...INKS } },
  { name: 'slants', look: { kind: 'grating', period: 5.6569, orientation: 45, ...INKS } },
  { name: 'squares', look: { kind: 'checker', period: 8, ...INKS } },
  { name: 'reward', look: { kind: 'rings', period: 12, rings: 2, colors: [ACCENT.reward, '#dbe4ec'] } },
]
const LAP = STRETCHES.length * STRETCH
/** What is built of the laps before and after it, in stretches: more than the mist lets through. */
const BEFORE = 3, AFTER = 3

const task: Task = {
  trials: {
    seed: 7, seedPerSession: true,
    // The pause changes from lap to lap, so that no lap follows the last one like a clock
    factors: { interval: { uniform: [1.5, 3] } },
    blocks: [{ id: 'laps', trials: 150 }],
  },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [startTrial, startTimer('lapTime', 90)],
        on: {
          'enter:rewardSite': [go('runOn', reward(60))],
          'timer:lapTime': [go('interval', endTrial('tooSlow'))],
        },
      },
      runOn: {
        on: {
          'enter:lapEnd': [go('interval', endTrial('rewarded'))],
          'timer:lapTime': [go('interval', endTrial('rewarded'))],
        },
      },
      interval: pause({ seconds: { factor: 'interval' }, next: 'run', at: 'start' }),
    },
  },
  end: { maxDuration: 3600 },
  record: { perTrial: ['interval'] },
}

const x = WIDTH / 2

/** One stretch of the corridor, `index` counted from the start of the lap. */
function stretchAt(index: number, id: string, material: string): SceneNode {
  const near = -index * STRETCH, far = near - STRETCH, joint = far + JOINT
  return group(id, [
    wallBehind(`${id}Left`, [-x, near], [-x, joint], WALLS, material),
    wallBehind(`${id}Right`, [x, joint], [x, near], WALLS, material),
    wallBehind(`${id}JointLeft`, [-x, joint], [-x, far], WALLS, 'joints'),
    wallBehind(`${id}JointRight`, [x, far], [x, joint], WALLS, 'joints'),
  ])
}

/** The stretches from one to another on a floor of their own; `suffix` tells those outside the lap apart. */
function part(id: string, from: number, to: number, suffix = ''): SceneNode {
  const stretches = Array.from({ length: to - from }, (_, i) => {
    const index = from + i, { name } = STRETCHES[(index + STRETCHES.length) % STRETCHES.length]!
    return stretchAt(index, `${name}${suffix}`, name)
  })
  const ground = rect(-x - 1, -to * STRETCH, x + 1, -from * STRETCH)
  return group(id, [floorBox(`${id}Floor`, ground, 'floor'), ...stretches])
}

export default defineDesign({
  id: 'endless-corridor',
  title: 'Endless corridor',
  lead: 'Lap after lap the mouse runs down a 300 cm corridor whose walls change every 50 cm, to a reward near '
    + 'the end.',
  about: 'A one-way corridor as in two-photon imaging of head-fixed mice: every lap shows the same places in '
    + 'the same order, for place fields, how they change over days, and running towards a reward. The corridor '
    + 'goes on before and after the lap, so a mouse that runs on never sees an end.',
  family: 'Tracks',
  order: 2,
  words: ['imaging', 'two-photon', 'head-fixed', 'place fields', 'laps', 'one-way', 'virtual corridor', 'mist'],
  view: { at: [0, -44] },
  // One lap, without what is there only so that the mouse sees no end
  size: [WIDTH, LAP],
  picture: { from: [0.75, 0.7, 0.8], fov: 46, without: ['before', 'after', 'ends'] },
  build() {
    const looks = createLooks()
    looks.material('floor', speckled('#6d6a64', '#858179'))
    looks.material('joints', { kind: 'plain', color: GREY.ink })
    for (const { name, look } of STRETCHES) looks.material(name, look)
    const near = BEFORE * STRETCH, far = -(LAP + AFTER * STRETCH), outside = x + WALLS.thickness
    return {
      worlds: {
        corridor: {
          fall: 'none',
          environment: { background: MIST, fog: { type: 'linear', color: MIST, near: 30, far: 145 } },
          textures: looks.textures,
          materials: looks.materials,
          objects: [
            { ...part('before', -BEFORE, 0, 'Before'), label: 'The end of the lap before, in the mist behind' },
            part('lap', 0, STRETCHES.length),
            {
              ...part('after', STRETCHES.length, STRETCHES.length + AFTER, 'After'),
              label: 'The beginning of the next lap, in the mist ahead',
            },
            group('ends', [
              wallBehind('farEnd', [-outside, far], [outside, far], WALLS, 'joints'),
              wallBehind('nearEnd', [outside, near], [-outside, near], WALLS, 'joints'),
            ]),
          ],
          spawns: { start: spawnAt(0, 0) },
          zones: {
            rewardSite: zoneOver(rect(-x, -LAP + 14, x, -LAP + 36), WALLS.height),
            lapEnd: zoneOver(rect(-x, -LAP - 14, x, -LAP), WALLS.height),
          },
        },
      },
      task,
      images: looks.images,
      version: '1.1',
    }
  },
})
