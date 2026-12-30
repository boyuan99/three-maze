// How a maze of v0.3 is loaded for whatever shows it (src/console/mazeScene.ts), with the files under public/. What
// it looks like is compared in Electron (test/render) and object by object in test/frontend/v0Reference.test.ts.
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { disposeMaze, loadMaze, missingWords } from '../../../src/console/mazeScene.ts'
import type { MazeScene } from '../../../src/console/mazeScene.ts'
import { DEFAULT_ASSET_TIMEOUT_MS } from '../../../src/render/loaders.ts'
import { NodeImage } from '../v0Reference/harness.ts'

const elements = { createElementNS: (): EventTarget => new NodeImage() }
beforeEach(() => {
  vi.stubGlobal('document', elements)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const WALL = 'assets/Chess_Pattern.jpg'
/** Boxes with these images */
const room = (...images: string[]): V0SceneConfig => ({
  _basePath: '/mazes/Hallway02/',
  objects: images.map((map, i) => ({ geometry: { type: 'box' }, material: { map, repeat: { x: i + 1, y: 1 } } }))
})
const maps = ({ meshes }: MazeScene) => meshes.map(({ mesh }) => (mesh.material as THREE.MeshStandardMaterial).map)

describe('images', () => {
  it('are loaded once each, and every object repeats its own as often as it says', async () => {
    const asked = vi.spyOn(elements, 'createElementNS')
    const [first, second] = maps(await loadMaze(room(WALL, WALL), 1))
    expect(asked).toHaveBeenCalledTimes(1)
    expect(second!.source).toBe(first!.source)
    expect([first!.repeat.x, second!.repeat.x]).toEqual([1, 2])
    // three.js sends to the graphics card only what has a version
    expect([first!, second!].every(({ version, source }) => version && source.version)).toBe(true)
  })

  it('come from the folder of the maze, wherever it lies, or from the maze itself', async () => {
    const asked: string[] = []
    vi.spyOn(elements, 'createElementNS').mockImplementation(() => Object.defineProperty(new EventTarget(), 'src', {
      set(this: EventTarget, url: string) {
        asked.push(url)
        queueMicrotask(() => this.dispatchEvent(new Event('load')))
      }
    }))
    for (const _basePath of ['mazes/X/', 'maze://m0123456789abcdef/', { [WALL]: 'iVBORw0KGgo=' }]) {
      const maze = await loadMaze({ ...room(WALL), _basePath: _basePath as string }, 1)
      expect([maps(maze).map(Boolean), maze.missing]).toEqual([[true], []])
    }
    expect(asked).toEqual([`/mazes/X/${WALL}`, `maze://m0123456789abcdef/${WALL}`, 'data:;base64,iVBORw0KGgo='])
  })

  it('that are missing are named as the maze names them, and leave a plain colour', async () => {
    const maze = await loadMaze({ ...room(WALL, 'assets/gone.jpg', 'assets/gone.jpg'), skybox: 'assets/gone.exr' }, 1)
    expect(maps(maze).map(Boolean)).toEqual([true, false, false])
    expect(maze.missing.map(({ kind, path }) => [kind, path])).toEqual([
      ['skybox', 'assets/gone.exr'], ['texture', 'assets/gone.jpg'], ['texture', 'assets/gone.jpg']
    ])
    expect(maze.missing.every(({ why }) => why)).toBe(true)
    expect(missingWords(maze)).toBe('An image could not be loaded: assets/gone.exr, assets/gone.jpg. Without its sky no session begins')
    expect(missingWords(await loadMaze(room('assets/gone.jpg'), 1))).toBe('An image could not be loaded: assets/gone.jpg')
    expect(missingWords(await loadMaze(room(WALL), 1))).toBe('')
  })

  it('that do not come are waited for only so long', async () => {
    vi.useFakeTimers()
    vi.spyOn(elements, 'createElementNS').mockImplementation(() => new EventTarget())
    let maze: MazeScene | undefined
    void loadMaze(room(WALL), 1).then(loaded => { maze = loaded })
    await vi.advanceTimersByTimeAsync(DEFAULT_ASSET_TIMEOUT_MS - 1)
    expect(maze).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(maze!.missing).toEqual([{ kind: 'texture', path: WALL, why: expect.stringContaining('no answer') }])
  })
})

it('gives back all that the graphics card holds of a maze', async () => {
  const maze = await loadMaze({ ...room(WALL), lights: [{ type: 'directional', castShadow: true }] }, 1)
  const { mesh } = maze.meshes[0]!, material = mesh.material as THREE.MeshStandardMaterial, sky = new THREE.Texture()
  maze.scene.background = sky
  const held = [mesh.geometry, material, material.map!, sky, maze.lights[0]!.shadow!.map = new THREE.WebGLRenderTarget(1, 1)], freed: unknown[] = []
  for (const thing of held) (thing as THREE.EventDispatcher<{ dispose: object }>).addEventListener('dispose', () => freed.push(thing))
  disposeMaze(maze)
  expect(freed).toHaveLength(held.length)
})
