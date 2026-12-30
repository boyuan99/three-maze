// npm run check:maze -- [name or file ...]
//
// Names every mistake of a maze before a session shows it (src/scenes/mazeCheck.ts): of mazes of
// public/mazes by their names, of files anywhere, or of all of public/mazes. Exit code 1 if there is an
// error; warnings alone give 0.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkMaze } from '../../src/scenes/mazeCheck.ts'
import type { MazeProblem } from '../../src/scenes/mazeCheck.ts'
import { listMazes } from '../../test/render/mazes.mjs'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const mazes = new Map(listMazes().map(({ name, file }) => [name, file]))

/** Whether a folder has this file, letter by letter: Windows does not mind the case, but the built app does */
function has(folder: string, file: string): boolean {
  const [first, ...rest] = file.split(/[\\/]+/).filter(part => part !== '.')
  const entry = fs.readdirSync(folder, { withFileTypes: true }).find(({ name }) => name === first)
  return rest.length ? !!entry?.isDirectory() && has(path.join(folder, first!), rest.join('/')) : !!entry?.isFile()
}

function problemsOf(name: string): MazeProblem[] {
  const broken = (message: string): MazeProblem[] => [{ severity: 'error', pointer: '', message }]
  const known = mazes.get(name)
  const given = path.resolve(process.env.INIT_CWD ?? '', name) // npm run starts this in the repository
  const file = [known ? path.join(REPO_ROOT, known) : given, path.join(given, `${path.basename(given)}.json`)]
    .find(candidate => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile())
  if (!file) {
    return broken(`There is no file ${name}, and public/mazes has neither ${name}/${name}.json nor ${name}.json. ` +
      `Its mazes are ${[...mazes.keys()].join(', ')}.`)
  }
  // As src/utils/resolveAssetPath.js: '/' and '@/' begin in public/, other paths in the maze's folder
  const assetExists = (asset: string) => asset.startsWith('http') || (/^@?\//.test(asset)
    ? has(path.join(REPO_ROOT, 'public'), asset.replace(/^@?\//, '')) : has(path.dirname(file), asset))
  let maze: unknown
  try {
    maze = JSON.parse(new TextDecoder().decode(fs.readFileSync(file))) // without a byte order mark, as in the app
  } catch (error) {
    return broken(`This is not JSON: ${(error as Error).message}`)
  }
  return checkMaze(maze, assetExists)
}

const counted = (n: number, what: string) => n ? [`${n} ${what}${n > 1 ? 's' : ''}`] : []
const asked = process.argv.slice(2)
for (const name of asked.length ? asked : mazes.keys()) {
  const problems = problemsOf(name)
  const errors = problems.filter(({ severity }) => severity === 'error').length
  console.log(`${mazes.get(name) ?? name}: ${[...counted(errors, 'error'), ...counted(problems.length - errors, 'warning')].join(', ') || 'ok'}`)
  for (const { severity, pointer, message } of problems) console.log(`  ${severity.padEnd(8)} ${pointer || 'the file'}  ${message}`)
  if (errors) process.exitCode = 1
}
