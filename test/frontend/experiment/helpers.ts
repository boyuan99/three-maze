// What the tests of the experiment format share: the example of ADR-0005, taken from the text of the
// record itself so that the two cannot drift apart; a file that uses every key of format 1.0 and one,
// with three worlds, that uses every key that 1.1 adds; and tools to change a copy of any of them, and
// to say what the validator has to make of it.
import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import {
  applyPatch, pointerKeys, pointerToken, validateExperiment, valueAt,
} from '../../../src/experiment/index.ts'
import type { Diagnostic } from '../../../src/experiment/index.ts'

/** Files with mistakes are no ExperimentFile, so the tests treat all of them as plain JSON. */
export type Json = any

/** As committed: git may check text files out with CRLF line ends. */
export const readText = (url: string): string =>
  readFileSync(new URL(url, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

export const adrRecord = readText('../../../docs/adr/0005-experiment-file-format.md')
/** The example of ADR-0005 F1, as the record prints it. */
export const adrText = /^Example: hallway04[^]*?^```json\n([^]*?)^```$/m.exec(adrRecord)![1]!
/** test/frontend/experiment/tmaze.experiment.json, which uses every key of format 1.0. */
export const tmazeText = readText('./tmaze.experiment.json')
/** test/frontend/experiment/contexts.experiment.json: three worlds and every key that format 1.1 adds. */
export const contextsText = readText('./contexts.experiment.json')

export const adrExample = (): Json => JSON.parse(adrText)
export const tmaze = (): Json => JSON.parse(tmazeText)
export const contexts = (): Json => JSON.parse(contextsText)

/** Changes a file in place; it is given the file, its world, its states and its task. */
export type Change = (parts: { file: Json, world: Json, states: Json, task: Json }) => void

function changed(file: Json, change: Change): Json {
  const world = file.worlds[file.initialWorld]
  change({ file, world, states: file.task.stateMachine.states, task: file.task })
  return file
}

/** A changed copy of the ADR's example, a hallway with a blank interval between the trials. */
export const hallway = (change: Change): Json => changed(adrExample(), change)
/** A changed copy of the T-maze, which has groups, textures, lights, variables, guards and factors. */
export const changedTmaze = (change: Change): Json => changed(tmaze(), change)
/** A changed copy of the experiment with three worlds; `world` is the familiar one, where it starts. */
export const changedContexts = (change: Change): Json => changed(contexts(), change)

/** 'W/objects/0' and 'S/run' stand for places in the world and among the states of either file. */
export const placeIn = (file: Json, text: string): string => text
  .replace(/(^| )W\//, `$1/worlds/${typeof file?.worlds === 'object' ? Object.keys(file.worlds)[0] : ''}/`)
  .replace(/(^| )S\//, '$1/task/stateMachine/states/')

/** What a mistake gives besides a code and a place. */
export interface Expected {
  /** The name that was meant (didYouMean). */
  meant?: string
  /** The fix leaves a file without any diagnostic, or there is none. */
  fix?: 'repairs' | 'none'
  says?: RegExp
}
/** A mistake, how it is made, and the one diagnostic it has to give: 'TM103 W/objects/0/sise'. */
export type Case = [mistake: string, change: Change, at: string, expected?: Expected]

/** Code and pointer of every diagnostic. */
export const places = (list: readonly Diagnostic[]): string[] => list.map(d => `${d.code} ${d.pointer}`)

/** Checks that a file has one diagnostic, and that it is the one expected. */
export function check(file: Json, at: string, { meant, fix, says }: Expected = {}): Diagnostic {
  const list = validateExperiment(file)
  expect(list.map(d => `${d.code} ${d.pointer}: ${d.message}`)).toHaveLength(1)
  const [diagnostic] = list as [Diagnostic]
  expect(places(list)).toEqual([placeIn(file, at)])
  expect(diagnostic.didYouMean).toBe(meant)
  if (says) expect(diagnostic.message).toMatch(says)
  if (fix === 'repairs') expect(places(validateExperiment(fixed(file, diagnostic)))).toEqual([])
  if (fix === 'none') expect(diagnostic.fix).toBeUndefined()
  return diagnostic
}

/** The file after a diagnostic's fix. */
export function fixed(file: unknown, { fix }: Diagnostic): Json {
  expect(fix, 'the diagnostic has a fix').toBeDefined()
  return applyPatch(file, fix!.patch)
}

export const parentOf = (pointer: string): string => pointer.slice(0, pointer.lastIndexOf('/'))
export const lastKey = (pointer: string): string => pointerKeys(pointer).at(-1)!

/** The pointer of every value of a file but the file itself, in its order. */
export function pointersOf(value: unknown, at = ''): string[] {
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, child]) => {
    const pointer = `${at}/${pointerToken(key)}`
    return [pointer, ...pointersOf(child, pointer)]
  })
}

/** Gives a key another name and leaves it in its place, as a slip of the fingers does. */
export function renameKey(file: Json, pointer: string, name: string): void {
  const holder = valueAt(file, parentOf(pointer)) as Record<string, unknown>
  const entries = Object.entries(holder)
  for (const [key] of entries) delete holder[key]
  for (const [key, value] of entries) holder[key === lastKey(pointer) ? name : key] = value
}

/** Two neighbouring letters swapped: the slip that keeps a word closest to itself. */
export function swapped(word: string): string {
  for (let i = word.length - 2; i >= 0; i--) {
    if (word[i] !== word[i + 1]) return `${word.slice(0, i)}${word[i + 1]}${word[i]}${word.slice(i + 2)}`
  }
  return `${word}x`
}

export interface Random {
  /** From 0 up to 1. */
  next(): number
  pick<T>(list: readonly T[]): T
}

/** A small generator with a seed, so that a failing case comes back (mulberry32). */
export function createRandom(seed: number): Random {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, pick: list => list[Math.floor(next() * list.length)]! }
}
