// Changes in words, the contents list and what a place in the file means.
import { describe, expect, it } from 'vitest'
import { formatExperiment, readExperiment } from '../../../../../src/experiment/index.ts'
import type { ExperimentFile } from '../../../../../src/experiment/index.ts'
import { generateExperiment } from '../../../../../src/designer/generators/index.ts'
import { changesBetween, gathered, shortValue } from '../../../../../src/designer/ui/file/changes.ts'
import { addableAt, meaningOf, putValue, referenceAt } from '../../../../../src/designer/ui/file/meaning.ts'
import { entryAt, openEntries, outlineOf } from '../../../../../src/designer/ui/file/outline.ts'
import { filtered, isSure, repairAll } from '../../../../../src/designer/ui/problems/repairs.ts'

const file = generateExperiment('tMaze')
const changed = (change: (file: ExperimentFile) => void): ExperimentFile => {
  const next = structuredClone(file)
  change(next)
  return next
}
const wall = (f: ExperimentFile) => (f.worlds.maze!.objects[1] as { children: Array<{ id: string, height: number, to: number[] }> }).children[0]!
const words = (next: ExperimentFile) => changesBetween(file, next).map(({ kind, name, what, from, to }) => [kind, name, what, from, to].filter(Boolean).join(' '))

describe('changes', () => {
  it('name the thing, the value and both states', () => {
    expect(words(changed((f) => { wall(f).height = 12 }))).toEqual(['changed stemLeft height 10 12'])
    expect(words(changed((f) => { wall(f).to = [-5.5, -90] }))).toEqual(['changed stemLeft to z 6 \u221290'])
    expect(words(changed((f) => { f.units.length = 'mm' }))).toEqual(['changed unit of length  cm mm'.replace('  ', ' ')])
  })

  it('do not count what only stands elsewhere in the list', () => {
    expect(words(changed((f) => { f.worlds.maze!.objects.reverse() }))).toEqual([])
  })

  it('say a group or a world came or went as one thing', () => {
    expect(words(changed((f) => { f.worlds.maze!.objects.splice(1, 1) }))).toEqual(['removed stem with 3 objects'])
    expect(words(changed((f) => { f.worlds.second = structuredClone(f.worlds.maze!) }))).toEqual(['added world second'])
  })

  it('find changes of the task', () => {
    expect(words(changed((f) => { f.task!.stateMachine.states.judge!.always![0]!.goto = 'choose' })).join()).toMatch(/state judge always/)
    expect(words(changed((f) => { f.task!.trials!.blocks![0]!.trials = 20 }))).toEqual(['changed block shaping trials 10 20'])
    expect(words(changed((f) => { f.task!.trials!.seedPerSession = true }))).toEqual(['changed task seedPerSession \u2013 true'])
  })

  it('know where they are in the text', () => {
    const [first] = changesBetween(file, changed((f) => { wall(f).height = 12 }))
    expect(first).toMatchObject({ world: 'maze', sort: 'object', pointer: '/worlds/maze/objects/1/children/0/height' })
    expect(changesBetween(file, changed((f) => { delete f.worlds.maze!.zones!.goalLeft }))[0]).toMatchObject({ kind: 'removed', pointer: null })
  })

  it('gather many of one kind into one line', () => {
    const list = changesBetween(file, changed((f) => { for (let i = 0; i < 80; i++) f.worlds.maze!.objects.push({ type: 'sphere', id: `ball${i}`, radius: 1 }) }))
    expect(list).toHaveLength(80)
    expect(gathered(list)).toMatchObject([{ kind: 'added', count: 80 }])
    expect(gathered(list.slice(0, 3))).toHaveLength(3)
    // What is said of the first, how many are in the group, is not said of all of them
    const [group] = changesBetween(file, changed((f) => { f.worlds.maze!.objects.unshift({ type: 'group', id: 'some', children: [] }) }))
    expect([group!.to, gathered([group!, ...list])]).toMatchObject(['with 0 objects', [{ count: 81, to: '' }]])
  })

  it('write values short', () => {
    expect([-5, 'a'.repeat(40), [1, 2], [{ a: 1 }], { var: 'x' }, undefined, true].map(shortValue)).toEqual(
      ['\u22125', `${'a'.repeat(27)}\u2026`, '1, 2', '1 entry', 'var x', '\u2013', 'true'])
  })
})

describe('outline', () => {
  const list = outlineOf(file), { positions } = readExperiment(formatExperiment(file))

  it('lists every thing with the line it begins in', () => {
    const entry = list.find(e => e.name === 'stemLeft')!
    expect(entry).toMatchObject({ kind: 'item', pointer: '/worlds/maze/objects/1/children/0', depth: 3 })
    expect(formatExperiment(file).split('\n')[positions.rangeOf(entry.pointer)!.line]).toContain('"stemLeft"')
    expect(list.filter(e => e.kind === 'world').map(e => e.name)).toEqual(['Experiment', 'maze', 'Task'])
  })

  it('stays quick in a world of thousands of objects', () => {
    const large = changed((f) => { for (let i = 0; i < 6000; i++) f.worlds.maze!.objects.push({ type: 'sphere', id: `ball${i}`, radius: 1 }) })
    const began = performance.now()
    expect(outlineOf(large).at(-1)!.name).toBe('record')
    expect(performance.now() - began).toBeLessThan(300) // about 5 ms on the development PC
  })

  it('finds the entry a place belongs to, also when its group is closed', () => {
    const place = '/worlds/maze/objects/1/children/0/height'
    expect(list[entryAt(list, place)]!.name).toBe('stemLeft')
    const closed = openEntries(list, new Set(['/worlds/maze/objects/1']))
    expect(closed.some(e => e.name === 'stemLeft')).toBe(false)
    expect(closed.some(e => e.name === 'leftArmNear')).toBe(true)
    expect(closed[entryAt(closed, place)]!.name).toBe('stem')
  })
})

describe('meaning', () => {
  it('takes the words of the schema', () => {
    expect(meaningOf(file, '/worlds/maze/objects/1/children/0/height')).toMatchObject({ title: 'height', description: 'From its lower to its upper edge.', required: true, usual: '' })
    expect(meaningOf(file, '/worlds/maze/fall')).toMatchObject({ choices: ['gravity', 'none'], required: true })
    expect(meaningOf(file, '/worlds/maze/zones/goalLeft')!.description).toMatch(/^A box the task reacts to/)
    expect(meaningOf(file, '/nothing')).toBeNull()
    // For people: the schema names its keys and speaks of right-handed axes
    expect(meaningOf(file, '')!.description).toMatch(/ that runs in them\. Lengths are in cm, .* x runs to the right/)
  })

  it('tells a variable that counts over the last trials from one that keeps a value', () => {
    const at = '/task/variables/lately', counting = changed((f) => { f.task!.variables!.lately = { countOf: 'correct', inLast: 10 } })
    expect(meaningOf(counting, at)!.description).toMatch(/^A number that goes by itself: how many of the last trials/)
    expect(meaningOf(counting, `${at}/inLast`)).toMatchObject({ allowed: 'A whole number from 1 to 1000', required: true })
    expect(meaningOf(counting, '/task/variables/lastChoice')!.description).toMatch(/^Something the task remembers/)
    expect(meaningOf(counting, '/task/variables/lastChoice/initial')).toMatchObject({ required: true })
    // What the one can have is not offered for the other
    const offered = (id: string) => addableAt(counting, `/task/variables/${id}`).keys.map(k => k.key)
    expect([offered('lately'), offered('lastChoice')]).toEqual([[], ['resetEachTrial']])
  })

  it('offers the keys that are not there, with a first value', () => {
    const { owner, keys } = addableAt(file, '/worlds/maze/objects/1/children/0/height')
    expect(owner).toBe('/worlds/maze/objects/1/children/0')
    expect(keys.map(k => k.key)).toEqual(['label', 'thickness', 'base', 'collider'])
    expect(keys.find(k => k.key === 'thickness')!.value).toBe(1)
  })

  it('does not offer what excludes a key that is there', () => {
    const turned = changed((f) => { (f.worlds.maze!.objects[0] as { yaw?: number }).yaw = 90 })
    expect(addableAt(turned, '/worlds/maze/objects/0').keys.map(k => k.key)).not.toContain('rotation')
    expect(addableAt(file, '/worlds/maze/objects/0').keys.map(k => k.key)).toEqual(expect.arrayContaining(['yaw', 'rotation']))
  })

  it('offers what goes with another key where that is', () => {
    const drawn = changed((f) => { f.task!.trials!.factors = { side: { balancedShuffle: ['left', 'right'] }, wait: { uniform: [1, 2] } } })
    expect(addableAt(drawn, '/task/trials/factors/wait').keys).toEqual([])
    expect(addableAt(drawn, '/task/trials/factors/side').keys).toEqual([expect.objectContaining({ key: 'maxRun', value: 3, usual: '' })])
  })
})

describe('putting a value', () => {
  it('keeps the version of the format right', () => {
    const next = changed((f) => { putValue(f, '/worlds/maze/fall', 'gravity') })
    expect([next.worlds.maze!.fall, next.version]).toEqual(['gravity', '1.0'])
    expect(changed((f) => { putValue(f, '/worlds/maze/taskParams', { sound: 1 }) }).version).toBe('1.1')
  })
})

describe('references', () => {
  const to = (at: string) => referenceAt(file, at, 'maze')?.pointer ?? null

  it('lead from a name to what it names', () => {
    expect(to('/worlds/maze/objects/1/children/0/material')).toBe('/worlds/maze/materials/stemWalls')
    expect(to('/worlds/maze/materials/stemWalls/texture')).toBe('/worlds/maze/textures/verticalGrating4cm')
    expect(to('/initialWorld')).toBe('/worlds/maze')
    expect(to('/task/stateMachine/states/judge/always/0/goto')).toBe('/task/stateMachine/states/betweenTrials')
    expect(to('/task/stateMachine/states/judge/always/0/if')).toBe('/task/guards/correct')
    expect(to('/task/stateMachine/states/choose/on/enter:goalLeft')).toBe('/worlds/maze/zones/goalLeft')
    expect(to('/task/stateMachine/states/betweenTrials/entry/3/teleport')).toBe('/worlds/maze/spawns/start')
    expect(to('/task/guards/correct/any/1/var')).toBe('/task/variables/lastChoice')
  })

  it('find variables, factors and parameters, and the spawn of the world an action goes to', () => {
    const at = '/task/stateMachine/states/x/entry/0'
    const later = changed((f) => {
      f.worlds.other = { ...structuredClone(f.worlds.maze!), taskParams: { sound: 1, next: 'maze' } }
      f.worlds.other.spawns.door = { position: [0, 0, 0] }
      const { stateMachine, record } = f.task!
      stateMachine.states.x = { entry: [{ set: { choice: { param: 'sound' } }, switchWorld: { world: 'other', spawn: 'door' } } as never] }
      record!.perTrial = ['choice', 'rule']
    })
    const from = (place: string) => referenceAt(later, place, 'maze')?.pointer ?? null
    expect(from(`${at}/set/choice`)).toBe('/task/variables/choice')
    expect(from(`${at}/set/choice/param`)).toBe('/worlds/other/taskParams/sound')
    expect(from(`${at}/switchWorld/spawn`)).toBe('/worlds/other/spawns/door')
    expect(from('/worlds/other/taskParams/next')).toBe('/worlds/maze')
    expect(from('/worlds/other/taskParams/sound')).toBeNull()
    expect(from('/task/record/perTrial/0')).toBe('/task/variables/choice')
    expect(from('/task/record/perTrial/1')).toBe('/task/trials/blocks/0/params/rule')
    expect(from('/task/guards/correct/any/0/param')).toBe('/task/trials/blocks/0/params/rule')
  })

  it('lead nowhere where nothing is named, or what is named is not there', () => {
    expect(to('/worlds/maze/fall')).toBeNull()
    expect(referenceAt(changed((f) => { delete f.worlds.maze!.zones!.goalLeft }), '/task/stateMachine/states/choose/on/enter:goalLeft', 'maze')).toBeNull()
  })

  it('prefer the world being edited', () => {
    const two = changed((f) => { f.worlds.other = structuredClone(f.worlds.maze!) })
    expect(referenceAt(two, '/task/stateMachine/states/choose/on/enter:goalLeft', 'other')!.pointer).toBe('/worlds/other/zones/goalLeft')
  })
})

describe('repairs', () => {
  const problem = (code: string, path: string, op: 'remove' | 'replace' = 'remove') => ({
    severity: 'warning' as const, code, pointer: path, message: '', fix: { label: '', patch: [op === 'remove' ? { op, path } : { op, path, value: 1 }] },
  })

  it('takes entries out of a list from the back, so that none is missed', () => {
    const list = changed((f) => { for (const id of ['a', 'b', 'c', 'd']) f.worlds.maze!.objects.push({ type: 'sphere', id, radius: 1 }) })
    const at = list.worlds.maze!.objects.length - 4, place = (i: number) => `/worlds/maze/objects/${at + i}`
    const { file: next, done } = repairAll(list, [problem('TM419', place(0)), problem('TM419', place(2)), problem('TM419', place(1))])
    expect(done).toHaveLength(3)
    expect(next.worlds.maze!.objects.at(-1)!.id).toBe('d')
    expect(next.worlds.maze!.objects).toHaveLength(at + 1)
  })

  it('leaves decisions to a person and skips what no longer fits', () => {
    // A spawn point, a material, a cylinder that the author has just made are not taken away in passing
    for (const code of ['TM402', 'TM404', 'TM503', 'TM504']) expect(isSure(problem(code, '/x')), code).toBe(false)
    expect(isSure(problem('TM418', '/x'))).toBe(true)
    expect(isSure({ code: 'TM418' })).toBe(false)
    const { done } = repairAll(file, [problem('TM418', '/worlds/maze/none', 'replace'), problem('TM701', '/units/length', 'replace')])
    expect(done).toEqual([])
  })

  it('keeps the numbers of the whole list when it is filtered', () => {
    const problems = [{ severity: 'error' }, { severity: 'warning' }, { severity: 'info' }, { severity: 'warning' }] as const
    expect(filtered(problems, 'warning').map(p => p.number)).toEqual([2, 4])
  })
})
