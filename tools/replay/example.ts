// npm.cmd run session:example -- [--experiment <name>] [--seconds <n>] [data folder]
//
// Runs a session on the simulated rig (./simulate.ts) and leaves its folder, for whoever wants to see what a
// session is in the files (docs/data-format-v1.md) or to try an analysis before there is an animal. The mouse in it
// is a program that knows the task and goes wrong now and then; the operator writes a note and gives a reward by
// hand. An experiment of public/experiments; without a name t-maze-alternation, which has two blocks within the
// minute that the session takes. The folder goes into data/ of the repository, which git leaves alone.
import { randomInt } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { needsOwnSeed } from '../../src/compiler/trials.ts'
import type { ExperimentFile } from '../../src/experiment/types.ts'
import { playSession, PYTHON } from './simulate.ts'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PERIOD_US = 4000

const { values: { experiment, seconds }, positionals: [data] } = parseArgs({
  allowPositionals: true,
  options: { experiment: { type: 'string', default: 't-maze-alternation' }, seconds: { type: 'string', default: '60' } },
})
const file = path.join(REPO_ROOT, 'public', 'experiments', experiment, `${experiment}.experiment.json`)
const why = !fs.existsSync(file) ? `there is no experiment ${experiment} in public/experiments`
  : !(Number(seconds) > 0) ? '--seconds takes a number'
    : !fs.existsSync(PYTHON) ? `there is no ${PYTHON}: npm ci makes it` : null
if (why) {
  console.error(`session:example: ${why}`)
  process.exit(2)
}

const { task }: ExperimentFile = JSON.parse(fs.readFileSync(file, 'utf8'))
const now = new Date(), stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace(/[-:]/g, '')
console.log(`A session of ${experiment} on the simulated rig. The ball turns in real time, so it takes ${seconds} s.`)
const folder = await playSession({
  file, dataRoot: path.resolve(process.env.INIT_CWD ?? '', data ?? path.join(REPO_ROOT, 'data')), session: `ses-${stamp}_example`,
  samples: Math.round((Number(seconds) * 1e6) / PERIOD_US), periodUs: PERIOD_US, animal: { pace: 100, mistakes: 0.3 },
  seed: needsOwnSeed(task?.trials) ? randomInt(1, 100_000_000) : undefined,
  subject: { id: 'example', sex: 'unknown', notes: 'Not an animal: a program that knows the task.' },
  async operate(operator, wait) {
    await wait(1000)
    await operator.command({ note: { text: 'An example: nobody was at the rig.' } })
    await wait(1000)
    await operator.command({ reward: { durationMs: 40 } })
  },
})
console.log(`${folder}\n  docs/data-format-v1.md says how to read it. npm run replay -- "${folder}" runs it again.`)
