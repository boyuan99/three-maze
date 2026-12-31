// Photographs the ready-made designs for the start screen, in a hidden window of the designer's visual
// harness (test/designer/shoot.mjs), from what tools/gallery/build.ts has built:
//
//   node tools/gallery/pictures.mjs [ids...] [--only picture|view] [--out DIR] [--jobs 2]
//
// picture.webp  the maze as a small model seen from the front right and above, on a transparent ground
//               (studio/model.ts, studio/picture.ts)
// view.webp     what the animal sees at the start, or where the design says, as a session draws it
//
// Both are 960 x 600 and at most 120 KB. They go to public/experiments/<id>/, or with --out to DIR, to
// be looked at first. A graphics card draws them, so unlike what build.ts writes they are not the same
// bytes everywhere: take them anew after a design has changed, and not otherwise.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..', '..')
const EXPERIMENTS = path.join(ROOT, 'public', 'experiments')
const SHOOT = path.join(ROOT, 'test', 'designer', 'shoot.mjs')
const KINDS = ['picture', 'view']

/** Runs Node with these arguments and gives its exit code. */
const run = (args, env = process.env) => new Promise((resolve) => {
  const child = spawn(process.execPath, args, { windowsHide: true, stdio: 'inherit', env })
  child.on('exit', code => resolve(code ?? 1))
})

function readArguments (argv) {
  const args = { ids: [], only: null, out: null, jobs: 2 }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--only') args.only = argv[++i]
    else if (argv[i] === '--out') args.out = path.resolve(argv[++i])
    else if (argv[i] === '--jobs') args.jobs = Math.max(1, Number(argv[++i]) || 1)
    else if (argv[i].startsWith('--')) throw new Error(`unknown option ${argv[i]}`)
    else args.ids.push(argv[i])
  }
  if (args.only !== null && !KINDS.includes(args.only)) throw new Error('--only takes picture or view')
  return args
}

async function main (argv) {
  const { ids, only, out, jobs } = readArguments(argv)
  // The designs are TypeScript; what they say about their pictures is read here
  const { designIds, loadDesign } = await import('./check.ts')
  const known = designIds(), unknown = ids.filter(id => !known.includes(id))
  if (unknown.length) throw new Error(`no design ${unknown.join(', ')} in tools/gallery/designs`)
  const designs = await Promise.all((ids.length ? ids : known).map(loadDesign))
  const missing = designs.map(design => design.id)
    .filter(id => !fs.existsSync(path.join(EXPERIMENTS, id, `${id}.experiment.json`)))
  if (missing.length) throw new Error(`not built yet (tools/gallery/build.ts): ${missing.join(', ')}`)

  const scratch = path.join(ROOT, 'out', 'gallery', String(process.pid))
  fs.mkdirSync(scratch, { recursive: true })
  const { startDevServer } = await import('../../test/designer/shoot.mjs')
  const server = await startDevServer(path.join(scratch, 'vite-cache'))
  let sound = true
  /** Every window takes its share of the designs. */
  async function photograph (share, i) {
    const list = path.join(scratch, `jobs-${i}.json`), dir = path.join(scratch, String(i))
    const wanted = KINDS.filter(kind => !only || kind === only)
    fs.writeFileSync(list, JSON.stringify(share.map(design =>
      ({ id: design.id, ...Object.fromEntries(wanted.map(kind => [kind, design[kind] ?? {}])) }))))
    const code = await run([SHOOT, path.join(HERE, 'studio', 'scenario.mjs'), '--url', server.url, '--out', dir,
      '--size', '400x300', '--timeout', '600'], { ...process.env, GALLERY_JOBS: list })
    if (code !== 0) sound = false
    for (const { id } of share) {
      for (const kind of KINDS) {
        const taken = path.join(dir, `${id}.${kind}.webp`), folder = path.join(out ?? EXPERIMENTS, id)
        if (!fs.existsSync(taken)) continue
        fs.mkdirSync(folder, { recursive: true })
        fs.copyFileSync(taken, path.join(folder, `${kind}.webp`))
      }
    }
  }
  const count = Math.min(jobs, designs.length)
  const shares = Array.from({ length: count }, (_, i) => designs.filter((_, k) => k % count === i))
  try {
    await Promise.all(shares.map(photograph))
  } finally {
    await server.close()
    fs.rmSync(scratch, { recursive: true, force: true })
  }
  return sound ? 0 : 1
}

if (process.features.typescript) {
  process.exitCode = await main(process.argv.slice(2)).catch((error) => {
    console.error(`pictures: ${error.message}`)
    return 2
  })
} else {
  // Node 22 reads TypeScript only when asked to
  const flags = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning']
  process.exitCode = await run([...flags, ...process.argv.slice(1)])
}
