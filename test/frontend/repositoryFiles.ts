// The files of this repository, for the tests that hold its pages and comments to them.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
export const read = (file: string): string => readFileSync(path.join(REPO_ROOT, file), 'utf8')

/** Not files of the repository: git's own, and what installing, building and running put beside them */
const MADE = new Set(['.git', 'node_modules', '.venv', '__pycache__', '.pytest_cache', 'dist', 'out', 'data'])

function walk(folder: string): string[] {
  return readdirSync(path.join(REPO_ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
    if (MADE.has(entry.name)) return []
    return entry.isDirectory() ? walk(`${folder}${entry.name}/`) : [folder + entry.name]
  })
}

/** Their paths from the root: what git tracks, or every file of a copy without git, such as an archive */
export function repositoryFiles(): string[] {
  try {
    const listed = execFileSync('git', ['ls-files', '-z'], {
      cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
    })
    const files = listed.split('\0').filter(file => file && existsSync(path.join(REPO_ROOT, file)))
    if (files.length) return files
  } catch {
    // no git, or not a checkout
  }
  return walk('')
}
