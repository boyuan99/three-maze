// Converts a v0 maze to an experiment file of format 1.0 and prints what one has to know about it (plan
// item TS-10; ADR-0005 F3, F6). The conversion is src/compat/v0/migrate.ts; docs/v0-migration.md says
// what it does.
//
//   node --experimental-strip-types tools/migrate-v0/migrate.ts <v0.json> --units <cm|mm|m>
//        [--out <file>] [--force]                          (Node 22.6 or newer)
//
// --units  the unit of the maze's lengths, which a v0 file does not state; the shipped mazes are in cm
// --out    where to write; by default next to the maze, as <name>.experiment.json, so that its image
//          paths, which are relative to the experiment file, stay valid
// --force  replace an existing file that says something else (it may have been edited since)
//
// Exit code: 0 the file is written, 1 the maze has an error and nothing is written, 2 bad arguments, a
// file that cannot be read, or an existing one that would be replaced.
import fs from 'node:fs'
import path from 'node:path'
import { migrateV0 } from '../../src/compat/v0/migrate.ts'
import type { MigrationNote } from '../../src/compat/v0/migrate.ts'
import { formatExperiment } from '../../src/experiment/index.ts'
import { LENGTH_UNITS } from '../../src/experiment/types.ts'
import type { ExperimentFile, LengthUnit } from '../../src/experiment/types.ts'

const USAGE = `usage: migrate.ts <v0.json> --units <${LENGTH_UNITS.join('|')}> [--out <file>] [--force]`

interface Arguments {
  input: string
  units: LengthUnit
  out: string
  force: boolean
}

/** The arguments, or what is wrong with them. */
function readArguments(argv: readonly string[]): Arguments | string {
  let input = '', units = '', out = '', force = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--force') force = true
    else if (arg === '--units' || arg === '--out') {
      const value = argv[++i]
      if (value === undefined) return `${arg} needs a value`
      if (arg === '--units') units = value
      else out = value
    } else if (arg.startsWith('--')) return `unknown option ${arg}`
    else if (input) return `one maze at a time: ${input} or ${arg}`
    else input = arg
  }
  if (!input) return 'no maze given'
  if (!units) return '--units is missing: a v0 file does not state the unit of its lengths'
  if (!(LENGTH_UNITS as readonly string[]).includes(units)) return `unknown unit ${units}`
  return { input, units: units as LengthUnit, out: out || input.replace(/(\.json)?$/i, '.experiment.json'), force }
}

function printNotes(notes: readonly MigrationNote[]): void {
  for (const { severity, pointer, message, related = [] } of notes) {
    const more = related.length ? ` and ${related.length} more: ${related.join(' ')}` : ''
    console.log(`${severity.padEnd(8)}${pointer || 'the maze'}${more}\n        ${message}`)
  }
  const count = (severity: string) => notes.filter(note => note.severity === severity).length
  console.log(`${count('error')} errors, ${count('warning')} warnings, ${count('info')} infos`)
}

/** The images the experiment names, relative to its folder. */
function imagesOf({ worlds }: ExperimentFile): string[] {
  return Object.values(worlds).flatMap(({ textures = {}, environment }) =>
    [...Object.values(textures).map(({ image }) => image), ...(environment?.skybox ? [environment.skybox.image] : [])])
}

function main(argv: readonly string[]): number {
  const args = readArguments(argv)
  if (typeof args === 'string') {
    console.error(`${args}\n${USAGE}`)
    return 2
  }
  const { input, units, out, force } = args
  let maze: unknown
  try {
    maze = JSON.parse(fs.readFileSync(input, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    console.error(`cannot read ${input}: ${(error as Error).message}`)
    return 2
  }
  const { file, notes } = migrateV0(maze, { units })
  printNotes(notes)
  if (!file) {
    console.error(`${input} was not converted`)
    return 1
  }

  const text = formatExperiment(file)
  const current = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : null
  if (current !== null && current !== text && !force) {
    console.error(`${out} is there already and says something else. --force replaces it`)
    return 2
  }
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, text)
  console.log(`wrote ${out}`)
  const missing = [...new Set(imagesOf(file))].filter(image => !fs.existsSync(path.join(path.dirname(out), image)))
  if (missing.length) {
    console.log(`not there yet, to be copied to the folder of the experiment file: ${missing.join(', ')}`)
  }
  return 0
}

// npm run starts this in the repository; a path is meant from where the person is
if (process.env.INIT_CWD) process.chdir(process.env.INIT_CWD)
process.exitCode = main(process.argv.slice(2))
