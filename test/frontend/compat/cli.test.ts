// The command line tool that converts a v0 maze (tools/migrate-v0/migrate.ts, plan item TS-10), run as
// a user runs it: in plain Node, on files in a folder of its own. And the page about the conversion,
// which lists the notes of the shipped mazes (docs/v0-migration.md).
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrateV0 } from '../../../src/compat/v0/index.ts'
import { readMaze, REPO_ROOT } from '../v0Reference/harness.ts'
import { experimentPath, mazes, placesOf, readText, withObject } from './helpers.ts'

let folder = ''
beforeAll(() => { folder = mkdtempSync(path.join(tmpdir(), 'migrate-v0-')) })
afterAll(() => { rmSync(folder, { recursive: true, force: true }) })

const file = (...parts: string[]) => path.join(folder, ...parts)
const read = (...parts: string[]) => readFileSync(file(...parts), 'utf8')

/** Runs the tool from the test's folder: npm says where that is, and starts it in the repository. */
function migrate(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath,
    ['--experimental-strip-types', '--no-warnings', path.join(REPO_ROOT, 'tools', 'migrate-v0', 'migrate.ts'), ...args],
    { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, INIT_CWD: folder } })
  return { status, stdout, stderr }
}

const nodeStripsTypes = process.allowedNodeEnvironmentFlags.has('--experimental-strip-types')

describe.skipIf(!nodeStripsTypes)('the command line tool', () => {
  it('writes the experiment file next to the maze and prints the notes', () => {
    mkdirSync(file('Hallway04', 'assets'), { recursive: true })
    const maze = mazes.find(({ name }) => name === 'Hallway04')!
    copyFileSync(path.join(REPO_ROOT, maze.file), file('Hallway04', 'Hallway04.json'))
    const { status, stdout, stderr } = migrate('Hallway04/Hallway04.json', '--units', 'cm')
    expect([status, stderr]).toEqual([0, ''])
    expect(read('Hallway04', 'Hallway04.experiment.json')).toBe(readText(experimentPath(maze)))
    expect(stdout).toContain('warning /lights/1/castShadow and 2 more: /lights/2/castShadow /lights/3/castShadow\n' +
      "        v0.3 drew this point light's shadows. Point lights cast none now.\n")
    for (const { message } of notesOf(maze)) expect(stdout).toContain(message)
    expect(stdout).toMatch(/\n0 errors, 4 warnings, \d+ infos\nwrote Hallway04[/\\]Hallway04\.experiment\.json\n/)
    expect(stdout).toContain('to be copied to the folder of the experiment file: assets/Chess_Pattern.jpg')
    // The same again is no problem; with the image in place there is nothing to copy
    writeFileSync(file('Hallway04', 'assets', 'Chess_Pattern.jpg'), '')
    const again = migrate('Hallway04/Hallway04.json', '--units', 'cm')
    expect(again.status).toBe(0)
    expect(again.stdout).not.toContain('to be copied')
  })

  it('does not replace a file that says something else, unless it is told to', () => {
    writeFileSync(file('room.json'), JSON.stringify(withObject({})))
    writeFileSync(file('edited.json'), 'my edited experiment')
    const refused = migrate('room.json', '--units', 'mm', '--out', 'edited.json')
    expect(refused.status).toBe(2)
    expect(refused.stderr).toContain('edited.json is there already and says something else')
    expect(read('edited.json')).toBe('my edited experiment')
    expect(migrate('room.json', '--units', 'mm', '--out', 'edited.json', '--force').status).toBe(0)
    expect(JSON.parse(read('edited.json')).units).toEqual({ length: 'mm' })
  })

  it('an error note ends it with 1, and nothing is written', () => {
    writeFileSync(file('broken.json'), JSON.stringify(withObject({ geometry: { type: 'box', width: 'wide' } })))
    const { status, stdout, stderr } = migrate('broken.json', '--units', 'cm')
    expect(status).toBe(1)
    expect(stdout).toContain('error   /objects/0/geometry/width\n        Must be a number, not "wide".')
    expect(stderr).toContain('broken.json was not converted')
    expect(existsSync(file('broken.experiment.json'))).toBe(false)
  })

  it.each([
    { args: ['room.json'], reason: '--units is missing: a v0 file does not state the unit of its lengths' },
    { args: ['room.json', '--units', 'inch'], reason: 'unknown unit inch' },
    { args: ['room.json', '--units'], reason: '--units needs a value' },
    { args: ['--units', 'cm'], reason: 'no maze given' },
    { args: ['room.json', '--unit', 'cm'], reason: 'unknown option --unit' },
    { args: ['room.json', 'text.json', '--units', 'cm'], reason: 'one maze at a time' },
    { args: ['missing.json', '--units', 'cm'], reason: 'cannot read missing.json' },
    { args: ['text.json', '--units', 'cm'], reason: 'cannot read text.json' }
  ])('$args ends it with 2: $reason', ({ args, reason }) => {
    writeFileSync(file('text.json'), '{ "name": ')
    const { status, stderr } = migrate(...args)
    expect(stderr).toContain(reason)
    expect(status).toBe(2)
    expect(existsSync(file('room.experiment.json'))).toBe(false)
  })
})

/** The notes on a shipped maze as its file gives them, without the folder that v0.3's scene store adds. */
function notesOf(maze: (typeof mazes)[number]) {
  const { _basePath, ...config } = readMaze(maze)
  return migrateV0(config, { units: 'cm' }).notes
}

describe('docs/v0-migration.md', () => {
  /** The rows of the page's table: each note on the shipped mazes, where it is and in which of them. */
  function rowsOf(severity: string): string {
    const rows = new Map<string, { places: Set<string>, mazes: string[] }>()
    for (const maze of mazes) {
      for (const note of notesOf(maze).filter(({ severity: own }) => own === severity)) {
        const row = rows.get(note.message) ?? { places: new Set(), mazes: [] }
        for (const place of placesOf(note)) row.places.add(place.replace(/\/\d+(?=\/|$)/g, '/*'))
        row.mazes.push(maze.name)
        rows.set(note.message, row)
      }
    }
    return [...rows].map(([message, { places, mazes: names }]) => {
      const where = [...places].map(place => place ? `\`${place}\`` : 'the maze').join(', ')
      return `| ${where} | ${message} | ${names.length === mazes.length ? 'all six' : names.join(', ')} |`
    }).join('\n')
  }

  it.each(['warning', 'info'])('lists every %s on the shipped mazes as the migrator gives it', severity => {
    expect(readText('docs/v0-migration.md')).toContain(rowsOf(severity))
  })
})
