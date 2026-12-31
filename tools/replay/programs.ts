// The programs that ran a session and those of today: what the scene compiler makes of its experiment file now,
// and whether that, and the motion core which it goes to, are what session.json says of then.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import RAPIER from '@dimforge/rapier3d-compat'
import { compileExperiment } from '../../src/compiler/compileExperiment.ts'
import { parseExperimentText } from '../../src/experiment/parse.ts'
import type { WorkerExperiment } from '../../src/motion/port.ts'
import { provenanceOf } from '../../src/motion/provenance.ts'
import { workerExperiment } from '../../src/motion/workerExperiment.ts'
import { Refusal } from './folder.ts'
import type { SessionFolder, SessionRecord } from './folder.ts'
import { shown } from './words.ts'

/** The programs by their places in the record. Each has a number, which goes up when it gives something else. */
const PROGRAMS: Record<string, string> = {
  'motion.core': 'the motion core', 'compiled.compiler': 'the scene compiler',
  'motion.colliders.builder': 'the collider builder', 'physics': 'Rapier',
}

/** Every value of nested objects by its path. What is null was not known, and is left out. */
const flat = (value: object, prefix = ''): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).flatMap(([name, one]) =>
    one === null || one === undefined ? []
      : typeof one === 'object' ? Object.entries(flat(one, `${prefix}${name}.`)) : [[prefix + name, one]]))

export interface Programs {
  /** What the motion worker is given: the experiment, with the trials that the session had, and the eye height */
  experiment: WorkerExperiment
  eyeHeight: number
  /** In words: which programs they were, and whether these are the same */
  said: string
  /** What session.json says that cannot be, since the same programs make something else of experiment.json */
  contradictions: string[]
}

/**
 * Compiles experiment.json once more, with the seed and the settings of the record; RAPIER must be initialised.
 * Throws a Refusal if it is not the experiment that ran, or cannot run any more.
 */
export function compileAgain({ record, experiment: { text, isAsRun } }: SessionFolder): Programs {
  const { motion, compiled, client, task, runtime: { three_maze: { git_commit: commit, git_dirty: isDirty } } } = record, settings = record.settings ?? {}
  const { eye_height_cm: eyeHeight = 0 } = motion!.settings
  if (!(eyeHeight > 0)) throw new Refusal('session.json does not say how high the eye was (motion.settings.eye_height_cm).')
  const { value, diagnostics } = parseExperimentText(text)
  const make = (seed?: number) => {
    const result = value === undefined ? null : compileExperiment(value, { rapierVersion: RAPIER.version(), seed, variables: settings })
    if (!isAsRun && (!result?.hashes || result.hashes.source !== compiled?.source_sha256)) {
      throw new Refusal('experiment.json is not the experiment that the session ran: it has been changed since.')
    }
    const error = [...diagnostics, ...result?.diagnostics ?? []].find(({ severity }) => severity === 'error')
    if (error) throw new Refusal(`experiment.json cannot run with this version of three-maze: ${error.message}`)
    const experiment = workerExperiment(task?.ref ?? 'experiment', result!, settings)
    return { experiment, ...provenanceOf(RAPIER, { experiment, motion: { eyeHeight } }) }
  }
  const { seed, sha256 } = compiled?.trials ?? {}
  const contradictions: string[] = []
  let now = make(seed ?? undefined)
  if (sha256 !== undefined && now.compiled?.trials?.sha256 !== sha256) {
    const own = make()
    if (own.compiled?.trials?.sha256 === sha256) now = own // the trials are the file's own: only the number is wrong
  }
  const { trials } = now.compiled ?? {}
  if (trials?.sha256 === sha256 && seed !== undefined && (trials?.seed ?? null) !== seed) {
    contradictions.push(`session.json names ${seed === null ? 'no seed' : `the seed ${seed}`}, but its trials are those of `
      + `${trials?.seed === undefined ? 'experiment.json, which has none' : `the seed ${trials.seed} in experiment.json`}.`)
  }

  const { experiment, ...said } = now
  // Nothing is known of the compiled form if the motion worker was not told of it
  const then = flat({ motion, compiled, settings, physics: client?.versions['rapier3d-compat'] })
  const today = flat({ ...said, compiled: compiled && said.compiled, physics: RAPIER.version() })
  const paths = Object.keys({ ...then, ...today }).filter(path => then[path] !== today[path])
  const others = paths.filter(path => PROGRAMS[path])
  if (others.length) {
    const changes = others.map(path => `${PROGRAMS[path]} was ${shown(then[path])} and is ${shown(today[path])} now`)
    return {
      experiment, eyeHeight, contradictions,
      said: `Not the same programs: ${changes.join('; ')}. By other rules the same samples can give something else.`
        + (commit ? ` Commit ${commit} has the programs of then${isDirty ? ', but for changes in its files that it does not have' : ''}.` : ''),
    }
  }
  // What a program says of itself in brackets behind its number is for the record
  const names = Object.keys(PROGRAMS).filter(path => path in then)
    .map(path => (path === 'physics' ? `Rapier ${today[path]}` : String(today[path]).replace(/ \(.*/, '')))
  // A seed that has been found out has been told of
  contradictions.push(...paths.filter(path => path !== 'compiled.trials.seed').map(path =>
    `session.json has ${path} ${shown(then[path])}, and the same programs make ${shown(today[path])} of experiment.json.`))
  return { experiment, eyeHeight, contradictions, said: `The same programs: ${names.join(', ')}.` }
}

const ENGINE = process.versions.electron ? `Electron ${process.versions.electron}` : `Node ${process.versions.node}`

/** The version of Electron in which the session ran, if it is not the one that this runs in */
export const otherElectron = ({ client }: SessionRecord): string | null => {
  const electron = client?.versions.electron
  return electron && electron !== process.versions.electron ? electron : null
}

const git = (...args: string[]): string | null => {
  try {
    return execFileSync('git', args, {
      cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null // no checkout, or no git
  }
}

const threeMaze = (version: string | null, commit: string | null, isDirty: boolean): string =>
  `three-maze ${version ?? 'of an unknown version'}, ${commit ? `commit ${commit.slice(0, 8)}` : 'commit unknown'}${isDirty ? ' with uncommitted changes' : ''}`

let today: string | undefined

/** Which three-maze and which JavaScript it was, and is: for whoever looks for the reason of a difference */
export function describeHosts({ runtime: { three_maze: then }, client }: SessionRecord): string {
  const { electron } = client?.versions ?? {}
  today ??= threeMaze(JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version,
    git('rev-parse', 'HEAD'), !!git('status', '--porcelain', '--untracked-files=no'))
  return `Then: ${threeMaze(then.version, then.git_commit, then.git_dirty === true)}; the motion worker in `
    + `${electron ? `Electron ${electron}` : 'a program that session.json does not name'}. Now: ${today}; in ${ENGINE}.`
}
