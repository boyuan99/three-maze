// The linear track of place-cell recordings: 200 cm long, with a reward site at either end and low rims
// instead of walls, so that the mouse looks out over a landscape and five landmarks. No two of them have the
// same outline or size, and they stand on either side at uneven distances, so that every place of the track
// has a view of its own. The mountains behind them are dark, and so is a red or a deep green to a mouse
// (../light.ts): so the landmarks are light, and stand out from the mountains and the sky on the way there and
// on the way back (test/frontend/designer/gallery/light.test.ts).
//
// The track stands on a foot, and the landmarks as low as that, near the rim. So it hides where they end,
// and they need no ground of their own: the meadow is part of the sky.
//
// On linear tracks rats showed how place cells fire in sequence within each theta cycle (Skaggs et al. 1996;
// Foster & Wilson 2007). Harvey et al. 2009 brought the track to mice on a ball, with the rule used here: no
// second reward at the same end.
//
// Skaggs et al. 1996, Hippocampus 6:149, doi:10.1002/(SICI)1098-1063(1996)6:2<149::AID-HIPO6>3.0.CO;2-K
// Foster & Wilson 2007, Hippocampus 17:1093, doi:10.1002/hipo.20345
// Harvey et al. 2009, Nature 461:941, doi:10.1038/nature08499
import type { SceneNode, State, Task, Vec2, Vec3 } from '../../../src/experiment/types.ts'
import { floorBox, group, rect, spawnAt, zoneOver } from '../../../src/designer/generators/scene.ts'
import {
  ACCENT, createLooks, defineDesign, endTrial, go, GREY, reward, set, speckled, startTrial,
} from '../helpers.ts'

const HALF = 100
const WIDTH = 10
const RIM = { height: 2.4, thickness: 0.8 }
/** Length of a reward site, from the end board on. */
const SITE = 12
/** What stands beside the track stands as low as its foot. */
const GROUND = -5

const x = WIDTH / 2, outside = x + RIM.thickness

const rim = (id: string, side: -1 | 1): SceneNode => ({
  type: 'box', id, size: [RIM.thickness, RIM.height, 2 * HALF],
  position: [side * (x + RIM.thickness / 2), RIM.height / 2, 0], material: 'rims',
})
const board = (id: string, side: -1 | 1): SceneNode => ({
  type: 'box', id, size: [2 * outside, 8, 1], position: [0, 4, side * (HALF + 0.5)], material: 'endBoards',
})
/** A block beside the track, its foot `base` above the ground. */
const block = (id: string, size: Vec3, [bx, bz]: Vec2, material: string, base = 0): SceneNode =>
  ({ type: 'box', id, size, position: [bx, GROUND + base + size[1] / 2, bz], material })
const column = (id: string, radius: number, height: number, [cx, cz]: Vec2, material: string): SceneNode =>
  ({ type: 'cylinder', id, radius, height, position: [cx, GROUND + height / 2, cz], material })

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
  id: 'linear-track',
  title: 'Linear track',
  lead: 'The mouse runs back and forth between the two ends of a track 200 cm long, in an open landscape.',
  about: 'The standard track for place cells and theta sequences: many runs past the same places in both '
    + 'directions. Only the end it did not visit last is rewarded, and a run lasts from leaving one end to '
    + 'reaching the other.',
  family: 'Tracks',
  order: 1,
  words: ['place cells', 'theta', 'shuttle', 'landmarks', 'mountains', 'open'],
  view: { at: [0, 78] },
  picture: { from: [0.7, 0.62, 0.8], fov: 36 },
  build() {
    const looks = createLooks()
    looks.material('track', speckled('#918d84', '#aaa69c'))
    looks.material('rims', { kind: 'plain', color: GREY.bone })
    looks.material('site', speckled(ACCENT.reward, '#4b7cae'))
    looks.material('endBoards',
      { kind: 'dots', period: 12, diameter: 2.4, coverage: 0.3, seed: 2, colors: [ACCENT.reward, '#d5dfe8'] })
    looks.material('stripedTower',
      { kind: 'grating', period: 5, orientation: 0, colors: [GREY.chalk, GREY.graphite] })
    looks.material('ball', { kind: 'plain', color: ACCENT.sand })
    looks.material('pole', { kind: 'plain', color: GREY.graphite })
    looks.material('columns', { kind: 'plain', color: GREY.stone })
    looks.material('cairn', { kind: 'plain', color: GREY.chalk })
    looks.material('cairnMiddle', { kind: 'plain', color: ACCENT.ochre })
    looks.material('gate', { kind: 'plain', color: '#7ea6a2' })
    return {
      worlds: {
        track: {
          fall: 'none',
          environment: { background: '#6f8fb0', skybox: looks.sky('alps-meadow') },
          textures: looks.textures,
          materials: looks.materials,
          objects: [
            group('track', [
              floorBox('trackFloor', rect(-outside, -HALF + SITE, outside, HALF - SITE), 'track'),
              rim('rimLeft', -1), rim('rimRight', 1),
              block('trackFoot', [2 * x, -1 - GROUND, 2 * HALF], [0, 0], 'rims'),
            ]),
            group('farSite', [
              floorBox('farSiteFloor', rect(-outside, -HALF - 1, outside, -HALF + SITE), 'site'),
              board('farBoard', -1),
            ]),
            group('nearSite', [
              floorBox('nearSiteFloor', rect(-outside, HALF - SITE, outside, HALF + 1), 'site'),
              board('nearBoard', 1),
            ]),
            group('landmarks', [
              block('stripedTower', [5, 25, 5], [-11, 52], 'stripedTower'),
              group('ballOnPole', [
                column('pole', 0.6, 13, [11, 28], 'pole'),
                { type: 'sphere', id: 'ball', radius: 4, position: [11, GROUND + 16.4, 28], material: 'ball' },
              ]),
              group('columns', [
                column('columnLow', 1.2, 11, [-10.5, -17], 'columns'),
                column('columnMiddle', 1.2, 16, [-10.5, -21], 'columns'),
                column('columnHigh', 1.2, 21, [-10.5, -25], 'columns'),
              ]),
              {
                ...group('cairn', [
                  block('cairnFoot', [7, 9, 7], [10.3, -52], 'cairn'),
                  block('cairnMiddle', [5, 5, 5], [10.3, -52], 'cairnMiddle', 9),
                  block('cairnTop', [2.8, 5, 2.8], [10.3, -52], 'cairn', 14),
                ]),
                label: 'Three stones, one on another',
              },
              group('gate', [
                block('gateNear', [2.2, 17, 2.2], [-10.5, -70], 'gate'),
                block('gateFar', [2.2, 17, 2.2], [-10.5, -80], 'gate'),
                block('gateLintel', [2.2, 2.2, 12.2], [-10.5, -75], 'gate', 17),
              ]),
            ]),
          ],
          spawns: { start: spawnAt(0, HALF - SITE - 6) },
          zones: {
            farEnd: zoneOver(rect(-x, -HALF, x, -HALF + SITE), 6),
            nearEnd: zoneOver(rect(-x, HALF - SITE, x, HALF), 6),
          },
        },
      },
      task,
      images: looks.images,
    }
  },
})
