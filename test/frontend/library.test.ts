// All experiments and mazes as the main process lists them for the control window (electron/experiments.cjs,
// createLibrary): what is said of an experiment comes from the text of its Python file, and a hash of each tells
// whether it has changed since it last ran.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Library {
  experiments: Array<{ file: string, about: string, maze: string | null, hash: string, isFalling: boolean, problem?: string }>
  mazes: Array<{ name: string, content: string | null, basePath: string, hash: string, problem?: string }>
}
const { createLibrary } = createRequire(import.meta.url)('../../electron/experiments.cjs') as {
  createLibrary(where: { checkout: string, baseFor: (folder: string) => string }): { read(): Promise<Library> }
}
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-library-')) })
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

const at = (file: string) => path.join(root, file)
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(at(file)), { recursive: true })
  fs.writeFileSync(at(file), text)
}
/** The library of a checkout, with a folder's path in it as the base of its assets */
const library = (checkout = root) => createLibrary({ checkout, baseFor: folder => path.relative(checkout, folder).replaceAll('\\', '/') })
/** What is said of an experiment file with this text */
const said = async (text: string) => {
  write('experiments/a.py', text)
  return (await library().read()).experiments[0]!
}
const sha256 = (what: string | Buffer) => createHash('sha256').update(what).digest('hex')
const SOME_HASH = expect.stringMatching(/^[0-9a-f]{64}$/)

describe('the lists', () => {
  it('have every experiment that the backend would load, also one without a maze, and every maze', async () => {
    write('public/mazes/Folder/Folder.json', '\uFEFF{"in":"its folder"}')
    write('public/mazes/Folder.json', '{"in":"a file of its own"}')
    write('public/mazes/Folder/Folder.experiment.json', '{}')
    write('public/mazes/Single.json', '1')
    // What the scene designer writes beside a maze is none, nor is a folder of something else
    for (const other of ['Single.experiment.json', 'Single.designer.json', '.git/.git.json', 'assets/wall.png', 'README.md']) write(`public/mazes/${other}`, '{}')
    const two = '\uFEFF"""Two walls. More."""\nclass Experiment(FallingHallwayExperiment):\n    MAZE = \'Folder\'\n'
    write('experiments/two.py', two)
    write('experiments/none.py', 'class Experiment: pass\n')
    write('experiments/_shared.py', '')
    write('experiments/notes.txt', '')
    const { experiments, mazes } = await library().read()
    expect(experiments).toEqual([
      { file: 'none.py', about: '', maze: null, hash: sha256('class Experiment: pass\n'), isFalling: false },
      { file: 'two.py', about: 'Two walls', maze: 'Folder', hash: sha256(two), isFalling: true }])
    expect(mazes).toEqual([
      { name: 'Folder', content: '{"in":"its folder"}', basePath: 'public/mazes/Folder', hash: SOME_HASH },
      { name: 'Single', content: '1', basePath: 'public/mazes', hash: SOME_HASH }])
  })

  it('are empty where there is neither, as in a packaged app', async () => {
    expect(await library().read()).toEqual({ experiments: [], mazes: [] })
  })

  it('say what is wrong with an experiment or a maze, and list the others all the same', async () => {
    write('public/mazes/Broken/Broken.json/x', '') // a folder in the place of the file
    write('public/mazes/A.json', '1')
    for (const [file, maze] of [['a', 'Halway'], ['b', 'Broken'], ['d', 'A']]) write(`experiments/${file}.py`, `class Experiment:\n    MAZE = '${maze}'\n`)
    fs.mkdirSync(at('experiments/c.py'))
    write('experiments/e.py', '"""Wide"""\nclass Experiment:\n    MAZE = HALLWAY\n')
    const { experiments, mazes } = await library().read()
    expect(experiments.map(({ file, maze, problem }) => [file, maze, problem])).toEqual([
      ['a.py', 'Halway', "There is no maze 'Halway' in public/mazes (neither Halway/Halway.json nor Halway.json)"],
      ['b.py', 'Broken', 'The file of this maze cannot be read: it is a folder, not a file'],
      ['c.py', null, 'The file cannot be read: it is a folder, not a file'],
      ['d.py', 'A', undefined],
      ['e.py', null, 'MAZE must be the name of a maze in quotes, not HALLWAY']])
    expect(experiments[4]).toMatchObject({ about: 'Wide', hash: SOME_HASH })
    expect(mazes.map(({ name, content, problem }) => [name, content, problem])).toEqual([
      ['A', '1', undefined], ['Broken', null, 'The file of this maze cannot be read: it is a folder, not a file']])
  })

  it('say that an image cannot be read, which the animal would not see', async () => {
    write('public/mazes/A/A.json', '1')
    write('public/mazes/A/assets/wall.png', '1')
    write('experiments/a.py', "class Experiment:\n    MAZE = 'A'\n")
    const { stat } = fs.promises
    vi.spyOn(fs.promises, 'stat').mockImplementation(((file: string, options: object) => String(file).endsWith('wall.png')
      ? Promise.reject(Object.assign(new Error('EBUSY'), { code: 'EBUSY' })) : stat(file, options)) as typeof stat)
    const { experiments: [experiment], mazes: [maze] } = await library().read()
    const problem = 'The image assets/wall.png of this maze cannot be read: another program is using it'
    expect([experiment!.problem, maze!.problem, maze!.content]).toEqual([problem, problem, '1'])
  })

  it.runIf(process.platform === 'win32')('find a maze as Windows does, also in small letters, and give its own name', async () => {
    write('public/mazes/Wide/Wide.json', '1')
    expect(await said("class Experiment:\n    MAZE = 'wide'\n")).toMatchObject({ maze: 'Wide' })
  })

  it('use no function that would hold up the rest of the program', async () => {
    write('public/mazes/A/A.json', '1')
    write('public/mazes/A/wall.png', '1')
    write('experiments/a.py', "class Experiment:\n    MAZE = 'A'\n")
    const waiting = (Object.keys(fs) as Array<keyof typeof fs>).filter(name => name.endsWith('Sync')).map(name => vi.spyOn(fs, name as 'readFileSync'))
    expect(waiting.length).toBeGreaterThan(30)
    await library().read()
    expect(waiting.flatMap(spy => spy.mock.calls)).toEqual([])
  })

  it('have what ships, with the words of each experiment and without a problem', async () => {
    const { experiments, mazes } = await library(REPO_ROOT).read()
    expect([...experiments, ...mazes].filter(({ problem }) => problem)).toEqual([])
    expect(experiments.map(({ file, about, maze, isFalling }) => [file, about, maze, isFalling])).toEqual(expect.arrayContaining([
      ['hallway02_experiment.py', 'A 40 wide hallway with open edges and water at both ends: the player can fall off and goes back to the start after 5 s', 'Hallway02', true],
      ['l_corridor_experiment.py', 'An L-shaped corridor with a pillar, and water at the end of the second arm', 'LCorridor', false]]))
    expect(mazes.map(({ name }) => name)).toEqual(expect.arrayContaining(['Example01', 'Hallway02', 'LCorridor']))
  })
})

describe('what is said of an experiment', () => {
  it.each([
    ['"""\nA hallway with walls (public/mazes/Wide) and water\nat both ends. More.\n"""\n', 'A hallway with walls and water at both ends'],
    ["# coding: utf-8\r\n\r\nr'''Back after 5 s. The rows end with D:\\three-maze-data.\r\n'''\r\n", 'Back after 5 s'],
    ['"""Water at 70.5 cm, e.g. In the arm (left or right) (Wide)! Dry (public/mazes/Other)."""', 'Water at 70.5 cm, e.g. In the arm (left or right)!'],
    ['"""Is it dark? Yes."""', 'Is it dark?'],
    ['"""\\\nWide (public/mazes/Wide/Wide.json), and long: approx. half of it\n\nThe second part."""', 'Wide, and long: approx. half of it'],
    ['"""左右交替(Wide)。每次给水。"""', '左右交替'],
    ["'One line. Two'", 'One line'],
    ['X = 1\n"""Not the first statement."""', ''], ['# only a comment\n', ''], ['""" """', ''], ['f"""{x}. A"""', '']
  ])('is the first sentence of its docstring, without the bracket that only names the maze: %j', async (docstring, about) => {
    write('public/mazes/Wide.json', '1')
    expect((await said(`${docstring}\nclass Experiment:\n    MAZE = 'Wide'\n`)).about).toBe(about)
  })

  it.each([
    [true, 'from backend.src.hallway_base import FallingHallwayExperiment\nclass Experiment(FallingHallwayExperiment):\n    pass\n'],
    [true, 'import backend.src.hallway_base as base\r\nclass Experiment(Reward,\r\n        base.FallingHallwayExperiment):\r\n    pass\r\n'],
    [true, 'from x import FallingHallwayExperiment as Falling\nclass Edge(Falling):\n    pass\nclass Experiment(Edge):\n    pass\n'],
    [false, 'class Experiment(HallwayExperiment):\n    """Unlike FallingHallwayExperiment"""\n    # class Experiment(FallingHallwayExperiment):\n'],
    [false, 'class Old(FallingHallwayExperiment):\n    pass\nclass Experiment(HallwayExperiment):\n    pass\n'],
    [false, 'class Experiment(HallwayExperiment):\n    pass\n"""\nclass Experiment(FallingHallwayExperiment):\n    pass\n"""\n'],
    [false, 'class Experiment(Loop):\n    pass\nclass Loop(Experiment):\n    pass\n'],
    [false, 'class Experiment:\n    pass\n']
  ])('is whether the animal may fall: %s for %j', async (isFalling, text) => {
    expect((await said(text)).isFalling).toBe(isFalling)
  })
})

describe('the hash of a maze', () => {
  const image = 'public/mazes/A/assets/deep/wall.png'
  /** The time of a picture that has been there for long */
  const MADE = new Date('2025-03-01T12:00:00Z')
  beforeEach(() => {
    write('public/mazes/A/A.json', '{"map": "assets/deep/wall.png"}')
    write(image, 'black')
    fs.utimesSync(at(image), MADE, MADE)
    write('public/mazes/A/sky.EXR', 'blue')
    write('public/mazes/A/notes.txt', '1')
    // As if all of it had been there for long
    const { now } = Date
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 10_000)
  })
  const hashOf = async ({ read }: ReturnType<typeof library>, name = 'A') => (await read()).mazes.find(maze => maze.name === name)!.hash
  /** That of these images, as sha256sum lists them */
  const listed = (images: Record<string, string | Buffer>) =>
    sha256(Object.entries({ 'A.json': '{"map": "assets/deep/wall.png"}', ...images }).map(([name, what]) => `${sha256(what)}  ${name}\n`).join(''))

  it('is the same as long as nothing changes, and then no image is read again', async () => {
    const own = library()
    const first = await hashOf(own)
    const open = vi.spyOn(fs, 'createReadStream')
    write('public/mazes/A/notes.txt', '2') // no part of the maze
    expect([await hashOf(own), open.mock.calls]).toEqual([first, []])
    expect(await hashOf(library())).toBe(first)
    expect(open).toHaveBeenCalledTimes(2)
    expect(first).toBe(listed({ 'assets/deep/wall.png': 'black', 'sky.EXR': 'blue' }))
  })

  it.each([
    ['the text of its file changes, even by a comma', () => write('public/mazes/A/A.json', '{"map": "assets/deep/wall,png"}')],
    ['an image is replaced by one of the same size', () => write(image, 'white')],
    ['an image is replaced by one of the same size and time', () => {
      write(image, 'white')
      fs.utimesSync(at(image), MADE, MADE) // as the Explorer copies: with the time of the original
    }],
    ['an image comes', () => write('public/mazes/A/assets/floor.jpg', 'x')],
    ['an image goes', () => fs.rmSync(at('public/mazes/A/sky.EXR'))],
    ['an image gets another name', () => fs.renameSync(at(image), at('public/mazes/A/assets/deep/wall 2.png'))]
  ])('is another one when %s', async (_, change) => {
    const own = library()
    const first = await hashOf(own)
    change()
    const second = await hashOf(own)
    expect(second).toEqual(SOME_HASH)
    expect(second).not.toBe(first)
    expect(await hashOf(library())).toBe(second)
  })

  it('is that of the whole of a big image, to its last byte', async () => {
    const own = library()
    const big = Buffer.alloc(2_500_000, 'black')
    for (const last of [1, 2]) {
      big[big.length - 1] = last
      fs.writeFileSync(at(image), big)
      expect(await hashOf(own)).toBe(listed({ 'assets/deep/wall.png': big, 'sky.EXR': 'blue' }))
    }
  })

  it('is not taken from memory for an image that changes while it is read', async () => {
    const own = library()
    const { createReadStream } = fs
    vi.spyOn(fs, 'createReadStream').mockImplementationOnce((...args) => {
      const stream = createReadStream(...args)
      return stream.once('close', () => write(image, 'white'))
    })
    await hashOf(own)
    expect(await hashOf(own)).toBe(listed({ 'assets/deep/wall.png': 'white', 'sky.EXR': 'blue' }))
  })

  it('is not taken from memory for an image that was written just now: it can change again within the same time', async () => {
    vi.mocked(Date.now).mockRestore()
    const own = library()
    await hashOf(own)
    const open = vi.spyOn(fs, 'createReadStream')
    await hashOf(own)
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('counts the images of other mazes only for a file beside them that names one', async () => {
    write('public/mazes/Alone.json', '{}')
    write('public/mazes/Borrows.json', '{"map": "A/assets/deep/wall.png"}')
    const own = library()
    const [alone, borrows] = [await hashOf(own, 'Alone'), await hashOf(own, 'Borrows')]
    write(image, 'white')
    expect(await hashOf(own, 'Alone')).toBe(alone)
    expect(await hashOf(own, 'Borrows')).not.toBe(borrows)
    write('public/mazes/shared/floor.png', 'x')
    expect(await hashOf(own, 'Alone')).not.toBe(alone)
  })

  it('follows a folder that is a link, and none in a circle', async () => {
    write('images/wall.png', 'black')
    fs.symlinkSync(at('images'), at('public/mazes/A/shared'), 'junction')
    fs.symlinkSync(at('public/mazes/A'), at('images/back'), 'junction')
    const own = library()
    for (const colour of ['black', 'white']) {
      write('images/wall.png', colour)
      expect(await hashOf(own)).toBe(listed({ 'assets/deep/wall.png': 'black', 'shared/wall.png': colour, 'sky.EXR': 'blue' }))
    }
  })

  it('is taken of one image after the other, whoever asks', async () => {
    for (let i = 0; i < 20; i++) write(`public/mazes/A/${i}.png`, `${i}`)
    const { createReadStream } = fs
    let reading = 0, most = 0
    vi.spyOn(fs, 'createReadStream').mockImplementation((...args) => {
      most = Math.max(most, ++reading)
      return createReadStream(...args).once('close', () => { reading-- })
    })
    const own = library()
    const [a, b] = await Promise.all([hashOf(own), hashOf(own)])
    expect([a === b, most, vi.mocked(fs.createReadStream).mock.calls.length]).toEqual([true, 1, 22])
  })
})
