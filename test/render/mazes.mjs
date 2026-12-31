// The mazes of public/mazes, for the tests that build or draw every one of them: a maze added to the
// folder is checked with the others, without an edited list.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The mazes that ship with the app: tests pin by name what these build */
export const SHIPPED_MAZES = ['Example01', 'Hallway01', 'Hallway02', 'Hallway04', 'HallwaySerialMigrated', 'Hallway_fog']

/**
 * Every maze of the folder by name: <Name>/<Name>.json with its assets beside it, or <Name>.json.
 * *.experiment.json files are experiments, not mazes, and a name does not begin with a dot (as
 * src/render/publicMaze.ts, isMazeName).
 *
 * @param {string} dir default public/mazes
 * @returns {Array<{ name: string, file: string, basePath: string }>} file: from the repository's root;
 *   basePath: what the app resolves the maze's asset paths against
 */
export function listMazes (dir = fileURLToPath(new URL('../../public/mazes', import.meta.url))) {
  const mazes = new Map()
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = path.basename(entry.name, '.json')
    if (name.startsWith('.') || name.endsWith('.experiment')) continue
    if (entry.isFile() && entry.name.endsWith('.json')) {
      if (!mazes.has(name)) mazes.set(name, { name, file: `public/mazes/${entry.name}`, basePath: 'mazes/' })
    } else if (entry.isDirectory() && fs.existsSync(path.join(dir, name, `${name}.json`))) {
      mazes.set(name, { name, file: `public/mazes/${name}/${name}.json`, basePath: `mazes/${encodeURIComponent(name)}/` })
    }
  }
  return [...mazes.values()].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
}
