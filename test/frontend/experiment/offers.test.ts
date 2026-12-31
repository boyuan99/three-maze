// What an experiment offers the person who runs it (src/experiment/offers.ts; ADR-0005, Amendment
// 2026-12-24): the limits of a setting, and that the actions of a button are checked as those of a state
// are, in every state and world in which somebody can press it.
import { describe, expect, it } from 'vitest'
import { formatExperiment, readExperiment, validateExperiment } from '../../../src/experiment/index.ts'
import { changedTmaze, check, contexts, hallway, places } from './helpers.ts'
import type { Case, Change, Json } from './helpers.ts'

const REWARD = { label: 'Reward', unit: 'ms', min: 40, max: 300 }
/** A T-maze whose reward the operator can change and who can give one besides. */
const offering = (change: Change = () => {}): Json => changedTmaze((parts) => {
  const { file, task, states } = parts
  file.version = '1.1'
  task.variables.dropMs = { initial: 70, setting: { ...REWARD } }
  states.evaluate.always[0].do[0].reward.durationMs = { var: 'dropMs' }
  task.buttons = { extra: { label: 'Extra reward', do: [{ reward: { durationMs: 40 } }] } }
  change(parts)
})
const V = '/task/variables/dropMs', B = '/task/buttons/extra'
const each = (cases: readonly Case[]) => it.each(cases)('%s', (_, change, at, expected) => {
  const file = offering(change), { code } = check(file, at, expected)
  // What does not fit together leaves a file that an editor can open and repair
  if (!code.startsWith('TM1')) expect(readExperiment(JSON.stringify(file)).file).toEqual(file)
})
const ofSetting = (change: (setting: Json, variable: Json) => void): Change => ({ task }) => {
  const { dropMs } = task.variables
  change(dropMs.setting, dropMs)
}
const pressing = (...actions: Json[]): Change => ({ task }) => { task.buttons.extra.do = actions }

it('a file that offers both is right, and is written with them in its order', () => {
  expect(validateExperiment(offering())).toEqual([])
  const file = offering(({ task }) => {
    const { variables, ...rest } = task
    for (const key of Object.keys(task)) delete task[key]
    Object.assign(task, rest, { variables })
    variables.dropMs = { setting: { max: 300, min: 40, unit: 'ms', label: 'Reward' }, initial: 70 }
  })
  const { task } = JSON.parse(formatExperiment(file))
  expect(Object.keys(task)).toEqual(['variables', 'buttons', 'guards', 'trials', 'stateMachine', 'end', 'record'])
  expect(JSON.stringify(task.variables.dropMs)).toBe(JSON.stringify({ initial: 70, setting: REWARD }))
})

describe('a setting', () => {
  each([
    ['of a text', ofSetting((_, variable) => { variable.initial = 'much' }), `TM405 ${V}/setting`, {
      says: /^Only a number can be a setting, and the variable "dropMs" starts as "much"\.$/,
    }],
    ['of a number in quotes', ofSetting((_, variable) => { variable.initial = '70' }), `TM405 ${V}/setting`,
      { fix: 'repairs' }],
    ['that starts below its lowest value', ofSetting((_, variable) => { variable.initial = 30 }),
      `TM405 ${V}/initial`, {
        fix: 'none',
        says: /^The variable "dropMs" starts as 30, but its setting "Reward" goes from 40 to 300 ms\.$/,
      }],
    ['that starts above its highest', ofSetting((_, variable) => { variable.initial = 301 }),
      `TM405 ${V}/initial`],
    ['with its limits the wrong way round', ofSetting((setting) => { Object.assign(setting, { min: 300, max: 40 }) }),
      `TM405 ${V}/setting/max`, {
        fix: 'repairs', says: /^The highest value of the setting "Reward" \(40\) has to be above its lowest \(300\)\.$/,
      }],
    ['that can only be one value', ofSetting((setting) => { Object.assign(setting, { min: 70, max: 70 }) }),
      `TM405 ${V}/setting/max`, { fix: 'none' }],
    ['that every trial sets back', ofSetting((_, variable) => { variable.resetEachTrial = true }),
      `TM405 ${V}/resetEachTrial`, { fix: 'none', says: /would be gone with the next one/ }],
    ['without a label', ofSetting((setting) => { delete setting.label }), `TM104 ${V}/setting`,
      { says: /has no "label"; it must be a text of 1 to 40 characters\.$/ }],
    ['with an empty label', ofSetting((setting) => { setting.label = '' }), `TM105 ${V}/setting/label`,
      { says: /must be a text of 1 to 40 characters, not ""\.$/ }],
    ['with a label that is too long', ofSetting((setting) => { setting.label = 'a'.repeat(41) }),
      `TM105 ${V}/setting/label`],
    ['with a unit that is too long', ofSetting((setting) => { setting.unit = 'milliseconds' }),
      `TM105 ${V}/setting/unit`, { says: /must be a text of up to 10 characters, not "milliseconds"\.$/ }],
    ['with its limits under other names', ofSetting((setting) => {
      setting.lowest = setting.min
      delete setting.min
    }), `TM103 ${V}/setting/lowest`, { meant: 'min', fix: 'repairs' }],
    ['with its label under another', ofSetting((setting) => {
      setting.name = setting.label
      delete setting.label
    }), `TM103 ${V}/setting/name`, { meant: 'label', fix: 'repairs' }],
    ['that could be 0, for a reward', ofSetting((setting) => { setting.min = 0 }),
      'TM306 /task/stateMachine/states/evaluate/always/0/do/0/reward/durationMs/var', {
        says: /the variable "dropMs", which the operator can set to 0; it needs a number of milliseconds above 0\.$/,
      }],
    ['that nothing uses', ({ states }) => { states.evaluate.always[0].do[0].reward.durationMs = 70 },
      `TM504 ${V}`, { fix: 'repairs' }],
  ])

  it('may start at either limit, have 40 characters for a label and 10 for a unit, and no unit at all', () => {
    for (const initial of [40, 300]) {
      expect(validateExperiment(offering(ofSetting((_, variable) => { variable.initial = initial })))).toEqual([])
    }
    const long = ofSetting(setting => Object.assign(setting, { label: '\u{1f42d}'.repeat(40), unit: 'a'.repeat(10) }))
    expect(validateExperiment(offering(long))).toEqual([])
    expect(validateExperiment(offering(ofSetting((setting) => { delete setting.unit })))).toEqual([])
  })

  it('of which only some values are allowed is right: those within its limits can be chosen', () => {
    expect(validateExperiment(offering(ofSetting((_, variable) => { variable.enum = [40, 70, 100, 500] })))).toEqual([])
  })

  it('may be set beyond its limits by the task itself', () => {
    expect(validateExperiment(offering(pressing({ set: { dropMs: 500 } })))).toEqual([])
  })

  it('may count from the next trial on, where there are trials', () => {
    const next = ofSetting((setting) => { setting.applies = 'nextTrial' })
    expect(validateExperiment(offering(next))).toEqual([])
    expect(validateExperiment(offering(ofSetting((setting) => { setting.applies = 'atOnce' })))).toEqual([])
    check(offering(ofSetting((setting) => { setting.applies = 'next' })), `TM105 ${V}/setting/applies`,
      { meant: 'nextTrial', fix: 'repairs', says: /must be "atOnce" or "nextTrial", not "next"\.$/ })
    const restless = (applies: Json) => hallway(({ file, task, states }) => {
      file.version = '1.1'
      task.variables = { restS: { initial: 2, setting: { label: 'Rest', min: 1, max: 9, ...applies } } }
      states.rest = { entry: [{ timer: { start: 't', duration: { var: 'restS' } } }], on: { 'timer:t': [{ goto: 'rest' }] } }
      task.stateMachine = { initial: 'rest', states: { rest: states.rest } }
      delete task.end
    })
    expect(validateExperiment(restless({}))).toEqual([])
    const { severity } = check(restless({ applies: 'nextTrial' }), 'TM306 /task/variables/restS/setting/applies', {
      fix: 'repairs', says: /^A change of the setting "Rest" counts from the next trial on, but no action starts a trial/,
    })
    expect(severity).toBe('warning')
  })

  it('that only gives a time its length can do so from 0 on', () => {
    const file = (min: number) => offering(({ task, states }) => {
      task.variables.wait = { initial: 60, setting: { label: 'Longest trial', unit: 's', min, max: 600 } }
      states.run.entry.find((action: Json) => action.timer).timer.duration = { var: 'wait' }
    })
    expect(validateExperiment(file(0))).toEqual([])
    expect(places(validateExperiment(file(-1)))).toEqual([
      expect.stringMatching(/^TM306 \/task\/stateMachine\/states\/run\/entry\/\d\/timer\/duration\/var$/),
    ])
  })
})

describe('a button', () => {
  each([
    ['that does nothing', pressing(), `TM306 ${B}/do`,
      { fix: 'none', says: /^The button "extra" does nothing when it is pressed: it needs at least one action\.$/ }],
    ['without actions', ({ task }) => { delete task.buttons.extra.do }, `TM104 ${B}`, { says: /has no "do"/ }],
    ['without a label', ({ task }) => { delete task.buttons.extra.label }, `TM104 ${B}`, { says: /has no "label"/ }],
    ['with its actions under another name', ({ task }) => {
      const { label, do: actions } = task.buttons.extra
      task.buttons.extra = { label, actions }
    }, `TM103 ${B}/actions`, { meant: 'do', fix: 'repairs' }],
    ['that is to go to a state', ({ task }) => { task.buttons.extra.goto = 'iti' }, `TM103 ${B}/goto`,
      { fix: 'repairs' }],
    ['with a name of two words', ({ task }) => { task.buttons = { 'extra drop': task.buttons.extra } },
      'TM105 /task/buttons/extra drop', { fix: 'repairs', says: /cannot be the name of a button/ }],
    ['whose name another has but for its letters\' case',
      ({ task }) => { task.buttons.Extra = structuredClone(task.buttons.extra) }, 'TM202 /task/buttons/Extra'],
    ['with a misspelt action', pressing({ rewrd: { durationMs: 40 } }), `TM103 ${B}/do/0/rewrd`,
      { meant: 'reward', fix: 'repairs' }],
    ['with an action of a later version', pressing({ setCue: 'a' }), `TM106 ${B}/do/0/setCue`],
    ['that sets a misspelt variable', pressing({ set: { dropM: 40 } }), `TM201 ${B}/do/0/set/dropM`,
      { meant: 'dropMs', fix: 'repairs', says: /^"set" of button "extra" refers to the variable "dropM"/ }],
    ['that sets a variable to what it cannot be', pressing({ set: { choice: 'middle' } }),
      `TM304 ${B}/do/0/set/choice`],
    ['that goes to a spawn point that is not there', pressing({ teleport: 'strat' }), `TM201 ${B}/do/0/teleport`,
      { meant: 'start', fix: 'repairs' }],
    ['that gives nothing', pressing({ reward: { durationMs: 0 } }), `TM105 ${B}/do/0/reward/durationMs`],
    ['that starts a timer for which nobody waits', pressing({ timer: { start: 'pause', duration: 2 } }),
      `TM303 ${B}/do/0/timer/start`],
    ['that reads a factor, where there is a time before the first trial', (parts) => {
      const { states, task } = parts
      states.wait = { entry: [{ timer: { start: 'go', duration: 5 } }], on: { 'timer:go': [{ goto: 'iti' }] } }
      task.stateMachine.initial = 'wait'
      pressing({ reward: { durationMs: { factor: 'rewardMs' } } })(parts)
    }, `TM306 ${B}/do/0/reward/durationMs/factor`, {
      says: /^Button "extra" reads the factor "rewardMs", and it can come to that before the first trial has started/,
    }],
  ])

  it('is all that starts a timer that a state waits for; one that cannot be read may do it, too', () => {
    const waiting = (...actions: Json[]) => places(validateExperiment(offering((parts) => {
      parts.states.run.on['timer:end'] = [{ goto: 'iti' }]
      pressing(...actions)(parts)
    })))
    expect(waiting({ freeze: true })).toEqual(['TM303 /task/stateMachine/states/run/on/timer:end'])
    expect(waiting({ timer: { start: 'end', duration: 0 } })).toEqual([])
    expect(waiting({ timer: ['end', 5] })).toEqual([`TM105 ${B}/do/0/timer`])
  })

  it('is part of a task that is written in the file, not in code', () => {
    const file = offering(({ file: { task } }) => {
      for (const key of Object.keys(task)) if (key !== 'buttons') delete task[key]
      task.script = 'track.py'
    })
    expect(places(validateExperiment(file))).toEqual(['TM104 /task', 'TM103 /task/script'])
  })
})

describe('in an experiment with several worlds, a button', () => {
  const ofContexts = (change: (task: Json, file: Json) => void): Json => {
    const file = contexts()
    change(file.task, file)
    return file
  }

  it('needs its spawn points in all of them: it can be pressed in every one', () => {
    const file = ofContexts((task) => { task.buttons.again.do[0].teleport = 'middle' })
    check(file, 'TM201 /task/buttons/again/do/0/teleport', {
      says: /^Button "again" teleports to the spawn point "middle", but the task can be in the worlds "familiar" and "rest" then/,
    })
  })

  it('needs the parameters that it reads there, too', () => {
    const file = ofContexts((task) => {
      task.buttons.again.do = [{ timer: { start: 'limit', duration: { param: 'restS' } } }]
    })
    expect(places(validateExperiment(file))).toEqual(['TM306 /worlds/familiar/taskParams', 'TM306 /worlds/novel/taskParams'])
    expect(validateExperiment(file)[0]!.message).toMatch(/but button "again" reads it there\.$/)
  })

  it('can be all that leads to a world', () => {
    const add = (task: Json, file: Json) => {
      file.worlds.dark = { fall: 'none', objects: [], spawns: { start: { position: [0, 0, 0] } }, taskParams: { rewardMs: 50 } }
      task.record.perTrial = ['laps']
    }
    expect(places(validateExperiment(ofContexts(add)))).toEqual(['TM307 /worlds/dark'])
    const pressed = ofContexts((task, file) => {
      add(task, file)
      task.buttons.dark = { label: 'Lights off', do: [{ switchWorld: 'dark' }] }
    })
    // It is reached now, in every state: also in one that then switches to a spawn point of its own world
    expect(places(validateExperiment(pressed)).filter(at => at.startsWith('TM307'))).toEqual([])
  })

  it('is not pressed in a world that the task only passes through', () => {
    const file = ofContexts((task, { worlds }) => {
      // From the rest a cut leads back to the familiar track by way of the novel one
      const back = { do: [{ switchWorld: 'familiar' }], goto: 'next' }
      task.stateMachine = {
        initial: 'next',
        states: {
          next: { entry: [{ timer: { start: 'limit', duration: 5 } }], on: { 'timer:limit': [{ do: [{ switchWorld: 'novel' }], goto: 'through' }] } },
          through: { on: { 'world:switched': [back] } },
        },
      }
      worlds.familiar.spawns.door = { position: [0, 0, 0] }
      delete worlds.rest
      delete task.record
      delete task.variables.lately
      delete task.variables.goalAtCm.setting.applies // no trial starts
      task.buttons.again.do = [{ teleport: 'door' }]
    })
    expect(places(validateExperiment(file)).filter(at => !at.startsWith('TM504'))).toEqual([])
  })

  it('that switches in a state that is never left does not say that the state forgets a switch of its own', () => {
    const file = ofContexts((task) => {
      task.stateMachine = { initial: 'stop', states: { stop: {} } }
      task.buttons.again.do = [{ switchWorld: { world: 'rest', transition: { type: 'blank', duration: 2 } } }]
      delete task.record
    })
    expect(places(validateExperiment(file))).toContain('TM302 /task/stateMachine/states/stop')
  })
})
