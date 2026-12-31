// The checks of an experiment file (src/experiment/validate.ts): one diagnostic per mistake, at the
// right place, with the name that was meant and a fix that repairs the file. Here are the mistakes of
// ADR-0005 Validation 2 and those people and language models make; names.test.ts and task.test.ts have
// what the schema cannot see, everyPlace.test.ts what nobody thought of.
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import {
  applyPatch, formatExperiment, parseExperimentText, readExperiment, validateExperiment,
} from '../../../src/experiment/index.ts'
import { RESERVED_ACTIONS, RESERVED_EVENT_CATEGORIES } from '../../../src/experiment/vocabulary.generated.ts'
import {
  adrExample, adrRecord, adrText, changedContexts, changedTmaze, check, contexts, contextsText, fixed,
  hallway, placeIn, places, renameKey, tmaze, tmazeText,
} from './helpers.ts'
import type { Case, Change, Json } from './helpers.ts'

const each = (cases: readonly Case[]) =>
  it.each(cases)('%s', (_, change, at, expected) => { check(hallway(change), at, expected) })

describe('a file without a mistake', () => {
  it('has no diagnostic: the example of ADR-0005, and two that use every key of 1.0 and of 1.1', () => {
    expect(validateExperiment(adrExample())).toEqual([])
    expect(validateExperiment(tmaze())).toEqual([])
    expect(validateExperiment(contexts())).toEqual([])
    expect(readExperiment(adrText)).toMatchObject({ file: adrExample(), diagnostics: [] })
    expect(readExperiment(contextsText)).toMatchObject({ file: contexts(), diagnostics: [] })
  })

  it('keeps every value as it is: "#000000", opacity 0 and roughness 0 are values, not gaps', () => {
    const { file, diagnostics } = readExperiment(tmazeText)
    expect(diagnostics).toEqual([])
    expect(file!.worlds.tMaze!.materials!.pillar).toEqual({
      shading: 'standard', color: '#000000', opacity: 0, emissive: '#101010', roughness: 0, metalness: 0,
    })
    expect(file!.worlds.tMaze!.lights![2]).toMatchObject({ intensity: 0, distance: 0 })
  })

  it('and one with mistakes are never changed: the scene designer draws what it has checked', () => {
    const freeze = (value: Json): Json => {
      if (typeof value === 'object' && value !== null) Object.values(value).forEach(freeze)
      return Object.freeze(value)
    }
    const file = hallway(({ world, states }) => {
      renameKey(world, '/objects/0/size', 'sise')
      renameKey(world, '/materials', 'meterials')
      states.run.entry = { startTrial: {} }
    })
    const before = structuredClone(file)
    expect(validateExperiment(freeze(file))).toHaveLength(4)
    expect(file).toEqual(before)
  })
})

describe('ADR-0005 Validation 2: one diagnostic each, with its pointer', () => {
  // The list was written for format 1.0. In a file that says 1.0, a second world and `switchWorld` still
  // give one diagnostic each, now about the version; the version that is too new is the one after 1.1
  it('is the list below', () => {
    expect(adrRecord).toContain('a `rig` key, an `agent` or `eyeHeight` key, a second world, `switchWorld`, '
      + '`setCue`, an `enter:@tag` event, an id outside F4\'s pattern, two ids differing only in case, '
      + 'a duplicate key, a missing `units.length`')
  })

  const later = { fix: 'none', says: /later version/ } as const
  const rig = { fix: 'repairs', says: /rig file/ } as const
  each([
    ['a rig key', ({ file }) => { file.rig = 'rigs/a.json' }, 'TM103 /rig', rig],
    ['an agent key', ({ file }) => { file.agent = { radius: 0.5 } }, 'TM103 /agent', rig],
    ['an eyeHeight key', ({ world }) => { world.eyeHeight = 3.7 }, 'TM103 W/eyeHeight', rig],
    ['a second world', ({ file, world, states }) => {
      file.worlds.other = structuredClone(world)
      states.run.entry.push({ switchWorld: 'other' })
    }, 'TM107 /version', { fix: 'repairs', says: /several worlds and the action "switchWorld".*1\.1/ }],
    ['switchWorld', ({ states }) => { states.run.entry.push({ switchWorld: 'hallway' }) },
      'TM107 /version', { fix: 'repairs', says: /the action "switchWorld", which came with format 1\.1/ }],
    ['setCue', ({ states }) => { states.run.entry.push({ setCue: { cue: 'light', state: 'on' } }) },
      'TM106 S/run/entry/1/setCue', later],
    ['an enter:@tag event', ({ states }) => { states.run.on['enter:@reward'] = [{ goto: 'interTrial' }] },
      'TM106 S/run/on/enter:@reward', later],
    ['an id outside the pattern', ({ world }) => { world.objects[1].id = 'left wall' },
      'TM105 W/objects/1/id', { fix: 'repairs' }],
    ['two ids differing only in case', ({ world }) => { world.objects[2].id = 'LeftWall' },
      'TM202 W/objects/2/id', { fix: 'none' }],
    ['a missing units.length', ({ file }) => { file.units = {} },
      'TM104 /units', { fix: 'none', says: /"cm", "mm" or "m"/ }],
    ['version 1.2', ({ file }) => { file.version = '1.2' }, 'TM107 /version',
      { fix: 'none', says: /format 1\.2, .* reads the formats 1\.0 and 1\.1/ }],
  ])

  it('a duplicate key', () => {
    const text = adrText.replace('"ends": {', '"track": {')
      .replaceAll('"material": "ends"', '"material": "track"')
    const { file, diagnostics, positions } = readExperiment(text)
    expect(places(diagnostics)).toEqual(['TM102 /worlds/hallway/materials/track'])
    expect(positions.rangeOf(diagnostics[0]!.pointer)!.line).toBe(11)
    expect(file).toBeNull()
  })
})

/** The mistakes a person or a language model makes most, each at a place of its own. */
const MISTAKES: Case[] = [
  ['a misspelt key', ({ world }) => { renameKey(world, '/objects/0/position', 'postion') },
    'TM103 W/objects/0/postion', { meant: 'position', fix: 'repairs' }],
  ['a misspelt reference', ({ world }) => { world.objects[1].material = 'trak' },
    'TM201 W/objects/1/material', { meant: 'track', fix: 'repairs' }],
  ['a vector as {x, y, z}', ({ world }) => { world.zones.endNorth.position = { x: 0, y: 5, z: 85 } },
    'TM105 W/zones/endNorth/position', { fix: 'repairs' }],
  ['a colour as an integer', ({ world }) => { world.materials.ends.color = 255 },
    'TM105 W/materials/ends/color', { fix: 'repairs' }],
  ['a turn under "rotate"', ({ world }) => { world.objects[2].rotate = 90 },
    'TM103 W/objects/2/rotate', { meant: 'yaw', fix: 'repairs' }],
  ['no units', ({ file }) => { delete file.units }, 'TM104 ', { fix: 'none', says: /"units"/ }],
  ['a shape "cube"', ({ world }) => { world.objects[3].type = 'cube' },
    'TM105 W/objects/3/type', { meant: 'box', fix: 'repairs' }],
  ['a timer awaited but never started',
    ({ states }) => { states.run.on['timer:late'] = [{ goto: 'interTrial' }] },
    'TM303 S/run/on/timer:late', { fix: 'none' }],
  ['a misspelt value of a fixed set', ({ world }) => { world.materials.track.shading = 'unlite' },
    'TM105 W/materials/track/shading', { meant: 'unlit', fix: 'repairs' }],
  ['an id used twice', ({ world }) => { world.objects[4].id = 'northWall' },
    'TM202 W/objects/4/id', { fix: 'repairs' }],
  ['"water" for "reward"',
    ({ states }) => { renameKey(states.run.on['enter:endNorth'], '/0/do/0/reward', 'water') },
    'TM103 S/run/on/enter:endNorth/0/do/0/water', { meant: 'reward', fix: 'repairs' }],
]

describe('the usual mistakes', () => {
  each(MISTAKES)

  it('all in one file give one diagnostic each, errors first and in the order of the file', () => {
    const file = hallway((parts) => { for (const [, change] of MISTAKES) change(parts) })
    const list = validateExperiment(file)
    const expected = MISTAKES.map(([, , at, { meant } = {}]) => `${placeIn(file, at)} ${meant}`)
    expect(list.map(d => `${d.code} ${d.pointer} ${d.didYouMean}`).sort()).toEqual([...expected].sort())
    // TM303 is a warning; the others follow the text of the file
    expect(list.at(-1)!.code).toBe('TM303')
    const { positions } = parseExperimentText(JSON.stringify(file))
    const starts = list.slice(0, -1).map(d => positions.rangeOf(d.pointer)!.start)
    expect(starts).toEqual([...starts].sort((a, b) => a - b))
    // One fix after the other repairs all but two: the unit and the timer are the author's to say
    let repaired = file
    for (;;) {
      const next = validateExperiment(repaired).find(d => d.fix)
      if (!next) break
      repaired = applyPatch(repaired, next.fix!.patch)
    }
    expect(places(validateExperiment(repaired)))
      .toEqual(['TM104 ', placeIn(file, 'TM303 S/run/on/timer:late')])
  })

  it('inside what was misspelt are found in the same pass, at their places in the text', () => {
    const file = hallway(({ world, states }) => {
      renameKey(world, '/materials', 'meterials')
      world.meterials.track = { colour: 'gray' }
      states.run.on['enter:endNorth'] = { do: { water: { duration: 70 } }, target: 'interTrail' }
    })
    const list = validateExperiment(file)
    expect(list.map(d => `${d.code} ${d.pointer} ${d.didYouMean ?? ''}`)).toEqual([
      'TM103 W/meterials materials',
      'TM103 W/meterials/track/colour color',
      'TM105 S/run/on/enter:endNorth ',
      'TM105 S/run/on/enter:endNorth/do ',
      'TM103 S/run/on/enter:endNorth/do/water reward',
      'TM103 S/run/on/enter:endNorth/do/water/duration durationMs',
      'TM103 S/run/on/enter:endNorth/target goto',
      'TM201 S/run/on/enter:endNorth/target interTrial',
    ].map(at => placeIn(file, at)))
    // Each fix is for the file as it is written, whatever else is wrong with it
    for (const diagnostic of list) {
      const left = validateExperiment(fixed(file, diagnostic)).map(d => d.message)
      expect(left, diagnostic.message).not.toContain(diagnostic.message)
    }
  })
})

describe('mistakes in objects and looks', () => {
  const texture = (image: string): Change => ({ world }) => {
    world.textures = { wall: { image } }
    world.materials.track.texture = 'wall'
  }
  each([
    ['a colour with three digits', ({ world }) => { world.materials.ends.color = '#00f' },
      'TM105 W/materials/ends/color', { fix: 'repairs' }],
    ['a colour by name', ({ world }) => { world.materials.ends.color = 'blue' },
      'TM105 W/materials/ends/color', { fix: 'repairs' }],
    ['a rotation under "rotate"', ({ world }) => { world.objects[0].rotate = [0, 90, 0] },
      'TM103 W/objects/0/rotate', { meant: 'rotation', fix: 'repairs' }],
    ['a rotation by one angle', ({ world }) => { world.objects[0].rotation = 45 },
      'TM105 W/objects/0/rotation', { meant: 'yaw', fix: 'repairs' }],
    ['a required key that is misspelt', ({ world }) => { renameKey(world, '/objects/0/size', 'sise') },
      'TM103 W/objects/0/sise', { meant: 'size', fix: 'repairs', says: /has no "size"/ }],
    ['a collection under a misspelt key', ({ world }) => { renameKey(world, '/materials', 'meterials') },
      'TM103 W/meterials', { meant: 'materials', fix: 'repairs' }],
    ['a size spelled out, as in three.js', ({ world }) => {
      const { size: [width, height, depth], ...rest } = world.objects[0]
      world.objects[0] = { ...rest, width, height, depth }
    }, 'TM103 W/objects/0/width', { meant: 'size', fix: 'repairs' }],
    ['a look on the object', ({ world }) => { world.objects[0].color = '#ff0000' },
      'TM103 W/objects/0/color', { fix: 'repairs', says: /material/ }],
    ['a key twice, once misspelt', ({ world }) => { world.objects[0].sizes = [1, 2, 3] },
      'TM103 W/objects/0/sizes', { meant: 'size', fix: 'repairs', says: /besides "size"/ }],
    ['a wall with a size', ({ world }) => { world.objects[0].type = 'wall' },
      'TM105 W/objects/0/type', { meant: 'box', fix: 'repairs' }],
    ['a wall with a position', ({ world }) => {
      world.objects.push({ type: 'wall', id: 'w', from: [0, 0], to: [5, 0], height: 5, position: [0, 0, 0] })
    }, 'TM103 W/objects/5/position', { fix: 'repairs', says: /"from" and "to"/ }],
    ['a wall of no length', ({ world }) => {
      world.objects.push({ type: 'wall', id: 'w', from: [3, 4], to: [3, 4], height: 5 })
    }, 'TM404 W/objects/5', { fix: 'repairs', says: /^Wall "w" begins and ends at the same point, \[3, 4\]/ }],
    ['an object without an id', ({ world }) => { delete world.objects[0].id }, 'TM104 W/objects/0',
      { fix: 'repairs' }],
    ['an object without an id, where the first ids are taken', ({ world }) => {
      const { id, ...floor } = world.objects[0]
      const inGroup = { type: 'group', id: 'g', children: [{ ...floor, id: 'Box2' }] }
      world.objects = [{ ...floor, id: 'box1' }, inGroup, floor]
    }, 'TM104 W/objects/2', { fix: 'repairs' }],
    ['an object without a type', ({ world }) => { delete world.objects[0].type },
      'TM104 W/objects/0', { fix: 'none', says: /"type"/ }],
    ['a type under "shape"', ({ world }) => { renameKey(world, '/objects/0/type', 'shape') },
      'TM103 W/objects/0/shape', { meant: 'type', fix: 'repairs' }],
    // Nobody can judge the keys of an object whose kind is unknown
    ['a wrong type, whatever else is there', ({ world }) => {
      world.objects[0] = { type: 'cube', id: 'floor', sise: [1, 2, 3], colour: 'red', wheels: 4 }
    }, 'TM105 W/objects/0/type', { meant: 'box' }],
    ['yaw and rotation', ({ world }) => { Object.assign(world.objects[0], { yaw: 0, rotation: [0, 45, 0] }) },
      'TM105 W/objects/0', { fix: 'repairs', says: /"yaw" and "rotation"/ }],
    ['a vector with a number missing', ({ world }) => { world.objects[0].size = [40, 200] },
      'TM105 W/objects/0/size', { fix: 'none', says: /three numbers above 0/ }],
    ['a vector of texts', ({ world }) => { world.objects[0].size = ['40', '1', '200'] },
      'TM105 W/objects/0/size', { fix: 'repairs' }],
    ['a size of 0', ({ world }) => { world.objects[0].size = [40, 0, 200] }, 'TM105 W/objects/0/size',
      { fix: 'none' }],
    ['null for nothing', ({ world }) => { world.objects[0].material = null },
      'TM105 W/objects/0/material', { fix: 'repairs' }],
    ['materials as a list', ({ world }) => {
      world.materials = Object.entries(world.materials).map(([id, look]) => ({ id, ...look as object }))
    }, 'TM105 W/materials', { fix: 'repairs' }],
    ['objects by id', ({ world }) => {
      world.objects = Object.fromEntries(world.objects.map(({ id, ...rest }: Json) => [id, rest]))
    }, 'TM105 W/objects', { fix: 'repairs' }],
    ['a path with backslashes', texture('assets\\wall.png'), 'TM105 W/textures/wall/image',
      { fix: 'repairs' }],
    ['an absolute path', texture('C:/lab/wall.png'),
      'TM105 W/textures/wall/image', { fix: 'none', says: /from the folder of this file/ }],
    ['a path from the root', texture('/lab/wall.png'), 'TM105 W/textures/wall/image', { fix: 'none' }],
    ['a URL', texture('https://example.org/wall.png'), 'TM105 W/textures/wall/image', { fix: 'none' }],
  ])
})

describe('mistakes in the world and the units', () => {
  const fog = (value: Json): Change => ({ world }) => { world.environment = { fog: value } }
  each([
    ['a unit without its key', ({ file }) => { file.units = 'cm' }, 'TM105 /units', { fix: 'repairs' }],
    ['a unit in words', ({ file }) => { file.units.length = 'centimeters' },
      'TM105 /units/length', { meant: 'cm', fix: 'repairs' }],
    ['gravity upwards', ({ world }) => { world.gravity = 981 }, 'TM105 W/gravity', { fix: 'repairs' }],
    ['no fall', ({ world }) => { delete world.fall }, 'TM104 /worlds/hallway',
      { fix: 'none', says: /"gravity" or "none"/ }],
    ['fog that ends before it begins', fog({ type: 'linear', color: '#000000', near: 50, far: 20 }),
      'TM405 W/environment/fog/far', { fix: 'repairs' }],
    ['fog that ends where it begins', fog({ type: 'linear', color: '#000000', near: 20, far: 20 }),
      'TM405 W/environment/fog/far', { fix: 'none' }],
    ['fog of the other kind', fog({ type: 'linear', color: '#000000', density: 0.1 }),
      'TM105 W/environment/fog/type', { meant: 'exp2', fix: 'repairs' }],
    ['the title at the top', ({ file }) => { file.title = 'Hallway' }, 'TM103 /title',
      { fix: 'repairs', says: /"meta"/ }],
    ['an empty list of worlds', ({ file }) => { file.worlds = {}; delete file.task }, 'TM105 /worlds',
      { fix: 'none' }],
  ])
})

describe('mistakes in the form of the task', () => {
  const reward = (value: Json): Change => ({ states }) => {
    states.run.on['enter:endNorth'][0].do[0] = { reward: value }
  }
  each([
    ['one transition instead of a list',
      ({ states: { interTrial: { on } } }) => { on['timer:iti'] = on['timer:iti'][0] },
      'TM105 S/interTrial/on/timer:iti', { fix: 'repairs' }],
    ['one action instead of a list', ({ states }) => { states.run.entry = { trial: 'start' } },
      'TM105 S/run/entry', { fix: 'repairs' }],
    ['several actions in one object', ({ states: { interTrial } }) => {
      interTrial.entry = [{ display: 'blank', freeze: true, teleport: 'start' }, interTrial.entry[3]]
    }, 'TM105 S/interTrial/entry/0', {
      fix: 'repairs', says: / has "display", "freeze" and "teleport", but each action is an object of its own\.$/,
    }],
    ['an action with a type',
      ({ states }) => { states.interTrial.entry[1] = { type: 'freeze', value: true } },
      'TM105 S/interTrial/entry/1', { fix: 'repairs' }],
    // Close to endSession, but nobody ends a session by mistake
    ['a trial ended without its name', ({ states }) => { states.run.entry.push({ end: 'rewarded' }) },
      'TM103 S/run/entry/1/end', { meant: 'trial', fix: 'none' }],
    ['an action nobody knows', ({ states }) => { states.interTrial.entry[1] = { sing: true } },
      'TM103 S/interTrial/entry/1/sing',
      { fix: 'none', says: /which must be written like \{"teleport": "start"\}, with/ }],
    ['an action among other things',
      ({ states }) => { states.interTrial.entry[1] = { freeze: true, sing: 'a song', loud: true } },
      'TM105 S/interTrial/entry/1', { fix: 'none', says: /must be written like \{"teleport": "start"\}, with/ }],
    ['a trial started as an object', ({ states }) => { states.run.entry[0] = { trial: { start: {} } } },
      'TM105 S/run/entry/0/trial', { fix: 'repairs' }],
    ['a timer with an id',
      ({ states }) => { states.interTrial.entry[3] = { timer: { id: 'iti', duration: 2 } } },
      'TM103 S/interTrial/entry/3/timer/id', { meant: 'start', fix: 'repairs' }],
    ['a timer as it was started before, without a duration',
      ({ states }) => { states.interTrial.entry[3] = { startTimer: 'iti' } },
      'TM103 S/interTrial/entry/3/startTimer', { meant: 'timer', fix: 'none' }],
    ['a timer without a duration',
      ({ states }) => { states.interTrial.entry[3] = { timer: { start: 'iti' } } },
      'TM104 S/interTrial/entry/3/timer', { fix: 'none', says: /"duration"/ }],
    ['a reward without its unit', reward({ amount: 5 }),
      'TM103 S/run/on/enter:endNorth/0/do/0/reward/amount', { fix: 'none', says: /durationMs.*volumeUl/ }],
    ['a reward in both units', reward({ durationMs: 70, volumeUl: 4 }),
      'TM105 S/run/on/enter:endNorth/0/do/0/reward', { fix: 'none' }],
    ['a reward of nothing', reward({}), 'TM105 S/run/on/enter:endNorth/0/do/0/reward', { fix: 'none' }],
    ['an event under its former name',
      ({ states }) => { renameKey(states, '/run/on/enter:endNorth', 'zone_enter:endNorth') },
      'TM103 S/run/on/zone_enter:endNorth', { meant: 'enter:endNorth', fix: 'repairs' }],
    ['an event without its colon',
      ({ states }) => { renameKey(states, '/run/on/enter:endNorth', 'enterEndNorth') },
      'TM103 S/run/on/enterEndNorth', { meant: 'enter:endNorth', fix: 'repairs' }],
    ['an event without the name of its only timer',
      ({ states }) => { renameKey(states, '/interTrial/on/timer:iti', 'timer') },
      'TM103 S/interTrial/on/timer', { meant: 'timer:iti', fix: 'repairs' }],
    ['a zone for an event', ({ states }) => { renameKey(states, '/run/on/enter:endNorth', 'endNorth') },
      'TM103 S/run/on/endNorth', { meant: 'enter:endNorth', fix: 'repairs' }],
    ['an event nobody knows', ({ states }) => { states.run.on.sunrise = [{ goto: 'interTrial' }] },
      'TM103 S/run/on/sunrise', { fix: 'none', says: /enter:<zone>/ }],
    // The timer is awaited there, and the state left, for all anyone knows
    ['an event nobody knows, the only one of its state',
      ({ states }) => { renameKey(states, '/interTrial/on/timer:iti', 'sunrise') },
      'TM103 S/interTrial/on/sunrise', { fix: 'none' }],
    ['an event nobody knows, where there is only one zone', ({ world, states }) => {
      delete world.zones.endSouth
      renameKey(states, '/run/on/enter:endSouth', 'sunset')
    }, 'TM103 S/run/on/sunset', { fix: 'none' }],
  ])

  it('are found after an event that nobody knows, too', () => {
    const file = hallway(({ states }) => {
      states.run.on = { sunrise: [{ goto: 'interTrial' }], 'enter:midle': [{ goto: 'interTrial' }] }
    })
    expect(places(validateExperiment(file)))
      .toEqual(['TM103 S/run/on/sunrise', 'TM201 S/run/on/enter:midle'].map(at => placeIn(file, at)))
  })

  it('are found inside an action in another form, at their places in the text', () => {
    const file = hallway(({ states }) => {
      states.interTrial.entry[2] = { type: 'teleport', value: 'strat' }
      states.interTrial.entry[3] = { action: 'timer', start: 'my iti', duration: 2 }
      renameKey(states, '/interTrial/on/timer:iti', 'timer:my iti')
    })
    const list = validateExperiment(file)
    expect(places(list)).toEqual([
      'TM105 S/interTrial/entry/2', 'TM201 S/interTrial/entry/2/value',
      'TM105 S/interTrial/entry/3', 'TM105 S/interTrial/entry/3/start',
    ].map(at => placeIn(file, at)))
    expect(fixed(file, list[1]!).task.stateMachine.states.interTrial.entry[2].value).toBe('start')
  })

  it('two comparisons in one guard are joined, if they compare one thing', () => {
    // Nobody can tell which of the two is to be compared, so neither is judged
    const two = changedTmaze(({ task }) => { Object.assign(task.guards.isLong, { lt: 5, var: 'choice' }) })
    check(two, 'TM105 /task/guards/isLong', { fix: 'none' })
    const file = changedTmaze(({ task }) => { task.guards.isLong.lt = 5 })
    const repaired = fixed(file, check(file, 'TM105 /task/guards/isLong', { fix: 'repairs' }))
    expect(repaired.task.guards.isLong)
      .toEqual({ all: [{ factor: 'itiDuration', lt: 5 }, { factor: 'itiDuration', ge: 3 }] })
  })

  it.each<[string, Json, Json]>([
    ['startTimer', { startTimer: { id: 'iti', duration: 2 } }, { timer: { start: 'iti', duration: 2 } }],
    ['set_timer', { set_timer: { name: 'iti', seconds: 2 } }, { timer: { start: 'iti', duration: 2 } }],
    ['blackout', { blackout: true }, { display: 'blank' }],
    ['lock_motion', { lock_motion: false }, { freeze: false }],
    ['cancelTimer', { cancelTimer: 'iti' }, { timer: { cancel: 'iti' } }],
    ['startTrial', { startTrial: {} }, { trial: 'start' }],
    ['endTrial', { endTrial: { outcome: 'aborted' } }, { trial: { end: 'aborted' } }],
    ['deliverWater', { deliverWater: { volumeUl: 4 } }, { reward: { volumeUl: 4 } }],
  ])('%s, an action of the designs before ADR-0005, is rewritten', (name, before, after) => {
    // In the place of the action it replaces, so that nothing else is wrong
    const place = /start.*timer|set_timer/i.test(name) ? 3 : 4
    const file = hallway(({ states }) => { states.interTrial.entry[place] = before })
    const at = `TM103 S/interTrial/entry/${place}/${name}`
    const repaired = fixed(file, check(file, at, { meant: Object.keys(after)[0]!, fix: 'repairs' }))
    expect(repaired.task.stateMachine.states.interTrial.entry[place]).toEqual(after)
  })
})

describe('names of a later version of the format (ADR-0005 F10)', () => {
  const anything = { any: 'thing', type: 'cube' }
  const cases: Array<[string, Change, string]> = [
    ['a world in a file of its own', ({ file }) => { file.worlds.hallway = { $ref: 'hallway.scene.json' } },
      'W/$ref'],
    ...['cues', 'onEnter', 'extraColliders'].map((key): [string, Change, string] =>
      [`${key} in a world`, ({ world }) => { world[key] = [anything] }, `W/${key}`]),
    ['tags of a zone', ({ world }) => { world.zones.endNorth.tags = ['reward'] }, 'W/zones/endNorth/tags'],
    ['an event of a tag', ({ states }) => { states.run.on['exit:@reward'] = [{ goto: 'interTrial' }] },
      'S/run/on/exit:@reward'],
    ...['template', 'repeat', 'mesh', 'floor'].map((type): [string, Change, string] =>
      [`an object of type ${type}`,
        ({ world }) => { world.objects.push({ ...anything, type, child: anything }) },
        'W/objects/5/type']),
    ['a template in a group', ({ world }) => {
      world.objects.push({ type: 'group', id: 'g', children: [{ ...anything, type: 'template' }] })
    }, 'W/objects/5/children/0/type'],
    ['a part of a template', ({ states }) => { states.interTrial.entry[2].teleport = 'maze.start' },
      'S/interTrial/entry/2/teleport'],
    ...RESERVED_ACTIONS.map((name): [string, Change, string] =>
      [`the action ${name}`, ({ states }) => { states.run.entry.push({ [name]: anything }) },
        `S/run/entry/1/${name}`]),
    ...RESERVED_EVENT_CATEGORIES.map((category): [string, Change, string] =>
      [`an event of the category ${category}`,
        ({ states }) => { states.run.on[`${category}:x`] = [{ goto: 'interTrial' }] },
        `S/run/on/${category}:x`]),
    ['who wrote the file', ({ file }) => { file.meta.generator = { tool: 'an agent' } }, '/meta/generator'],
    ['a task in a code file', ({ file }) => { file.task = 'task.py' }, '/task'],
    ['a task in code',
      ({ file }) => { file.task = { python: 'tasks.hallway:Hallway', params: { reward: 70 } } }, '/task'],
  ]

  it.each(cases)('%s: one TM106 that says so, and no guess', (_, change, at) => {
    const file = hallway(change)
    const says = /later version of the format; (?:in )?format 1\.1 /
    const { severity } = check(file, `TM106 ${at}`, { fix: 'none', says })
    expect(severity).toBe('error')
    expect(readExperiment(JSON.stringify(file)).file).toBeNull()
  })

  it('are named once, however often they are used', () => {
    const file = hallway(({ world, states }) => {
      world.zones.endNorth.tags = ['a']
      world.zones.endSouth.tags = ['b']
      states.run.entry.push({ emit: { topic: 'x' } }, { emit: { topic: 'y' } })
    })
    const found = validateExperiment(file).map(({ code, pointer, related }) => [code, pointer, ...related!])
    expect(found).toEqual([
      ['TM106', 'W/zones/endNorth/tags', 'W/zones/endSouth/tags'],
      ['TM106', 'S/run/entry/1/emit', 'S/run/entry/2/emit'],
    ].map(line => line.map(at => placeIn(file, at))))
  })
})

describe('what format 1.1 adds', () => {
  const second: Change = ({ file, world }) => { file.worlds.other = structuredClone(world) }
  const add: Change = ({ task, states }) => {
    task.variables = { laps: { initial: 0 } }
    states.run.entry.push({ set: { laps: { add: 1 } } })
  }
  const amount: Change = ({ task, states }) => {
    task.variables = { ms: { initial: 50 } }
    states.run.on['enter:endNorth'][0].do[0].reward.durationMs = { var: 'ms' }
  }
  const cases: Array<[uses: string, change: Change, at: string]> = [
    ['several worlds', second, '/worlds/other'],
    ['the action "switchWorld"',
      ({ states }) => { states.run.entry.push({ switchWorld: { world: 'hallway' } }) },
      'S/run/entry/1/switchWorld'],
    ['"taskParams" in a world', ({ world }) => { world.taskParams = { a: 1 } }, 'W/taskParams'],
    ['{"add": …} in the action "set"', add, 'S/run/entry/1/set/laps'],
    ['a reward amount that is read from somewhere', amount, 'S/run/on/enter:endNorth/0/do/0/reward/durationMs'],
    ['the event "world:switched"', ({ states }) => { states.run.on['world:switched'] = [] },
      'S/run/on/world:switched'],
    ['a variable that counts over the last trials', ({ task }) => {
      task.variables = { runs: { countOf: 'rewarded', inLast: 5 } }
      task.record = { perTrial: ['runs'] }
    }, '/task/variables/runs'],
    ['"seedPerSession" in "trials"', ({ task }) => { task.trials = { seedPerSession: false } },
      '/task/trials/seedPerSession'],
    ['"maxRun" in a factor', ({ task }) => {
      const factors = { old: { balancedShuffle: [1, 2] }, side: { balancedShuffle: [1, 2], maxRun: 3 } }
      task.trials = { seed: 1, factors, blocks: [{ id: 'all', trials: 9 }] }
    }, '/task/trials/factors/side/maxRun'],
    ['"setting" in a variable', ({ task }) => {
      task.variables = { ms: { initial: 50, setting: { label: 'Reward', min: 40, max: 300 } } }
      task.record = { perTrial: ['ms'] }
    }, '/task/variables/ms/setting'],
    ['"buttons" in the task', ({ task }) => {
      task.buttons = { stop: { label: 'End the session', do: [{ endSession: {} }] } }
    }, '/task/buttons'],
  ]
  const errors = (file: Json) => validateExperiment(file).filter(({ severity }) => severity === 'error')

  it.each(cases)('%s: one TM107 in a file that says 1.0, none in one that says 1.1', (uses, change, at) => {
    const file = hallway(change)
    const [diagnostic, ...more] = errors(file)
    expect([more, diagnostic!.code, diagnostic!.pointer]).toEqual([[], 'TM107', '/version'])
    expect(diagnostic!.message).toContain(`but it uses ${uses}, which came with format 1.1`)
    expect(diagnostic!.related).toEqual([placeIn(file, at)])
    const repaired = fixed(file, diagnostic!)
    expect(repaired).toEqual({ ...file, version: '1.1' })
    expect(errors(repaired)).toEqual([])
    // An editor can show the file and repair it, since only what it says about itself is wrong
    expect(readExperiment(JSON.stringify(file)).file).toEqual(file)
  })

  it('is one TM107 for a file that says 1.0, however much of it there is', () => {
    const { message, related } = check({ ...contexts(), version: '1.0' }, 'TM107 /version', { fix: 'repairs' })
    expect(message)
      .toMatch(/uses several worlds, "taskParams" in a world, .* and the event "world:switched", which/)
    expect(related).toHaveLength(13)
  })

  it('need not be there in a file that says 1.1', () => {
    expect(validateExperiment(hallway(({ file }) => { file.version = '1.1' }))).toEqual([])
  })

  const onContexts = (cases: readonly Case[]) =>
    it.each(cases)('%s', (_, change, at, expected) => { check(changedContexts(change), at, expected) })
  /** The switch with a blank of 2 s, and the fade to the rest. */
  const blank = (states: Json) => states.next.always[1].do[1].switchWorld
  const fade = (states: Json) => states.judge.always[0].do[0].switchWorld
  onContexts([
    ['a switch to a place, not a world', ({ states }) => {
      const { world, ...rest } = blank(states)
      states.next.always[1].do[1].switchWorld = { scene: world, ...rest }
    }, 'TM103 S/next/always/1/do/1/switchWorld/scene', { meant: 'world', fix: 'repairs' }],
    ['a switch to nowhere', ({ states }) => { delete fade(states).world },
      'TM104 S/judge/always/0/do/0/switchWorld',
      { fix: 'none', says: /"world"; it must be the id of a world/ }],
    ['a switch to a number', ({ states }) => { fade(states).world = 3 },
      'TM105 S/judge/always/0/do/0/switchWorld/world',
      { fix: 'none', says: /the id of a world, or where to read/ }],
    ['a switch that keeps the place, as a yes', ({ states }) => { fade(states).keep = true },
      'TM105 S/judge/always/0/do/0/switchWorld/keep', { fix: 'repairs', says: /"none" or "pose".*true/ }],
    ['a switch that keeps the place, as another word', ({ states }) => { fade(states).keep = 'position' },
      'TM105 S/judge/always/0/do/0/switchWorld/keep', { meant: 'pose', fix: 'repairs' }],
    ['a switch that keeps nobody knows what', ({ states }) => { fade(states).keep = 'speed' },
      'TM105 S/judge/always/0/do/0/switchWorld/keep', { fix: 'none', says: /"none" or "pose"/ }],
    ['a switch that keeps the place, under another key', ({ states }) => { fade(states).stay = 'pose' },
      'TM103 S/judge/always/0/do/0/switchWorld/stay', { meant: 'keep', fix: 'repairs' }],
    ['a switch that keeps the place, with what is kept in the key', ({ states }) => { fade(states).keepPose = true },
      'TM103 S/judge/always/0/do/0/switchWorld/keepPose', { meant: 'keep', fix: 'repairs' }],
    ['a transition in one word', ({ states }) => { states.next.always[0].do[0].switchWorld.transition = 'cut' },
      'TM105 S/next/always/0/do/0/switchWorld/transition', { fix: 'repairs' }],
    ['a transition in one word that says too little', ({ states }) => { fade(states).transition = 'fade' },
      'TM105 S/judge/always/0/do/0/switchWorld/transition',
      { fix: 'none', says: /"type": "blank", "duration": 2/ }],
    ['a transition of a kind nobody knows', ({ states }) => { fade(states).transition.type = 'dissolve' },
      'TM105 S/judge/always/0/do/0/switchWorld/transition/type',
      { fix: 'none', says: /"cut", "blank" or "fade"/ }],
    ['a black transition', ({ states }) => { blank(states).transition.type = 'black' },
      'TM105 S/next/always/1/do/1/switchWorld/transition/type', { meant: 'blank', fix: 'repairs' }],
    ['a transition without its time', ({ states }) => { delete fade(states).transition.duration },
      'TM104 S/judge/always/0/do/0/switchWorld/transition', { fix: 'none', says: /"duration"/ }],
    ['a transition of no time', ({ states }) => { fade(states).transition.duration = 0 },
      'TM105 S/judge/always/0/do/0/switchWorld/transition/duration', { says: /a number above 0/ }],
    ['a cut that takes time',
      ({ states }) => { states.next.always[0].do[0].switchWorld.transition.duration = 1 },
      'TM103 S/next/always/0/do/0/switchWorld/transition/duration', { fix: 'repairs' }],
    ['a transition that stops the animal', ({ states }) => { blank(states).transition.motion = 'stop' },
      'TM105 S/next/always/1/do/1/switchWorld/transition/motion', { meant: 'freeze', fix: 'repairs' }],
    ['another event of worlds',
      ({ states }) => { renameKey(states, '/arrive/on/world:switched', 'world:changed') },
      'TM103 S/arrive/on/world:changed', { meant: 'world:switched', fix: 'repairs' }],
    ['the event of worlds without its category',
      ({ states }) => { renameKey(states, '/arrive/on/world:switched', 'switched') },
      'TM103 S/arrive/on/switched', { meant: 'world:switched', fix: 'repairs' }],
    ['a reward read from two places', ({ states }) => {
      states.run.on['enter:goal'][0].do[0].reward.durationMs = { param: 'rewardMs', factor: 'extraMs' }
    }, 'TM105 S/run/on/enter:goal/0/do/0/reward/durationMs', { fix: 'none' }],
    ['a reward that is a text',
      ({ states }) => { states.run.on['enter:goal'][0].do[0].reward.durationMs = 'much' },
      'TM105 S/run/on/enter:goal/0/do/0/reward/durationMs', { fix: 'none', says: /a number of milliseconds/ }],
    ['a sum in words', ({ states }) => { states.run.on['enter:goal'][0].do[2].set.laps = { add: 'one' } },
      'TM105 S/run/on/enter:goal/0/do/2/set/laps/add', { fix: 'none', says: /a number, or where to read one/ }],
    ['a sum under another name',
      ({ states }) => { states.run.on['enter:goal'][0].do[2].set.laps = { plus: 1 } },
      'TM103 S/run/on/enter:goal/0/do/2/set/laps/plus', { meant: 'add', fix: 'repairs' }],
    ['parameters of a world in a list',
      ({ world }) => { world.taskParams = [{ id: 'rewardMs' }, { id: 'side' }] },
      'TM105 W/taskParams', { fix: 'none' }],
    ['a sky turned by a vector', ({ file }) => { file.worlds.novel.environment.skybox.yaw = [0, 90, 0] },
      'TM105 /worlds/novel/environment/skybox/yaw', { fix: 'repairs' }],
  ])
})

describe('format and version', () => {
  it('of something else stop the check with one TM107', () => {
    check({ name: 'Hallway01', camera: {}, objects: [{ geometry: {} }] }, 'TM107 ', { says: /migrated/ })
    check({}, 'TM107 ', { says: /not an experiment file/ })
    check({ format: 'three-maze-rig', version: 1, name: 'sim' }, 'TM107 /format', { says: /three-maze-rig/ })
    const later = hallway(({ file, world }) => {
      file.version = '2.0'
      file.newKey = world.newKey = 1
    })
    check(later, 'TM107 /version', { says: /format 2\.0/ })
  })

  each([
    ['a format that is nearly right', ({ file }) => { file.format = 'three-maze' },
      'TM107 /format', { meant: 'three-maze-experiment', fix: 'repairs' }],
    ['a version without quotes', ({ file }) => { file.version = 1.0 }, 'TM105 /version',
      { fix: 'repairs', says: /in quotes/ }],
    ['a version with three numbers', ({ file }) => { file.version = '1.0.0' }, 'TM105 /version',
      { fix: 'repairs' }],
    ['a version in words', ({ file }) => { file.version = 'latest' }, 'TM105 /version',
      { fix: 'none', says: /"1\.0" or "1\.1"/ }],
    ['no format', ({ file }) => { delete file.format }, 'TM104 ', { fix: 'repairs', says: /"format"/ }],
    ['no version', ({ file }) => { delete file.version }, 'TM104 ', { fix: 'repairs', says: /"version"/ }],
  ])

  it.each<[string, Change]>([
    ['1.1 without quotes', ({ file }) => { file.version = 1.1 }],
    ['1 without quotes', ({ file }) => { file.version = 1 }],
    ['none', ({ file }) => { delete file.version }],
  ])('is written by the fix as the content needs it: %s', (_, change) => {
    const { version } = fixed(changedContexts(change), validateExperiment(changedContexts(change))[0]!)
    expect(version).toBe('1.1')
  })

  it('that can be repaired do not hide the rest', () => {
    const file = hallway(({ file, world }) => { file.version = 1; world.objects[0].material = 'trak' })
    expect(places(validateExperiment(file)))
      .toEqual(['TM105 /version', placeIn(file, 'TM201 W/objects/0/material')])
  })

  it('are not looked for in what is no object', () => {
    for (const value of [[], [adrExample()], 'text', 3, null, true, undefined, NaN]) {
      check(value, 'TM105 ', { says: /must hold an experiment/ })
    }
  })
})

describe('a file nested so deeply that its text could not be read again', () => {
  const grouped = (times: number) => hallway(({ world }) => {
    for (let n = 0; n < times; n++) {
      world.objects[0] = { type: 'group', id: `g${n}`, children: [world.objects[0]] }
    }
  })
  const denied = (times: number) => hallway(({ task }) => {
    task.guards = { deep: { param: 'x', eq: 1 } }
    for (let n = 0; n < times; n++) task.guards.deep = { not: task.guards.deep }
  })

  it('is refused at the object or the condition, however deep it is', () => {
    const says = (what: string) => `${what} has too many things inside each other: in a file, brackets can stand `
      + 'in brackets at most 200 deep.'
    for (const times of [98, 20_000]) {
      expect(validateExperiment(grouped(times))).toEqual([{
        severity: 'error', code: 'TM105', pointer: '/worlds/hallway/objects/0', message: says(`Group "g${times - 1}"`),
      }])
    }
    expect(validateExperiment(denied(300)).map(({ pointer, message }) => [pointer, message]))
      .toEqual([['/task/guards/deep/not', says('Condition "deep"')]])
  })

  it('and one that is accepted can be read again', () => {
    const file = grouped(97)
    expect(validateExperiment(file)).toEqual([])
    expect(readExperiment(formatExperiment(file))).toMatchObject({ file, diagnostics: [] })
  })
})

describe('reading a file', () => {
  const read = (change: Change) => {
    const { file, diagnostics } = readExperiment(JSON.stringify(changedTmaze(change)))
    return [...diagnostics.map(({ code }) => code), file ? 'file' : 'no file']
  }

  it('gives the file with errors of references and of the task, and none with errors of its form', () => {
    expect(read(({ world }) => { world.objects[0].material = 'flor' })).toEqual(['TM201', 'file'])
    expect(read(({ task }) => { delete task.trials.seed })).toEqual(['TM306', 'file'])
    expect(read(({ states }) => { states.idle = {} })).toEqual(['TM301', 'file'])
    expect(read(({ world }) => { world.objects[0].size = 5 })).toEqual(['TM105', 'no file'])
    expect(read(({ world }) => { world.cues = {} })).toEqual(['TM106', 'no file'])
    const { file, diagnostics } = readExperiment('{"format": "three-maze-experiment",}')
    expect([file, places(diagnostics)]).toEqual([null, ['TM101 ']])
  })

  it('reports an object before what is inside it', () => {
    const file = hallway(({ world }) => {
      const { id, ...floor } = world.objects[0]
      world.objects[0] = { ...floor, material: 'trak', colour: id }
    })
    expect(places(readExperiment(JSON.stringify(file)).diagnostics)).toEqual([
      'TM104 W/objects/0', 'TM201 W/objects/0/material', 'TM103 W/objects/0/colour',
    ].map(at => placeIn(file, at)))
  })

  it('reports repeated keys together with everything else, in the order of the text', () => {
    const text = tmazeText
      .replace('"stemRight", "from"', '"stemRight", "height": 3, "from"')
      .replace('"material": "floor"', '"material": "flor"')
    const { file, diagnostics } = readExperiment(text)
    const expected = ['TM201 W/objects/0/material', 'TM102 W/objects/3/height']
    expect(places(diagnostics)).toEqual(expected.map(at => placeIn(tmaze(), at)))
    expect(file).toBeNull()
  })
})

describe('speed', () => {
  /** Median: other processes share the machine. */
  const median = (work: () => void): number => {
    const times = Array.from({ length: 30 }, () => {
      const start = performance.now()
      work()
      return performance.now() - start
    }).sort((a, b) => a - b)
    return times[15]!
  }
  const fill = (objects: Json[], count: number, material?: string) => {
    const wall = { type: 'box', size: [40, 10, 1], yaw: 45, collider: 'auto',
      ...(material ? { material } : {}) }
    while (objects.length < count) {
      const x = objects.length
      objects.push({ ...wall, id: `wall${x}`, position: [x, 5, -85.5] })
    }
  }

  it('a file with 300 objects and a task takes under 10 ms after the first call', () => {
    const file = tmaze()
    fill(file.worlds.tMaze.objects, 300, 'stem')
    validateExperiment(file)
    expect(median(() => expect(validateExperiment(file)).toEqual([]))).toBeLessThan(10)
  })

  it('so does one with three worlds of 100 objects each, and a task of 60 states in all of them', () => {
    const file = changedContexts(({ file, task }) => {
      for (const id of Object.keys(file.worlds)) fill(file.worlds[id].objects, 100)
      const { states } = task.stateMachine
      for (let i = 0; i < 55; i++) {
        const goto = i < 54 ? `more${i + 1}` : 'next'
        const to = ['familiar', 'novel', 'rest'][i % 3]
        states[`more${i}`] = { on: { 'world:switched': [{ do: [{ switchWorld: to }], goto }],
          'timer:rest': [{ goto }] } }
      }
      states.rest.on['timer:rest'][0].goto = 'more0'
    })
    expect(places(validateExperiment(file))).toEqual([])
    expect(median(() => { validateExperiment(file) })).toBeLessThan(10)
  })

  it('the first call has the schema compiled already if the validator was warmed up', () => {
    // In a process of its own, where nothing has been checked yet
    const run = (warm: boolean) => {
      const from = JSON.stringify(new URL('../../../src/experiment/index.ts', import.meta.url).href)
      const code = `import { validateExperiment, warmValidator } from ${from}
        const file = JSON.parse(${JSON.stringify(JSON.stringify(contexts()))})
        ${warm ? 'warmValidator()' : ''}
        const start = performance.now()
        const found = validateExperiment(file).length
        const first = performance.now() - start
        const again = performance.now()
        warmValidator()
        console.log(JSON.stringify({ found, first, again: performance.now() - again }))`
      const { stdout, stderr } = spawnSync(process.execPath,
        ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', '--input-type=module',
          '-e', code],
        { encoding: 'utf8' })
      expect(stderr).toBe('')
      return JSON.parse(stdout) as { found: number, first: number, again: number }
    }
    const cold = run(false), warm = run(true)
    expect([cold.found, warm.found]).toEqual([0, 0])
    expect(warm.first).toBeLessThan(cold.first / 2)
    expect(warm.again).toBeLessThan(10)
  })
})
