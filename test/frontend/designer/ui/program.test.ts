// From the designer into the list of the control window (src/designer/ui/shell/program.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addAsMazes, addToList, mazeFile, titled } from '../../../../src/designer/ui/shell/program.ts'
import { patternFile } from '../../../../src/designer/generators/index.ts'
import type { ExperimentFile, World } from '../../../../src/experiment/types.ts'
import { storageService } from '../../../../src/storage.js'

const PNG = patternFile({ kind: 'checker', period: 4, colors: ['#222222', '#dddddd'] }).bytes
const world = (z: number, more: Partial<World> = {}): World => ({
  fall: 'gravity', textures: { bars: { image: 'assets/bars.png', period: [4, 4] } }, materials: { bars: { texture: 'bars' } },
  objects: [
    { type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0] },
    { type: 'wall', id: 'straight', from: [-9, -9], to: [9, -9], height: 6, material: 'bars' },
    { type: 'wall', id: 'askew', from: [0, 0], to: [9, 9], height: 6, material: 'bars' },
  ],
  spawns: { start: { position: [0, 0, z] } }, ...more,
})
const FILE = { format: 'three-maze-experiment', version: '1.1', meta: { title: 'Two rooms' }, units: { length: 'cm' }, worlds: { near: world(0), far: world(5) }, initialWorld: 'near' } as ExperimentFile
/** Decoding an image takes a browser. */
const images = { read: async () => new Uint8Array(PNG).slice().buffer, decode: async (image: ArrayBuffer) => new Uint8Array(image) }
const text = (file: ExperimentFile = FILE) => JSON.stringify(file)

describe('an experiment on the list of the program', () => {
  afterEach(() => vi.unstubAllGlobals())
  const list = (answer: { isDone: boolean, why: string } | null) => {
    const addDesign = vi.fn(async (_path: string) => answer)
    vi.stubGlobal('window', { electron: { addDesign } })
    return { addDesign, announced: vi.spyOn(storageService, 'announceScenes').mockReset().mockImplementation(() => {}) }
  }

  it('goes there by the path of its file, and a list that is open looks again', async () => {
    const { addDesign, announced } = list({ isDone: true, why: '' })
    await addToList('D:\\lab\\maze.experiment.json')
    expect(addDesign.mock.calls).toEqual([['D:\\lab\\maze.experiment.json']])
    expect(announced).toHaveBeenCalledTimes(1)
  })

  it('says why if it is not taken', async () => {
    const { announced } = list({ isDone: false, why: 'the disk did not take it' })
    await expect(addToList('D:\\maze.experiment.json')).rejects.toThrow('the disk did not take it')
    list(null)
    await expect(addToList('D:\\maze.experiment.json')).rejects.toThrow('belongs to another window')
    expect(announced).not.toHaveBeenCalled()
  })
})

describe('an experiment as mazes for a Python experiment', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('is a maze for every world, and the windows that show the list are told once', async () => {
    const stored: Array<{ id: string, config: { name: string } }> = []
    vi.spyOn(storageService, 'storeScene').mockImplementation(async (scene) => { stored.push(scene) })
    const announced = vi.spyOn(storageService, 'announceScenes').mockImplementation(() => {})
    const { scenes, notes } = await addAsMazes(text(), images)
    expect([scenes, stored.map(({ config }) => config.name)]).toEqual([2, ['Two rooms - near', 'Two rooms - far']])
    expect(new Set(stored.map(({ id }) => id)).size).toBe(2)
    expect(stored.every(({ id }) => id.startsWith('serial_custom_'))).toBe(true)
    expect(announced).toHaveBeenCalledTimes(1)
    // What holds for one world names it
    expect(notes).toContain('far: The start is at x 0, z 5, heading 0: write START = (0, 5) into the Python experiment.')
  })
})

describe('an experiment without a title', () => {
  it('has the name of its file where it is one of many, and one with a title has that', async () => {
    const { meta: _none, ...bare } = FILE, stored: string[] = []
    vi.spyOn(storageService, 'storeScene').mockImplementation(async ({ config }) => { stored.push(config.name) })
    vi.spyOn(storageService, 'announceScenes').mockImplementation(() => {})
    await addAsMazes(text(titled(bare, 'rooms-3')), images)
    expect(stored).toEqual(['rooms-3 - near', 'rooms-3 - far'])
    expect(titled(FILE, 'rooms-3')).toBe(FILE)
    expect(titled({ ...bare, meta: { title: '', description: 'Two of them.' } }, 'rooms-3').meta).toEqual({ title: 'rooms-3', description: 'Two of them.' })
    vi.restoreAllMocks()
  })
})

describe('a world as a maze file for an older program', () => {
  it('says that the experiment has to see to the start by itself there', async () => {
    const says = async (id: 'near' | 'far') => (await mazeFile(text({ ...FILE, worlds: { [id]: FILE.worlds[id]! }, initialWorld: id }), images)).notes.join(' ')
    expect(await says('near')).not.toContain('START')
    expect(await says('far')).toMatch(/write START = \(0, 5\) into the Python experiment\. An older program does not know START: /)
  })

  it('has its images beside it, each once, and says what is different there', async () => {
    const { worlds: { near }, ...rest } = FILE
    const maze = await mazeFile(text({ ...rest, worlds: { near: near! } }), images)
    const config = JSON.parse(maze.text)
    expect(Object.keys(config).filter(key => key.startsWith('_'))).toEqual([])
    const maps = config.objects.map((object: { material: { map?: string } }) => object.material.map).filter(Boolean)
    expect(maps.length).toBeGreaterThan(1)
    expect(Object.keys(maze.images).sort()).toEqual([...new Set([...maps, ...config.skybox ? [config.skybox] : []])].sort())
    expect(Object.keys(maze.images).every(path => /^assets\/image-\d+\.(png|exr|webp)$/.test(path))).toBe(true)
    expect(maze.notes.join(' ')).toMatch(/public\/mazes.*the turned wall as if.*brighter/)
  })
})
