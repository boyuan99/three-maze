// npm.cmd run dry-run -- <experiment file, or the name of a ready-made design> [--trials 100] [--mistakes 0]
//   [--pace 30] [--seed 1] [--habit <zone, or chance>] [--expect "at least 80 % correct"]...
//
// Runs an experiment without a window, a rig or Python, an hour of it in some seconds, and says what came of it: for
// whoever has changed the file by hand or by a program, and for a check that holds it to what its author expects.
// First it says what the list of problems in the scene designer has. If nothing of that is an error, the designer's
// walker runs the task, and it says what the window "Many trials at once" shows then, in the same words.
//
//   --trials     how many, if the task does not end the session before
//   --mistakes   how many of the walker's choices go past the reward on purpose, %
//   --pace       how fast it runs, cm/s
//   --seed       the same seed gives the same choices
//   --habit      an animal that has learned nothing: it goes to this zone whenever the task waits for it, or by
//                "chance" to any that the task waits for, and stays in none
//   --expect     what has to come of it (./expect.ts), as often as there is something to expect
//
// Exit code: 0 the task went on as long as it should, and every expectation holds; 1 the file cannot run, the walker
// could not go on, or an expectation does not hold; 2 the command cannot be read.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import RAPIER from '@dimforge/rapier3d-compat'
import { compileExperiment } from '../../src/compiler/compileExperiment.ts'
import type { CompileResult } from '../../src/compiler/ir.ts'
import { DEFAULT_RIG } from '../../src/designer/analysis/index.ts'
import { createChecks } from '../../src/designer/app/checks.ts'
import { plural } from '../../src/designer/core/words.ts'
import { imageType, imageUsers } from '../../src/designer/files/assets.ts'
import { imageFault } from '../../src/designer/files/imageFault.ts'
import { textOf } from '../../src/designer/files/text.ts'
import { outcomesOf } from '../../src/designer/task/parts.ts'
import { placeText, runEnd, runFacts, shareText, spotText } from '../../src/designer/ui/walk/figures.ts'
import { createTrialRun } from '../../src/designer/walk/trialRun.ts'
import { readExperiment, sortDiagnostics } from '../../src/experiment/index.ts'
import type { Diagnostic, ExperimentFile } from '../../src/experiment/index.ts'
import { problem } from '../../src/experiment/report.ts'
import { enumerated } from '../../src/experiment/words.ts'
import { waysOf } from '../gallery/animal.ts'
import { designIds } from '../gallery/check.ts'
import { examples, Mistake, noSuch, readExpectation } from './expect.ts'

const DESIGNS = fileURLToPath(new URL('../../public/experiments/', import.meta.url))
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const USAGE = `usage: ${NPM} run dry-run -- <experiment file, or the name of a ready-made design> [--trials 100] `
  + `[--mistakes 0] [--pace 30] [--seed 1] [--habit <zone, or chance>] [--expect "at least 80 % correct"]...\n${examples()}`

function readCommand(args: string[]) {
  const usually = (value: string) => ({ type: 'string', default: value }) as const
  const options = {
    trials: usually('100'), mistakes: usually('0'), pace: usually('30'), seed: usually('1'), habit: { type: 'string' },
    expect: { type: 'string', multiple: true, default: [] as string[] },
  } as const
  // Those that npm has taken for its own do not come here, and nobody would hear that an expectation is gone
  const kept = Object.keys(options).find(name => process.env[`npm_config_${name}`] !== undefined)
  if (kept) throw new Mistake(`npm has kept --${kept} for itself. In PowerShell write npm.cmd instead of npm, and -- before the options`)
  let read
  try {
    read = parseArgs({ args, options, allowPositionals: true })
  } catch (error) {
    throw new Mistake(`${(error as Error).message.split(/\. |\n/)[0]}\n${USAGE}`)
  }
  const { values, positionals: [name, ...others] } = read
  if (name === undefined || others.length) throw new Mistake(`it takes one experiment\n${USAGE}`)
  /** With the limits that the designer's window has; as there, only the pace can have decimals */
  const number = (option: 'trials' | 'mistakes' | 'pace' | 'seed', least: number, most: number) => {
    const text = values[option], value = Number(text), whole = option === 'pace' ? '' : 'whole '
    if (text.trim() && value >= least && value <= most && (!whole || Number.isInteger(value))) return value
    throw new Mistake(`--${option} takes a ${whole}number from ${least} to ${most}, not "${text}"`)
  }
  return {
    name, habit: values.habit, expect: values.expect, trials: number('trials', 1, 10_000), mistakes: number('mistakes', 0, 100),
    pace: number('pace', 1, DEFAULT_RIG.maxSpeed), seed: number('seed', 0, 999_999),
  }
}

/** Why the program does not show an image, in the words of its designer (electron/designer.cjs); null if it does */
function faultOf(folder: string, image: string): string | null {
  const type = imageType(image)
  // In a session, too, it reads images of the experiment's own folder only
  if (image.split('/').some(part => ['', '.', '..'].includes(part))) return `"${image}" leads out of the experiment's folder`
  if (!type) return `"${image}" is not a PNG, JPEG, WebP or EXR image`
  try {
    return imageFault(fs.readFileSync(path.join(folder, image)), type)
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException
    return code === 'ENOENT' ? 'it is not in the folder of the experiment' : message
  }
}

/** What the designer's list of problems has (src/designer/app/model.ts), in its order */
function problemsOf(file: ExperimentFile, { diagnostics, worlds }: CompileResult, folder: string): Diagnostic[] {
  const images = [...imageUsers(file)].flatMap(({ user: { image }, pointer }) => {
    const why = faultOf(folder, image)
    return why === null ? [] : [problem('TM601', pointer, `The image ${image} cannot be read: ${why}.`)]
  })
  const checks = createChecks()
  while (checks.step(file, worlds, file.initialWorld)); // a world at a time
  return sortDiagnostics([...diagnostics, ...images, ...checks.found(file, worlds)])
}

/** Does what the command says, tells of it line by line, and gives the exit code; throws a Mistake */
export async function dryRun(args: string[], say: (line: string) => void): Promise<number> {
  const { name, trials, mistakes, pace, seed, habit, expect } = readCommand(args)
  const given = path.resolve(process.env.INIT_CWD ?? '', name) // npm run starts this in the repository
  const at = [given, path.join(DESIGNS, name, `${name}.experiment.json`)].find(file => fs.statSync(file, { throwIfNoEntry: false })?.isFile())
  if (!at) {
    say(fs.existsSync(given) ? `${given} is a folder. The command takes the experiment file in it.`
      : `There is no file ${given}, and no ready-made design ${name}. The designs are ${enumerated(designIds())}.`)
    return 1
  }
  let text: string
  try {
    text = textOf(fs.readFileSync(at))
  } catch (error) {
    say(`${name} cannot be read: ${(error as Error).message}.`)
    return 1
  }

  await RAPIER.init()
  const { file, diagnostics, positions } = readExperiment(text)
  const result = file && compileExperiment(file, { rapierVersion: RAPIER.version() })
  const problems = result ? problemsOf(file, result, path.dirname(at)) : diagnostics
  say(`${name}: ${problems.length ? plural(problems.length, 'problem') : 'no problems'}`)
  for (const { severity, pointer, message, fix } of problems) {
    const line = pointer && positions.rangeOf(pointer)?.line
    say(`  ${severity === 'info' ? 'note' : severity}, ${line ? `line ${line}, ` : ''}${pointer || 'the file'}\n    ${message}`)
    if (fix) say(`    Repair: ${fix.label}`)
  }
  if (problems.some(({ code }) => code === 'TM601')) say('The images belong to the experiment: copy their folder along with the file.')
  if (problems.some(({ message }) => message.startsWith('This is a maze of v0.3'))) {
    say(`This makes an experiment file of it, which then needs a task: ${NPM} run migrate:v0 -- "${at}" --units cm`)
  }
  if (!result || problems.some(({ severity }) => severity === 'error')) return 1
  const { task, worlds } = file
  if (!task) {
    say('It has no task, so there is nothing to run. The Task workspace of the scene designer has some to begin with.')
    return 1
  }

  const expected = expect.map(words => ({ words, judge: readExpectation(words, outcomesOf(task), Object.keys(worlds)) }))
  const zones = [...new Set(Object.values(worlds).flatMap(world => Object.keys(world.zones ?? {})))]
  if (habit !== undefined && habit !== 'chance' && !zones.includes(habit)) throw new Mistake(`--habit: ${noSuch('zone', habit, zones)}`)
  const goes = habit === undefined ? '' : habit === 'chance' ? ', goes anywhere by chance' : `, goes to ${habit} by habit`
  say(`The walker: ${pace} cm/s, mistakes ${mistakes} %, seed ${seed}${goes}`)
  const walker = { pace, mistakes: mistakes / 100, seed, habit }
  const run = createTrialRun({ R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), walker, trials }).advance()!

  const row = (label: string, value: string) => say(`  ${label.padEnd(20)}  ${value}`)
  say(`What came of it: ${runEnd(run)}`)
  if (run.fault) say(`  ${run.fault}`)
  for (const { outcome, count } of run.outcomes) {
    row(outcome ?? 'no outcome', `${String(count).padStart(5)}  ${shareText(count, run.trials.length).padStart(6)}`)
  }
  for (const [label, value] of runFacts(run)) row(label, value)
  say(`Where it could not get on:${run.stuck.length ? '' : ' nowhere'}`)
  for (const spot of run.stuck) say(`  ${spotText(spot)}: ${placeText(spot)} in ${spot.world}`)
  if (expected.length) say('What was expected of it:')
  const kept = expected.map(({ words, judge }) => {
    const { holds, found } = judge(run)
    say(`  ${holds ? 'holds        ' : 'does not hold'}  ${words}: ${found}`)
    return holds
  })
  return run.isWhole && !kept.includes(false) ? 0 : 1
}

// Through a link, too, Node knows a file by its real place: a check that said nothing would look like one that holds
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await dryRun(process.argv.slice(2), line => console.log(line))
  } catch (error) {
    if (!(error instanceof Mistake)) throw error
    console.error(`dry-run: ${error.message}`)
    process.exitCode = 2
  }
}
