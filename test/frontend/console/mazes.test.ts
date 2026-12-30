// One maze as the list of experiments needs it (src/console/mazes.ts): read from the text of a file, its floor, what is
// wrong with it, and what tells it from another one.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { floorOf, hashOf, imagesThere, lacksImages, mazesOf, problemsOf } from '../../../src/console/mazes.ts'
import { checkMaze } from '../../../src/scenes/mazeCheck.ts'
import '../../../src/services/mazeText.ts' // which mazes.ts loads later: on a busy PC that lasts longer than a test may
import { resolveAssetPath } from '../../../src/utils/resolveAssetPath.js'
import { allMazes, readMaze } from '../v0Reference/harness.ts'
import { box, maze, sign } from './sampleMazes.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ALL = { has: () => true, size: Infinity } as unknown as Set<string>
const NONE = new Set<string>()
const refusal = (text: string) => mazesOf(text).then(() => 'taken', ({ message }) => message)

describe('the mazes in a file', () => {
  it('are one of a maze of v0.3, as it is, with the place of its images', async () => {
    const text = JSON.stringify(maze('T', { extra: { any: 1 } })), basePath = 'maze://m0123456789abcdef/'
    expect(await mazesOf(text, { basePath })).toEqual({ mazes: [{ ...JSON.parse(text), _basePath: basePath }], notes: [] })
    // Windows' editors put a mark in front. Without a place the maze may name one itself
    const named = JSON.stringify(maze('T', { basePath: 'mazes/T/' }))
    expect((await mazesOf(`\ufeff${named}`)).mazes[0]!._basePath).toBe('mazes/T/')
    expect((await mazesOf(text)).mazes[0]!._basePath).toBe('')
  })

  it('are one for each world of an experiment, the one that it starts in first', async () => {
    const world = { fall: 'gravity', objects: [{ type: 'box', id: 'floor', size: [40, 1, 60], position: [0, -0.5, 0] }], spawns: { start: { position: [0, 0, 0] } } }
    const { mazes, notes } = await mazesOf(JSON.stringify({
      format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, meta: { title: 'Two rooms' }, initialWorld: 'near',
      worlds: { far: { ...world, spawns: { start: { position: [5, 0, 0] } } }, near: world }
    }))
    expect(mazes.map(({ name }) => name)).toEqual(['Two rooms - near', 'Two rooms - far'])
    expect(mazes.map(floorOf)).toEqual(['40 × 60 cm', '40 × 60 cm'])
    // Made for the page of the experiments, which leaves the world where it is and says so
    expect(notes[0]).toMatch(/^far: The start is at x 5, z 0/)
  })

  it('are refused with what is wrong, and in broken JSON with the line', async () => {
    expect(await refusal('{\n  "name": "T"\n  "objects": []\n}')).toBe('The file is not valid JSON. Line 2, column 14: a comma is missing here, before "objects".')
    expect(await refusal('{ "name": "T" }')).toBe('This is no maze: it has no "objects".')
    for (const text of ['null', '7', '[]', '{}']) expect(await refusal(text), text).toBe('This is no maze: it has no "name" and no "objects".')
    expect(await refusal('{ "name": "T", "objects": {} }')).toBe('This is no maze: its "objects" are not a list.')
    for (const odd of ['null', '{ "name": "wall" }', '{ "geometry": "box" }']) {
      expect(await refusal(`{ "name": "T", "objects": [{ "geometry": { "type": "box" } }, ${odd}] }`), odd)
        .toBe('This maze cannot be shown: number 2 of its "objects" has no "geometry": { ... }.')
    }
    expect(await refusal('{ "name": "T", "objects": [null] }')).toBe('This maze cannot be shown: number 1 of its "objects" has no "geometry": { ... }.')
    // One of the two is enough to know an experiment by
    for (const text of ['{ "format": "three-maze-experiment" }', '{ "worlds": {} }']) expect(await refusal(text), text).toMatch(/^The experiment has (an error|\d+ errors)\. /)
  })

  it('have their images in them if these are read beside the file, as for one that is dropped', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const read = vi.fn(async (path: string) => {
      if (path !== './assets/a.jpg') throw new Error('it is not there')
      return new Uint8Array([0xff, 0xd8, 0xff]).buffer
    })
    const [found] = (await mazesOf(JSON.stringify(maze('T', { objects: [sign('./assets/a.jpg'), sign('./assets/a.jpg'), sign('b.png')] })), { read })).mazes
    expect(found!._basePath).toEqual({ './assets/a.jpg': '/9j/' })
    expect(resolveAssetPath('./assets/a.jpg', found!._basePath)).toBe('data:;base64,/9j/')
    expect([read.mock.calls, warned.mock.calls.length]).toEqual([[['./assets/a.jpg'], ['b.png']], 1])
    // What shows no images from there needs none
    expect((await mazesOf(JSON.stringify(maze('T', { objects: [sign('/assets/a.jpg')] })), { read })).mazes[0]!._basePath).toBe('')
  })

  it('have those of the program in them, too, if they have any: such a maze shows no others', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('fetch', async (url: string) => url === '/assets/wall.png' ? new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
      : new Response('<html>', { headers: { 'content-type': 'text/html' } })) // the page of the development server
    const objects = ['a.png', '/assets/wall.png', '@/assets/wall.png', '/assets/gone.png'].map(sign), read = async () => new Uint8Array([4]).buffer
    const [found] = (await mazesOf(JSON.stringify(maze('T', { objects })), { read })).mazes
    expect(found!._basePath).toEqual({ 'a.png': 'BA==', '/assets/wall.png': 'AQID', '@/assets/wall.png': 'AQID' })
    expect(problemsOf(found!, await imagesThere(found!), true).map(({ pointer }) => pointer)).toEqual(['/objects/8/material/map'])
  })
})

describe('the floor', () => {
  it('has its size across and along, for the shipped mazes too', () => {
    const sizes = Object.fromEntries(allMazes().map(found => [found.name, floorOf(readMaze(found))]))
    expect(sizes).toMatchObject({ Hallway01: '20 × 200 cm', Hallway02: '40 × 200 cm', Hallway04: '40 × 200 cm', LCorridor: '86 × 96 cm', Example01: '10 × 10 cm' })
  })

  it('is what an animal can walk on: no wall, no picture, nothing without a body', () => {
    expect(floorOf(maze('T', { objects: [box('far', [10, 1, 10], [100, 5, 0]), box('mat', [200, 0.1, 200], [0, 0, 0], { physics: undefined })] }))).toBe('40 × 60 cm')
    const arms = [box('left', [10, 1, 10], [-25, -0.5, 0]), box('right', [30.4, 1, 10], [35, -0.5, 0]), box('ahead', [5, 1, 9], [0, -0.5, -34])]
    expect(floorOf(maze('T', { objects: arms }))).toBe('80 × 69 cm')
    expect(floorOf({ objects: [...arms].reverse() })).toBe('80 × 44 cm')
    expect(floorOf({ objects: [box('wall', [1, 10, 100], [0, 5, 0])] })).toBe('')
    expect(floorOf({ objects: [box('floor', [40, 1, 60], ['left' as never, -0.5, 0])] })).toBe('') // of which the check tells
  })
})

describe('the images', () => {
  it('are looked for under their addresses without being loaded', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string, { method }: { method: string }) => {
      asked.push(`${method} ${url}`)
      if (url.endsWith('gone.png')) throw new TypeError('Failed to fetch')
      // As the development server answers for what it does not have
      return new Response(null, { status: url.endsWith('b.png') ? 404 : 200, headers: { 'content-type': url.endsWith('page.png') ? 'text/html' : 'image/png' } })
    })
    const paths = ['a a.png', 'b.png', '/assets/c.png', 'https://example.org/d.png', 'gone.png', 'page.png', 'a a.png']
    const config = { ...maze('T', { skybox: './sky.exr', objects: paths.map(sign) }), _basePath: 'maze://m0123456789abcdef/' }
    const there = await imagesThere(config)
    expect([...there]).toEqual(['./sky.exr', 'a a.png', '/assets/c.png', 'https://example.org/d.png'])
    expect(asked).toEqual(['./sky.exr', 'a%20a.png', 'b.png', '/assets/c.png', 'gone.png', 'page.png'].map(path =>
      `HEAD ${path.startsWith('/') ? path : `maze://m0123456789abcdef/${path}`}`))
    expect([lacksImages(config, there), lacksImages(maze('T'), NONE), lacksImages(maze('T', { objects: [sign('')] }), NONE)]).toEqual([true, false, false])
  })

  it('are looked for in the maze if it has them in it', async () => {
    vi.stubGlobal('fetch', () => { throw new Error('nothing to ask for') })
    const config = { ...maze('T', { skybox: 'image 1', objects: [sign('image 2')] }), _basePath: { 'image 1': 'AAAA' } } as unknown as V0SceneConfig
    expect([...await imagesThere(config)]).toEqual(['image 1'])
  })
})

describe('what is wrong', () => {
  it('is what the check of the file says', () => {
    for (const found of allMazes()) {
      const config = readMaze(found)
      expect(problemsOf(config, ALL, false), found.name).toEqual(checkMaze(config, () => true))
    }
    const config = maze('T', { objects: [sign('a.png'), sign('b.png')] })
    expect(problemsOf(config, new Set(['a.png']), true)).toEqual([expect.objectContaining({
      severity: 'error', pointer: '/objects/6/material/map', message: expect.stringMatching(/^sign: There is no file 'b\.png'/)
    })])
  })

  it('is not the name of an image that the maze has in it', () => {
    const config = {
      ...maze('T', { skybox: 'image 1', objects: [sign('image 2'), sign('image 3')] }), _basePath: { 'image 1': 'AAAA', 'image 2': 'AAAA' }
    } as unknown as V0SceneConfig
    expect(problemsOf(config, new Set(['image 1', 'image 2']), true).map(({ pointer }) => pointer)).toEqual(['/objects/6/material/map'])
  })

  it('is one thing and not one for each object if an imported maze has lost its folder', () => {
    const objects = [sign('./assets/a.png'), sign('./assets/b.png')], old = { ...maze('T', { objects }), _mazeDir: 'C:\\mazes\\T' } as V0SceneConfig
    const [problem, ...others] = problemsOf(old, NONE, true)
    expect(others).toEqual([])
    expect(problem).toEqual({
      severity: 'error', pointer: '',
      message: 'Its images cannot be found, such as ./assets/a.png. Its folder has been moved, or an older version imported it. Import its file again, which was in C:\\mazes\\T.'
    })
    expect(problemsOf(maze('T', { objects }), NONE, true)[0]!.message).toMatch(/Import its file again\.$/)
    // The names count again as soon as one is found, for a shipped maze, and for images of the program
    expect(problemsOf(old, new Set(['./assets/a.png']), true).map(({ pointer }) => pointer)).toEqual(['/objects/6/material/map'])
    expect(problemsOf(old, NONE, false)).toHaveLength(2)
    expect(problemsOf({ ...old, _basePath: {} } as unknown as V0SceneConfig, NONE, true)).toHaveLength(2) // one that has its images in it
    expect(problemsOf(maze('T', { objects: [sign('/assets/a.png')] }), NONE, true).map(({ pointer }) => pointer)).toEqual(['/objects/5/material/map'])
  })
})

describe('the hash', () => {
  const plain = maze('T'), pictured = maze('T', { objects: [sign('./assets/a.png')] })
  const at = (config: V0SceneConfig, base?: string | object, more: object = {}) => hashOf({ ...config, _basePath: base, ...more } as V0SceneConfig)

  it('is that of the file, wherever a maze without images was found', async () => {
    expect(await at(plain, 'maze://m0123456789abcdef/')).toMatch(/^[0-9a-f]{64}$/)
    expect(new Set([await hashOf(plain), await at(plain, ''), await at(plain, 'mazes/T/'), await at(plain, undefined, { _mazeDir: 'C:\\T' })]).size).toBe(1)
    expect(await hashOf(maze('T', { description: 'x' }))).not.toBe(await hashOf(plain))
    const ofProgram = maze('T', { objects: [sign('/assets/a.png')] })
    expect(await at(ofProgram, 'mazes/T/')).toBe(await at(ofProgram, ''))
  })

  it('is another one if images come from another place, or are others', async () => {
    const all = await Promise.all([
      at(pictured, 'maze://m0123456789abcdef/'), at(pictured, 'mazes/T/'), at(pictured), at(pictured, undefined, { _mazeDir: 'C:\\T' }),
      at(pictured, { './assets/a.png': 'AAAA' }), at(pictured, { './assets/a.png': 'BBBB' })
    ])
    expect(new Set(all).size).toBe(6)
    expect(await at(pictured, 'mazes/T/')).toBe(all[1])
  })

  it('does not count the names of images that the maze has in it, which every import gives anew', async () => {
    const named = (sky: string, wall: string, images: object) => at(maze('T', { skybox: sky, objects: [sign(wall), sign('gone')] }), images)
    const first = await named('image 1', 'image 2', { 'image 1': 'SKY', 'image 2': 'WALL' })
    expect(await named('image 2', 'image 1', { 'image 1': 'WALL', 'image 2': 'SKY' })).toBe(first)
    expect(await named('image 1', 'image 2', { 'image 1': 'WALL', 'image 2': 'SKY' })).not.toBe(first)
    // One that it lacks counts by its name: there is nothing else to know it by
    expect(await at(maze('T', { objects: [sign('gone')] }), {})).not.toBe(await at(maze('T', { objects: [sign('lost')] }), {}))
  })
})
