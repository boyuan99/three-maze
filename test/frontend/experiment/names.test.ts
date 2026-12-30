// The names in an experiment file (src/experiment/names.ts; ADR-0005 F4): their form, that no two of a
// kind are the same or nearly so, and that what they refer to exists.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LONGEST_NAME, readExperiment, validateExperiment } from '../../../src/experiment/index.ts'
import type { Diagnostic } from '../../../src/experiment/index.ts'
import { checkRenderStateChange } from '../../../src/render/presentation.ts'
import { changedTmaze, check, fixed, hallway, placeIn, places, renameKey, tmaze } from './helpers.ts'
import type { Case, Change, Json } from './helpers.ts'

const onTmaze = (cases: readonly Case[]) =>
  it.each(cases)('%s', (_, change, at, expected) => { check(changedTmaze(change), at, expected) })
/** The file after every fix, each applied to what the ones before have left. */
const allFixed = (file: Json, list: readonly Diagnostic[]): Json => list.reduce(fixed, file)

describe('the form of a name', () => {
  it('is that of an id; the fix renames everything that uses it', () => {
    const file = hallway(({ world, states }) => {
      renameKey(world, '/materials/track', 'my track')
      for (const object of world.objects) if (object.material === 'track') object.material = 'my track'
      renameKey(world, '/zones/endNorth', 'end-north')
      renameKey(states, '/run/on/enter:endNorth', 'enter:end-north')
      states.interTrial.entry[3].timer.start = '2iti'
      renameKey(states, '/interTrial/on/timer:iti', 'timer:2iti')
    })
    const list = validateExperiment(file)
    expect(places(list)).toEqual([
      'TM105 W/materials/my track', 'TM105 W/zones/end-north', 'TM105 S/interTrial/entry/3/timer/start',
    ].map(at => placeIn(file, at)))
    expect(list[0]!.related).toEqual([0, 1, 2].map(i => `/worlds/hallway/objects/${i}/material`))
    const repaired = allFixed(file, list)
    expect(validateExperiment(repaired)).toEqual([])
    expect(Object.keys(repaired.worlds.hallway.materials)).toEqual(['my_track', 'ends'])
    expect(Object.keys(repaired.worlds.hallway.zones)).toEqual(['end_north', 'endSouth'])
    expect(repaired.task.stateMachine.states.interTrial.on).toHaveProperty('timer:iti2')
  })

  it('in another script becomes a plain id, and an object keeps the name as its label', () => {
    const file = hallway(({ world }) => {
      world.objects[1].id = '左墙'
      world.objects[2] = { ...world.objects[2], id: '右墙', label: 'to the right' }
      renameKey(world, '/zones/endSouth', '终点')
      // Accents fall away, and spaces become _
      renameKey(world, '/materials/ends', 'Höhle 2')
      for (const object of world.objects) if (object.material === 'ends') object.material = 'Höhle 2'
    })
    renameKey(file, '/task/stateMachine/states/run/on/enter:endSouth', 'enter:终点')
    const list = validateExperiment(file)
    const label = (id: string) => list.find(d => d.message.includes(`"${id}"`))!.fix!.label
    expect(label('左墙')).toBe('Rename it to "object1", and keep the name as its label')
    expect(label('右墙')).toBe('Rename it to "object2"')
    expect(label('终点')).toBe('Rename it to "zone1" everywhere')
    const { objects, zones, materials } = allFixed(file, list).worlds.hallway
    expect(objects[1]).toMatchObject({ id: 'object1', label: '左墙' })
    expect(objects[2]).toMatchObject({ id: 'object2', label: 'to the right' })
    expect(Object.keys(zones)).toEqual(['endNorth', 'zone1'])
    expect(Object.keys(materials)).toEqual(['track', 'Hohle_2'])
    expect(validateExperiment(allFixed(file, validateExperiment(file)))).toEqual([])
  })

  it('counts for a timer that nothing starts, too, before anyone asks who starts it', () => {
    const file = hallway(({ states }) => { states.run.on['timer:too late'] = [{ goto: 'interTrial' }] })
    const renamed = fixed(file, check(file, 'TM105 S/run/on/timer:too late'))
    check(renamed, 'TM303 S/run/on/timer:too_late')
  })

  it('is changed in "perTrial" as well, where the name is recorded', () => {
    const file = changedTmaze(({ task, states }) => {
      const { record: { perTrial }, trials: { factors }, guards } = task
      renameKey(factors, '/itiDuration', 'ITI duration')
      perTrial[perTrial.indexOf('itiDuration')] = 'ITI duration'
      states.iti.entry.find((action: Json) => action.timer).timer.duration.factor = 'ITI duration'
      guards.isLong.factor = 'ITI duration'
    })
    const found = check(file, 'TM105 /task/trials/factors/ITI duration', { fix: 'repairs' })
    expect(found.fix!.label).toBe('Rename it to "ITI_duration" everywhere')
    expect(fixed(file, found).task.record.perTrial).toContain('ITI_duration')
  })
})

describe('a name that is too long', () => {
  const long = (letter: string, length = LONGEST_NAME + 1) => letter.repeat(length)

  it('is one that the link between the programs refuses, and the render host', () => {
    const { $defs } = JSON.parse(readFileSync(
      new URL('../../../protocol/v1/common.schema.json', import.meta.url), 'utf8')) as Json
    const id = new RegExp($defs.id.pattern)
    expect([long('z', LONGEST_NAME), long('z')].map(name => id.test(name))).toEqual([true, false])
    const show = (world: string) => () => checkRenderStateChange({ world, epoch: 1, transition: null })
    expect(show(long('w', LONGEST_NAME))).not.toThrow()
    expect(show(long('w'))).toThrow(/is not an id/)
  })

  it('is an error, with a fix that shortens it wherever it is used, and the file can be opened', () => {
    const file = changedTmaze(({ file, world, states }) => {
      renameKey(file, '/worlds/tMaze', long('w'))
      file.initialWorld = long('w')
      renameKey(world, '/zones/pit', long('z'))
      for (const edge of ['enter', 'exit']) renameKey(states, `/run/on/${edge}:pit`, `${edge}:${long('z')}`)
      states.evaluate.always[0].do.find((action: Json) => action.trial).trial.end = long('o', 100)
      world.objects[0].id = long('o', LONGEST_NAME)
    })
    const list = validateExperiment(file)
    expect(places(list)).toEqual([`/worlds/${long('w')}`, `/worlds/${long('w')}/zones/${long('z')}`,
      '/task/stateMachine/states/evaluate/always/0/do/1/trial/end'].map(at => `TM204 ${at}`))
    expect(list[1]!.message).toBe(
      `"${long('z')}" is too long for the name of a zone: it has 65 characters, and a session can take at most 64.`)
    expect(readExperiment(JSON.stringify(file)).file).toEqual(file)
    const repaired = allFixed(file, [...list].reverse())
    expect(validateExperiment(repaired)).toEqual([])
    expect(repaired.initialWorld).toBe(long('w', LONGEST_NAME - 4))
    expect(repaired.task.stateMachine.states.run.on).toHaveProperty(`enter:${long('z', LONGEST_NAME - 4)}`)
  })

  it('stays unlike the others when it is shortened, and no number behind it makes it longer', () => {
    const wall = (id: string) => ({ type: 'box', id, size: [1, 1, 1], position: [0, 50, 0] })
    const idsAfter = (...ids: string[]) => {
      const file = hallway(({ world }) => { world.objects = ids.map(wall) })
      const repaired = allFixed(file, validateExperiment(file).filter(({ severity }) => severity === 'error'))
      return repaired.worlds.hallway.objects.map(({ id }: Json) => id)
    }
    const same = long('a', LONGEST_NAME)
    expect(idsAfter(`${same}Left`, `${same}Right`)).toEqual([long('a', 60), `${long('a', 60)}2`])
    expect(idsAfter(same, same)).toEqual([same, `${long('a', 60)}2`])
    expect(idsAfter('cage1234567890123456789012', 'cage1234567890123456789012'))
      .toEqual(['cage1234567890123456789012', 'cage1234567890123456789013'])
  })
})

describe('two names', () => {
  it('of objects are never the same in one world, groups and their children included', () => {
    const file = tmaze()
    const [pillar, , posters] = file.worlds.tMaze.objects[10].children
    posters.children[0].id = 'stemLeft'
    pillar.id = 'posters'
    const list = validateExperiment(file)
    const group = '/worlds/tMaze/objects/10/children'
    expect(places(list)).toEqual([`TM202 ${group}/2/id`, `TM202 ${group}/2/children/0/id`])
    expect(list.map(d => d.related)).toEqual([[`${group}/0/id`], ['/worlds/tMaze/objects/2/id']])
    expect(validateExperiment(allFixed(file, list))).toEqual([])
  })

  it('get the next free number when one is changed', () => {
    const file = hallway(({ world }) => {
      const ids = ['wall1', 'wall1', 'wall1', 'WALL2', 'cue10']
      world.objects = [...ids, 'cue10'].map(id => ({ ...world.objects[0], id }))
    })
    const ids = allFixed(file, validateExperiment(file)).worlds.hallway.objects.map((o: Json) => o.id)
    expect(ids).toEqual(['wall1', 'wall3', 'wall4', 'WALL2', 'cue10', 'cue11'])
  })

  describe('do not differ only in letter case:', () => {
    const cases: Array<[name: string, change: Change, at: string]> = [
      ['materials', ({ world }) => { world.materials.Floor = {} }, 'W/materials/Floor'],
      ['textures', ({ world }) => { world.textures.DOTS = { image: 'a.png' } }, 'W/textures/DOTS'],
      ['spawns', ({ world }) => { world.spawns.Start = { position: [0, 0, 0] } }, 'W/spawns/Start'],
      ['zones', ({ world }) => { world.zones.PIT = world.zones.pit }, 'W/zones/PIT'],
      ['variables', ({ task }) => { task.variables.Choice = { initial: 1 } }, '/task/variables/Choice'],
      ['guards', ({ task }) => { task.guards.islong = { not: 'isLong' } }, '/task/guards/islong'],
      ['factors', ({ task }) => { task.trials.factors.rewardms = { uniform: [1, 2] } },
        '/task/trials/factors/rewardms'],
      ['blocks', ({ task }) => { task.trials.blocks[1].id = 'Shaping' }, '/task/trials/blocks/1/id'],
      ['outcomes', ({ states }) => { states.evaluate.always[1].do[0].trial.end = 'Correct' },
        'S/evaluate/always/1/do/0/trial/end'],
      ['states', ({ states }) => {
        states.Run = { entry: [{ endSession: {} }] }
        states.evaluate.always[2].goto = 'Run'
      }, 'S/Run'],
      ['timers', ({ states }) => {
        states.consume.entry[1].timer.start = 'ITI'
        renameKey(states, '/consume/on/timer:consume', 'timer:ITI')
      }, 'S/consume/entry/1/timer/start'],
    ]
    it.each(cases)('%s', (_, change, at) => {
      check(changedTmaze(change), `TM202 ${at}`, { fix: 'none', says: /letter case/ })
    })
  })
})

describe('a name refers to something that exists:', () => {
  onTmaze([
    ['a texture', ({ world }) => { world.materials.stem.texture = 'gratings' },
      'TM201 W/materials/stem/texture', { meant: 'grating', fix: 'repairs' }],
    ['a spawn', ({ states }) => { states.iti.entry[3].teleport = 'junctoin' },
      'TM201 S/iti/entry/3/teleport', { meant: 'junction', fix: 'repairs' }],
    ['a zone', ({ states }) => { renameKey(states, '/run/on/enter:goalLeft', 'enter:goalLfet') },
      'TM201 S/run/on/enter:goalLfet',
      { meant: 'goalLeft', fix: 'repairs', says: /^State "run" refers to the zone/ }],
    ['a state', ({ states }) => { states.evaluate.always[1].goto = 'consumme' },
      'TM201 S/evaluate/always/1/goto', { meant: 'consume', fix: 'repairs' }],
    ['the initial state', ({ task }) => { task.stateMachine.initial = 'ITI' },
      'TM201 /task/stateMachine/initial', { meant: 'iti', fix: 'repairs' }],
    ['a guard', ({ states }) => { states.evaluate.always[0].if = 'isRewared' },
      'TM201 S/evaluate/always/0/if', { meant: 'isRewarded', fix: 'repairs' }],
    ['a guard in a guard', ({ task }) => { task.guards.isRewarded.all[0] = 'wasRight' },
      'TM201 /task/guards/isRewarded/all/0',
      { fix: 'none', says: /there are "isCorrect", "isRewarded" and "isLong"/ }],
    ['a variable', ({ task }) => { task.guards.isCorrect.any[2].ne.var = 'choise' },
      'TM201 /task/guards/isCorrect/any/2/ne/var', { meant: 'choice', fix: 'repairs' }],
    ['a variable that is set',
      ({ states }) => { states.run.on['enter:goalLeft'][0].do[0].set = { chioce: 'left' } },
      'TM201 S/run/on/enter:goalLeft/0/do/0/set/chioce', { meant: 'choice', fix: 'repairs' }],
    ['a parameter', ({ task }) => { task.guards.isCorrect.any[0].param = 'rewardrule' },
      'TM201 /task/guards/isCorrect/any/0/param', { meant: 'rewardRule', fix: 'repairs' }],
    ['a factor', ({ states }) => { states.iti.entry[5].timer.duration.factor = 'itiDuraton' },
      'TM201 S/iti/entry/5/timer/duration/factor', { meant: 'itiDuration', fix: 'repairs' }],
    // Every trial has an outcome, whether it is listed or not
    ['a value to record',
      ({ task }) => { task.record.perTrial = ['choice', 'outcome', 'rewardMs', 'lastchoise'] },
      'TM201 /task/record/perTrial/3', { meant: 'lastChoice', fix: 'repairs' }],
    ['a factor, not a variable of that name',
      ({ task }) => { task.guards.isCorrect.any[1] = { factor: 'lastChoice', eq: 'none' } },
      'TM201 /task/guards/isCorrect/any/1/factor', { fix: 'repairs', says: /"lastChoice" is a variable/ }],
  ])

  it('and to record is one of its own, or the table cannot tell which of two it means', () => {
    const both = changedTmaze(({ task }) => {
      task.trials.factors.choice = { uniform: [0, 1] }
      task.guards.isLong = { factor: 'choice', gt: 0.5 }
    })
    const { severity } = check(both, 'TM202 /task/record/perTrial/0', {
      says: /^"perTrial" lists "choice", which is the name of a variable and also of a factor: only the variable is/,
    })
    expect(severity).toBe('warning')
    const column = changedTmaze(({ task }) => {
      for (const block of task.trials.blocks) block.params.world = 'tMaze'
      task.guards.isLong = { param: 'world', eq: 'tMaze' }
      task.record.perTrial.push('world')
    })
    check(column, 'TM202 /task/record/perTrial/5',
      { says: /a column that every trial has anyway, and also the name of a parameter/ })
  })

  it('and is one diagnostic if it does not, wherever it is used', () => {
    const file = hallway(({ world }) => { for (const i of [0, 1, 4]) world.objects[i].material = 'trak' })
    const { related, message } = check(file, 'TM201 W/objects/0/material', { meant: 'track', fix: 'repairs' })
    expect(related).toEqual([1, 4].map(i => `/worlds/hallway/objects/${i}/material`))
    expect(message).toMatch(/^Box "floor" and 2 other places refer to the material "trak"/)
    // A variable that is gone is missing in a guard, in an action and in the record alike
    const without = changedTmaze(({ task }) => { delete task.variables.choice })
    expect(check(without, 'TM201 /task/guards/isCorrect/any/2/ne/var').related).toHaveLength(4)
  })

  it('and is found in the world there is, even if "initialWorld" names another', () => {
    const file = changedTmaze(({ file, states }) => {
      file.initialWorld = 'maze'
      states.iti.entry[3].teleport = 'strat'
      states.evaluate.always[0].goto = 'consumme'
    })
    expect(places(validateExperiment(file))).toEqual([
      'TM203 /initialWorld', 'TM201 S/iti/entry/3/teleport', 'TM201 S/evaluate/always/0/goto',
    ].map(at => placeIn(file, at)))
  })

  it('and is not missed where the file does not say which there are', () => {
    // No world, so no zones and spawns; no list of blocks, so no parameters
    check(hallway(({ file }) => { file.worlds = {} }), 'TM105 /worlds', { fix: 'none' })
    const file = changedTmaze(({ task }) => {
      task.guards.isCorrect.any.shift()
      task.trials.blocks[0].params = 5
    })
    check(file, 'TM105 /task/trials/blocks/0/params', { fix: 'none' })
  })

  it('and is missing even if the file has nothing of its kind', () => {
    check(hallway(({ world }) => { world.materials.track.texture = 'dots' }),
      'TM201 W/materials/track/texture', { fix: 'none', says: /there are no textures/ })
    check(hallway(({ states }) => { states.interTrial.entry[3].timer.duration = { param: 'iti' } }),
      'TM201 S/interTrial/entry/3/timer/duration/param', { says: /there are no parameters/ })
  })

  it('and one of a template, which comes later, does not hide the others', () => {
    const file = hallway(({ states }) => {
      states.run.entry.push({ teleport: 'maze.start' }, { teleport: 'strat' })
    })
    expect(places(validateExperiment(file)))
      .toEqual(['TM106 S/run/entry/1/teleport', 'TM201 S/run/entry/2/teleport'].map(at => placeIn(file, at)))
  })

  it('and is no guess where it could be two, or where it only has another number', () => {
    const near = hallway(({ states }) => { renameKey(states, '/run/on/enter:endNorth', 'enter:end') })
    check(near, 'TM201 S/run/on/enter:end', { fix: 'none', says: /there are "endNorth" and "endSouth"/ })
    const numbered = hallway(({ world }) => {
      world.materials.wall1 = {}
      world.objects[0].material = 'wall2'
    })
    check(numbered, 'TM201 W/objects/0/material', { fix: 'none' })
  })

  it('and if there is nothing of its kind at all, that is what is missing', () => {
    const file = hallway(({ world }) => { delete world.materials })
    const { message, related } = check(file, 'TM201 W/objects/0/material', { fix: 'none' })
    expect(message).toBe('There are no materials, but box "floor" and others refer to "track" and "ends".')
    expect(related).toHaveLength(4)
    // but a name that belongs to another kind is a mistake of its own
    const mixed = changedTmaze(({ task, states }) => {
      delete task.trials.factors
      delete states.iti.entry[4].set.probe
      states.iti.entry[4].set.lastChoice = 'none'
      task.guards.isLong = { factor: 'choice', eq: 'none' }
      delete task.record
    })
    expect(places(validateExperiment(mixed))).toEqual([
      'TM201 /task/guards/isLong/factor', placeIn(mixed, 'TM201 S/iti/entry/5/timer/duration/factor'),
    ])
  })
})

describe('the start of a session', () => {
  const onHallway = (cases: readonly Case[]) =>
    it.each(cases)('%s', (_, change, at, expected) => { check(hallway(change), at, expected) })
  onHallway([
    ['no spawn "start"', ({ world }) => { world.spawns = {} }, 'TM203 W/spawns', { fix: 'repairs' }],
    ['another spawn only', ({ world, states }) => {
      world.spawns = { center: { position: [0, 0, 3] } }
      states.run.entry.push({ teleport: 'center' })
    }, 'TM203 W/spawns', { fix: 'repairs' }],
    ['a misspelt one', ({ world }) => { renameKey(world, '/spawns/start', 'Start') },
      'TM203 W/spawns/Start', { meant: 'start', fix: 'repairs' }],
    ['no spawns at all', ({ world }) => { delete world.spawns }, 'TM104 /worlds/hallway', { fix: 'repairs' }],
    ['another initialWorld', ({ file }) => { file.initialWorld = 'arena' },
      'TM203 /initialWorld', { meant: 'hallway', fix: 'repairs' }],
    ['no initialWorld', ({ file }) => { delete file.initialWorld }, 'TM104 ', { fix: 'repairs' }],
  ])

  it('is put at the origin by the fix', () => {
    const file = hallway(({ world }) => { world.spawns = {} })
    const { spawns } = fixed(file, check(file, 'TM203 W/spawns')).worlds.hallway
    expect(spawns).toEqual({ start: { position: [0, 0, 0] } })
  })
})
