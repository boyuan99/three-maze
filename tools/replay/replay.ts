// npm run replay -- <session folder, or a data folder with sessions in it> [more of them]
//
// Runs sessions of v1 again from their folders (docs/data-format-v1.md, section 12), and says of each whether every
// pose, event and trial comes out as it was recorded, bit for bit; if not, what differs and from which sample on;
// and whether the programs are the ones of then.
//
//   --electron   in the JavaScript engine of the installed Electron, which is what a session runs in, instead of
//                Node's: the last digit of a sine is not the same in every version of the engine
//
// Exit code: 0 all are the same, 1 one is not, or its folder is not as the session left it, 2 one cannot be run again.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Refusal } from './folder.ts'
import { replay } from './session.ts'

const USAGE = `usage: ${process.platform === 'win32' ? 'npm.cmd' : 'npm'} run replay -- [--electron] <session folder or data folder> [...]`

/** The folder itself or, if it is none of a session, those of the sessions in it */
function sessionsIn(folder: string): string[] {
  const dir = path.resolve(process.env.INIT_CWD ?? '', folder) // npm run starts this in the repository
  const isSession = (place: string) => fs.existsSync(path.join(place, 'session.json'))
  if (isSession(dir) || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [dir]
  const inside = fs.readdirSync(dir).map(name => path.join(dir, name)).filter(isSession)
  return inside.length ? inside : [dir]
}

async function main(args: string[]): Promise<number> {
  const folders = args.filter(arg => !arg.startsWith('--')), options = args.filter(arg => arg.startsWith('--'))
  if (!folders.length || options.some(option => option !== '--electron')) {
    console.error(USAGE)
    return 2
  }
  if (options.length && !process.versions.electron) {
    const electron: string = createRequire(import.meta.url)('electron')
    const { status, error } = spawnSync(electron, [fileURLToPath(import.meta.url), ...args], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', windowsHide: true,
    })
    if (error) throw error
    return status ?? 2
  }
  const came = { same: 0, other: 0, refused: 0 }
  for (const dir of folders.flatMap(sessionsIn)) {
    try {
      const { isSame, lines: [title, ...lines] } = await replay(dir)
      console.log([title, ...lines.map(line => `  ${line}`)].join('\n'))
      came[isSame ? 'same' : 'other']++
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      console.log(`${dir}: cannot be run again.\n  ${error.message}`)
      came.refused++
    }
  }
  const { same, other, refused } = came
  if (same + other + refused > 1) console.log(`${same} the same, ${other} not the same, ${refused} cannot be run again.`)
  return refused ? 2 : other ? 1 : 0
}

process.exitCode = await main(process.argv.slice(2))
