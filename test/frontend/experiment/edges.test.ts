// Zones with sides that stand where a setting says (src/experiment/edges.ts; ADR-0005, Amendment 2026-12-30), and the
// timers of so many ms that came with them: what a file can say, what does not fit together in it, and that what
// passes the checks is a box for all that an operator can choose.
import { describe, expect, it } from 'vitest'
import { boxWith } from '../../../src/experiment/edges.ts'
import { formatExperiment, neededVersion, readExperiment, validateExperiment } from '../../../src/experiment/index.ts'
import type { Zone } from '../../../src/experiment/index.ts'
import { check, createRandom, hallway, places } from './helpers.ts'
import type { Case, Change, Json } from './helpers.ts'

const SETTING = { label: 'Trial ends at', unit: 'cm', min: 20, max: 90, applies: 'nextTrial' }
/** The hallway of the ADR, whose trials end where a setting says, ahead and behind. */
const lined = (change: Change = () => {}): Json => hallway((parts) => {
  const { file, world, task } = parts
  file.version = '1.1'
  task.variables = { endCm: { initial: 70, setting: { ...SETTING } } }
  world.zones = {
    endNorth: { position: [0, 5, 85], size: [40, 10, 30], edges: { '-z': { var: 'endCm' } } },
    endSouth: { position: [0, 5, -85], size: [40, 10, 30], edges: { '+z': { var: 'endCm', times: -1 } } },
  }
  change(parts)
})
const N = 'W/zones/endNorth', V = '/task/variables/endCm'
const each = (cases: readonly Case[]) => it.each(cases)('%s', (_, change, at, expected) => {
  const file = lined(change), { code } = check(file, at, expected)
  if (!code.startsWith('TM1')) expect(readExperiment(JSON.stringify(file)).file).toEqual(file)
})
const ofNorth = (change: (zone: Json) => void): Change => ({ world }) => { change(world.zones.endNorth) }

describe('a side of a zone that a setting moves', () => {
  it('is right, makes the file one of 1.1, and is written on one line', () => {
    const file = lined()
    expect(validateExperiment(file)).toEqual([])
    expect(neededVersion(file)).toBe('1.1')
    const text = formatExperiment(file)
    expect(text).toContain('"edges": { "+z": { "var": "endCm", "times": -1 } }')
    expect(readExperiment(text).file).toEqual(file)
    check({ ...file, version: '1.0' }, 'TM107 /version', { fix: 'repairs', says: /"edges" in a zone/ })
  })

  it('uses its variable: that is not idle, and one that is misspelt is told as any other name', () => {
    check(lined(({ task }) => { task.variables.lineCm = task.variables.endCm; delete task.variables.endCm }),
      'TM201 W/zones/endNorth/edges/-z/var', { says: /^"-z" of zone "endNorth" and 1 other place refer to the variable "endCm"/ })
    check(lined(ofNorth((zone) => { zone.edges['-z'].var = 'endcm' })), `TM201 ${N}/edges/-z/var`, { meant: 'endCm', fix: 'repairs' })
    expect(places(validateExperiment(lined(({ world }) => {
      for (const zone of Object.values(world.zones) as Json[]) delete zone.edges
    })))).toEqual(['TM504 /task/variables/endCm'])
  })

  each([
    ['of a zone that is turned', ofNorth((zone) => { zone.yaw = 30 }), `TM405 ${N}/yaw`, {
      fix: 'repairs', says: /^Zone "endNorth" is turned by 30°, and only a zone that is not turned can have "edges"/,
    }],
    ['at another place than "position" and "size" say', ofNorth((zone) => { zone.position[2] = 80 }), `TM405 ${N}/edges/-z`, {
      fix: 'repairs',
      says: /^The side "-z" of zone "endNorth" belongs at z = 70, where the setting "Trial ends at" has it at first \(70\), but "position" and "size" put it at 65\.$/,
    }],
    ['under a key that does not say which one', ofNorth((zone) => { zone.edges.z = { var: 'endCm' } }), `TM103 ${N}/edges/z`],
    ['without a variable', ofNorth((zone) => { zone.edges['-z'] = { times: 1 } }), `TM104 ${N}/edges/-z`, { says: /has no "var"/ }],
    ['by a number that is none', ofNorth((zone) => { zone.edges['-z'].times = 'twice' }), `TM105 ${N}/edges/-z/times`, {}],
    ['of no side', ofNorth((zone) => { zone.edges = {} }), `TM105 ${N}/edges`, { says: /such as \{"-x": \{"var": "trialEndCm"\}\}/ }],
  ])

  it('can only be moved by an operator, and let go of', () => {
    const plain = lined(({ task }) => { delete task.variables.endCm.setting })
    const found = validateExperiment(plain)
    expect(places(found)).toEqual(['TM405 /worlds/hallway/zones/endNorth/edges/-z/var', 'TM405 /worlds/hallway/zones/endSouth/edges/+z/var'])
    expect(found[0]!.message).toBe('The side "-z" of zone "endNorth" follows the variable "endCm", which is no setting: only a number '
      + 'that the operator can set moves a zone.')
    expect(found[0]!.fix!.patch).toEqual([{ op: 'remove', path: '/worlds/hallway/zones/endNorth/edges' }])
    const setByTask = lined(({ states }) => { states.run.entry.push({ set: { endCm: 60 } }) })
    const says = validateExperiment(setByTask)
    expect(places(says)).toEqual(places(found))
    expect(says[0]).toMatchObject({
      message: expect.stringMatching(/which an action of the task sets: only the operator can move a zone\.$/),
      related: ['/task/stateMachine/states/run/entry/1/set/endCm'],
    })
    // Nor by a button of the experiment, which does what the task does
    const byButton = lined(({ task }) => { task.buttons = { near: { label: 'Near', do: [{ set: { endCm: 30 } }] } } })
    expect(places(validateExperiment(byButton))).toEqual(places(found))
  })

  it('has to leave a box for every value there can be, and says for which it does not', () => {
    const far = lined(({ task }) => { task.variables.endCm.setting.max = 100 })
    const found = validateExperiment(far)
    expect(places(found)).toEqual(['TM405 /worlds/hallway/zones/endNorth/edges/-z', 'TM405 /worlds/hallway/zones/endSouth/edges/+z'])
    expect(found[1]!.message).toBe('Zone "endSouth" would be no box with "Trial ends at" at 100: its side "+z" would then stand at z = -100, on or '
      + 'beyond the opposite one. It has to be a box for all that the operator can choose, 20 to 100 cm.')
    expect(found[1]!.related).toEqual([`${V}/setting`])
  })

  it('of an experiment without a task has nothing to follow', () => {
    const file = lined(({ file: whole }) => { delete whole.task })
    expect(places(validateExperiment(file))).toEqual(['TM201 /worlds/hallway/zones/endNorth/edges/-z/var', 'TM201 /worlds/hallway/zones/endSouth/edges/+z/var'])
  })

  it('may have its opposite one follow, too, the same setting or another', () => {
    const both = (max: number) => lined(({ world, task }) => {
      task.variables.wideCm = { initial: 10, setting: { label: 'Width', min: 2, max } }
      world.zones = {
        ...world.zones,
        middle: { position: [0, 5, 0], size: [20, 10, 20], edges: { '-x': { var: 'wideCm', times: -1 }, '+x': { var: 'wideCm' } } },
        between: { position: [0, 5, 40], size: [40, 10, 60], edges: { '-z': { var: 'wideCm' }, '+z': { var: 'endCm' } } },
      }
    })
    expect(validateExperiment(both(19))).toEqual([])
    const [far, ...others] = validateExperiment(both(20))
    expect(others).toEqual([])
    expect(far!.message).toContain('would be no box with "Width" at 20 and "Trial ends at" at 20')
  })
})

describe('the box of a zone with sides that move', () => {
  it('stands where the values say, with numbers as a person writes them', () => {
    const zone: Zone = { position: [0, 5, -85], size: [40, 10, 30], edges: { '+z': { var: 'endCm', times: -1 } } }
    expect(boxWith(zone, () => 52.3)).toEqual({ position: [0, 5, -76.15], size: [40, 10, 47.7] })
    expect(boxWith(zone, () => 70)).toEqual({ position: zone.position, size: zone.size })
    expect(boxWith(zone, () => undefined)).toEqual({ position: zone.position, size: zone.size })
  })

  it('passes the checks if and only if it is one for every value of its settings', () => {
    const { next, pick } = createRandom(5)
    let boxes = 0, others = 0
    for (let n = 0; n < 400; n++) {
      const settings = Object.fromEntries(['a', 'b'].map((id) => {
        const min = Math.round(next() * 40), max = min + 1 + Math.round(next() * 40)
        return [id, { initial: min + Math.round(next() * (max - min)), setting: { label: id, min, max } }]
      }))
      const sides = pick([['+x'], ['-x', '+x'], ['-x', '+z'], ['-z', '+x', '+z']] as const)
      const edges = Object.fromEntries(sides.map(side => [side, { var: pick(['a', 'b']), times: pick([1, -1, 0.5, 2]) }]))
      const zone: Zone = { position: [Math.round(next() * 100) - 50, 5, Math.round(next() * 100) - 50], size: [30, 10, 30], edges }
      const file = lined(({ world, task }) => {
        world.zones = { ...world.zones, moved: zone }
        Object.assign(task.variables, settings)
        // An editor puts the sides to where they start; a zone that is none then is a mistake of its own
        const box = boxWith(zone, id => task.variables[id]?.initial)
        if (box.size.every(extent => extent > 0)) Object.assign(zone, box)
      })
      const written = file.worlds.hallway.zones.moved as Zone
      const values = [0, 1, 2, 3].map(i => ({ a: settings.a!.setting[i & 1 ? 'max' : 'min'], b: settings.b!.setting[i & 2 ? 'max' : 'min'] }))
      const isBox = values.every(chosen => boxWith(written, id => chosen[id as 'a' | 'b']).size.every(extent => extent > 0))
      const found = validateExperiment(file).filter(({ code, pointer }) => code === 'TM405' && pointer.includes('/moved/'))
      expect(found.length, JSON.stringify([written, settings])).toBe(isBox ? 0 : 1)
      if (isBox) boxes++
      else others++
    }
    expect(Math.min(boxes, others)).toBeGreaterThan(40)
  })
})

describe('a timer of so many ms', () => {
  const S = 'S/interTrial/entry/3/timer'
  const timed = (timer: Json): Change => ({ states }) => { states.interTrial.entry[3] = { timer } }
  it('is right, with a number or where to read it, and of format 1.1', () => {
    for (const durationMs of [70, 0, { var: 'endCm' }]) expect(validateExperiment(lined(timed({ start: 'iti', durationMs })))).toEqual([])
    const file = hallway(timed({ start: 'iti', durationMs: 70 }))
    check(file, 'TM107 /version', { fix: 'repairs', says: /it uses "durationMs" in a timer, which came with format 1\.1\.$/ })
  })
  each([
    ['and of so many seconds', timed({ start: 'iti', duration: 2, durationMs: 70 }), `TM105 ${S}`, {
      fix: 'none', says: /has both "duration" and "durationMs"; only one of them can say how long the timer runs\.$/,
    }],
    ['below 0', timed({ start: 'iti', durationMs: -1 }), `TM105 ${S}/durationMs`, { says: /must be a number of milliseconds, or where to read it/ }],
    ['that is stopped', timed({ cancel: 'iti', durationMs: 5 }), `TM105 ${S}`, {}],
    ['that a variable gives which is none', (parts) => {
      parts.task.variables.much = { initial: 'much' }
      timed({ start: 'iti', durationMs: { var: 'much' } })(parts)
    }, `TM306 ${S}/durationMs/var`, { says: /it needs a number of milliseconds, 0 or more\.$/ }],
  ])
})
