// A corridor that is wide and narrow in turn. Its walls carry nothing but random dots, so its places
// differ only in how near the dots are and how fast they go by: at the same speed they pass 2.4 times as
// fast on either side where the walls are 8 cm apart as where they are 19.2 cm apart. Honeybees slow down
// where a tunnel narrows, so that the walls go by at the same rate (Srinivasan et al. 1996); a mouse that
// kept to that rule would do so, too. Nearly half the neurons of mouse V1 follow a weighted sum of running
// speed and flow (Saleem et al. 2013), the speed cells of the entorhinal cortex the running speed (Kropff et
// al. 2015).
//
// Nothing else may tell the places apart. The floor is plain and the sky is even, both as bright as the
// dots and their ground together. Every wall is a whole number of the pattern's tiles long, the slanting
// ones too (sides of 19.2 and 5.6 cm make a slope of 20), so the scatter runs on round the bends without
// a seam.
//
// Srinivasan et al. 1996, J Exp Biol 199:237, doi:10.1242/jeb.199.1.237
// Saleem et al. 2013, Nat Neurosci 16:1864, doi:10.1038/nn.3567
// Kropff et al. 2015, Nature 523:419, doi:10.1038/nature14622
import type { SceneNode, Task, Vec2 } from '../../../src/experiment/types.ts'
import { averageColor } from '../../../src/designer/generators/index.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import {
  backedCorner, floorBox, group, rect, spawnAt, tidy, wallBehind, zoneOver,
} from '../../../src/designer/generators/scene.ts'
import { createLooks, defineDesign, endTrial, go, pause, reward, startTimer, startTrial } from '../helpers.ts'

const DOTS = {
  kind: 'dots', period: 20, diameter: 2.4, coverage: 0.4, seed: 6, colors: ['#d8d4ca', '#2f2e2b'],
} satisfies PatternSpec
const WALLS = { height: 13, thickness: 1 }
/** Half the free width of the wide and of the narrow stretches; the bend between them, along the way. */
const WIDE = 9.6, NARROW = 4, BEND = 19.2
const LONG = 60

/** The stretches from the start on, with half their width. */
const COURSE = [
  { name: 'wide1', half: WIDE }, { name: 'narrow1', half: NARROW }, { name: 'wide2', half: WIDE },
  { name: 'narrow2', half: NARROW }, { name: 'wide3', half: WIDE },
]
const NEAR = (COURSE.length * LONG + (COURSE.length - 1) * BEND) / 2
/** Where a stretch begins, seen from the start. */
const beginOf = (i: number) => tidy(NEAR - i * (LONG + BEND))

const task: Task = {
  trials: { seed: 11, seedPerSession: true, factors: { interval: { uniform: [1.5, 3] } }, blocks: [{ id: 'laps', trials: 120 }] },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [startTrial, startTimer('lapTime', 90)],
        on: {
          'enter:lapEnd': [go('interval', reward(60), endTrial('rewarded'))],
          'timer:lapTime': [go('interval', endTrial('tooSlow'))],
        },
      },
      interval: pause({ seconds: { factor: 'interval' }, next: 'run', at: 'start' }),
    },
  },
  end: { maxDuration: 3600 },
  record: { perTrial: ['interval'] },
}

/** The walls of both sides, and the posts behind the corners that point outwards. */
function sides(): { walls: SceneNode[], posts: SceneNode[] } {
  // The inner face of the right-hand side, corner by corner; the left one mirrors it
  const corners = COURSE.flatMap(({ half }, i): Vec2[] => [[half, beginOf(i)], [half, tidy(beginOf(i) - LONG)]])
  const names = COURSE.flatMap(({ name }, i) => [name, `bend${i + 1}`]).slice(0, -1)
  const walls = names.flatMap((name, i): SceneNode[] => {
    const [a, za] = corners[i]!, [b, zb] = corners[i + 1]!
    // Seen from the corridor a wall runs from left to right: ahead on the left side, back on the right one
    return [
      wallBehind(`${name}Left`, [-a, za], [-b, zb], WALLS, 'dots'),
      wallBehind(`${name}Right`, [b, zb], [a, za], WALLS, 'dots'),
    ]
  })
  // Where a wide stretch meets a bend the walls touch only along an edge
  const lean = Math.atan2(WIDE - NARROW, BEND) / 2
  const posts = corners.slice(1, -1).flatMap(([half, z], i): SceneNode[] => {
    if (half !== WIDE) return []
    const out = Math.cos(lean), along = (i % 2 ? 1 : -1) * Math.sin(lean)
    return [
      backedCorner(`post${i + 1}Left`, [-half, z], [-out, along], WALLS, 'plain'),
      backedCorner(`post${i + 1}Right`, [half, z], [out, along], WALLS, 'plain'),
    ]
  })
  return { walls, posts }
}

export default defineDesign({
  id: 'flow-corridor',
  title: 'Optic-flow corridor',
  lead: 'The walls come closer and draw apart again; to the mouse, the same running speed looks faster where it '
    + 'is narrow.',
  about: 'Separates running speed from optic flow, after the narrowing tunnels in which honeybees slow down: for '
    + 'speed control, for speed cells, and for visual cortex, where the two signals meet. Every stretch is a zone, '
    + 'so the log has the time spent in each.',
  family: 'Tracks',
  order: 3,
  words: ['optic flow', 'speed', 'random dots', 'visual cortex', 'tunnel', 'width'],
  view: { at: [0, NEAR - 38] },
  picture: { from: [0.65, 0.66, 0.82], fov: 44 },
  build() {
    const looks = createLooks(), even = averageColor(DOTS), { walls, posts } = sides(), outside = WIDE + 1
    looks.material('dots', DOTS)
    looks.material('plain', { kind: 'plain', color: even })
    return {
      worlds: {
        corridor: {
          fall: 'none',
          environment: { background: even },
          textures: looks.textures,
          materials: looks.materials,
          objects: [
            floorBox('floor', rect(-outside, -NEAR - 1, outside, NEAR + 1), 'plain'),
            group('walls', walls),
            group('posts', posts),
            group('ends', [
              wallBehind('farEnd', [-outside, -NEAR], [outside, -NEAR], WALLS, 'plain'),
              wallBehind('nearEnd', [outside, NEAR], [-outside, NEAR], WALLS, 'plain'),
            ]),
          ],
          spawns: { start: spawnAt(0, NEAR - 6) },
          zones: {
            ...Object.fromEntries(COURSE.map(({ name, half }, i) =>
              [name, zoneOver(rect(-half, beginOf(i) - LONG, half, beginOf(i)), WALLS.height)])),
            lapEnd: zoneOver(rect(-WIDE, -NEAR, WIDE, -NEAR + 12), WALLS.height),
          },
        },
      },
      task,
      images: looks.images,
      version: '1.1',
    }
  },
})
