// Every scenario of the scene designer (test/designer/scenarios/*.mjs), at the same time:
//
//   npm run test:designer [-- <names>] [-- --jobs N] [-- shoot.mjs options]     e.g. -- walls undo --theme dark
//
// Six run at once, or N with --jobs, for a machine that has other work to do.
// A scenario may ask for its own window size, theme, time or files by exporting `options` (the
// names of shoot.mjs's options). Pictures and results go to out/designer/<scenario>/ (ignored by
// git), or to <DIR>/<scenario>/ with --out DIR. See README.md.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { startDevServer } from './shoot.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
let OUT = path.join(HERE, '..', '..', 'out', 'designer')
let jobs = 6

const names = []
const passed = []
for (let argv = process.argv.slice(2); argv.length;) {
  const arg = argv.shift()
  if (arg === '--out') OUT = path.resolve(argv.shift())
  else if (arg === '--jobs') jobs = Math.max(1, Number(argv.shift()) || 1)
  else if (arg === '--keep') passed.push(arg) // takes no value: a name may follow it
  else if (arg.startsWith('--')) passed.push(arg, ...(argv.length && !argv[0].startsWith('--') ? [argv.shift()] : []))
  else names.push(arg)
}
const all = fs.readdirSync(path.join(HERE, 'scenarios')).filter(f => f.endsWith('.mjs') && !f.startsWith('_')).map(f => f.slice(0, -4))
const unknown = names.filter(n => !all.includes(n))
if (unknown.length) {
  console.error(`no scenario ${unknown.join(', ')}; there are ${all.join(', ')}`)
  process.exit(2)
}

const cache = path.join(OUT, `vite-cache-${process.pid}`)
const server = await startDevServer(cache)
const waiting = names.length ? [...names] : [...all]
let failed = 0
async function worker () {
  for (let name = waiting.shift(); name; name = waiting.shift()) {
    const script = path.join(HERE, 'scenarios', `${name}.mjs`)
    const { options = {} } = await import(pathToFileURL(script).href)
    const own = Object.entries(options).flatMap(([key, value]) => [`--${key}`, ...(value === true ? [] : [String(value)])])
    const child = spawn(process.execPath, [path.join(HERE, 'shoot.mjs'), script, '--url', server.url, '--out', path.join(OUT, name), ...own, ...passed],
      { stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    const code = await new Promise(resolve => child.on('exit', resolve))
    if (code !== 0) failed++
    process.stdout.write(code === 0 ? `${output.split('\n')[0]}\n` : output)
  }
}
await Promise.all(Array.from({ length: Math.min(jobs, waiting.length) }, worker))
await server.close()
fs.rmSync(cache, { recursive: true, force: true })
console.log(failed ? `FAILED: ${failed} of ${(names.length || all.length)}` : `PASSED: ${names.length || all.length}`)
process.exit(failed ? 1 : 0)
