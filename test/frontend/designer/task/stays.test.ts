// The check of switches that keep the animal's place (src/designer/task/stays.ts): where the animal can be when the task
// comes to one, and how much of that has no room in the other world.
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { DEFAULT_RIG } from '../../../../src/designer/analysis/index.ts'
import { createChecks } from '../../../../src/designer/app/checks.ts'
import { letGo } from '../../../../src/designer/core/edges.ts'
import { lintStays } from '../../../../src/designer/task/stays.ts'
import type { Action, ExperimentFile, SceneNode, State, World } from '../../../../src/experiment/types.ts'

const wall = (id: string, from: [number, number], to: [number, number]): SceneNode => ({ type: 'wall', id, from, to, height: 10, thickness: 1 })
const floor = (id = 'floor', x = 0, wide = 20, z = 0, deep = 100): SceneNode =>
  ({ type: 'box', id, size: [wide, 1, deep], position: [x, -0.5, z] })

/** A corridor 20 cm wide (19 between its walls) and 100 long, from z = 50 to -50, with a door across it at z = 0, or without. */
const corridor = (more: SceneNode[] = [], changes: Partial<World> = {}): World => ({
  fall: 'none',
  spawns: { start: { position: [0, 0, 40] }, end: { position: [0, 0, -40] } },
  zones: { near: { position: [0, 5, 5], size: [20, 10, 10] }, far: { position: [0, 5, -45], size: [20, 10, 10] } },
  objects: [
    floor(), wall('left', [-10, 50], [-10, -50]), wall('right', [10, 50], [10, -50]), wall('back', [-10, 50], [10, 50]),
    wall('front', [-10, -50], [10, -50]), ...more,
  ],
  ...changes,
})
const door = wall('door', [-10, 0], [10, 0])
const keeps = (world: string, more = {}) => ({ switchWorld: { world, keep: 'pose' as const, ...more } })

function experiment(states: Record<string, State>, worlds: Record<string, World> = { open: corridor(), shut: corridor([door]) }): ExperimentFile {
  const initial = Object.keys(states)[0]!
  return {
    format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: Object.keys(worlds)[0]!, worlds,
    task: { stateMachine: { initial, states } },
  }
}
function check(file: ExperimentFile) {
  const { worlds, diagnostics } = compileExperiment(file, { rapierVersion: '0.14.0' })
  expect(diagnostics.filter(d => d.severity === 'error')).toEqual([])
  return lintStays(file, worlds, DEFAULT_RIG)
}
const said = (file: ExperimentFile) => check(file).map(({ severity, message }) => `${severity}: ${message}`)

/** Five seconds after the task has begun: the animal can be anywhere. */
const anywhere = (...actions: Action[]): Record<string, State> =>
  ({ run: { entry: [{ timer: { start: 't', duration: 5 } }], on: { 'timer:t': [{ do: actions }] } } })
const block = (id: string, x: number, z: number, wide = 6): SceneNode => ({ type: 'box', id, size: [wide, 10, wide], position: [x, 5, z] })

describe('a switch that keeps the place', () => {
  it('is remarked on where a door closes on the animal: how much of the floor that is, what is in the way, where it goes', () => {
    // 1 cm of door and 0.48 on both sides of it, of the 98 cm of the corridor where the animal can be
    expect(check(experiment(anywhere(keeps('shut'))))).toEqual([{
      severity: 'info', code: 'TM420', pointer: '/task/stateMachine/states/run/on/timer:t/0/do/0', related: ['/worlds/shut/objects/5'],
      message: 'At 2 % of the places where the animal can be when "open" changes into "shut", "door" is in its way, '
        + 'so it is put on spawn point "start".',
    }])
  })

  it('is as good as any where nothing is in the way', () => {
    const worlds = { shut: corridor([door]), open: corridor(), dark: corridor([], { environment: { background: '#000000' } }) }
    // through the door that opens, and into the same corridor with another look
    expect(said(experiment(anywhere(keeps('open'), keeps('dark')), worlds))).toEqual([])
    // and nobody is asked about a switch to a spawn point
    expect(said(experiment(anywhere({ switchWorld: 'shut' })))).toEqual([])
  })

  it('is a warning if the animal has no room at most places, with what to do', () => {
    const aside = corridor([], { objects: [floor('floor', 30)], spawns: { start: { position: [30, 0, 0] }, end: { position: [30, 0, 40] } } })
    expect(said(experiment(anywhere(keeps('b', { spawn: 'end' })), { a: corridor(), b: aside }))).toEqual([
      'warning: At 100 % of the places where the animal can be when "a" changes into "b", it has no floor, so it is put on '
      + 'spawn point "end". Build the two worlds in the same place, or let it arrive at a spawn point.',
    ])
  })

  it('counts a floor that is lower where the animal can fall onto it', () => {
    const lower = (fall: World['fall']) => corridor([], { fall, objects: [
      floor('upper', 0, 20, 30, 40), { type: 'box', id: 'lower', size: [20, 1, 60], position: [0, -10.5, -20] },
    ] })
    expect(said(experiment(anywhere(keeps('b')), { a: corridor(), b: lower('gravity') }))).toEqual([])
    expect(said(experiment(anywhere(keeps('b')), { a: corridor(), b: lower('none') }))[0])
      .toMatch(/^warning: At 60 % of the places .* it has no floor,/)
  })

  it('names what is in the way most first, and says if there is no floor either', () => {
    const full = corridor([block('small', -5, 30, 3), block('large', 0, 0, 12), block('middle', 5, 20)], { objects: [
      floor('floor', 0, 20, 20, 60), block('small', -5, 30, 3), block('large', 0, 0, 12), block('middle', 5, 20), block('fourth', -5, 15, 2),
    ] })
    const [found] = check(experiment(anywhere(keeps('b')), { a: corridor(), b: full }))
    expect(found!.message).toContain('"large", "middle" and 2 more are in its way or it has no floor, so')
    expect(found!.related).toEqual([2, 3, 1, 4].map(i => `/worlds/b/objects/${i}`))
  })
})

it('no switch between a world and its copy is anything to talk about, in any of the ready-made designs', () => {
  const folder = new URL('../../../../public/experiments/', import.meta.url)
  const ids = readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
  expect(ids.length).toBeGreaterThan(20)
  for (const id of ids) {
    const file: ExperimentFile = JSON.parse(readFileSync(new URL(`${id}/${id}.experiment.json`, folder), 'utf8'))
    // The task here has none of its settings, so no side of a zone can follow one
    for (const variable of Object.keys(file.task?.variables ?? {})) letGo(file, variable)
    const [world] = Object.values(file.worlds)
    expect([id, said(experiment(anywhere(keeps('copy')), { world: world!, copy: structuredClone(world!) }))]).toEqual([id, []])
  }
})

describe('where the animal can be', () => {
  /** What is said if only a block at a point of the corridor is in the way. */
  const withBlock = (states: Record<string, State>, z: number) =>
    said(experiment(states, { open: corridor(), shut: corridor([block('block', 0, z, 4)]) }))

  it('is at the border of the zone that it enters or leaves, on that side of it', () => {
    const enters: Record<string, State> = { run: { on: { 'enter:near': [{ do: [keeps('shut')] }] } } }
    const leaves: Record<string, State> = { run: { on: { 'exit:near': [{ do: [keeps('shut')] }] } } }
    // The zone is from z = 0 to 10; a run gets at most 7.05 cm past its border in the sample that crosses it
    expect([5, -8, 30].map(z => withBlock(enters, z).length)).toEqual([1, 0, 0])
    expect([5, -5, -12, 30].map(z => withBlock(leaves, z).length)).toEqual([0, 1, 0, 0])
  })

  it('is there still if something else is tried in the same moment, or if it is held', () => {
    const later = (...before: Action[]): Record<string, State> => ({
      run: { on: { 'enter:near': [{ do: [...before, { timer: { start: 't', duration: 2 } }], goto: 'wait' }] } },
      wait: { on: { 'timer:t': [{ do: [keeps('shut')] }] } },
    })
    const atOnce: Record<string, State> = { run: { on: { 'enter:near': [{ goto: 'next' }] } }, next: { always: [{ do: [keeps('shut')], goto: 'run' }] } }
    expect(withBlock(atOnce, 30)).toEqual([])
    expect(withBlock(later({ freeze: true }), 30)).toEqual([])
    expect(withBlock(later(), 30)).toHaveLength(1)
  })

  it('is looked at in every way in which the task can come to it, not only in the first', () => {
    const held = (event: string): State['on'] => ({ [event]: [{ do: [{ freeze: true }, { timer: { start: 't', duration: 2 } }], goto: 'wait' }] })
    const states: Record<string, State> = {
      run: { on: { ...held('enter:near'), ...held('enter:far') } }, wait: { on: { 'timer:t': [{ do: [keeps('shut'), { freeze: false }], goto: 'run' }] } },
    }
    expect([5, -45, 25].map(z => withBlock(states, z).length)).toEqual([1, 1, 0])
  })

  it('is anywhere when somebody presses a button, unless the task holds it', () => {
    const pressed = (states: Record<string, State>, z: number) => {
      const file = experiment(states, { open: corridor(), shut: corridor([block('block', 0, z, 4)]) })
      file.task!.buttons = { shut: { label: 'Shut the door', do: [{ display: 'on' }, keeps('shut')] } }
      return check(file).map(({ pointer }) => pointer)
    }
    const at = ['/task/buttons/shut/do/1']
    expect(pressed({ run: { entry: [{ freeze: false }] } }, -20)).toEqual(at)
    const held: Record<string, State> = { run: { entry: [{ teleport: 'end' }, { freeze: true }] } }
    expect([pressed(held, -20), pressed(held, -40)]).toEqual([[], at])
    // Where the task goes on at once nobody can press anything
    expect(pressed({ run: { always: [{ do: [keeps('shut')], goto: 'over' }] }, over: {} }, 40)).toContain('/task/stateMachine/states/run/always/0/do/0')
  })

  it('is where it was if the world changes around it a second time meanwhile, by the zone of the first', () => {
    const states = (held: boolean): Record<string, State> => ({
      run: { on: { 'enter:near': [{ do: [...held ? [{ freeze: true }] : [], keeps('dark'), { timer: { start: 't', duration: 2 } }], goto: 'wait' }] } },
      wait: { on: { 'timer:t': [{ do: [keeps('shut')] }] } },
    })
    const ways = (held: boolean, z: number) => said(experiment(states(held), {
      // The zone is one that the dark world has not, or somewhere else
      open: corridor(), dark: corridor([], { zones: z === 30 ? { near: { position: [0, 5, 30], size: [20, 10, 10] } } : {} }),
      shut: corridor([block('block', 0, z, 4)]),
    }))
    expect([ways(true, 5).length, ways(true, 30).length, ways(false, 30).length]).toEqual([1, 0, 1])
  })

  it('is on the spawn point to which it is put before', () => {
    const states = anywhere({ teleport: 'end' }, keeps('shut'))
    expect(withBlock(states, 30)).toEqual([])
    expect(withBlock(states, -40)).toEqual([expect.stringMatching(/^warning: At 100 % of the places .* "block" is in its way/)])
  })

  it('is said once, however many states do the same', () => {
    const switches = { 'enter:near': [{ do: [keeps('shut')] }] }
    const file = experiment({ run: { on: { ...switches, 'enter:far': [{ goto: 'back' }] } }, back: { on: switches } },
      { open: corridor(), shut: corridor([block('block', 0, 5, 4)]) })
    const found = check(file)
    expect(found).toHaveLength(1)
    expect(found[0]!.pointer).toBe('/task/stateMachine/states/run/on/enter:near/0/do/0')
    expect(found[0]!.related).toEqual(['/task/stateMachine/states/back/on/enter:near/0/do/0', '/worlds/shut/objects/5'])
  })

  it('is looked at in every world out of which the task can come, and into every one to which it can go', () => {
    const worlds = {
      a: corridor([], { taskParams: { next: 'b' } }), b: corridor([block('one', 0, 30, 4)], { taskParams: { next: 'c' } }),
      c: corridor([block('two', 0, -20, 4)], { taskParams: { next: 'a' } }),
    }
    const ways = (file: ExperimentFile) => said(file).map(text => /"(\w)" changes into "(\w)", "(\w+)"/.exec(text)!.slice(1).join(' '))
    // Every world names the next one
    const states = anywhere({ switchWorld: { world: { param: 'next' }, keep: 'pose' } })
    expect(ways(experiment(states, worlds))).toEqual(['a b one', 'b c two'])
    // A variable can name any that is in its list
    const file = experiment(anywhere({ switchWorld: { world: { var: 'context' }, keep: 'pose' } }), worlds)
    file.task!.variables = { context: { enum: ['b', 'c'], initial: 'b' } }
    expect(ways(file)).toEqual(['a b one', 'a c two', 'b c two', 'c b one'])
  })
})

describe('a zone behind a door', () => {
  /** The zones that the checks of the designer call out of reach. */
  function outOfReach(states: Record<string, State>, worlds: Record<string, World>): string[] {
    const file = experiment(states, worlds), checks = createChecks()
    const { worlds: compiled } = compileExperiment(file, { rapierVersion: '0.14.0' })
    while (checks.step(file, compiled, file.initialWorld));
    return checks.found(file, compiled).filter(({ code }) => code === 'TM413').map(({ pointer }) => pointer)
  }
  /** A zone in front of the door, and one behind it. */
  const zones: World['zones'] = { before: { position: [0, 5, 20], size: [20, 10, 10] }, far: { position: [0, 5, -45], size: [20, 10, 10] } }
  const spawns: World['spawns'] = { start: { position: [0, 0, 40] } }
  const shut = corridor([door], { zones, spawns }), open = corridor([], { zones, spawns })
  const opens = (event: string): Record<string, State> => ({ run: { on: { [event]: [{ do: [keeps('open')] }] } } })
  const back = { do: [{ switchWorld: 'shut' } as Action] }

  it('is not out of reach if the door opens before the animal, whatever takes it back', () => {
    expect(outOfReach(opens('enter:before'), { shut, open })).toEqual([])
    expect(outOfReach({ run: { on: { ...opens('enter:before').run!.on, 'enter:far': [back] } } }, { shut, open })).toEqual([])
  })
  it('is, if the door opens only there, or the other world has it shut, too, or begins anew', () => {
    const far = ['/worlds/shut/zones/far']
    expect(outOfReach(opens('enter:far'), { shut, open })).toEqual(far)
    expect(outOfReach(opens('enter:before'), { shut, open: structuredClone(shut) })).toEqual([...far, '/worlds/open/zones/far'])
    expect(outOfReach({ run: { on: { 'enter:before': [{ do: [{ switchWorld: 'open' }] }] } } }, { shut, open })).toEqual(far)
  })
  it('is not out of reach behind a second door that opens after the first, and is if that stays shut', () => {
    const second = wall('second', [-10, -30], [10, -30]), middle = { position: [0, 5, -15] as [number, number, number], size: [20, 10, 10] as [number, number, number] }
    const more = { zones: { ...zones, middle }, spawns }
    const worlds = { shut: corridor([door, second], more), half: corridor([second], more), open: corridor([], more) }
    expect(outOfReach({ run: { on: { 'enter:before': [{ do: [keeps('half')] }], 'enter:middle': [{ do: [keeps('open')] }] } } }, worlds)).toEqual([])
    expect(outOfReach({ run: { on: { 'enter:before': [{ do: [keeps('half')] }] } } }, worlds)).toEqual(['/worlds/shut/zones/far'])
  })
  it('is not out of reach behind the second door of a lock, which opens as the first one shuts behind the animal', () => {
    const second = wall('second', [-10, -30], [10, -30]), middle = { position: [0, 5, -15] as [number, number, number], size: [20, 10, 10] as [number, number, number] }
    const more = { zones: { ...zones, middle }, spawns }, worlds = { before: corridor([second], more), after: corridor([door], more) }
    expect(outOfReach({ run: { on: { 'enter:middle': [{ do: [keeps('after')] }] } } }, worlds)).toEqual([])
    // Back to the first world with the animal where it is, on the other side of its wall
    const back = { on: { 'enter:far': [{ do: [keeps('before')], goto: 'run' }] } }
    expect(outOfReach({ run: { on: { 'enter:middle': [{ do: [keeps('after')], goto: 'back' }] } }, back }, worlds)).toEqual([])
  })
  it('is, if only the spawn point of the other world lies behind the wall, to which no switch takes the animal', () => {
    const behind = corridor([door], { zones, spawns: { start: { position: [0, 0, -30] } } })
    expect(outOfReach(opens('enter:before'), { shut, open: behind })).toEqual(['/worlds/shut/zones/far'])
  })
  it('is in every world, if a door opens and shuts again before another wall that stays', () => {
    const second = wall('second', [-10, -30], [10, -30]), more = { zones, spawns }
    const goes: Record<string, State> = { run: { on: { 'enter:before': [{ do: [keeps('open')] }], 'exit:before': [{ do: [keeps('shut')] }] } } }
    expect(outOfReach(goes, { shut: corridor([door, second], more), open: corridor([second], more) })).toEqual(['/worlds/shut/zones/far', '/worlds/open/zones/far'])
    expect(outOfReach(goes, { shut, open })).toEqual([])
  })
})
