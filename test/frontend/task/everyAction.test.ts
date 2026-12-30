// What nothing else notices when the format gets another action (src/task/README.md): that a session records it,
// and that the scene designer has words for it and a line in its menu.
import { describe, expect, it } from 'vitest'
import { scopeOf } from '../../../src/designer/core/tree.ts'
import { ACTION_KINDS } from '../../../src/designer/task/catalogue.ts'
import { actionWords } from '../../../src/designer/task/words.ts'
import type { Action, ExperimentFile } from '../../../src/experiment/types.ts'
import { linkTaskEvent } from '../../../src/motion/link.ts'
import { read } from '../repositoryFiles.ts'
import { beginTrial, machine, session } from './harness.ts'

const { actions } = JSON.parse(read('schema/vocabulary.json')) as
  { actions: Array<{ name: string, phase: number, examples: Action[] }> }

/** It has every name that the examples of the vocabulary read. */
const more = {
  variables: { lastChoice: { initial: '' }, laps: { initial: 0 } },
  trials: { blocks: [{ id: 'main', trials: 2, params: { rewardMs: 60, context: 'B' } }] },
}
const file: ExperimentFile & { task: object } = {
  format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'A',
  worlds: { A: { fall: 'none', objects: [], spawns: { start: { position: [0, 0, 0] } } } }, task: machine({ run: {} }, more),
}
/** The motion core and the end of the task have events of their own for these. */
const TOLD_OTHERWISE = ['teleport', 'endSession']

describe.each(actions.filter(({ phase }) => phase === 1))('the action $name', ({ name, examples }) => {
  it.skipIf(TOLD_OTHERWISE.includes(name))('is told to the runtime, which records it', () => {
    for (const action of examples) {
      const { log } = session(machine({ run: { entry: [beginTrial, action] } }, more), { worlds: { A: {}, B: {} } }).at(0)
      const since = log.findIndex(({ type }) => type === 'trial') + 1
      const told = log.slice(since).flatMap((record) => linkTaskEvent(record, 'A') ?? [])
      expect(told.length, JSON.stringify(action)).toBeGreaterThan(0)
    }
  })

  it('has words in the scene designer, and a line in its menu', () => {
    for (const action of examples) expect(actionWords(file, action).words.length, JSON.stringify(action)).toBeGreaterThan(0)
    expect(ACTION_KINDS.map(({ make }) => Object.keys(make(scopeOf(structuredClone(file), 'A'), []))[0])).toContain(name)
  })
})
