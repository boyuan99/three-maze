// The maze that an experiment names, as the main process finds it in the text of its Python file
// (electron/experiments.cjs), and what is said of one that it cannot take. What else the list of the control window
// gets of experiments and mazes, with their hashes, is in library.test.ts.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isMazeName } from '../../src/render/index.ts'
import { startMain } from './mainProcess.ts'

interface Experiment { file: string, maze: string | null, problem?: string }
const { createLibrary } = createRequire(import.meta.url)('../../electron/experiments.cjs') as {
  createLibrary(where: { checkout: string, baseFor: (folder: string) => string }): { read(): Promise<{ experiments: Experiment[] }> }
}

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-experiments-')) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), text)
}
const experimentsOf = async (checkout: string) => (await createLibrary({ checkout, baseFor: folder => folder }).read()).experiments
/** What is said of an experiment file with this text: the maze that it names, and what is wrong */
async function namedIn(text: string) {
  write('experiments/a.py', text)
  const [its] = await experimentsOf(root)
  return { maze: its?.maze, problem: its?.problem }
}

describe('the maze that an experiment names', () => {
  it.each([
    ["class Experiment(HallwayExperiment):\n    MAZE = 'Hallway04'\n    TRIAL_END_Y = 60\n", 'Hallway04'],
    ['class Experiment(HallwayExperiment):\r\n\tMAZE: str = "Bo\'s maze"  # the wide one\r\n', "Bo's maze"],
    // An example in a comment or a docstring is none, and a '#' or quote in a string hides nothing
    ["'''Set MAZE:\n    MAZE = 'Example01'\n'''\nclass Experiment:\n    # MAZE = 'x', don't\n    MAZE = 'A'\n    \"\"\"\n    MAZE = 'y'\n    \"\"\"\n    '''\n    MAZE = 'z'\n    '''\n", 'A'],
    ["class Experiment:\n    COLOR = '#fff'; NOTE = \"it's\"\n    PATH = 'C:\\\\'; QUOTES = '\\'\"\"\"'\n    MAZE = '迷宫 #2'\n    \"\"\"The wide one\"\"\"\n", '迷宫 #2'],
    // The class Experiment is the one that the backend runs. It may inherit the maze from a class before it
    ["class Experiment:\n    MAZE = 'A'\n\n    MAZE = 'B'\n\n\nclass OldExperiment:\n    MAZE = 'C'\n", 'B'],
    ["class Base:\r\n    MAZE = 'A'\r\n\r\nclass Experiment(Base):\r\n\r\n    MAZE = 'B'\r\n", 'B'],
    ["class Base:\n    MAZE = 'A'\nclass Experiment(Base):\n    TRIAL_END_Y = 60\nclass Old:\n    MAZE = 'A'\n", 'A']
  ])('is found in %j', async (text, maze) => {
    write(`public/mazes/${maze}.json`, '1')
    expect(await namedIn(text)).toEqual({ maze, problem: undefined })
  })

  it.each([
    '', 'class Experiment:\n    MAZE = None\n', "class Experiment:\n    # MAZE = 'A'\n    SCENE_NAME = 'MAZE'\n    MAZE_NAME = 'A'\n",
    "class Base:\n    MAZE = 'A'\nclass Experiment(Base):\n    MAZE = None\n"
  ])('is none in %j, which is nothing wrong', async (text) => {
    expect(await namedIn(text)).toEqual({ maze: null, problem: undefined })
  })

  it.each(["f'Hallway{n}'", 'HALLWAY', "'A' if WIDE else 'B'", "'A', 'B'"])('must be written out, not %s', async (value) => {
    expect(await namedIn(`class Experiment:\n    MAZE = ${value}\n`)).toEqual({ maze: null, problem: `MAZE must be the name of a maze in quotes, not ${value}` })
  })

  it.each([
    "class Base:\n    MAZE = 'A'\nclass Experiment(Base):\n    TRIAL_END_Y = 60\nclass Old:\n    MAZE = 'B'\n",
    "class WideExperiment:\n    MAZE = 'A'\nclass NarrowExperiment:\n    MAZE = 'B'\n"
  ])('is not guessed when other classes name several, as in %j', async (text) => {
    expect(await namedIn(text)).toEqual({ maze: null, problem: "MAZE is set to 'A' and to 'B': set it in the class Experiment" })
  })

  it('has a name that v1 takes too, and none that leads out of public/mazes', async () => {
    for (const file of ['public/secret.json', 'public/mazes/a/b.json', 'public/mazes/.b.json', 'public/mazes/A.experiment.json']) write(file, '{}')
    for (const name of ['../secret', 'a/b', '.b', 'A.experiment', '']) {
      expect([isMazeName(name), await namedIn(`class Experiment:\n    MAZE = '${name}'\n`)])
        .toEqual([false, { maze: name, problem: `'${name}' is not the name of a maze in public/mazes` }])
    }
  })
})

it('the page gets each maze as it does when a person chooses its file', async () => {
  write('public/mazes/Folder/Folder.json', '{"name":"1"}')
  write('public/mazes/Single.json', '{"name":"2"}')
  const main = await startMain(path.join(root, 'user data'), { checkout: root })
  main.answers.push(path.join(root, 'public', 'mazes', 'Folder', 'Folder.json'), path.join(root, 'public', 'mazes', 'Single.json'))
  const page = main.page()
  const chosen = [await page.selectMazeFile!(), await page.selectMazeFile!()]
  expect(chosen.map(({ basePath }) => basePath)).toEqual([expect.stringMatching(/^maze:/), expect.stringMatching(/^maze:/)])
  expect((await page.getLibrary!()).mazes).toMatchObject(chosen.map(({ content, basePath }) => ({ content, basePath })))
  await main.settled()
})

it('the experiments that ship name mazes that ship', async () => {
  const shipped = await experimentsOf(REPO_ROOT)
  expect(shipped.filter(({ problem }) => problem)).toEqual([])
  expect(Object.fromEntries(shipped.map(({ file, maze }) => [file, maze]))).toMatchObject({
    'hallway01_experiment.py': 'Hallway01', 'hallway02_experiment.py': 'Hallway02', 'hallway04_experiment.py': 'Hallway04'
  })
})
