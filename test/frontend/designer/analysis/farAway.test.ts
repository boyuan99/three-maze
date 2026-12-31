// A thing that stands kilometres away by a slip of the keyboard: the plan of the places the animal gets to
// must not grow with the empty ground between, or all the memory goes (src/designer/analysis/region.ts).
import { afterEach, expect, it, vi } from 'vitest'
import { planDrawing } from '../../../../src/designer/analysis/plan.ts'
import { box, scene, tMaze } from './scenes.ts'

afterEach(() => vi.unstubAllGlobals())

it('a thing 30 km away leaves the plan of the maze as it is, and takes next to no memory', () => {
  const maze = tMaze(), alone = planDrawing(scene(maze))
  let most = 0
  vi.stubGlobal('Uint8Array', new Proxy(Uint8Array, {
    construct(real, given, self) {
      const made = Reflect.construct(real, given, self) as Uint8Array
      most = Math.max(most, made.length)
      return made
    },
  }))
  const lost = box('lost', [5, 5, 5], [0, 2.5, 3e6])
  const { shapes } = planDrawing(scene({ ...maze, primitives: [...maze.primitives, lost] }))
  expect(shapes.filter(({ id }) => id !== 'lost')).toEqual(alone.shapes)
  // A grid round everything has hundreds of millions of squares
  expect(most).toBeGreaterThan(0)
  expect(most).toBeLessThan(2e7)
})
