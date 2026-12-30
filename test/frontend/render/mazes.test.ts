// The listing of public/mazes that the tests of every maze go by (test/render/mazes.mjs)
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { loadPublicMaze } from '../../../src/render/index.ts'
import { listMazes } from '../../render/mazes.mjs'
import { shippedMazes } from '../v0Reference/harness.ts'

it('lists folders and single files by name, a folder before a file of its name, and no experiment', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'three-maze-mazes-'))
  try {
    for (const folder of ['Track #2', 'Both', 'Notes', '.old', 'Task.experiment']) mkdirSync(path.join(dir, folder))
    for (const file of ['Track #2/Track #2.json', 'Track #2/Track #2.experiment.json', 'Single.json', 'Single.experiment.json',
      'Both.json', 'Both/Both.json', 'Notes/other.json', '.old/.old.json', 'Task.experiment/Task.experiment.json', 'README.md']) {
      writeFileSync(path.join(dir, file), '{}')
    }
    const mazes = listMazes(dir)
    expect(mazes).toEqual([
      { name: 'Both', file: 'public/mazes/Both/Both.json', basePath: 'mazes/Both/' },
      { name: 'Single', file: 'public/mazes/Single.json', basePath: 'mazes/' },
      { name: 'Track #2', file: 'public/mazes/Track #2/Track #2.json', basePath: 'mazes/Track%20%232/' }
    ])
    // The app opens each by its name, from the same base path
    for (const { name, basePath } of mazes) {
      expect((await loadPublicMaze(name, async url => existsSync(path.join(dir, decodeURIComponent(url.slice('/mazes/'.length)))) ? {} : null))._basePath)
        .toBe(basePath)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('finds the six mazes that ship with the app', () => {
  expect(shippedMazes().map(maze => maze.basePath)).toEqual(['mazes/', 'mazes/Hallway01/', 'mazes/Hallway02/', 'mazes/Hallway04/',
    'mazes/HallwaySerialMigrated/', 'mazes/Hallway_fog/'])
})
