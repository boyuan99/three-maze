// The worlds of an experiment for a picture beside the stimulus (src/console/designScene.ts): that they are built as the
// stimulus has them, and which images are read when. That the pictures are the same is checked in Electron (test/render).
import * as THREE from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { buildScenes } from '../../../src/console/designScene.ts'
import type { DesignScenes } from '../../../src/console/designScene.ts'
import type { Action } from '../../../src/experiment/types.ts'
import { corridor, designOf, papered, serveImages } from './designs.ts'

afterEach(() => { vi.unstubAllGlobals() })

const materialIn = ({ contents }: DesignScenes, world: string) =>
  (contents[world]!.scene.getObjectByName('left') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material
/** How large the image is that the walls of a world have, px */
const widthIn = (scenes: DesignScenes, world: string) => (materialIn(scenes, world).map!.image as { width: number }).width

it('reads an image when its world is to be seen, and once', async () => {
  const asked = serveImages(), given: THREE.Texture[] = []
  const scenes = await buildScenes(designOf({ day: papered('a.png'), dusk: papered('b.png'), night: papered('a.png') }))
  expect(asked).toEqual([])
  expect(['day', 'dusk', 'night'].map(world => [widthIn(scenes, world), scenes.isFull(world)])).toEqual(Array(3).fill([1, false]))

  await scenes.fill('day', texture => given.push(texture))
  expect(asked).toEqual(['/experiments/linear-track/a.png'])
  // The other world that has it needs no other copy, on the graphics card neither
  expect(['day', 'dusk', 'night'].map(world => widthIn(scenes, world))).toEqual([64, 1, 64])
  expect(materialIn(scenes, 'night').map!.source).toBe(materialIn(scenes, 'day').map!.source)
  expect(given).toEqual([materialIn(scenes, 'day').map])
  expect([scenes.isFull('day'), scenes.isFull('night'), scenes.missingIn('day')]).toEqual([true, false, []])

  await Promise.all(['night', 'day', 'dusk', 'dusk'].map(world => scenes.fill(world, texture => given.push(texture))))
  expect(asked).toEqual(['/experiments/linear-track/a.png', '/experiments/linear-track/b.png'])
  expect(given).toHaveLength(2)
})

it('changes nothing of a surface but its image, so that no shader depends on when it comes', async () => {
  serveImages()
  const scenes = await buildScenes(designOf({ day: papered('a.png') })), { map, color } = materialIn(scenes, 'day'), before = map!.version
  const { wrapS, minFilter, colorSpace, anisotropy, id } = map!
  let freed = 0
  map!.addEventListener('dispose', () => freed++)
  await scenes.fill('day', () => {})
  expect(materialIn(scenes, 'day').map).toBe(map)
  expect(map).toMatchObject({ wrapS, minFilter, colorSpace, anisotropy, id, flipY: false })
  expect(color.getHexString()).toBe('ff8000')
  // The graphics card makes room for the larger one, and gets it
  expect([freed, map!.version > before]).toEqual([1, true])
})

it('gives a sky to each world that is under it, and has the one that lights a world from the beginning', async () => {
  const asked = serveImages(), under = (image: string, more: object = {}) => corridor({ environment: { background: '#102030', skybox: { image, ...more } } })
  const scenes = await buildScenes(designOf({ day: under('noon.exr'), later: under('noon.exr', { yaw: 90 }), lit: under('dusk.exr', { lighting: true }) }))
  expect(asked).toEqual(['/experiments/linear-track/dusk.exr'])
  const skyOf = (world: string) => scenes.contents[world]!.scene.background as THREE.DataTexture, widths = () => ['day', 'later', 'lit'].map(world => skyOf(world).image.width)
  expect(widths()).toEqual([1, 1, 4])
  expect(skyOf('day')).not.toBe(skyOf('later')) // or three.js would not look for the shader of the second
  await scenes.fill('day', () => {})
  expect(widths()).toEqual([4, 4, 4])
  expect([skyOf('later') === skyOf('day'), scenes.contents.later!.scene.backgroundRotation.y]).toEqual([true, Math.PI / 2])
  expect(scenes.contents.lit!.scene.environment).toBe(skyOf('lit'))
  await scenes.fill('lit', () => {})
  expect(asked).toEqual(['/experiments/linear-track/dusk.exr', '/experiments/linear-track/noon.exr'])
})

it('leaves the plain colour where an image is missing, and says which', async () => {
  serveImages(['b.png', 'noon.exr', 'dusk.exr'])
  const under = (image: string, more: object = {}) => ({ environment: { background: '#102030', skybox: { image, ...more } } })
  const scenes = await buildScenes(designOf({ day: papered('b.png', under('noon.exr')), lit: papered('a.png', under('dusk.exr', { lighting: true })) }))
  expect([scenes.missingIn('day'), scenes.missingIn('lit')]).toEqual([[], ['dusk.exr']])
  await Promise.all(['day', 'lit'].map(world => scenes.fill(world, () => {})))
  expect([scenes.missingIn('day'), scenes.missingIn('lit'), scenes.isFull('day')]).toEqual([['noon.exr', 'b.png'], ['dusk.exr'], true])
  const { scene } = scenes.contents.day!
  expect((scene.background as THREE.Color).getHexString()).toBe('102030')
  expect(widthIn(scenes, 'day')).toBe(1)
})

it('knows how the task goes from world to world, if it leaves no doubt', async () => {
  serveImages()
  const fade = { type: 'fade', duration: 1, color: '#204060' } as const, blank = { type: 'blank', duration: 2 } as const
  const ways = async (...actions: Array<Extract<Action, { switchWorld: unknown }>['switchWorld']>) => {
    const task = { stateMachine: { initial: 'run', states: { run: { on: { 'enter:goal': actions.map(switchWorld => ({ do: [{ switchWorld }] })) } } } } }
    const { usualWayTo } = await buildScenes(designOf({ day: corridor({ taskParams: { next: 'dusk' } }), dusk: corridor({ taskParams: { next: 'day' } }) }, task))
    return usualWayTo('dusk')
  }
  expect(await ways({ world: 'dusk', transition: fade }, { world: 'day', transition: blank })).toEqual({ transition: { ...fade, motion: 'freeze' } })
  expect(await ways('dusk')).toEqual({ transition: { type: 'cut' } })
  expect(await ways({ world: 'dusk', transition: fade }, 'dusk')).toBeNull()
  // That the animal stays where it is belongs to the way
  expect(await ways({ world: 'dusk', keep: 'pose' })).toEqual({ keep: 'pose', transition: { type: 'cut' } })
  expect(await ways({ world: 'dusk', keep: 'pose' }, 'dusk')).toBeNull()
  // The task reads from somewhere to which one it goes: it can be this one
  expect(await ways({ world: { param: 'next' }, transition: fade }, { world: 'dusk', transition: blank })).toBeNull()
  expect(await ways()).toBeNull()
})

it('reads images that are built in where they are', async () => {
  const asked = serveImages(), design = { ...designOf({ day: papered('assets/a.png') }), basePath: { 'assets/a.png': 'iVBORw0KGgo=' } }
  const scenes = await buildScenes(design)
  await scenes.fill('day', () => {})
  expect([asked, scenes.missingIn('day'), widthIn(scenes, 'day')]).toEqual([['data:;base64,iVBORw0KGgo='], [], 64])
})
