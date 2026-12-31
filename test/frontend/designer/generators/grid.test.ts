// The grid maze's cells (src/designer/generators/grid.ts): editing them, random mazes from a seed
// (random.ts), and the walls around the open ones (mazes/gridMaze.ts gridFaces), compared cell by cell
// and corner by corner with what a grid of any shape needs.
import { describe, expect, it } from 'vitest'
import {
  generatorById, gridDistances, gridSize, isOpen, randomMaze, resizeGrid, setGoal, setStart, shortestWay,
  toggleCell,
} from '../../../../src/designer/generators/index.ts'
import type { GridCells } from '../../../../src/designer/generators/index.ts'
import { cleanGrid } from '../../../../src/designer/generators/grid.ts'
import { gridFaces } from '../../../../src/designer/generators/mazes/gridMaze.ts'
import { createRandom, MAX_SEED } from '../../../../src/designer/generators/random.ts'

type Cell = GridCells['start']

const grid = (rows: string[], start: Cell = [0, 0], goal: Cell = start): GridCells => ({ rows, start, goal })
const openCells = (cells: GridCells) => cells.rows.join('').split('').filter(c => c === '.').length

describe('random numbers', () => {
  it('are those of mulberry32, so that a seed kept in a sidecar goes on meaning the same', () => {
    // From the reference as its author publishes it (bryc, code/jshash/PRNGs.md)
    const first = (seed: number) => Array.from({ length: 3 }, createRandom(seed).bits)
    expect(first(0)).toEqual([1144304738, 1416247, 958946056])
    expect(first(1)).toEqual([2693262067, 11749833, 2265367787])
    expect(first(MAX_SEED)).toEqual([3850105811, 813802916, 3073704848])
    for (const seed of [-1, 0.5, NaN, 2 ** 32]) expect(() => createRandom(seed)).toThrow(/is an integer/)
  })

  it('below n are whole numbers from 0 to n - 1, one as often as another', () => {
    const random = createRandom(9), counts = [0, 0, 0, 0, 0, 0, 0]
    for (let i = 0; i < 70_000; i++) counts[random.below(7)]!++
    for (const count of counts) expect(Math.abs(count - 10_000)).toBeLessThan(400) // 4 standard deviations
    expect(random.below(1)).toBe(0)
    for (const n of [0, -3, 1.5, 2 ** 33]) expect(() => random.below(n)).toThrow(/needs an integer/)
  })
})

describe('random mazes', () => {
  it('are connected, with one way between any two places, from a corner to the farthest dead end', () => {
    for (let seed = 0; seed < 200; seed++) {
      const size = { columns: 5 + (seed % 9) * 2, rows: 3 + (seed % 7) * 2 }
      const cells = randomMaze(seed, size)
      expect(gridSize(cells)).toEqual(size)
      const distances = gridDistances(cells, cells.start)
      cells.rows.forEach((row, r) => [...row].forEach((c, k) => {
        expect(distances[r]![k]! >= 0, `seed ${seed}, cell ${k}, ${r}`).toBe(c === '.')
      }))
      // Connected with one passage fewer than places: a tree. Places are at even rows and columns
      const places = ((size.columns + 1) / 2) * ((size.rows + 1) / 2)
      expect(openCells(cells)).toBe(2 * places - 1)
      expect(cells.start).toEqual([0, size.rows - 1])
      expect(distances[cells.goal[1]]![cells.goal[0]]).toBe(Math.max(...distances.flat()))
      expect(shortestWay(cells).length).toBe(Math.max(...distances.flat()) + 1)
    }
  })

  it('come from the seed alone, and differ between seeds', () => {
    expect(randomMaze(7, { columns: 9, rows: 7 })).toEqual({
      rows: ['...#.....', '.#.#####.', '.#.....#.', '.#####.#.', '.#...#...', '.#.#.###.', '.#.#.....'],
      start: [0, 6], goal: [2, 6],
    })
    expect(randomMaze(12)).toEqual(randomMaze(12))
    expect(new Set(Array.from({ length: 50 }, (_, seed) => randomMaze(seed).rows.join())).size).toBe(50)
  })

  it('get a second way with every loop, and take odd sizes', () => {
    const plain = randomMaze(4, { columns: 13, rows: 13 })
    for (const loops of [1, 5]) {
      const cells = randomMaze(4, { columns: 13, rows: 13, loops })
      expect(openCells(cells)).toBe(openCells(plain) + loops)
      expect(shortestWay(cells).length).toBeGreaterThan(1)
    }
    expect(gridSize(randomMaze(1, { columns: 8, rows: 1 }))).toEqual({ columns: 7, rows: 3 })
  })
})

describe('editing', () => {
  const cells = grid(['..#', '.#.', '...'], [0, 0], [2, 2])

  it('toggles a cell, but closes neither the start nor the goal nor anything outside', () => {
    expect(toggleCell(cells, 2, 0).rows).toEqual(['...', '.#.', '...'])
    expect(toggleCell(cells, 1, 0).rows).toEqual(['.##', '.#.', '...'])
    expect(toggleCell(toggleCell(cells, 1, 1), 1, 1)).toEqual(cells)
    for (const [c, r] of [[0, 0], [2, 2], [3, 0], [0, -1], [0.5, 1]] as const) {
      expect(toggleCell(cells, c, r)).toEqual(cells)
    }
    expect(cells.rows).toEqual(['..#', '.#.', '...']) // the grid given is left alone
  })

  it('opens the cell that the start or the goal is put into', () => {
    expect(setStart(cells, 1, 1)).toEqual({ rows: ['..#', '...', '...'], start: [1, 1], goal: [2, 2] })
    expect(setGoal(cells, 2, 0)).toEqual({ rows: ['...', '.#.', '...'], start: [0, 0], goal: [2, 0] })
    for (const [c, r] of [[3, 0], [0, 3], [-1, 1]] as const) {
      expect([setStart(cells, c, r), setGoal(cells, c, r)]).toEqual([cells, cells])
    }
  })

  it('grows with closed cells and keeps the start and the goal on open ones when it shrinks', () => {
    const larger = resizeGrid(cells, 5, 4)
    expect(larger).toEqual({ ...cells, rows: ['..###', '.#.##', '...##', '#####'] })
    expect(resizeGrid(larger, 3, 3)).toEqual(cells)
    const smaller = resizeGrid(cells, 2, 2)
    expect(smaller.rows).toEqual(['..', '.#'])
    for (const place of [smaller.start, smaller.goal]) expect(isOpen(smaller, ...place)).toBe(true)
    // Nothing open left: the start opens its cell
    expect(resizeGrid(grid(['#.'], [1, 0]), 1, 1)).toEqual(grid(['.'], [0, 0]))
  })

  it('finds a shortest way, or none', () => {
    expect(shortestWay(cells)).toEqual([[0, 0], [0, 1], [0, 2], [1, 2], [2, 2]])
    expect(shortestWay(grid(['.#.'], [0, 0], [2, 0]))).toEqual([])
    expect(shortestWay(grid(['.']))).toEqual([[0, 0]])
  })

  it('makes a usable grid of anything', () => {
    const fallback = grid(['..'])
    const clean = (value: unknown) => cleanGrid(value, fallback, 10, 10)
    for (const nothing of [null, 3, {}, { rows: [] }, { rows: ['##', '#'] }, { rows: 'x' }]) {
      const messages = [expect.stringMatching(/with an open cell/)]
      expect(clean(nothing)).toEqual({ cells: fallback, messages })
    }
    expect(clean({ rows: ['..', '.', 'x..'], start: [0, 0], goal: [2, 2] })).toEqual({
      cells: { rows: ['..#', '.##', '#..'], start: [0, 0], goal: [2, 2] },
      messages: ['There is no way from the start to the goal.'],
    })
    expect(clean({ rows: ['.#', '..'], start: [1, 0], goal: 'far' })).toMatchObject({
      cells: { start: [0, 0], goal: [0, 0] },
      messages: [/start must be/, /goal must be/, /same cell/].map(text => expect.stringMatching(text)),
    })
    const large = clean({ rows: Array(12).fill('.'.repeat(12)), start: [0, 0], goal: [9, 9] })
    expect(gridSize(large.cells)).toEqual({ columns: 10, rows: 10 })
    expect(large.messages).toEqual([expect.stringMatching(/10 columns and 10 rows/)])
  })
})

describe('the walls of a grid', () => {
  it('fill the strip of one wall thickness around the open cells, corners included, without overlaps', () => {
    const random = createRandom(3)
    const t = 0.25 // a quarter of a cell: every point of a grid of quarters is in a wall or not
    for (let trial = 0; trial < 60; trial++) {
      // Any pattern of cells, not only mazes: rooms, islands, cells that touch at a corner only
      const columns = 1 + random.below(7), rows = 1 + random.below(7), share = random.fraction()
      const cell = () => (random.fraction() < share ? '.' : '#')
      const row = () => Array.from({ length: columns }, cell).join('')
      const cells = grid(Array.from({ length: rows }, row))
      /** How many walls cover a square of the grid of quarters, by its near corner. */
      const covered = new Map<string, number>()
      for (const { left, right } of gridFaces(cells, t)) {
        const dx = Math.sign(right[0] - left[0]), dz = Math.sign(right[1] - left[1])
        expect(Math.abs(dx) + Math.abs(dz)).toBe(1)
        // The body lies to the left of the way from left to right
        const quarters = (a: number, b: number) =>
          [Math.round(4 * Math.min(a, b)), Math.round(4 * Math.max(a, b))] as const
        const [x0, x1] = quarters(left[0], right[0] + dz * t), [z0, z1] = quarters(left[1], right[1] - dx * t)
        for (let x = x0; x < x1; x++) {
          for (let z = z0; z < z1; z++) covered.set(`${x},${z}`, (covered.get(`${x},${z}`) ?? 0) + 1)
        }
      }
      const open = (x: number, z: number) => isOpen(cells, Math.floor(x / 4), Math.floor(z / 4))
      for (let x = -3; x < 4 * columns + 3; x++) {
        for (let z = -3; z < 4 * rows + 3; z++) {
          const beside = [-1, 0, 1].some(dx => [-1, 0, 1].some(dz => open(x + dx, z + dz)))
          const place = `${cells.rows.join('/')} at ${x / 4}, ${z / 4}`
          expect(covered.get(`${x},${z}`) ?? 0, place).toBe(!open(x, z) && beside ? 1 : 0)
        }
      }
    }
  })

  it('stand around an agent that looks along the way to the goal', () => {
    for (let seed = 0; seed < 40; seed++) {
      const cells = randomMaze(seed, { columns: 7, rows: 5, loops: seed % 3 })
      const { spawns, notes } = generatorById('gridMaze').build({ cells, cellSize: 8 })
      const way = shortestWay(cells), [start, next] = way, angle = (spawns.start!.heading! * Math.PI) / 180
      expect(next![0] - start![0]).toBeCloseTo(-Math.sin(angle), 9)
      expect(next![1] - start![1]).toBeCloseTo(-Math.cos(angle), 9)
      expect(notes).toEqual([`The shortest way from the start to the goal is ${8 * (way.length - 1)} cm.`])
    }
  })

  it('are as few straight pieces as the grid has straight stretches, and the goal has its own', () => {
    const count = (cells: GridCells) => {
      const faces = gridFaces(cells, 0.1)
      return [faces.filter(f => !f.goal).length, faces.filter(f => f.goal).length]
    }
    expect(count(grid(['.....'], [0, 0], [4, 0]))).toEqual([3, 3])
    // A block with a way round it: four walls around the block, four outside, two of which the goal cuts
    expect(count(grid(['...', '.#.', '...'], [2, 2], [0, 0]))).toEqual([8, 2])
    expect(count(grid(['...', '.#.', '...'], [2, 2], [1, 0]))).toEqual([8, 2])
  })
})
