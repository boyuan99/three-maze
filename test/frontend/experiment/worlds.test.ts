// An experiment with several worlds (src/experiment/places.ts, names.ts, unused.ts; ADR-0005, Amendment
// 2026-12-24): whether the zones, spawns and parameters that a task names are there in the worlds the
// task can be in, and whether it can be there at all. The task engine has the last word on where a task
// can be: random tasks are run, and what the checks said is compared with what happened.
import { describe, expect, it, vi } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import { compileTask } from '../../../src/compiler/task.ts'
import { hasErrors, readExperiment, validateExperiment } from '../../../src/experiment/index.ts'
import type { Diagnostic } from '../../../src/experiment/index.ts'
import { readContent } from '../../../src/experiment/content.ts'
import { readGraph } from '../../../src/experiment/graph.ts'
import { findPlaces } from '../../../src/experiment/places.ts'
import type { Places } from '../../../src/experiment/places.ts'
import { rangeOf } from '../../../src/experiment/ranges.ts'
import { createTaskEngine } from '../../../src/task/engine.ts'
import type { TaskHost } from '../../../src/task/engine.ts'
import {
  changedContexts, changedTmaze, check, contexts, createRandom, fixed, hallway, places, renameKey,
} from './helpers.ts'
import type { Change, Expected, Json, Random } from './helpers.ts'

// Thousands of random sessions are seconds of work, and more on a machine that is busy with something else
vi.setConfig({ testTimeout: 30_000 })

interface Parts { zones?: string[], spawns?: string[], params?: Json }

/** A world with zones, spawns besides `start`, and parameters. */
const world = ({ zones = [], spawns = [], params }: Parts = {}): Json => ({
  fall: 'none',
  objects: [],
  spawns: Object.fromEntries(['start', ...spawns].map(id => [id, { position: [0, 0, 0] }])),
  zones: Object.fromEntries(zones.map(id => [id, { position: [0, 5, 0], size: [10, 10, 10] }])),
  ...(params ? { taskParams: params } : {}),
})

/** A file with these worlds and states; the first of each is the initial one. */
const several = (worlds: Record<string, Parts>, states: Json, task: Json = {}): Json => ({
  format: 'three-maze-experiment',
  version: '1.1',
  units: { length: 'cm' },
  worlds: Object.fromEntries(Object.entries(worlds).map(([id, parts]) => [id, world(parts)])),
  initialWorld: Object.keys(worlds)[0],
  task: { stateMachine: { initial: Object.keys(states)[0], states }, ...task },
})

const go = (goto: string, ...actions: Json[]): Json => [{ do: actions, goto }]
const stay = (...actions: Json[]): Json => [{ do: actions }]
const to = (target: Json): Json => ({ switchWorld: target })
const lasting = (target: Json, more: Json = {}): Json =>
  ({ switchWorld: { world: target, transition: { type: 'blank', duration: 1 }, ...more } })
const end = { endSession: {} }
const S = '/task/stateMachine/states'

type Case = [what: string, file: Json, at: string[], expected?: Expected & { related?: string[] }]
/** Checks that a file has these diagnostics, and what the only one of them says. */
const each = (cases: readonly Case[]) => it.each(cases)('%s', (_, file, at, { related, ...expected } = {}) => {
  if (at.length !== 1) return expect(places(validateExperiment(file))).toEqual(at)
  const diagnostic = check(file, at[0]!, expected)
  if (related) expect(diagnostic.related ?? []).toEqual(related)
  // Whatever is wrong between worlds, the file can be opened and repaired
  expect(readExperiment(JSON.stringify(file)).file).toEqual(file)
})

describe('a zone that a state waits for', () => {
  const both = { a: { zones: ['goal'] }, b: { zones: ['goal', 'lake'] } }
  each([
    ['may be in one of the worlds the state can be in', several(both, {
      run: { on: { 'enter:goal': go('run', to('b')), 'enter:lake': stay(end) } },
    }), []],
    ['is missing if the state is only ever in worlds without it', several(both, {
      run: { on: { 'enter:lake': stay(end), 'enter:goal': go('there', to('b')) } },
      there: { on: { 'enter:lake': stay(end) } },
    }), [`TM201 ${S}/run/on/enter:lake`], {
      fix: 'none', related: [],
      says: /^State "run" waits for the zone "lake", .* ever in the world "a" then, .*; the world "b" has one\.$/,
    }],
    ['is missing once for all the states that wait for it in vain',
      several({ ...both, c: { zones: ['goal'] } }, {
      run: { on: { 'enter:goal': go('more', to('c')), 'exit:lake': stay(end) } },
      more: { on: { 'enter:goal': go('run', to('a')), 'enter:lake': stay(end), 'exit:lake': stay(end) } },
      last: { on: { 'enter:lake': go('run', to('b')) } },
    }), [`TM201 ${S}/run/on/exit:lake`, `TM201 ${S}/more/on/enter:lake`, `TM301 ${S}/last`]],
    ['that is nowhere is a name that does not exist', several(both, {
      run: { on: { 'enter:lakes': stay(end), 'enter:goal': go('run', to('b')) } },
    }), [`TM201 ${S}/run/on/enter:lakes`], { meant: 'lake', fix: 'repairs', says: /which does not exist\.$/ }],
    ['is not judged in a state that nothing leads to: that is what is wrong', several(both, {
      run: { on: { 'enter:goal': go('run', to('b')) } }, idle: { on: { 'enter:lake': go('run') } },
    }), [`TM301 ${S}/idle`]],
    ['is not missed where a parameter of the world keeps the task from being there', several({
      a: { zones: ['goal'], params: { kind: 'track' } }, b: { zones: ['lake'], params: { kind: 'field' } },
    }, {
      next: {
        always: [
          { if: { param: 'kind', eq: 'track' }, goto: 'run' },
          { if: { not: { param: 'kind', eq: 'track' } }, goto: 'swim' },
        ],
      },
      run: { on: { 'enter:goal': go('next', to('b')) } },
      swim: { on: { 'enter:lake': go('next', to('a')) } },
    }), []],
    ['is not missed where an unguarded "always" leads on before any event can come', several(both, {
      gate: { entry: [to('b')], on: { 'enter:lake': stay(end) }, always: [{ goto: 'run' }] },
      run: { on: { 'enter:goal': go('run', to('a')) } },
    }), []],
  ])
})

describe('a spawn that a task goes to', () => {
  each([
    ['has to be in every world the state can be in',
      several({ a: { zones: ['x'], spawns: ['door'] }, b: { zones: ['x'] } }, {
      run: { on: { 'enter:x': go('run', { teleport: 'door' }, to('b')) } },
    }), [`TM201 ${S}/run/on/enter:x/0/do/0/teleport`], {
      fix: 'none',
      says: /^State "run" teleports to the spawn point "door", .* in the world "b" then, which has no such spawn point\.$/,
    }],
    ['is there if the state is in its world only',
      several({ a: { zones: ['x'], spawns: ['door'] }, b: { zones: ['x'] } }, {
      run: { on: { 'enter:x': go('there', { teleport: 'door' }, to('b')) } },
      there: { on: { 'enter:x': go('run', to('a')) } },
    }), []],
    ['is that of the new world after a switch in the same list, not before',
      several({ a: {}, b: { spawns: ['door'] } }, {
      run: { entry: [to('b'), { teleport: 'door' }],
        always: stay(end).map((t: Json) => ({ ...t, goto: 'last' })) },
      last: { entry: [end] },
    }), []],
    ['is that of the old world before the switch', several({ a: {}, b: { spawns: ['door'] } }, {
      run: { entry: [{ teleport: 'door' }, to('b'), end] },
    }), [`TM201 ${S}/run/entry/0/teleport`], { says: /can be in the world "a" then/ }],
    ['by a switch has to be in the world it leads to', several({ a: { spawns: ['door'] }, b: {} }, {
      run: { entry: [to({ world: 'b', spawn: 'door' }), end] },
    }), [`TM201 ${S}/run/entry/0/switchWorld/spawn`], {
      says: /^State "run" switches to the spawn point "door" of the world "b", which has no such spawn point\.$/,
    }],
    ['by a switch that keeps the place has to be there too: without room the animal goes to it',
      several({ a: { spawns: ['door'] }, b: {} }, {
      run: { entry: [to({ world: 'b', keep: 'pose', spawn: 'door' }), end] },
    }), [`TM201 ${S}/run/entry/0/switchWorld/spawn`], { says: /of the world "b", which has no such spawn point\.$/ }],
    ['by a switch has to be in all worlds that a parameter can name',
      several({ a: { spawns: ['door'] }, b: {}, c: {} }, {
      run: { entry: [{ trial: 'start' }, to({ world: { param: 'to' }, spawn: 'door' }), end] },
    }, { trials: { blocks: ['a', 'b', 'c'].map(id => ({ id, trials: 1, params: { to: id } })) } }),
    [`TM201 ${S}/run/entry/1/switchWorld/spawn`],
    { says: /of the worlds "b" and "c", which have no such spawn point/ }],
    ['that no world has is a name that does not exist', several({ a: {}, b: { spawns: ['door'] } }, {
      run: { entry: [to({ world: 'b', spawn: 'dor' }), end] },
    }), [`TM201 ${S}/run/entry/0/switchWorld/spawn`], { meant: 'door', fix: 'repairs' }],
    ['is missing once, wherever the task goes to it', several({ a: { spawns: ['door'] }, b: {} }, {
      run: { entry: [to('b'), { teleport: 'door' }], exit: [{ teleport: 'door' }],
        always: [{ goto: 'last' }] }, last: { entry: [end] },
    }), [`TM201 ${S}/run/entry/1/teleport`], { related: [`${S}/run/exit/0/teleport`] }],
    ['"start" that a world lacks is what is missing, not the switch that goes there', (() => {
      const file = several({ a: {}, b: {} }, { run: { entry: [to('b'), end] } })
      file.worlds.b.spawns = {}
      return file
    })(), ['TM203 /worlds/b/spawns'], { fix: 'repairs', says: /which every world needs/ }],
  ])
})

describe('a world that is named', () => {
  const run = { run: { entry: [{ trial: 'start' }, to({ world: { param: 'to' } }), end] } }
  const blocks = (...names: Json[]) =>
    ({ trials: { blocks: names.map((name, i) => ({ id: `b${i}`, trials: 1, params: { to: name } })) } })
  each([
    ['by a switch has to exist',
      several({ hall: {}, field: {} }, { run: { entry: [to('hall'), to('feild'), end] } }),
      [`TM201 ${S}/run/entry/1/switchWorld`],
      { meant: 'field', fix: 'repairs',
        says: /^"entry"|^State "run" refers|does not exist; there are "hall" and "field"/ }],
    ['by a switch is no misspelling of the only world there is', several({ maze: {} }, { run: { entry: [to('maze2'), end] } }),
      [`TM201 ${S}/run/entry/0/switchWorld`], { fix: 'none', says: /"maze2", which does not exist; there is only "maze"/ }],
    ['by a parameter has to exist in every block',
      several({ hall: {}, field: {} }, run, blocks('hall', 'field', 'filed', 'filed')),
      ['TM201 /task/trials/blocks/2/params/to'], {
        meant: 'field', fix: 'repairs',
        related: ['/task/trials/blocks/3/params/to', `${S}/run/entry/1/switchWorld/world/param`],
        says: /^The parameter "to" .* can be "filed", which is no world; there are "hall" and "field"\.$/,
      }],
    ['by a number is none', several({ a: {}, b: {} }, run, blocks('a', 'b', 2)),
      ['TM201 /task/trials/blocks/2/params/to'],
      { fix: 'none', says: /it can be 2, which is no world/ }],
    ['by the parameter of a world has to exist, too',
      several({ a: { params: { to: 'b' } }, b: { params: { to: 'nowhere' } } }, {
      run: { entry: [to({ world: { param: 'to' } })], always: [{ goto: 'last' }] }, last: { entry: [end] },
    }), ['TM201 /worlds/b/taskParams/to'], { fix: 'none' }],
    ['by a factor has to exist',
      several({ a: {}, b: {} },
        { run: { entry: [{ trial: 'start' }, to({ world: { factor: 'to' } }), end] } }, {
      trials: { seed: 1, factors: { to: { balancedShuffle: ['a', 'b', 'c'] } },
        blocks: [{ id: 'x', trials: 6 }] },
    }), ['TM201 /task/trials/factors/to/balancedShuffle/2'], { fix: 'none' }],
    ['by a drawn number is never one',
      several({ a: {} }, { run: { entry: [{ trial: 'start' }, to({ world: { factor: 'to' } }), end] } }, {
      trials: { seed: 1, factors: { to: { uniform: [0, 1] } }, blocks: [{ id: 'x', trials: 6 }] },
    }), [`TM304 ${S}/run/entry/1/switchWorld/world/factor`], { says: /is always a number/ }],
    ['by a variable that never holds one',
      several({ a: {} }, { run: { entry: [to({ world: { var: 'to' } }), end] } },
      { variables: { to: { initial: 'none' } } }), [`TM304 ${S}/run/entry/0/switchWorld/world/var`],
      { says: /"to" .* but it never names one; there is only "a"/ }],
    ['by a variable that is misspelt in its list', several({ field: {}, hall: {} }, {
      run: { entry: [{ set: { to: 'hall' } }, to({ world: { var: 'to' } }), end] },
    }, { variables: { to: { enum: ['feild', 'hall'], initial: 'hall' } } }),
    ['TM201 /task/variables/to/enum/0'], { meant: 'field', fix: 'repairs' }],
  ])

  it('by a variable that can also say "none" is only a warning: a switch need not read that', () => {
    const file = several({ a: { zones: ['x'] }, b: { zones: ['x'] } }, {
      run: { on: { 'enter:x': [{ if: { var: 'to', ne: 'none' }, do: [to({ world: { var: 'to' } })] },
        { do: [{ set: { to: 'b' } }] }] } },
    }, { variables: { to: { enum: ['none', 'b'], initial: 'none' } }, end: { maxDuration: 60 } })
    const { severity, message } = check(file, 'TM201 /task/variables/to/enum/0', { fix: 'none' })
    expect(severity).toBe('warning')
    expect(message).toMatch(/it can be "none", which is no world; there are "a" and "b"/)
    expect(compileExperiment(file, { rapierVersion: '0.14.0' }).ok).toBe(true)
  })

  it('and gets another name is renamed wherever its name says where to go', () => {
    const file = changedContexts(({ file, task }) => {
      renameKey(file, '/worlds/novel', 'my track')
      task.trials.blocks[1].params.context = task.variables.last.enum[1] = 'my track'
    })
    const list = validateExperiment(file)
    expect(places(list)).toEqual(['TM105 /worlds/my track'])
    const repaired = fixed(file, list[0]!)
    expect(validateExperiment(repaired)).toEqual([])
    const { trials: { blocks }, variables: { last } } = repaired.task
    expect([blocks[1].params.context, last.enum]).toEqual(['my_track', ['familiar', 'my_track']])
  })

  it('and is missing everywhere is one mistake, with "initialWorld" first', () => {
    const file = changedContexts(({ file }) => renameKey(file, '/worlds/familiar', 'familliar'))
    const { related, message } = check(file, 'TM203 /initialWorld', { meant: 'familliar', fix: 'repairs' })
    // two blocks, the list and the first value of a variable, a value it is set to, and a switch
    expect(related).toHaveLength(6)
    expect(message).toMatch(/^"initialWorld" and 6 other places name the world "familiar", but the worlds are/)
  })
})

describe('worlds that no session comes to', () => {
  const zones = { zones: ['x'] }
  each([
    ['because nothing switches: one diagnostic for all',
      several({ a: zones, b: zones, c: zones }, { run: { on: { 'enter:x': stay(end) } } }),
      ['TM307 /worlds/b'], {
        fix: 'none', related: ['/worlds/c'],
        says: /^Nothing takes the animal to the worlds "b" and "c" yet, so no session comes there\.$/,
      }],
    ['because nothing switches, although a state waits for it: one diagnostic for both',
      several({ a: zones, b: zones }, {
      run: { on: { 'world:switched': stay(end), 'enter:x': stay(end) } },
    }), ['TM307 /worlds/b'], { related: [`${S}/run/on/world:switched`] }],
    ['because nothing switches there: one for each', several({ a: zones, b: zones, c: zones, d: zones }, {
      run: { on: { 'enter:x': stay(to('c')) } },
    }, { end: { maxDuration: 9 } }), ['TM307 /worlds/b', 'TM307 /worlds/d']],
    ['because there is no task', (() => {
      const { task: _, ...file } = several({ a: {}, b: {} }, { s: {} })
      return file
    })(), ['TM307 /worlds/b']],
    ['but not one that a value names',
      several({ a: zones, b: zones },
        { run: { entry: [{ trial: 'start' }], on: { 'enter:x': stay(to({ world: { param: 'p' } })) } } },
      { trials: { blocks: [{ id: 'x', trials: 1, params: { p: 'b' } }] }, end: { maxDuration: 9 } }), []],
    ['but not the initial one',
      several({ a: zones, b: zones }, { run: { on: { 'enter:x': stay(to('b')) } } },
        { end: { maxDuration: 9 } }), []],
  ])

  it('are no error: the file runs', () => {
    const [{ severity }] = validateExperiment(several({ a: zones, b: zones },
      { run: { on: { 'enter:x': stay(end) } } })) as [Diagnostic]
    expect(severity).toBe('warning')
  })
})

describe('the end of a switch', () => {
  const x = { zones: ['x'] }
  each([
    ['is waited for in vain where nothing switches', several({ a: x }, {
      run: { on: { 'world:switched': stay(end), 'enter:x': go('more') } },
      more: { on: { 'world:switched': stay(end), 'enter:x': stay(end) } },
    }), [`TM303 ${S}/run/on/world:switched`],
    { related: [`${S}/more/on/world:switched`], says: /but no action switches to another world\.$/ }],
    ['is forgotten by a state that switches with a blank and waits for nothing', several({ a: x, b: x }, {
      run: { on: { 'enter:x': go('there') } }, there: { entry: [lasting('b')] },
    }), [`TM303 ${S}/there`],
    { says: /waits for nothing while the world is switched: when .* the event "world:switched" comes/ }],
    ['is forgotten by the state behind a switch with a fade, too', several({ a: x, b: x }, {
      run: { on: { 'enter:x': go('there', lasting('b')) } }, there: {},
    }), [`TM303 ${S}/there`]],
    ['need not be waited for by a state that waits for something else', several({ a: x, b: x }, {
      run: { on: { 'enter:x': go('there') } }, there: { entry: [lasting('b')], on: { 'enter:x': stay(end) } },
    }), []],
    ['of a cut says nothing new: the state is one that is never left', several({ a: x, b: x }, {
      run: { on: { 'enter:x': go('there') } }, there: { entry: [to('b')] },
    }), [`TM302 ${S}/there`]],
  ])
})

describe('a parameter', () => {
  const x = ['x']
  const pays = { run: { on: { 'enter:x': stay({ reward: { durationMs: { param: 'ms' } } }, to('b')) } } }
  const forever = { end: { maxDuration: 9 } }
  each([
    ['can come from the worlds alone, and needs no trial',
      several({ a: { zones: x, params: { ms: 1 } }, b: { zones: x, params: { ms: 2 } } }, pays, forever), []],
    ['is missing in a world in which it is read',
      several({ a: { zones: x, params: { ms: 1 } }, b: { zones: x } }, pays, forever),
      ['TM306 /worlds/b'], { fix: 'none', related: [`${S}/run/on/enter:x/0/do/0/reward/durationMs/param`],
        says: /^World "b" has no parameter "ms" in "taskParams", but state "run" reads it there\.$/ }],
    ['is misspelt in a world in which it is read',
      several({ a: { zones: x, params: { ms: 1 } }, b: { zones: x, params: { sm: 2 } } }, pays, forever),
      ['TM306 /worlds/b/taskParams/sm'], { meant: 'ms', fix: 'repairs' }],
    ['is not missed in a world in which it is not read',
      several({ a: { zones: x, params: { ms: 1 } }, b: { zones: x } }, {
      run: { on: { 'enter:x': go('there', { reward: { durationMs: { param: 'ms' } } }, to('b')) } },
      there: { on: { 'enter:x': stay(end) } },
    }), []],
    ['of a guard with a name is missing where that is used',
      several({ a: { zones: x, params: { ms: 1 } }, b: { zones: x } }, {
      run: { on: { 'enter:x': [{ if: 'isShort', do: [to('b')] }] } },
    }, { guards: { isShort: { not: 'isLong' }, isLong: { param: 'ms', gt: 5 } }, ...forever }),
    ['TM306 /worlds/b'], { says: /but condition "isLong" reads it there/ }],
    ['that some block lacks has to be in every world where it is read',
      several({ a: { zones: x, params: { ms: 1 } }, b: { zones: x } }, {
      run: { entry: [{ trial: 'start' }], ...pays.run },
    }, { trials: { blocks: [{ id: 'one', trials: 1, params: { ms: 5 } }, { id: 'two', trials: 1 }] },
      ...forever }), ['TM306 /task/trials/blocks/1'], {
      says: /^Block "two" has no parameter "ms" in its "params", nor has world "b" in its "taskParams", but state "run"/,
    }],
    ['that some block lacks is there if the worlds have it',
      several({ a: { zones: x, params: { ms: 1 } }, b: { zones: x, params: { ms: 2 } } }, {
      run: { entry: [{ trial: 'start' }], ...pays.run },
    }, { trials: { blocks: [{ id: 'one', trials: 1, params: { ms: 5 } }, { id: 'two', trials: 1 }] },
      ...forever }), []],
    ['of the blocks alone is read too early before the first trial', several({ a: {} }, {
      run: { entry: [{ timer: { start: 't', duration: { param: 's' } } }, { trial: 'start' }],
        on: { 'timer:t': stay(end) } },
    }, { trials: { blocks: [{ id: 'x', trials: 1, params: { s: 1 } }] } }),
    [`TM306 ${S}/run/entry/0/timer/duration/param`], { says: /before a trial has started/ }],
    ['that the initial world has as well is not', several({ a: { params: { s: 2 } } }, {
      run: { entry: [{ timer: { start: 't', duration: { param: 's' } } }, { trial: 'start' }],
        on: { 'timer:t': stay(end) } },
    }, { trials: { blocks: [{ id: 'x', trials: 1, params: { s: 1 } }] } }), []],
    ['of the blocks alone can be read too early in another world', several(
      { a: { zones: x, params: { s: 2 } }, b: { zones: x } }, {
      wait: { on: { 'enter:x': stay({ reward: { durationMs: { param: 's' } } }, to('b')),
        'world:switched': [{ if: { param: 's', gt: 1 }, do: [{ trial: 'start' }], goto: 'run' }] } },
      run: { on: { 'enter:x': stay(end) } },
    }, { trials: { blocks: [{ id: 'x', trials: 1, params: { s: 1 } }] } }),
    [`TM306 ${S}/wait/on/enter:x/0/do/0/reward/durationMs/param`],
    { related: [`${S}/wait/on/world:switched/0/if/param`], says: /before the first trial has started/ }],
    ['of a world can be recorded',
      several({ a: { zones: x, params: { side: 'left' } } }, { run: { on: { 'enter:x': stay(end) } } },
        { record: { perTrial: ['side', 'world'] } }), []],
    ['of a world is compared with what it can be',
      several({ a: { zones: x, params: { side: 'left' } }, b: { zones: x, params: { side: 'right' } } }, {
      run: { on: { 'enter:x': [{ if: { param: 'side', eq: 'rihgt' }, do: [end] }, { do: [to('b')] }] } },
    }), [`TM304 ${S}/run/on/enter:x/0/if/eq`], { meant: 'right', fix: 'repairs' }],
    ['that is no number is no reward',
      several({ a: { zones: x, params: { ms: 'much' } }, b: { zones: x, params: { ms: 2 } } }, pays, forever),
      [`TM306 ${S}/run/on/enter:x/0/do/0/reward/durationMs/param`],
      { says: /of the parameter "ms", which can be "much"; it needs a number of milliseconds above 0\./ }],
    ['of 0 is no reward',
      several({ a: { zones: x, params: { ms: 0 } }, b: { zones: x, params: { ms: 2 } } }, pays, forever),
      [`TM306 ${S}/run/on/enter:x/0/do/0/reward/durationMs/param`], { says: /can be 0/ }],
  ])
})

describe('what is added', () => {
  const adding = (variables: Json, sum: Json, params: Json = {}) => several({ a: { zones: ['x'], params } }, {
    run: { on: { 'enter:x': stay({ set: { n: { add: sum } } }, end) } },
  }, { variables })
  each([
    ['is a number to a number', adding({ n: { initial: 0 }, m: { initial: 2 } }, { var: 'm' }), []],
    ['is nothing to a text', adding({ n: { initial: 'none' } }, 1),
      [`TM306 ${S}/run/on/enter:x/0/do/0/set/n/add`],
      { says: /^"add" adds a number to a number, but the variable "n" is always a text\.$/ }],
    ['is no text', adding({ n: { initial: 0 } }, { param: 'p' }, { p: 'x' }),
      [`TM306 ${S}/run/on/enter:x/0/do/0/set/n/add/param`],
      { says: /but the parameter "p" can only be "x"/ }],
    ['has a variable to go to', adding({ laps: { initial: 0 } }, 1),
      [`TM201 ${S}/run/on/enter:x/0/do/0/set/n`], { fix: 'none' }],
  ])
})

describe('a name written wrong in several worlds', () => {
  it('is one mistake for a zone or a spawn that they share, and the fix renames all of them', () => {
    const file = changedContexts(({ file, states }) => {
      for (const id of ['familiar', 'novel']) renameKey(file, `/worlds/${id}/zones/goal`, 'the goal')
      renameKey(states, '/run/on/enter:goal', 'enter:the goal')
    })
    const { related } = check(file, 'TM105 /worlds/familiar/zones/the goal', { fix: 'repairs' })
    expect(related).toEqual(['/worlds/novel/zones/the goal', `${S}/run/on/enter:the goal`])
  })

  it('may be the name of another thing in another world, also in other capitals', () => {
    const file = several({ a: { zones: ['goal'], spawns: ['Goal'] },
      b: { zones: ['Goal'], spawns: ['goal'] } }, {
      run: { on: { 'enter:goal': stay({ teleport: 'Goal' }, to({ world: 'b', spawn: 'goal' })),
        'enter:Goal': stay(end) } },
    })
    expect(places(validateExperiment(file))).toEqual([])
    const twins = several({ a: { zones: ['goal', 'Goal'] } }, { run: { on: { 'enter:goal': stay(end) } } })
    check(twins, 'TM202 /worlds/a/zones/Goal')
  })
})

describe('what a task never uses (TM504)', () => {
  const says = (change: Change, base = changedContexts): string[] =>
    validateExperiment(base(change)).map(d => `${d.severity} ${d.code} ${d.pointer}: ${d.message}`)

  it('is worth knowing, one by one, and each fix takes one away', () => {
    const file = changedTmaze(({ task, world }) => {
      task.variables.spare = { initial: 0 }
      task.guards.spare = { var: 'choice', eq: 'left' }
      task.trials.factors.spare = { uniform: [0, 1] }
      world.spawns.spare = { position: [1, 0, 0] }
    })
    const list = validateExperiment(file)
    expect(list.map(d => `${d.severity} ${d.code} ${d.pointer}: ${d.message}`)).toEqual([
      'info TM504 /worlds/tMaze/spawns/spare: No action goes to the spawn point "spare".',
      'info TM504 /task/variables/spare: Nothing sets or reads the variable "spare", and it is not recorded.',
      'info TM504 /task/guards/spare: No transition uses the condition "spare".',
      'info TM504 /task/trials/factors/spare: Nothing reads the factor "spare", and it is not recorded; '
      + 'without it the others are drawn differently.',
    ])
    const repaired = list.reduce(fixed, file)
    expect(repaired).toEqual(changedTmaze(() => {}))
    expect(compileExperiment(file, { rapierVersion: '0.14.0' }).ok).toBe(true)
  })

  it('is not what is recorded, set, or gone to by a switch', () => {
    expect(says(({ task }) => {
      task.variables.noted = { initial: 0 }
      task.trials.factors.noted2 = { uniform: [0, 1] }
      task.record.perTrial.push('noted', 'noted2')
    })).toEqual([])
    expect(says(({ task, states }) => {
      task.variables.written = { initial: 0 }
      states.rest.on['timer:rest'][0].do[0].set.written = 1
    })).toEqual([])
  })

  it('is a spawn of the one world where nothing goes to it, whatever the others call theirs', () => {
    expect(says(({ file }) => {
      for (const id of ['familiar', 'novel']) file.worlds[id].spawns.corner = { position: [0, 0, 0] }
    })).toEqual(['familiar', 'novel'].map(id =>
      `info TM504 /worlds/${id}/spawns/corner: No action goes to the spawn point "corner" of world "${id}".`))
    // teleports go to the spawn of the world the task is in: "middle" is gone to on the novel track only
    expect(says(({ file }) => { file.worlds.rest.spawns.middle = { position: [0, 0, 0] } })).toHaveLength(1)
  })

  it('is not mentioned beside a mistake that may be the reason', () => {
    const file = hallway(({ task, states }) => {
      task.variables = { lap: { initial: 0 } }
      states.run.entry.push({ set: { laps: 1 } })
    })
    check(file, `TM201 ${S}/run/entry/1/set/laps`, { meant: 'lap', fix: 'repairs' })
  })

  it('is no matter of a world without a task', () => {
    expect(says(({ file, world }) => {
      delete file.task
      world.spawns.other = { position: [0, 0, 0] }
    }, hallway)).toEqual([])
  })
})

it('a goto that is missing after a switch is one mistake, whatever would come of it', () => {
  const file = several({ a: { zones: ['x'], params: { ms: 1 } }, b: { zones: ['x'] } }, {
    run: {
      on: { 'enter:x': go('judge', { reward: { durationMs: { param: 'ms' } } }, { set: { n: { add: 1 } } }) },
    },
    judge: { always: [{ if: { var: 'n', ge: 3 }, do: [to('b')], goto: 'rest' }, { goto: 'run' }] },
    rest: { on: { 'enter:x': go('run', to('a')) } },
  }, { variables: { n: { initial: 0 } }, end: { maxTrials: 9 } })
  expect(validateExperiment(file)).toEqual([])
  delete file.task.stateMachine.states.judge.always[0].goto
  // The state "rest" is not reached then, and "run" would read a parameter that world "b" does not have
  check(file, `TM305 ${S}/judge/always/0`, { fix: 'none' })
})

describe('cuts at the end of a cut', () => {
  const x = { zones: ['x'] }
  const cutting = (states: Json) => several({ a: x, b: x },
    { run: { on: { 'enter:x': go('one', to('b')) } }, ...states })
  each([
    ['go round for ever in one state',
      cutting({ one: { on: { 'world:switched': stay(lasting('b'), to('a')), 'enter:x': stay(end) } } }),
      [`TM305 ${S}/one/on/world:switched/0`],
      { fix: 'none', says: /^State "one" cuts to another world at every "world:switched"/ }],
    ['go round for ever in two', cutting({
      one: { on: { 'world:switched': go('two', to('a')) } },
      two: { entry: [to('b')], on: { 'world:switched': go('one', to('b')) } },
    }), [`TM305 ${S}/one/on/world:switched/0`], { related: [`${S}/two/on/world:switched/0`] }],
    ['go round for ever around an animal that keeps its place, just as well',
      cutting({ one: { on: { 'world:switched': stay(to({ world: 'a', keep: 'pose' })), 'enter:x': stay(end) } } }),
      [`TM305 ${S}/one/on/world:switched/0`]],
    ['are no circle if one of them takes time',
      cutting({ one: { on: { 'world:switched': stay(to('b'), lasting('a')), 'enter:x': stay(end) } } }), []],
    ['are no circle if a guard can end it', cutting({
      one: { on: { 'world:switched': [{ if: { var: 'n', lt: 3 }, do: [to('a'), { set: { n: { add: 1 } } }] }],
        'enter:x': stay(end) } },
    }), [`TM201 ${S}/one/on/world:switched/0/if/var`].slice(1)],
  ].map(([what, file, at, expected]): Case => {
    const changed = file as Json
    if (JSON.stringify(changed).includes('"n"')) changed.task.variables = { n: { initial: 0 } }
    return [what as string, changed, at as string[], expected as Expected]
  }))
})

describe('the task engine agrees', () => {
  const IDS = ['a', 'b', 'c'], STATES = ['s0', 's1', 's2', 's3']

  /**
   * A task with four states in three worlds that lack a zone, a spawn or a parameter here and there, and in half
   * of the files with a button. `late`: the first state may begin without a trial, so that the values of the
   * trials come too late for some reads.
   */
  function randomFile({ next, pick }: Random, guarded: boolean, late = false): Json {
    // The checks do not count on it that a zone is left only after it was entered, nor on the order in
    // which a variable gets its values
    const events = ['enter:x', 'enter:y', ...(guarded ? ['exit:x'] : []), 'timer:t', 'world:switched']
    const sources = [{ param: 'to' }, { factor: 'to' }, ...(guarded ? [{ var: 'to' }] : [])]
    const maybe = (p: number) => next() < p
    const worlds = Object.fromEntries(IDS.map(id => [id, {
      zones: ['x', 'y'].filter(() => maybe(0.7)), spawns: maybe(0.7) ? ['door'] : [],
      params: { ...(maybe(0.8) ? { ms: pick([1, 2, 3]) } : {}),
        ...(maybe(0.9) ? { kind: pick(['p', 'q']) } : {}) },
    }]))
    const target = (): Json => (maybe(0.6) ? pick(IDS) : pick(sources))
    const transition = (): Json => ({
      type: pick(['blank', 'fade']), duration: pick([0.2, 1]), motion: pick(['freeze', 'continue']),
    })
    const action = (): Json => {
      switch (Math.floor(next() * 6)) {
        case 0: return { teleport: pick(['start', 'door']) }
        case 1: return { reward: { durationMs: { param: 'ms' } } }
        case 2: return { set: maybe(0.5) ? { to: pick(IDS) } : { n: { add: 1 } } }
        case 3: return { trial: 'start' }
        default: return { switchWorld: maybe(0.3) ? pick(IDS) : {
          world: target(), ...(maybe(0.4) ? { spawn: 'door' } : {}),
          ...(maybe(0.4) ? { transition: transition() } : {}),
        } }
      }
    }
    const actions = (most: number) => Array.from({ length: Math.floor(next() * (most + 1)) }, action)
    const guard = (): Json => pick([
      { param: 'kind', eq: 'p' }, { not: { param: 'kind', eq: 'p' } },
      { any: [{ param: 'kind', ne: 'q' }, { var: 'n', gt: 5 }] },
      { all: [{ param: 'kind', eq: 'q' }, { var: 'n', lt: 9 }] }, 'isMany',
    ])
    const list = () => Array.from({ length: guarded ? pick([1, 2]) : 1 }, () => ({
      ...(guarded && maybe(0.6) ? { if: guard() } : {}), do: actions(2),
      ...(maybe(0.6) ? { goto: pick(STATES) } : {}),
    }))
    const begins = !late || maybe(0.2)
    const states = Object.fromEntries(STATES.map(id => [id, {
      entry: [...(id === 's0' && begins ? [{ trial: 'start' }] : []), ...actions(1),
        { timer: { start: 't', duration: late && maybe(0.8) ? 0.3 : { factor: 'wait' } } }],
      ...(maybe(0.3) ? { exit: actions(1) } : {}),
      on: Object.fromEntries(events.filter(() => maybe(0.6)).map(event => [event, list()])),
      ...(guarded && maybe(0.2) ? { always: [{ if: guard(), goto: pick(STATES) }] } : {}),
    }]))
    // Short blocks one after the other, so that a walk sees both values of their parameter
    const named = [pick(IDS), pick(IDS)]
    const buttons = maybe(0.5) ? { buttons: { push: { label: 'Push', do: [action(), ...actions(1)] } } } : {}
    return several(worlds, states, {
      ...buttons,
      variables: { to: { initial: 'a' }, n: { initial: 0 } },
      guards: { isMany: { all: [{ var: 'n', ge: 3 }, { param: 'kind', eq: 'p' }] } },
      trials: {
        seed: Math.floor(next() * 1000), factors: { to: { choice: [...IDS] }, wait: { uniform: [0.05, 2] } },
        blocks: Array.from({ length: 60 },
          (_, i) => ({ id: `b${i}`, trials: 2, params: { to: named[i % 2] } })),
      },
    })
  }

  interface Walk {
    /** 'state world' after every sample, and whenever something happened within one. */
    pairs: Set<string>
    /** What stopped it: a fault of the task, or a spawn that is not there. */
    stopped: string | null
  }

  /** Runs a compiled task with random crossings of the zones that the world it is in has, and presses its button. */
  function walk(file: Json, { next, pick }: Random, samples: number): Walk {
    // Which block comes first is one of the things that the checks do not count on
    const turned = structuredClone(file)
    if (next() < 0.5) turned.task.trials.blocks.reverse()
    const { worlds, initialWorld } = file
    const compiled = compileTask(turned.task, { seed: Math.floor(next() * 1e6), worlds, initialWorld })
    const pairs = new Set<string>()
    let stopped: string | null = null, epoch = 0, inside: string[] = []
    const arrive = (id: string, spawn: string) => {
      if (!Object.hasOwn(file.worlds[id].spawns, spawn)) stopped ??= `no spawn ${spawn} in ${id}`
      inside = []
      return { epoch: ++epoch, changes: [] }
    }
    const host: TaskHost = {
      log(record) {
        if (record.type === 'fault') stopped ??= record.message
        if (record.type === 'event' && stopped === null) pairs.add(`${record.state} ${engine.world}`)
      },
      teleport: spawn => arrive(engine.world, spawn), switchWorld: arrive,
      freeze() {}, display() {}, reward() {}, endSession() {},
    }
    const engine = createTaskEngine(compiled.task, host)
    for (let seq = 0; seq < samples && !engine.ended && stopped === null; seq++) {
      const zones = Object.keys(file.worlds[engine.world].zones)
      const zone = zones.length ? pick(zones) : null
      const edge = zone !== null && inside.includes(zone) ? 'exit' : 'enter'
      const moves = engine.transition?.motion !== 'freeze' && next() < 0.7
      const changes = zone !== null && moves ? [{ zone, edge } as const] : []
      if (changes.length) inside = edge === 'exit' ? inside.filter(other => other !== zone) : [...inside, zone!]
      engine.sample({ seq, epoch, t_dev_us: seq * pick([100_000, 400_000]) + seq }, changes)
      if (stopped === null) pairs.add(`${engine.state} ${engine.world}`)
      if (!turned.task.buttons || next() > 0.1 || stopped !== null) continue
      void engine.perform({ press: 'push' }, { source: 'operator' })
      if (stopped === null) pairs.add(`${engine.state} ${engine.world}`)
    }
    return { pairs, stopped }
  }

  const certainty = { flow: true, doubtful: () => false }
  /** Where the checks take it that a task can be. */
  function placesOf(file: Json): Places {
    const content = readContent(file)
    return findPlaces(file, content, readGraph(content.task!), operand => rangeOf(file, operand, certainty))
  }
  function possible(file: Json): Set<string> {
    const { states, certain } = placesOf(file)
    expect(certain).toBe(true)
    return new Set([...states].flatMap(([state, ids]) => [...ids].map(id => `${state} ${id}`)))
  }
  const errorsOf = (file: Json) => validateExperiment(file).filter(({ severity }) => severity === 'error')
  const isEarly = ({ message }: Diagnostic) => /before the first trial has started/.test(message)

  it('where a task can be, and that it does not stop if there is no error', () => {
    const random = createRandom(11)
    let clean = 0, switched = 0
    for (let n = 0; n < 700; n++) {
      const file = randomFile(random, n % 3 > 0)
      const list = validateExperiment(file)
      if (hasErrors(list)) continue
      clean++
      const places = possible(file)
      const shown = JSON.stringify(file)
      for (let i = 0; i < 6; i++) {
        const { pairs, stopped } = walk(file, random, 60)
        // A guard may let the cuts go round, which nobody can tell before
        if (stopped !== null) expect(stopped, shown).toMatch(/ go round in a circle\b/)
        for (const pair of pairs) expect(places.has(pair), `${pair} in ${shown}`).toBe(true)
        if (new Set([...pairs].map(pair => pair.split(' ')[1])).size > 1) switched++
      }
    }
    expect(clean).toBeGreaterThan(100)
    expect(switched).toBeGreaterThan(200)
  })

  it('that it can stop if there is one, and be everywhere the checks say, where no guard is in the way', () => {
    const random = createRandom(12)
    let wrong = 0, right = 0
    for (let n = 0; n < 500 && (wrong < 60 || right < 25); n++) {
      const file = randomFile(random, false)
      const errors = errorsOf(file)
      const walks = (count: number) => Array.from({ length: count }, () => walk(file, random, 40))
      if (!errors.length) {
        if (right++ >= 25) continue
        const met = new Set<string>()
        const places = possible(file)
        // As long as something new turns up
        for (let i = 0; i < 60 && met.size < places.size; i++) {
          for (const pair of walks(5).flatMap(({ pairs }) => [...pairs])) met.add(pair)
        }
        expect([...places].filter(pair => !met.has(pair)), JSON.stringify(file)).toEqual([])
      } else if (errors.every(({ code }) => code === 'TM201' || code === 'TM306')) {
        // A zone waited for in vain stops nothing, nor does a mistake in a place that the task never comes to
        const { names, certain } = placesOf(file)
        const uses = errors.flatMap(({ pointer, related = [] }) => [pointer, ...related])
        if (!certain || !uses.some(at => names.has(at)) || wrong++ >= 60) continue
        let stops: string[] = []
        // Most stop at once; a few only when a timer runs out before a zone is entered, one walk in eighty
        for (let i = 0; i < 400 && !stops.length; i++) stops = walks(5).flatMap(({ stopped }) => stopped ?? [])
        expect(stops.length, `${places(errors)} in ${JSON.stringify(file)}`).toBeGreaterThan(0)
      }
    }
    expect([wrong >= 60, right >= 25]).toEqual([true, true])
  })

  it('what can be read before the first trial has started, and that nothing else is', () => {
    const random = createRandom(13)
    let warned = 0, fine = 0
    for (let n = 0; n < 2500 && (warned < 25 || fine < 25); n++) {
      const guarded = n % 2 > 0
      const file = randomFile(random, guarded, true)
      const list = validateExperiment(file)
      if (hasErrors(list)) continue
      const shown = JSON.stringify(file)
      const isWarned = list.some(isEarly)
      if (isWarned ? warned++ >= 25 : fine++ >= 25) continue
      let stops = false
      // Without guards it has to come true some time; with them it only must not come unannounced
      for (let i = 0; i < (isWarned && !guarded ? 400 : 10) && !stops; i++) {
        stops = /no trial has started yet/.test(walk(file, random, 60).stopped ?? '')
      }
      if (!isWarned || !guarded) expect(stops, shown).toBe(isWarned)
    }
    expect([warned >= 25, fine >= 25]).toEqual([true, true])
  })

  const isAny = { param: 'rule', eq: 'any' }, isNight = { param: 'night', eq: true }
  it.each<[reads: string, isEndless: boolean, transition: Json]>([
    ['a variable, and it switches the world', true, { if: { var: 'n', eq: 0 }, do: [to('b')] }],
    ['a parameter of the block, and it switches the world', true,
      { if: { any: [isAny, { param: 'rule', eq: 'none' }] }, do: [to('b')] }],
    ['a parameter of the world, and it starts a trial', true,
      { if: { not: isNight }, do: [{ trial: 'start' }] }],
    ['a parameter of the world, and it switches the world', false, { if: { not: isNight }, do: [to('b')] }],
    ['a parameter of the block, and it starts a trial', false, { if: isAny, do: [{ trial: 'start' }] }],
  ])('whether a transition that stays is taken for ever: its guard reads %s', (_, isEndless, transition) => {
    const states = { one: { entry: [{ trial: 'start' }], always: [transition], on: { 'enter:x': stay(end) } } }
    const file = several({
      a: { zones: ['x'], params: { night: false } }, b: { zones: ['x'], params: { night: true } },
    }, states, {
      variables: { n: { initial: 0 } },
      trials: {
        blocks: [{ id: 'first', trials: 1, params: { rule: 'any' } },
          { id: 'then', trials: 9, params: { rule: 'none' } }],
      },
    })
    expect(places(errorsOf(file))).toEqual(isEndless ? [`TM305 ${S}/one/always/0`] : [])
    // whichever block comes first
    for (const seed of [1, 2, 3, 4,
      5]) expect(walk(file, createRandom(seed), 1).stopped !== null).toBe(isEndless)
  })

  it('that three worlds of the contexts experiment are all reached', () => {
    expect([...possible(contexts())].sort()).toEqual([
      'arrive familiar', 'arrive novel', 'judge familiar', 'judge novel', 'next familiar', 'next novel',
      'rest rest',
      'run familiar', 'run novel',
    ])
  })
})
