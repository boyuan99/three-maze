// The ids the v0 bridge gives a maze's solids (src/compiler/physics/fromV0.ts v0Solids), by which
// the collider manifest names the object each collider comes from.
import { expect, it } from 'vitest'
import type { V0SceneConfig } from '../../../src/compat/v0/config.ts'
import { v0Solids } from '../../../src/compiler/physics/fromV0.ts'

it("gives a solid its object's name where that is a valid id used once, else object<index>", () => {
  const names = ['wall', 'wall', 'post', 'Post', 'has space', '1st', 'object0', undefined, 'hidden']
  const config: V0SceneConfig = {
    objects: [
      ...names.map((name) => ({
        name, geometry: { type: 'box', width: 1, height: 1, depth: 1 }, physics: { enabled: true },
      })),
      // an object without a collider uses its name too
      { name: 'hidden', geometry: { type: 'box', width: 1, height: 1, depth: 1 } },
    ],
  }
  expect(v0Solids(config).solids.map((solid) => solid.id)).toEqual(['object0', 'object1', 'post',
    'Post', 'object4', 'object5', 'object6', 'object7', 'object8'])
})
