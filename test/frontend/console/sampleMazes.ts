// Mazes of v0.3 for the tests of the list of experiments, and the hash of a text as Electron's main process gives it.
import { createHash } from 'node:crypto'
import type { V0Object, V0SceneConfig } from '../../../src/compat/v0/index.ts'

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

type Size = [width: number, height: number, depth: number]
export const box = (name: string, [width, height, depth]: Size, [x, y, z]: Size, more: object = {}): V0Object =>
  ({ name, geometry: { type: 'box', width, height, depth }, position: { x, y, z }, physics: { enabled: true, type: 'static' }, ...more })

/** A room of 40 x 60 cm with walls all around, in which the check finds nothing to complain about */
export const maze = (name: string, more: Partial<V0SceneConfig> & Record<string, unknown> = {}) => ({
  name, lights: [{ type: 'ambient', intensity: 1 }], ...more,
  objects: [
    box('floor', [40, 1, 60], [0, -0.5, 0]), box('left', [3, 10, 60], [-21.5, 5, 0]), box('right', [3, 10, 60], [21.5, 5, 0]),
    box('ahead', [46, 10, 3], [0, 5, -31.5]), box('behind', [46, 10, 3], [0, 5, 31.5]), ...more.objects ?? []
  ]
}) as V0SceneConfig & { name: string, objects: V0Object[] }

/** An object with an image: a sign over the wall ahead */
export const sign = (map: string) => box('sign', [10, 4, 1], [0, 20, -31], { material: { map }, physics: undefined })
