// Link protocol v1 (protocol/v1/SPEC.md), JavaScript side: src/protocol/validate.js accepts every
// example in protocol/v1/examples and reports exactly the problems that
// protocol/v1/examples/expected-errors.json lists for each malformed one. The Python validator is
// held to the same file (test/backend/test_link_protocol.py), so both report the same problems.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import { schemaErrors } from '../../../src/experiment/schema.ts'
import { LONGEST_NAME } from '../../../src/experiment/types.ts'
import { PHASE1_ACTIONS } from '../../../src/experiment/vocabulary.generated.ts'
import {
  HEARTBEAT_MS,
  isLinkMessage,
  LINK_MESSAGE_TYPES,
  LINK_SCHEMAS,
  linkErrors,
  parseLinkMessage,
  WATCHDOG_MS
} from '../../../src/protocol/validate.js'
import type { LinkIssue } from '../../../src/protocol/validate.js'

const PROTOCOL = fileURLToPath(new URL('../../../protocol/v1/', import.meta.url))
const EXAMPLES = join(PROTOCOL, 'examples')

interface ExpectedCase {
  why: string
  issues: { path: string; keyword: string }[]
}
const EXPECTED: Record<string, ExpectedCase> = JSON.parse(
  readFileSync(join(EXAMPLES, 'expected-errors.json'), 'utf8')
).cases

const files = (dir: string, ext: string) =>
  readdirSync(join(EXAMPLES, dir)).filter((name) => name.endsWith(ext)).sort()
const valid = files('.', '.json').filter((name) => name !== 'expected-errors.json')
const read = (rel: string) => readFileSync(join(EXAMPLES, rel), 'utf8')
const pairs = (issues: LinkIssue[]) => issues.map(({ path, keyword }) => ({ path, keyword }))

describe('valid examples', () => {
  it.each(valid)('%s is valid and its file name starts with its type', (name) => {
    const text = read(name)
    const message = JSON.parse(text)
    expect(linkErrors(message)).toEqual([])
    expect(isLinkMessage(message)).toBe(true)
    expect(parseLinkMessage(text)).toEqual({ message, errors: [] })
    expect(name.replace(/\.json$/, '').split('--')[0]).toBe(message.type)
  })

  it('cover every message type, event kind and render report kind', () => {
    const messages = valid.map((name) => JSON.parse(read(name)))
    expect(new Set(messages.map((m) => m.type))).toEqual(new Set(LINK_MESSAGE_TYPES))
    const kinds = (type: string) =>
      new Set(messages.filter((m) => m.type === type).map((m) => m.data.kind))
    const schema = (id: string) => LINK_SCHEMAS.find((s) => s.$id.endsWith(id)) as any
    expect(kinds('event')).toEqual(
      new Set(schema('/event.schema.json').$defs.data.properties.kind.enum))
    expect(kinds('render.report')).toEqual(
      new Set(schema('/render.report.schema.json').$defs.data.properties.kind.enum))
  })

  it('carry no file path and no .py name in any string', () => {
    const strings: [string, string][] = []
    const walk = (value: unknown, key: string) => {
      if (typeof value === 'string') strings.push([key, value])
      else if (Array.isArray(value)) value.forEach((item) => walk(item, key))
      else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          strings.push([k, k])
          walk(v, k)
        }
      }
    }
    for (const name of valid) {
      const message = JSON.parse(read(name))
      // but for what an operator writes in a note, which only the log has (SPEC.md, section 13)
      if (message.data?.action?.note) message.data.action.note.text = 'any words'
      walk(message, '')
    }
    expect(strings.length).toBeGreaterThan(100)
    for (const [key, value] of strings) {
      expect(value, key).not.toMatch(/\\|[A-Za-z]:[\\/]|\/\/|\.py[cdow]?\b/i)
      // only a JSON Pointer (error data.path) and the protocol name hold a slash
      if (value.includes('/')) {
        expect(key === 'path' || value === 'three-maze/link', `${key}: ${value}`).toBe(true)
      }
    }
  })
})

describe('malformed examples', () => {
  const cases = [
    ...files('invalid', '.json').map((name) => `invalid/${name}`),
    ...files('invalid-text', '.txt').map((name) => `invalid-text/${name}`)
  ]

  it('are each listed in expected-errors.json, and every listed case exists', () => {
    expect(cases.sort()).toEqual(Object.keys(EXPECTED).sort())
    expect(cases.length).toBeGreaterThanOrEqual(50)
  })

  it.each(cases)('%s is rejected with exactly the listed problems', (rel) => {
    const text = read(rel)
    const result = parseLinkMessage(text)
    expect(result.message).toBeNull()
    expect(pairs(result.errors)).toEqual(EXPECTED[rel].issues)
    if (rel.startsWith('invalid/')) {
      expect(isLinkMessage(JSON.parse(text))).toBe(false)
      expect(pairs(linkErrors(JSON.parse(text)))).toEqual(EXPECTED[rel].issues)
    }
  })
})

describe('numbers that JSON cannot carry', () => {
  const heartbeat = (n: unknown) => ({ type: 'heartbeat', t: 5, data: { n } })

  it('are rejected where an object built in code holds them', () => {
    expect(linkErrors(heartbeat(Number.NaN))).toEqual([
      { path: '/data/n', keyword: 'type', message: 'must be a finite number' }
    ])
    expect(pairs(linkErrors(heartbeat(Number.POSITIVE_INFINITY)))).toEqual([
      { path: '/data/n', keyword: 'type' }
    ])
    const pose = JSON.parse(read('pose.batch.json'))
    pose.data.poses[1].yaw = Number.NEGATIVE_INFINITY
    expect(pairs(linkErrors(pose))).toEqual([{ path: '/data/poses/1/yaw', keyword: 'type' }])
    // ... also where other types than a number would do: the value has none of them
    const task = JSON.parse(read('event--variables.json'))
    for (const number of [Number.NaN, Number.POSITIVE_INFINITY]) {
      task.data.values.laps = number
      expect(pairs(linkErrors(task, { tolerant: true }))).toEqual([
        { path: '/data/values/laps', keyword: 'anyOf' },
        { path: '/data/values/laps', keyword: 'type' }
      ])
    }
  })

  it('include integers beyond 2^53 - 1 and fractions where whole microseconds are due', () => {
    expect(pairs(linkErrors(heartbeat(2 ** 53)))).toEqual([{ path: '/data/n', keyword: 'maximum' }])
    expect(pairs(linkErrors(heartbeat(1.5)))).toEqual([{ path: '/data/n', keyword: 'type' }])
    expect(linkErrors(heartbeat(2 ** 53 - 1))).toEqual([])
  })

  it('include integers too large for a double, which JSON.parse reads as Infinity', () => {
    // the Python validator must give the same answer (test_link_protocol.py)
    for (const digits of ['1' + '0'.repeat(400), '1'.repeat(5000), '-' + '1'.repeat(5000)]) {
      const text = `{"type": "heartbeat", "t": 5, "data": {"n": ${digits}}}`
      expect(pairs(parseLinkMessage(text).errors)).toEqual([{ path: '/data/n', keyword: 'type' }])
    }
  })
})

describe('text', () => {
  const error = (message: string) => ({ type: 'error', t: 5, data: { code: 'internal', message } })

  it('is one line: no control character and no line or paragraph separator', () => {
    for (const c of ['\n', '\u007f', '\u0085', '\u009f', '\u2028', '\u2029']) {
      expect(pairs(linkErrors(error(`a${c}b`))), JSON.stringify(c)).toEqual([
        { path: '/data/message', keyword: 'pattern' }
      ])
    }
    expect(linkErrors(error('a\u00a0b, (c) 1.5 \u00b5s'))).toEqual([])
  })
})

describe('tolerant receivers', () => {
  const newer = () => {
    const message = JSON.parse(read('event--zone-enter.json'))
    message.hint = 'from 1.1'
    message.data.speed_cm_s = 12.5
    return message
  }

  it('ignore properties a newer minor version may add, at any depth', () => {
    expect(pairs(linkErrors(newer()))).toEqual([
      { path: '', keyword: 'additionalProperties' },
      { path: '/data', keyword: 'unevaluatedProperties' }
    ])
    expect(linkErrors(newer(), { tolerant: true })).toEqual([])
    const sample = JSON.parse(read('sample.batch--v1-device.json'))
    sample.data.samples[0].t_host_us = 512340377
    expect(linkErrors(sample, { tolerant: true })).toEqual([])
    expect(parseLinkMessage(JSON.stringify(newer()), { tolerant: true }).errors).toEqual([])
  })

  it('still reject what the schemas forbid', () => {
    const message = newer()
    delete message.data.edge
    message.data.epoch = -1
    expect(pairs(linkErrors(message, { tolerant: true }))).toEqual([
      { path: '/data', keyword: 'required' },
      { path: '/data/epoch', keyword: 'minimum' }
    ])
  })
})

describe('the actions of a command', () => {
  /** Those that no experiment file has: the rig runtime's own, two of which are for a rehearsal, and the press of a button (SPEC.md section 13) */
  const OWN = ['note', 'mark', 'prime', 'press', 'drive', 'walker']
  const examples = valid.filter((name) => name.startsWith('command--'))
    .map((name) => JSON.parse(read(name)).data.action)
  const fromFile = examples.filter((action) => !OWN.includes(Object.keys(action)[0]!))
  const linkSays = (action: unknown) =>
    linkErrors({ type: 'command', t: 5, id: 'c7', data: { action } })
  const formatSays = (action: unknown) => schemaErrors('/$defs/action', action)

  it("are those of an experiment file and the runtime's own, each with an example", () => {
    const schema = LINK_SCHEMAS.find((s) => s.$id.endsWith('/command.schema.json')) as any
    const names = Object.keys(schema.$defs.action.properties).sort()
    expect(names).toEqual([...PHASE1_ACTIONS, ...OWN].sort())
    expect([...new Set(examples.flatMap((action) => Object.keys(action)))].sort()).toEqual(names)
    for (const action of fromFile) expect(formatSays(action), JSON.stringify(action)).toEqual([])
  })

  it('are written as there, whatever is taken out, put in or exchanged', () => {
    const random = createSplitMix64(20261225)
    const pick = <T>(list: readonly T[]): T => list[random.below(list.length)]!
    const pieces: unknown[] = [
      null, true, 0, -1, 2.5, '', 'on', 'start', 'two words', '1st', '#12345', '#0a0B0c', [], ['t'],
      { var: 'n' }, { var: 'n', param: 'p' }, { add: 1 }, { add: { var: 'n' } }, { type: 'cut' },
      { type: 'cut', duration: 1 }, { end: 'hit' }, { cancel: 't' }, { durationMs: 5 }, 'cut',
      'freeze', { world: 'b' }, 'b', 'a'.repeat(LONGEST_NAME)
    ]
    const keys = [...PHASE1_ACTIONS, 'durationMs', 'volumeUl', 'start', 'cancel', 'duration', 'end',
      'n', 'add', 'var', 'param', 'factor', 'world', 'spawn', 'transition', 'type', 'color', 'motion',
      'extra']
    /** The same with one thing changed somewhere in it */
    const changed = (value: unknown): unknown => {
      const isInside = typeof value === 'object' && value !== null && !Array.isArray(value)
      if (!isInside || random.below(4) === 0) return pick(pieces)
      const entries = Object.entries(value), at = random.below(entries.length + 1)
      if (at === entries.length) return { ...value, [pick(keys)]: pick(pieces) }
      const [key, inner] = entries[at]!
      if (random.below(4) === 0) return Object.fromEntries(entries.filter((_, i) => i !== at))
      return { ...value, [key]: changed(inner) }
    }
    let right = 0, wrong = 0
    for (let n = 0; n < 20_000; n++) {
      let action: any = pick(fromFile)
      for (let i = random.below(3); i >= 0; i--) action = changed(action)
      const isRight = !formatSays(action).length
      expect(!linkSays(action).length, JSON.stringify(action)).toBe(isRight)
      if (isRight) right++
      else wrong++
    }
    expect([right > 500, wrong > 5000]).toEqual([true, true])
  })

  it('carry no path in a value either, which an experiment file may have', () => {
    for (const value of ['a/b', 'C:\\data', 'run.py', 'two\nlines']) {
      expect(formatSays({ set: { cue: value } })).toEqual([])
      expect(pairs(linkSays({ set: { cue: value } }))).toEqual([
        { path: '/data/action/set/cue', keyword: 'anyOf' }
      ])
    }
  })
})

describe('protocol constants', () => {
  it('heartbeat every 20 ms, at least five per 100 ms watchdog window (SPEC.md section 6)', () => {
    expect(HEARTBEAT_MS).toBe(20)
    expect(WATCHDOG_MS).toBe(100)
    expect(WATCHDOG_MS / HEARTBEAT_MS).toBeGreaterThanOrEqual(5)
  })

  it('keep the message types within the budget of 12, with time.sync to come', () => {
    expect(LINK_MESSAGE_TYPES).toHaveLength(11)
    expect(LINK_MESSAGE_TYPES.length + 1).toBeLessThanOrEqual(12)
  })

  it('give every message type its own schema file', () => {
    const ids = LINK_SCHEMAS.map((s) => s.$id.split('/').pop())
    for (const type of LINK_MESSAGE_TYPES) expect(ids).toContain(`${type}.schema.json`)
    expect(readdirSync(PROTOCOL).filter((n) => n.endsWith('.schema.json')).sort())
      .toEqual([...ids].sort())
  })
})
