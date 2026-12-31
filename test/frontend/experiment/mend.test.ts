// The parts that make a diagnostic helpful: what a value of the wrong form was meant to be
// (src/experiment/mend.ts), which name was meant (src/experiment/suggest.ts), and the words of the
// messages (src/experiment/words.ts).
import { describe, expect, it } from 'vitest'
import { validateExperiment } from '../../../src/experiment/index.ts'
import { mend } from '../../../src/experiment/mend.ts'
import { closest, editDistance, meantKey, meantValue } from '../../../src/experiment/suggest.ts'
import { check, fixed, hallway } from './helpers.ts'
import type { Change, Json } from './helpers.ts'

describe('a value of the wrong form', () => {
  const nothing = undefined
  it.each<[where: string, value: Json, meant: Json]>([
    // colours: black is a colour, too
    ['color', 0, '#000000'], ['color', 0xff8000, '#ff8000'], ['color', 0x1000000, nothing],
    ['color', -1, nothing], ['color', '#0Af', '#00aaff'], ['color', 'ff8000', '#ff8000'],
    ['color', '0xFF8000', '#ff8000'], ['color', '#ff8000ff', '#ff8000'], ['color', '#ff800080', nothing],
    ['color', ' Red ', '#ff0000'], ['color', 'rgb(255, 128, 0)', '#ff8000'],
    ['color', 'rgb(256, 0, 0)', nothing], ['color', [255, 128, 0], '#ff8000'],
    ['color', [255, 0, 0], '#ff0000'],
    // parts of 1 or of 255: nobody knows
    ['color', [1, 0, 0], nothing], ['color', 'reddish', nothing], ['color', null, nothing],
    // vectors
    ['vec3', { x: 1, y: 2, z: 3 }, [1, 2, 3]], ['vec3', { z: 3, y: 2, x: '1' }, [1, 2, 3]],
    ['vec2', { x: 1, z: 3 }, [1, 3]], ['size3', { width: 1, height: 2, depth: 3 }, [1, 2, 3]],
    ['size2', { width: 4, height: 5 }, [4, 5]], ['vec3', { a: 1, b: 2, c: 3 }, nothing],
    ['vec3', { x: 1, z: 3 }, nothing], ['vec3', ['1', 2, '3e1'], [1, 2, 30]], ['vec3', [1, 2], nothing],
    ['size3', 5, nothing], ['size3', { x: 0, y: 1, z: 1 }, nothing],
    // a turn about the vertical axis alone
    ['zone/properties/yaw', [0, 45, 0], 45], ['zone/properties/yaw', { x: 0, y: 45, z: 0 }, 45],
    ['zone/properties/yaw', [10, 45, 0], nothing], ['positive', [0, 45, 0], nothing],
    // plain values
    ['positive', '40', 40], ['positive', ' .5 ', 0.5], ['positive', [7], 7], ['positive', '', nothing],
    ['positive', 'forty', nothing], ['positive', '-4', nothing], ['positive', -5, nothing],
    ['world/properties/gravity', 981, -981], ['skybox/properties/lighting', 'TRUE', true],
    ['skybox/properties/lighting', 'false', false], ['skybox/properties/lighting', 1, nothing],
    ['meta/properties/title', 5, '5'], ['id', 5, nothing], ['id', ['track'], 'track'],
    ['assetPath', 'textures\\\\walls\\a.png', 'textures/walls/a.png'], ['assetPath', 5, nothing],
    ['duration', '2', 2], ['duration', 'iti', nothing],
    ['units', 'mm', { length: 'mm' }], ['units', 'inch', nothing], ['variable', 'none', { initial: 'none' }],
    ['trial', { start: {} }, 'start'], ['trial', { end: {} }, nothing],
    ['action/properties/display', { blank: true }, 'blank'],
    ['action/properties/display', { dark: true }, nothing],
    ['action/properties/endSession', true, {}], ['action/properties/endSession', null, {}],
    ['action/properties/endSession', 'rewarded', nothing], ['action/properties/endSession', 5, nothing],
    ['action/properties/endSession', ['rewarded'], nothing], ['material', null, nothing],
    // lists and collections
    ['plainVariable/properties/enum', 'left', ['left']],
    ['outcomes', 'correct', ['correct']],
    ['actions', { freeze: true }, [{ freeze: true }]],
    ['actions', { display: 'blank', freeze: true }, [{ display: 'blank' }, { freeze: true }]],
    ['world/properties/lights', { type: 'ambient' }, [{ type: 'ambient' }]],
    ['world/properties/lights', { ambient: { intensity: 1 } }, nothing],
    ['world/properties/objects', { a: { type: 'sphere', radius: 1 } },
      [{ id: 'a', type: 'sphere', radius: 1 }]],
    ['world/properties/materials', [{ id: 'a' }, { id: 'b', color: '#ffffff' }],
      { a: {}, b: { color: '#ffffff' } }],
    // names under "name" will do, and what is wrong inside is another matter
    ['world/properties/materials', [{ name: 'a', colour: 1 }], { a: { colour: 1 } }],
    ['world/properties/materials', [{ id: 'a' }, { id: 'a' }], nothing],
    ['world/properties/materials', [{ color: '#ffffff' }], nothing],
    ['trials/properties/blocks', { main: { trials: 5 } }, [{ id: 'main', trials: 5 }]],
  ])('as %s, %j is meant to be %j', (where, value, meant) => {
    expect(mend(value, `/$defs/${where}`)?.value).toEqual(meant)
  })
})

describe('the name that was meant', () => {
  it('is counted in letters inserted, left out, replaced or swapped', () => {
    const distance: Array<[string, string, number]> = [
      ['', 'abc', 3], ['kitten', 'sitting', 3], ['size', 'sise', 1], ['width', 'widht', 1],
      ['goto', 'gto', 1], ['a', 'a', 0],
    ]
    for (const [a, b, steps] of distance) expect(editDistance(a, b), `${a} and ${b}`).toBe(steps)
  })

  it.each([
    ['unlite', ['unlit', 'lambert', 'standard'], 'unlit'],
    ['goalLeft', ['goalL', 'goalR'], 'goalL'],
    ['panelBrite', ['panelDark', 'panelBright'], 'panelBright'],
    ['left_wall', ['leftWall', 'rightWall', 'leftWalk'], 'leftWall'],
    ['pos', ['position', 'rotation', 'size'], 'position'],
    ['ITI', ['iti', 'run'], 'iti'],
    // the same letters in another order are closer than another letter
    ['en', ['eq', 'ne'], 'ne'],
    // two that are equally close, numbers, and words that only share their length suggest nothing
    ['goal', ['goalL', 'goalR'], null],
    ['wall3', ['wall1', 'wall2'], null],
    ['b', ['a', 'c'], null],
    ['on', ['do', 'if'], null],
    ['arena', ['hallway', 'track'], null],
    ['choice', ['lastChoice', 'probe'], null],
    ['lastChoice', ['choice', 'probe'], null],
    ['', ['a'], null],
  ])('by %j among %j is %j', (name, names, meant) => { expect(closest(name, names)).toBe(meant) })

  it('may be another word for the same thing, and the value decides between two', () => {
    const fits = (...keys: string[]) => (key: string) => (keys.includes(key) ? 'as it is' : 'not')
    const yawIfChanged = (key: string) => (key === 'yaw' ? 'in another form' : 'as it is')
    expect(meantKey('rotate', ['yaw', 'rotation', 'position'], fits('yaw'))).toBe('yaw')
    expect(meantKey('rotate', ['yaw', 'rotation', 'position'], fits('rotation'))).toBe('rotation')
    expect(meantKey('rotate', ['yaw', 'rotation'], yawIfChanged)).toBe('rotation')
    expect(meantKey('center', ['size', 'position'], fits('position'))).toBe('position')
    expect(meantKey('water', ['reward', 'freeze'], fits())).toBe('reward')
    expect(meantKey('zzyzx', ['size', 'position'], fits('size', 'position'))).toBeNull()
    // as close to one as to the other: only the value can tell
    expect(meantKey('sime', ['size', 'side'], fits())).toBeNull()
    expect(meantKey('sime', ['size', 'side'], fits('side'))).toBe('side')
    expect(meantValue('cube', ['box', 'plane', 'sphere'])).toBe('box')
    expect(meantValue('metres', ['cm', 'mm', 'm'])).toBe('m')
    expect(meantValue('parsec', ['cm', 'mm', 'm'])).toBeNull()
  })
})

describe('a message', () => {
  const pillar = { type: 'cylinder', radius: 3, height: 40 }
  it.each<[string, Change, string]>([
    ['what a number can be', ({ world }) => { world.materials.track.opacity = 50 },
      '"opacity" of material "track" must be a number from 0 to 1, not 50.'],
    ['what is counted', ({ task }) => { task.end.maxTrials = 2.5 },
      '"maxTrials" of the task must be a whole number, 1 or more, not 2.5.'],
    ['what is true or false', ({ states }) => { states.interTrial.entry[1].freeze = 'now' },
      '"freeze" of state "interTrial" must be true or false, not "now".'],
    ['what a vector is for',
      ({ world }) => { world.objects.push({ type: 'wall', id: 'w', from: 3, to: [1, 2], height: 1 }) },
      '"from" of wall "w" must be two numbers, [x, z], not 3.'],
    ['an object without an id by its number', ({ world }) => { world.objects.push(pillar) },
      'Cylinder number 6 has no "id"; it must be a name: a letter, then letters, digits or _.'],
    ['a light by its number', ({ world }) => { world.lights = [{ type: 'ambient' }, { type: 'point' }] },
      'Light 2 has no "position"; it must be three numbers, [x, y, z].'],
    ['a block without an id by its number',
      ({ task }) => { task.trials = { blocks: [{ id: 'a', trials: 1 }, { trials: 5 }] } },
      'Block 2 has no "id"; it must be a name: a letter, then letters, digits or _.'],
    ['a factor',
      ({ task }) => { task.trials = { seed: 1, factors: { side: {} }, blocks: [{ id: 'a', trials: 1 }] } },
      'Factor "side" must be {"uniform": [low, high]}, {"choice": […]} or {"balancedShuffle": […]}, not {}.'],
    ['a transition of a state', ({ states }) => { states.interTrial.on['timer:iti'].push('run') },
      'A transition of state "interTrial" must be written like {"do": [{"teleport": "start"}], "goto": "run"}, '
      + 'not "run".'],
    ['a transition at an event that is none',
      ({ states }) => { states.run.on.constructor = [{ do: [], goto: 'run', wen: 1 }] },
      'Unknown key "wen" in a transition of state "run".'],
    ['an entry of a list', ({ task }) => { task.variables = { a: { enum: [1, null], initial: 1 } } },
      'Entry 2 of "enum" of variable "a" must be a text, a number, true or false, not null.'],
    ['a guard as the scene designer does', ({ task }) => { task.guards = { isLate: { any: [7] } } },
      'Entry 1 of "any" of condition "isLate" must be a condition, such as {"var": "choice", "eq": "left"}, '
      + 'or the id of one, not 7.'],
    ['the part of a condition that is wrong', ({ task }) => { task.guards = { isLate: { param: 3, eq: 1 } } },
      '"param" of condition "isLate" must be the id of a parameter, not 3.'],
    ['a condition that nobody finds', ({ states }) => { states.run.on['enter:endNorth'][0].if = 'isLate' },
      'A transition of state "run" refers to the condition "isLate", which does not exist; there are no conditions.'],
    ['the state that comes first', ({ task }) => { task.stateMachine.initial = 'nowhere' },
      '"initial" of the state machine refers to the state "nowhere", which does not exist; '
      + 'there are "run" and "interTrial".'],
    ['what an action sets', ({ states }) => { states.run.entry.push({ set: {} }) },
      '"set" of state "run" must be an object with the new value of every variable, such as {"choice": "left"}, '
      + 'not {}.'],
    ['the parts of a world', ({ world }) => { world.environment = { fog: 'thick' } },
      'The fog must be an object such as {"type": "exp2", "color": "#000000", "density": 0.02}, not "thick".'],
    ['a value that is too long',
      ({ world }) => { world.objects[0].size = Array.from({ length: 40 }, () => 1) },
      '"size" of box "floor" must be three numbers above 0, [x, y, z], not a list of 40 entries.'],
    ['an object that is too long',
      ({ world }) => { world.objects[0].size = { a: 'x'.repeat(60), b: 1, c: 2, d: 3, e: 4 } },
      '"size" of box "floor" must be three numbers above 0, [x, y, z], '
      + 'not an object with "a", "b", "c" and "d".'],
    ['a number that no file can hold', ({ world }) => { world.objects[0].size = [40, NaN, 200] },
      '"size" of box "floor" must be three numbers above 0, [x, y, z], not a list of 3 entries.'],
  ])('names %s', (_, change, message) => {
    expect(validateExperiment(hallway(change)).map(d => d.message)).toContain(message)
  })

  it('is the only one about a condition that is a name: only where it is used can one stand for it', () => {
    for (const name of ['nowhere', 'isEarly']) {
      const file = hallway(({ task }) => {
        task.guards = { isEarly: { var: 'laps', lt: 3 }, isLate: name }
        task.variables = { laps: { initial: 0 } }
      })
      check(file, 'TM105 /task/guards/isLate', {
        fix: 'none', says: /^Condition "isLate" must be written like \{"var": "choice", "eq": "left"\}, not "/,
      })
    }
  })

  it('offers to leave out null only where a key can be missing', () => {
    const without = (key: string) => hallway(({ world }) => { world.objects[0][key] = null })
    check(without('size'), 'TM105 W/objects/0/size', { fix: 'none' })
    check(without('label'), 'TM105 W/objects/0/label', { fix: 'repairs' })
  })

  it('offers to keep the turn that is one, of two that exclude each other', () => {
    const turned = (yaw: number, rotation: number[]) =>
      hallway(({ world }) => { Object.assign(world.objects[1], { yaw, rotation }) })
    const at = 'TM105 W/objects/1'
    const byYaw = turned(45, [0, 0, 0])
    const kept = fixed(byYaw, check(byYaw, at, { fix: 'repairs' })).worlds.hallway.objects[1]
    expect([kept.yaw, kept.rotation]).toEqual([45, undefined])
    check(turned(0, [0, 45, 0]), at, { fix: 'repairs' })
    check(turned(45, [0, 45, 0]), at, { fix: 'none' })
  })

  it('offers several actions in place of one, in their order', () => {
    const file = hallway(({ states: { interTrial } }) => {
      const [display, freeze, teleport, timer] = interTrial.entry
      interTrial.entry = [display, { ...freeze, ...teleport }, timer]
    })
    const says = / has both "freeze" and "teleport", but each action is an object of its own\.$/
    const repaired = fixed(file, check(file, 'TM105 S/interTrial/entry/1', { fix: 'repairs', says }))
    expect(repaired).toEqual(hallway(() => {}))
  })

  it('about a name of a later version does not hide the other mistakes', () => {
    const file = hallway(({ world, states }) => {
      world.cues = {}
      world.zones = { endNorth: 5, ...world.zones, endSouth: { ...world.zones.endSouth, tags: [] } }
      world.objects[0].sise = 1
      states.broken = 3
      states.interTrial.entry.push({ setCue: {} })
    })
    const codes = validateExperiment(file).map(d => d.code)
    expect(codes.filter(code => code === 'TM106')).toHaveLength(3)
    expect(codes.filter(code => code !== 'TM106')).toEqual(['TM103', 'TM105'])
  })

  it('under the name an action had before leads into the action as it was written', () => {
    const file = hallway(({ states }) => { states.interTrial.entry[0] = { cancelTimer: { id: 'itii' } } })
    expect(validateExperiment(file).map(d => d.pointer)).toEqual([
      '/task/stateMachine/states/interTrial/entry/0/cancelTimer',
      '/task/stateMachine/states/interTrial/entry/0/cancelTimer/id',
    ])
  })
})
