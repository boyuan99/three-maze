import { describe, expect, it } from 'vitest'
import { alsoRenamedIn, applyName } from '../../../../src/designer/app/names.ts'
import { rename, renameProblem } from '../../../../src/designer/core/commands.ts'
import { createDocument } from '../../../../src/designer/core/document.ts'
import { ownNames, sharedWith } from '../../../../src/designer/core/mentions.ts'
import { scopeOf } from '../../../../src/designer/core/tree.ts'
import { addWorld, duplicateWorld, emptyWorld } from '../../../../src/designer/core/worlds.ts'
import { validateExperiment } from '../../../../src/experiment/index.ts'
import type { ExperimentFile, World } from '../../../../src/experiment/types.ts'

const world = (zones: string[], spawns: string[] = [], taskParams?: World['taskParams']): World => ({
  fall: 'none',
  objects: [{ type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0] }],
  spawns: Object.fromEntries(['start', ...spawns].map((id, i) => [id, { position: [i, 0, 0] as [number, number, number] }])),
  zones: Object.fromEntries(zones.map((id, i) => [id, { position: [10 * i, 5, -10] as [number, number, number], size: [8, 10, 8] as [number, number, number] }])),
  ...taskParams ? { taskParams } : {},
})

/** Three contexts; the next one comes from a factor through a variable, or from a parameter. */
const file = (): ExperimentFile => ({
  format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' },
  worlds: { light: world(['goal', 'door'], ['far'], { next: 'dark' }), dark: world(['goal'], ['far'], { next: 'light' }), grey: world(['goal'], ['far'], { next: 'light' }) },
  initialWorld: 'light',
  task: {
    variables: { context: { enum: ['light', 'dark', 'grey'], initial: 'light' }, side: { enum: ['light', 'heavy'], initial: 'light' } },
    guards: { inTheDark: { var: 'context', eq: 'dark' }, sided: { var: 'side', eq: 'light' } },
    trials: { seed: 1, factors: { drawn: { balancedShuffle: ['light', 'dark'], maxRun: 2 } }, blocks: [{ id: 'one', trials: 4 }] },
    stateMachine: {
      initial: 'run',
      states: {
        run: { entry: [{ trial: 'start' }, { set: { context: { factor: 'drawn' } } }], on: { 'enter:goal': [{ if: 'sided', do: [{ trial: { end: 'done' } }], goto: 'change' }] } },
        change: { entry: [{ switchWorld: { world: { var: 'context' }, spawn: 'far' } }], on: { 'world:switched': [{ if: { not: 'inTheDark' }, goto: 'run' }, { goto: 'back' }] } },
        back: { entry: [{ switchWorld: 'dark' }, { switchWorld: { world: { param: 'next' } } }, { teleport: 'far' }], on: { 'world:switched': [{ goto: 'run' }] } },
      },
    },
  },
})
const errors = (f: ExperimentFile) => validateExperiment(f).filter(d => d.severity === 'error').map(d => `${d.code} ${d.pointer}`)

/** Two contexts and a rule for each of the ways to ask which one it is: by its parameter, and through what is made of that. */
const told = (): ExperimentFile => ({
  format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' },
  worlds: { left: world(['goal'], [], { world: 'left', side: 'left' }), right: world(['goal'], [], { world: 'right', side: 'right' }) },
  initialWorld: 'left',
  task: {
    variables: { count: { initial: 0 }, seen: { initial: 'none' }, choice: { enum: ['none', 'left', 'right'], initial: 'none' } },
    guards: { inLeft: { param: 'world', eq: 'left' }, both: { all: ['inLeft', { var: 'count', ge: 2 }] } },
    stateMachine: {
      initial: 'run',
      states: {
        run: {
          entry: [{ set: { seen: { param: 'world' }, count: { add: 1 } } }],
          on: { 'enter:goal': [{ if: { var: 'choice', eq: { param: 'side' } }, do: [{ reward: { durationMs: 70 } }] }, { do: [{ set: { choice: 'left' } }], goto: 'run' }] },
          always: [
            { if: 'both', do: [{ switchWorld: 'right' }] },
            { if: { all: [{ var: 'seen', eq: 'right' }, { var: 'count', ge: 4 }] }, do: [{ switchWorld: 'left' }] },
          ],
        },
      },
    },
  },
})

describe('the name a world has for itself', () => {
  const renamed = (f: ExperimentFile, from: string, to: string) => {
    rename(scopeOf(f), `world:${from}`, to)
    return f
  }

  it('is known by the switches that depend on it', () => {
    expect(errors(told())).toEqual([])
    expect(ownNames(told())).toEqual(['world'])
    // Another name for it, if a switch asks for it; not one that says where to go next
    const f = file()
    for (const [id, { taskParams }] of Object.entries(f.worlds)) taskParams!.here = id
    expect(ownNames(f)).toEqual([])
    f.task!.guards!.isHere = { not: { any: ['isHere', { param: 'here', eq: 'dark' }] } }
    f.task!.stateMachine.states.run!.always = [{ if: 'isHere', do: [{ switchWorld: 'grey' }] }]
    expect(ownNames(f)).toEqual(['here'])
    for (const { taskParams } of Object.values(f.worlds)) taskParams!.next = 'light'
    expect(ownNames(f)).toEqual(['here'])
  })

  it('changes with it wherever the task asks for it, and what only sounds like it stays', () => {
    const f = renamed(renamed(told(), 'left', 'familiar'), 'right', 'novel')
    expect(Object.entries(f.worlds).map(([id, { taskParams }]) => [id, taskParams])).toEqual([
      ['familiar', { world: 'familiar', side: 'left' }], ['novel', { world: 'novel', side: 'right' }],
    ])
    expect(f.task!.guards!.inLeft).toEqual({ param: 'world', eq: 'familiar' })
    const [there, back] = f.task!.stateMachine.states.run!.always!
    expect(there!.do).toEqual([{ switchWorld: 'novel' }])
    // The variable that has its value from the parameter is asked for the new name as well
    expect(back).toEqual({ if: { all: [{ var: 'seen', eq: 'novel' }, { var: 'count', ge: 4 }] }, do: [{ switchWorld: 'familiar' }] })
    // The side is no world, although it had the same name
    expect(f.task!.variables!.choice).toEqual({ enum: ['none', 'left', 'right'], initial: 'none' })
    expect(f.task!.stateMachine.states.run!.on!['enter:goal']![1]!.do).toEqual([{ set: { choice: 'left' } }])
    expect(errors(f)).toEqual([])
    // And back again it is the same file
    expect(renamed(renamed(f, 'novel', 'right'), 'familiar', 'left')).toEqual(told())
  })

  it('is given to a world that is copied or added, so that no other is taken for it', () => {
    const f = told()
    expect(duplicateWorld(f, 'left')).toEqual({ world: 'left2' })
    expect(addWorld(f, emptyWorld(), 'open')).toEqual({ world: 'open' })
    expect(Object.entries(f.worlds).map(([id, { taskParams }]) => [id, taskParams])).toEqual([
      ['left', { world: 'left', side: 'left' }], ['left2', { world: 'left2', side: 'left' }],
      ['right', { world: 'right', side: 'right' }], ['open', { world: 'open' }],
    ])
    // Also where one of them says nothing yet
    delete f.worlds.open!.taskParams
    renamed(f, 'left', 'familiar')
    expect([f.worlds.familiar!.taskParams!.world, f.task!.guards!.inLeft]).toEqual(['familiar', { param: 'world', eq: 'familiar' }])
    // Without a task that asks for it, a world gets no parameter from nowhere
    const plain = file()
    delete plain.task
    duplicateWorld(plain, 'grey')
    addWorld(plain, emptyWorld(), 'open')
    expect([plain.worlds.grey2!.taskParams, plain.worlds.open!.taskParams]).toEqual([{ next: 'light' }, undefined])
  })
})

describe('names the task shares between worlds', () => {
  it('knows which worlds mean the same thing by a name', () => {
    expect(errors(file())).toEqual([])
    expect(sharedWith(file(), 'light', 'zone', 'goal')).toEqual(['dark', 'grey'])
    expect(sharedWith(file(), 'light', 'spawn', 'far')).toEqual(['dark', 'grey'])
    // The task never names the door, so it is this world's alone
    expect(sharedWith(file(), 'light', 'zone', 'door')).toEqual([])
  })

  it('gives a zone and a spawn point their new name in all of them', () => {
    const f = file()
    rename(scopeOf(f, 'dark'), 'zone:goal', 'reward')
    rename(scopeOf(f, 'dark'), 'spawn:far', 'end')
    for (const { zones, spawns } of Object.values(f.worlds)) {
      expect(Object.keys(zones!)).toContain('reward')
      expect(Object.keys(spawns)).toEqual(['start', 'end'])
    }
    expect(Object.keys(f.task!.stateMachine.states.run!.on!)).toEqual(['enter:reward'])
    expect(JSON.stringify(f)).not.toMatch(/"far"|:goal"/)
    expect(errors(f)).toEqual([])
  })

  it('refuses a name that one of the other worlds has already', () => {
    expect(renameProblem(scopeOf(file(), 'dark'), 'zone:goal', 'door')).toBe('There is a zone door already')
    expect(renameProblem(scopeOf(file(), 'dark'), 'zone:goal', 'gate')).toBe(null)
  })

  it('follows a new name of a world through switches, factors, parameters, variables and guards', () => {
    const f = file()
    expect(rename(scopeOf(f, 'light'), 'world:dark', 'night')).toBe(undefined)
    expect(Object.keys(f.worlds)).toEqual(['light', 'night', 'grey'])
    expect(f.task!.variables!.context).toMatchObject({ enum: ['light', 'night', 'grey'] })
    expect(f.task!.trials!.factors!.drawn).toEqual({ balancedShuffle: ['light', 'night'], maxRun: 2 })
    expect(f.worlds.light!.taskParams).toEqual({ next: 'night' })
    expect(f.task!.guards!.inTheDark).toEqual({ var: 'context', eq: 'night' })
    expect(f.task!.stateMachine.states.back!.entry![0]).toEqual({ switchWorld: 'night' })
    expect(JSON.stringify(f)).not.toContain('"dark"')
    expect(errors(f)).toEqual([])
    // A value that only looks like a world's name stays: no switch reads `side`
    const g = file()
    rename(scopeOf(g, 'light'), 'world:light', 'day')
    expect(g.task!.variables!.side).toEqual({ enum: ['light', 'heavy'], initial: 'light' })
    expect(g.task!.guards!.sided).toEqual({ var: 'side', eq: 'light' })
    expect([g.initialWorld, g.worlds.dark!.taskParams]).toEqual(['day', { next: 'day' }])
    expect(errors(g)).toEqual([])
  })

  it('follows both in a switch that keeps the place, which names a spawn point for when there is no room', () => {
    const f = file(), entry = f.task!.stateMachine.states.back!.entry!
    entry.push({ switchWorld: { world: 'dark', keep: 'pose', spawn: 'far' } })
    rename(scopeOf(f, 'light'), 'spawn:far', 'end')
    rename(scopeOf(f, 'light'), 'world:dark', 'night')
    expect(entry.at(-1)).toEqual({ switchWorld: { world: 'night', keep: 'pose', spawn: 'end' } })
    expect(errors(f)).toEqual([])
  })

  it('is one undo step of the document, and the world being edited stays the one being edited', () => {
    const doc = createDocument(file()), model = { doc, carryNotes: () => {} }
    expect(alsoRenamedIn(doc.scope, 'zone:goal')).toEqual(['dark', 'grey'])
    expect(applyName(model, 'zone:goal', 'the reward')).toBe(true)
    expect(Object.values(doc.file.worlds).every(w => w.zones!.theReward)).toBe(true)
    expect(applyName(model, 'world:light', 'day')).toBe(true)
    expect([doc.worldId, doc.file.initialWorld]).toEqual(['day', 'day'])
    doc.undo()
    doc.undo()
    expect(doc.file).toEqual(file())
  })
})
