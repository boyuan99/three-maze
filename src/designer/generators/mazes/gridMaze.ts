// The grid maze: corridors along the open cells of a grid that a person draws or a seed makes up
// (../grid.ts). A cell is as large as a corridor is wide. Walls stand in the closed cells, against
// the open ones, and are joined into the longest straight pieces.
import type { Vec2 } from '../../../experiment/types.ts'
import { gridSize, isOpen, shortestWay } from '../grid.ts'
import { FLOOR, QUIET_BARS, QUIET_STRIPES, REWARD, SKY_COLORS, surroundFields, wallFields } from '../looks.ts'
import { cells, defineGenerator, length, look } from '../parameters.ts'
import type { PatternSpec } from '../patterns.ts'
import {
  createPalette, dimension, floorBox, group, grown, mazeScene, rect, spawnAt, tidy, tidyDown, wallBehind,
  zoneOver,
} from '../scene.ts'
import { intervalField, rewardAt, taskFields, trialsField } from '../tasks.ts'
import type { GridCells } from '../types.ts'

/** A straight wall: its face from left to right as seen from the corridor, and where it stands. */
interface Face {
  left: Vec2
  right: Vec2
  /** Whether it runs from left to right on the plan (along x) or from far to near. */
  across: boolean
  /** Whether it is one of the goal cell's. */
  goal: boolean
}

/** The sides of a cell: the heading that looks at one, the step out through it, and the step to its right. */
const SIDES = [
  { heading: 0, out: [0, -1], along: [1, 0] }, { heading: -90, out: [1, 0], along: [0, 1] },
  { heading: 180, out: [0, 1], along: [-1, 0] }, { heading: 90, out: [-1, 0], along: [0, -1] },
] as const

/**
 * The walls of a grid whose cells have side 1, the grid's far left corner at the origin. As in
 * wallsAlong(), a wall starts exactly at its left corner. At its right end it runs on by `thickness`
 * where the corner behind it is empty, and stops short by as much where the cell it stands in is seen
 * from the side too: that corner belongs to the wall there. Two open cells that touch at a corner only
 * have both kinds of neighbour there, and stopping short is right for them as well.
 */
export function gridFaces(grid: GridCells, thickness: number): Face[] {
  const faces: Face[] = []
  const { columns, rows } = gridSize(grid)
  const isGoal = (c: number, r: number) => c === grid.goal[0] && r === grid.goal[1]
  for (const { out: [ox, oz], along: [ax, az] } of SIDES) {
    /** Whether a cell has a wall on this side. */
    const walled = (c: number, r: number) => isOpen(grid, c, r) && !isOpen(grid, c + ox, r + oz)
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        if (!walled(column, row)) continue
        // The goal's walls are pieces of their own; of the others, only the leftmost cell begins one
        const goal = isGoal(column, row)
        const goesOn = (c: number, r: number) => walled(c, r) && isGoal(c, r) === goal
        if (goesOn(column - ax, row - az)) continue
        let count = 1
        while (goesOn(column + count * ax, row + count * az)) count++
        const [nc, nr] = [column + count * ax, row + count * az]
        const more = walled(nc, nr) ? 0 : isOpen(grid, nc + ox, nr + oz) ? -thickness : thickness
        // The middle of the first cell's side, and from there along the wall
        const x = column + 0.5 + ox / 2, z = row + 0.5 + oz / 2, to = count - 0.5 + more
        const left: Vec2 = [x - ax / 2, z - az / 2], right: Vec2 = [x + to * ax, z + to * az]
        faces.push({ left, right, across: ax !== 0, goal })
      }
    }
  }
  return faces
}

const DEFAULT_CELLS: GridCells = {
  rows: [
    '...#.....',
    '.#####.##',
    '.....#...',
    '.#.#####.',
    '.#...#...',
    '##.#.#.#.',
    '...#...#.',
  ],
  start: [0, 6],
  goal: [8, 0],
}

export const gridMaze = defineGenerator({
  id: 'gridMaze',
  title: 'Grid maze',
  summary: 'Corridors on a grid, drawn cell by cell or made up at random, with a start and a goal.',
  kind: 'maze',
  parameters: {
    cells: cells('Cells', 'Click to open or close a cell. The start and the goal stay open.', DEFAULT_CELLS),
    cellSize: length('Cell size', 'Side of a cell: the free width of the corridors.', 10, 2, 100),
    ...wallFields(),
    acrossLook: look('Walls across', 'Walls that run from left to right on the plan. Two looks tell the '
      + 'animal which way it faces.', QUIET_BARS),
    alongLook: look('Walls along', 'Walls that run from the near to the far side.', QUIET_STRIPES),
    goalLook: look('Goal', 'The walls around the goal cell.', REWARD),
    ...surroundFields({ ...FLOOR, period: 5 }),
    ...taskFields('Reward at the goal, a blank interval, and back to the start.'),
    ...intervalField(),
    ...trialsField('Trials', 'The session ends after this many.', 60),
  },

  constrain(v, say) {
    // A closed cell between two corridors holds a wall for each
    const most = tidyDown(v.cellSize / 2)
    if (v.wallThickness <= most) return
    v.wallThickness = most
    say('wallThickness', `Two walls must fit into a cell; ${most} cm is used.`)
  },

  build(v) {
    const palette = createPalette()
    const { columns, rows } = gridSize(v.cells), { start, goal } = v.cells
    const s = v.cellSize, t = v.wallThickness, x = (columns * s) / 2, z = (rows * s) / 2
    const place = (column: number, row: number): Vec2 => [column * s - x, row * s - z]
    const faces = gridFaces(v.cells, t / s), size = { height: v.wallHeight, thickness: t }
    /** A group of walls with one look; none if there are no such walls. */
    const walls = (id: string, name: string, pattern: PatternSpec, chosen: Face[]) => {
      if (chosen.length === 0) return []
      const material = palette.material(id, pattern)
      return [group(id, chosen.map(({ left, right }, i) =>
        wallBehind(`${name}${i + 1}`, place(...left), place(...right), size, material)))]
    }

    // The agent looks along the way to the goal; if there is none, into the first open neighbour
    const way = shortestWay(v.cells)
    const next = SIDES.find(({ out: [dx, dz] }) => {
      const c = start[0] + dx, r = start[1] + dz
      return way[1] ? way[1][0] === c && way[1][1] === r : isOpen(v.cells, c, r)
    })

    // The floor's pattern begins at a corner of the cells: whole periods lie outside them, under the walls
    const period = v.floor.kind === 'plain' || v.floor.period > s ? t : v.floor.period
    const rim = period * Math.ceil(t / period - 1e-9)
    const outline = rect(-x, -z, x, z), gap = Math.max(4, Math.max(x, z) / 10)
    const startAt = spawnAt(...place(start[0] + 0.5, start[1] + 0.5), next?.heading)
    return mazeScene(palette, SKY_COLORS[v.sky], startAt, {
      objects: [
        floorBox('floor', grown(outline, rim), palette.material('floor', v.floor)),
        ...walls('wallsAcross', 'across', v.acrossLook, faces.filter(f => f.across && !f.goal)),
        ...walls('wallsAlong', 'along', v.alongLook, faces.filter(f => !f.across && !f.goal)),
        ...walls('goalWalls', 'goalWall', v.goalLook, faces.filter(f => f.goal)),
      ],
      zones: { goal: zoneOver(rect(...place(...goal), ...place(goal[0] + 1, goal[1] + 1)), v.wallHeight) },
      task: v.task ? rewardAt(['goal'], v) : null,
      dimensions: [
        dimension([-x, z + t], [x, z + t], gap),
        dimension([x + t, z], [x + t, -z], gap),
        dimension([-x, -z - t], [-x + s, -z - t], -gap),
      ],
      notes: way.length > 1
        ? [`The shortest way from the start to the goal is ${tidy((way.length - 1) * s)} cm.`] : [],
    })
  },
})
