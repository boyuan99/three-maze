// A labyrinth of 7 x 7 cells with one way to every place: a tree of corridors with twelve dead ends. In a
// larger one, with 64 dead ends, thirsty mice learned the way to water within about an hour, after some ten
// rewards (Rosenberg et al. 2021). This one is made from a seed (generators/grid.ts) and drawn with thin
// walls between the cells.
//
// Three things tell the mouse where it is, from far to near: four landmarks and the low sun on the evening
// horizon; the walls themselves, lighter where they run from left to right and darker where they run from near
// to far; and five signs in the depths of the labyrinth. Of the landmarks it sees the tower and the tree over the
// low walls from the middle of every cell, the pyramid and the bridge at least from the far side of one.
//
// What shows learning is the change from run to run, and not how short a run is. An animal that remembers
// nothing of the runs before, but goes into no cell twice within a run, needs 1.8 times the shortest way on
// average; if by chance it prefers the right direction, 1.1 times.
//
// Rosenberg et al. 2021, eLife 10:e66175, doi:10.7554/eLife.66175
import type { SceneNode, Task, Vec2 } from '../../../src/experiment/types.ts'
import { gridDistances, isOpen, randomMaze } from '../../../src/designer/generators/index.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import { floorBox, group, grown, rect, spawnAt, tidy, zoneOver } from '../../../src/designer/generators/scene.ts'
import type { Rect } from '../../../src/designer/generators/scene.ts'
import {
  ACCENT, createLooks, defineDesign, endTrial, go, GREY, panel, pause, reward, speckled, startTimer, startTrial,
} from '../helpers.ts'
import { arches, panoramaExr, pyramid, tower, tree } from '../panorama.ts'

const CELLS = 7, PITCH = 14, THICKNESS = 1.6, WALL_HEIGHT = 6.5
const HALF = THICKNESS / 2
/** The free way from the middle of a cell to its wall. */
const REACH = PITCH / 2 - HALF
const SKY = 'assets/four-landmarks-at-dusk.exr'

type Cell = [column: number, row: number]
/** The labyrinth's cells lie at the even places of the grid, what is between two of them at the odd ones. */
const GRID = randomMaze(26551, { columns: 2 * CELLS - 1, rows: 2 * CELLS - 1 })
const cellAt = ([column, row]: readonly [number, number]): Cell => [column / 2, row / 2]
const START = cellAt(GRID.start), GOAL = cellAt(GRID.goal)

/** Where a line between two cells lies, along x or z; line 0 is the border on the left or the far side. */
const lineAt = (line: number) => (line - CELLS / 2) * PITCH
const middleOf = ([column, row]: Cell): Vec2 => [lineAt(column + 0.5), lineAt(row + 0.5)]

/** The steps ahead, to the right, back and to the left, with the headings that look there. */
const WAYS = [[0, -1, 0], [1, 0, -90], [0, 1, 180], [-1, 0, 90]] as const
/** The ways out of a cell. */
const waysOut = ([column, row]: Cell) => WAYS.filter(([dx, dz]) => isOpen(GRID, 2 * column + dx, 2 * row + dz))

// ---- walls ----

/** Whether a wall stands on a line between two cells, one behind the other. */
const isAcross = (column: number, line: number) => !isOpen(GRID, 2 * column, 2 * line - 1)
/** Whether one stands between two cells side by side, or at the border. */
const isAlong = (line: number, row: number) =>
  line === 0 || line === CELLS || !isOpen(GRID, 2 * line - 1, 2 * row)
/** Whether a wall that runs from near to far passes a crossing of lines, or ends there. */
const isCrossed = (x: number, z: number) => isAlong(x, z - 1) || isAlong(x, z)

/** The pieces of a line in which walls stand, from one crossing to another; they end where `ends` holds. */
function pieces(has: (i: number) => boolean, ends = (_crossing: number) => false): Array<[number, number]> {
  const found: Array<[number, number]> = []
  for (let from = 0, i = 1; i <= CELLS; i++) {
    if (has(i - 1) && i < CELLS && has(i) && !ends(i)) continue
    if (has(i - 1)) found.push([from, i])
    from = i
  }
  return found
}

/**
 * The far and the near side close the corners. Inside, the walls that run from near to far take the
 * crossings with them, and the others end where such a wall stands: no two of them share a place.
 */
function walls(): { across: Rect[], along: Rect[] } {
  const rim = lineAt(CELLS) + HALF, lines = Array.from({ length: CELLS + 1 }, (_, i) => i)
  const across = [0, CELLS].map(line => rect(-rim, lineAt(line) - HALF, rim, lineAt(line) + HALF))
  for (const line of lines.slice(1, -1)) {
    for (const [from, to] of pieces(column => isAcross(column, line), x => isCrossed(x, line))) {
      const x0 = lineAt(from) + (isCrossed(from, line) ? HALF : -HALF)
      const x1 = lineAt(to) + (isCrossed(to, line) ? -HALF : HALF)
      across.push(rect(x0, lineAt(line) - HALF, x1, lineAt(line) + HALF))
    }
  }
  const along = lines.flatMap(line => pieces(row => isAlong(line, row)).map(([from, to]) => {
    const z0 = lineAt(from) + (from === 0 ? HALF : -HALF), z1 = lineAt(to) + (to === CELLS ? -HALF : HALF)
    return rect(lineAt(line) - HALF, z0, lineAt(line) + HALF, z1)
  }))
  return { across, along }
}

const wall = (id: string, { x0, x1, z0, z1 }: Rect, material: string): SceneNode => ({
  type: 'box', id, size: [tidy(x1 - x0), WALL_HEIGHT, tidy(z1 - z0)],
  position: [tidy((x0 + x1) / 2), WALL_HEIGHT / 2, tidy((z0 + z1) / 2)], material,
})

// ---- signs ----

const SIGNS: ReadonlyArray<{ id: string, look: PatternSpec }> = [
  { id: 'signTriangle', look: { kind: 'triangles', period: 5, colors: [GREY.chalk, ACCENT.clay] } },
  { id: 'signRing', look: { kind: 'rings', period: 5, rings: 1, colors: [GREY.chalk, ACCENT.teal] } },
  { id: 'signBars', look: { kind: 'grating', period: 2.5, orientation: 90, colors: [GREY.chalk, ACCENT.plum] } },
  { id: 'signSquares', look: { kind: 'checker', period: 5, colors: [GREY.chalk, ACCENT.ochre] } },
  { id: 'signLevels', look: { kind: 'grating', period: 2.5, orientation: 0, colors: [GREY.chalk, ACCENT.moss] } },
]

/** The dead ends but for the start and the goal, the farthest from the start first. */
function deadEnds(): Cell[] {
  const distances = gridDistances(GRID, GRID.start)
  const wayTo = ([column, row]: Cell) => distances[2 * row]![2 * column]!
  const isSame = (a: Cell, b: Cell) => a[0] === b[0] && a[1] === b[1]
  return Array.from({ length: CELLS ** 2 }, (_, i): Cell => [i % CELLS, Math.floor(i / CELLS)])
    .filter(cell => waysOut(cell).length === 1 && !isSame(cell, START) && !isSame(cell, GOAL))
    .sort((a, b) => wayTo(b) - wayTo(a))
}

/** A sign on the wall that one runs towards in a dead end: opposite to the only way in. */
function signIn(cell: Cell, id: string): SceneNode {
  const [dx, dz] = waysOut(cell)[0]!, [x, z] = middleOf(cell)
  const [, , heading] = WAYS.find(([ax, az]) => ax === -dx && az === -dz)!
  return panel(id, [x - dx * REACH, z - dz * REACH], heading, [5, 5], 0.8, id)
}

const task: Task = {
  stateMachine: {
    initial: 'explore',
    states: {
      explore: {
        entry: [startTrial, startTimer('searchTime', 300)],
        on: {
          'enter:goal': [go('interval', reward(100), endTrial('found'))],
          'timer:searchTime': [go('interval', endTrial('notFound'))],
        },
      },
      interval: pause({ seconds: 5, next: 'explore', at: 'start' }),
    },
  },
  end: { maxTrials: 40, maxDuration: 5400 },
}

export default defineDesign({
  id: 'grid-labyrinth',
  title: 'Labyrinth',
  lead: 'Forty-nine cells and one way through: the mouse finds the reward in a distant dead end, trial after '
    + 'trial with fewer detours.',
  about: 'For learning a complex space from scratch: exploration, sudden insight, shortest ways and the errors at '
    + 'every fork. Landmarks on the horizon and a few signs inside support both a map and a list of turns.',
  family: 'Mazes',
  order: 1,
  words: [
    'labyrinth', 'dead ends', 'exploration', 'insight', 'navigation', 'route', 'cognitive map', 'decision points',
  ],
  build() {
    const looks = createLooks()
    looks.images[SKY] = panoramaExr({
      sky: [[90, '#2c3350'], [45, '#565a7c'], [15, '#b98a86'], [0, '#e9b98d']],
      ground: [[0, '#5a4a4c'], [-15, '#43393f'], [-90, '#2e282f']],
      disc: { azimuth: 38, elevation: 24, radius: 4.5, color: '#f7ead0' },
      ranges: [
        { seed: 23, high: 10, low: 3, peaks: 6, color: '#8f6f7c' },
        { seed: 5, high: 5.5, low: 1, peaks: 10, color: '#64505f' },
      ],
      landmarks: [
        tower({ azimuth: 0, color: '#2b2535' }), tree({ azimuth: 90, color: '#2f2a38' }),
        pyramid({ azimuth: 180, color: '#3a2a33' }), arches({ azimuth: -90, color: '#2b2535' }),
      ],
    })
    const line = { kind: 'stripes', period: WALL_HEIGHT, orientation: 0, duty: 0.12 } satisfies PatternSpec
    looks.material('floor', speckled('#8a8175', '#a2988a'))
    looks.material('goalFloor', { kind: 'plain', color: ACCENT.reward })
    looks.material('wallsAcross', { ...line, colors: ['#cfc6b6', '#8d8474'] })
    looks.material('wallsAlong', { ...line, colors: ['#a89f90', '#6f675b'] })
    for (const { id, look } of SIGNS) looks.material(id, look)

    const { across, along } = walls(), ends = deadEnds(), side = lineAt(CELLS) + HALF, [gx, gz] = middleOf(GOAL)
    return {
      worlds: {
        labyrinth: {
          fall: 'none',
          environment: { background: '#8d6f78', skybox: { image: SKY } },
          textures: looks.textures,
          materials: looks.materials,
          objects: [
            floorBox('floor', rect(-side, -side, side, side), 'floor'),
            // A sheet on the floor of the last cell: seen only by who gets there
            {
              type: 'box', id: 'goalFloor', size: [2 * REACH, 0.04, 2 * REACH], position: [gx, 0.02, gz],
              material: 'goalFloor',
            },
            {
              ...group('wallsAlong', along.map((place, i) => wall(`along${i + 1}`, place, 'wallsAlong'))),
              label: 'Walls from near to far, the darker ones',
            },
            {
              ...group('wallsAcross', across.map((place, i) => wall(`across${i + 1}`, place, 'wallsAcross'))),
              label: 'Walls from left to right, the lighter ones',
            },
            group('signs', SIGNS.map(({ id }, i) => signIn(ends[i]!, id))),
          ],
          spawns: { start: spawnAt(...middleOf(START), waysOut(START)[0]![2]) },
          zones: { goal: zoneOver(grown(rect(gx, gz, gx, gz), REACH), WALL_HEIGHT) },
        },
      },
      task,
      images: looks.images,
    }
  },
})
