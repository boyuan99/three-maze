// The generated TypeScript types of the link protocol v1 (src/protocol/linkTypes.ts): the file
// matches what scripts/gen-link-types.mjs makes from the schemas today, and the types are precise
// enough to catch the mistakes the schemas catch (`npm run typecheck` checks the @ts-expect-error
// lines below; Vitest runs the rest).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { generateLinkTypes, OUTPUT } from '../../../scripts/gen-link-types.mjs'
import { isLinkMessage, linkErrors } from '../../../src/protocol/validate.js'
import type {
  EventData,
  LinkMessage,
  LinkMessageType,
  MessageOfType,
  OperatorAction,
  RenderReportData
} from '../../../src/protocol/linkTypes.ts'

/** What may be done at one sample: rewards, the end of a trial, a switch of worlds, a timer, a freeze. */
function taskEvents(): MessageOfType<'event'>[] {
  const stamp = { seq: 2028, epoch: 3, t_dev_us: 9112000, world: 'hallway' }
  const events: EventData[] = [
    { kind: 'reward', ...stamp, trial: 1, duration_ms: 70 },
    { kind: 'reward', ...stamp, trial: null, volume_ul: 4.5 },
    {
      kind: 'trial_end', ...stamp, trial: 1, block: null, outcome: null,
      values: { side: 'left', laps: 1.5, rewarded: false, contrast: null, cue: '' }
    },
    {
      kind: 'world_switch', ...stamp, from: 'hallway', to: 'open_field', spawn: 'start',
      transition: { type: 'fade', duration_us: 500000, color: '#1a2b3c', motion: 'continue' },
      due_us: 9612000
    },
    {
      kind: 'world_switch', ...stamp, from: 'hallway', to: 'open_field', spawn: 'start',
      transition: { type: 'cut' }, due_us: null
    },
    { kind: 'timer', ...stamp, edge: 'start', timer: 'interval', due_us: 9612000 },
    { kind: 'timer', ...stamp, edge: 'cancel', timer: 'interval', running: false },
    { kind: 'freeze', ...stamp, source: 'operator', freeze: true },
    {
      kind: 'output', ...stamp, source: 'task', trial: 1, cmd_id: 6, action: 'reward', outcome: 'done',
      width_us: 70004, commanded_us: 70000, volume_ul: 4.6
    },
    {
      kind: 'output', ...stamp, source: 'operator', cmd_id: 7, action: 'prime', outcome: 'unresolved',
      width_us: null, commanded_us: 3000000, reason: 'Nobody knows how much water came.'
    }
  ]
  return events.map((data) => ({ type: 'event', t: 9310415, data }))
}

/** What an operator may ask for, and the two kinds of answer. */
function commands(): LinkMessage[] {
  const actions: OperatorAction[] = [
    { note: { text: 'Cable came loose.' } }, { mark: {} }, { mark: { label: 'grooming' } },
    { endSession: {} }, { reward: { durationMs: 70 } }, { reward: { volumeUl: { param: 'size' } } },
    { prime: { durationMs: 3000 } },
    { teleport: 'start' }, { freeze: true }, { display: 'blank' },
    { set: { side: 'left', laps: { add: { var: 'n' } }, cue: '' } }, { trial: 'start' },
    { trial: { end: 'by_hand' } }, { timer: { start: 'iti', duration: 2 } },
    { timer: { cancel: 'iti' } }, { switchWorld: 'open_field' },
    { switchWorld: { world: { var: 'next' }, transition: { type: 'fade', duration: 1 } } }
  ]
  return [
    ...actions.map((action): LinkMessage =>
      ({ type: 'command', t: 5, id: 'c7', data: { action } })),
    { type: 'command', t: 5, id: 'op-1', data: { action: { teleport: 'start' }, apply_seq: 2031 } },
    { type: 'ack', t: 6, re: 'op-1', data: { applied_seq: 2031 } },
    { type: 'ack', t: 6, re: 'c7', data: { applied_seq: 2031, cmd_id: 7, outcome: 'done', width_us: null } },
    { type: 'error', t: 6, re: 'c7', data: { code: 'no_answer', message: 'Nobody knows.' } }
  ]
}

describe('generated types', () => {
  it('are up to date with the schemas (npm run protocol:types)', () => {
    expect(readFileSync(OUTPUT, 'utf8')).toBe(generateLinkTypes())
  })

  it('describe valid messages, which the validator accepts', () => {
    const messages: LinkMessage[] = [
      {
        type: 'hello', t: 1203411, id: 'h1',
        data: {
          protocol: 'three-maze/link', version: '1.0', role: 'motion',
          client: { impl: 'three-maze-motion-worker', version: '0.3.0' },
          session: '2026-10-23T14-03-11Z_m12', versions: { three: '0.169.0' }
        }
      },
      {
        type: 'event', t: 9310415,
        data: {
          kind: 'zone', seq: 2028, epoch: 3, t_dev_us: 9112000, world: 'hallway',
          zone: 'reward', edge: 'enter', cause: 'move'
        }
      },
      ...taskEvents(),
      {
        type: 'sample.batch', t: 513340377,
        data: {
          seq_source: 'device',
          samples: [
            { seq: 0, t_dev_us: 1000000, dt_us: 4000, d: [-0.0349, 0.4188, 0.07],
              raw: [12, -1, 35, 3], flags: 0, gap: 0 }
          ]
        }
      },
      {
        type: 'render.report', t: 6201050,
        data: {
          kind: 'clock', time_origin_us: 1792765391123456, phase: 'self_test', pass: true,
          intervals: 299, median_hz: 60, spread_us: 310
        }
      },
      { type: 'session.state', t: 510002231, data: { state: 'idle' } },
      {
        type: 'session.state', t: 513340980,
        data: {
          state: 'running', session: '2026-10-23T14-03-11Z_m12',
          telemetry: {
            trials: 3, rewards_commanded: 3, rewards_acknowledged: 2,
            task: { world: 'open_field', state: 'run', trial: 4, block: 'training' },
            valve: { available: true, open: false }, water: { open_us: 140000, rewards: 2, manual: 0 }
          }
        }
      },
      { type: 'ack', t: 9310500, re: 'c-118', data: {} },
      ...commands()
    ]
    for (const message of messages) expect(linkErrors(message)).toEqual([])
  })

  it('narrow by type and kind', () => {
    const value: unknown = JSON.parse(
      '{"type":"event","t":7120044,"data":{"kind":"seq_gap","seq":5,"epoch":0,' +
      '"t_dev_us":1020000,"world":"hallway","lost":2}}')
    expect(isLinkMessage(value)).toBe(true)
    if (!isLinkMessage(value) || value.type !== 'event') throw new Error('not an event')
    const data: EventData = value.data
    const lost = data.kind === 'seq_gap' ? data.lost : 0
    expect(lost).toBe(2)
    const type: LinkMessageType = value.type
    const same: MessageOfType<'event'> = value
    expect([type, same.data.world]).toEqual(['event', 'hallway'])
  })

  it('reject at compile time what the schemas reject at run time', () => {
    const client = { impl: 'w', version: '1' }
    const versions = { three: '0.169.0' }
    const device = {
      profile: 'v1', completeness: 'counted', integrity: 'crc8', seq_source: 'device',
      time_source: 'device', period_us: 4000
    } as const
    const stamp = { seq: 1, epoch: 0, t_dev_us: 4000, world: 'w' }
    const sample = { seq: 0, t_dev_us: 0, dt_us: 1, raw: [0], flags: 0, gap: 0 }
    const clock = {
      time_origin_us: 0, phase: 'rolling', pass: true, intervals: 1, median_hz: 60
    } as const
    // @ts-expect-error a motion client must name its session
    const hello: LinkMessage = { type: 'hello', t: 1, id: 'h1', data: {
      protocol: 'three-maze/link', version: '1.0', role: 'motion', client, versions } }
    // @ts-expect-error a motion client learns the world it starts in
    const welcome: LinkMessage = { type: 'welcome', t: 1, re: 'h1', data: {
      protocol: 'three-maze/link', version: '1.0', role: 'motion', client_id: 'm',
      runtime: client, heartbeat_ms: 20, watchdog_ms: 100, epoch: 0, session: 's', device } }
    // @ts-expect-error a zone event says enter or exit
    const zone: EventData = { kind: 'zone', ...stamp, zone: 'z', cause: 'move' }
    const samples: LinkMessage = { type: 'sample.batch', t: 1, data: { seq_source: 'host',
      // @ts-expect-error d is [forward, left, dyaw]
      samples: [{ ...sample, d: [0, 0] }] } }
    const reward = { kind: 'reward', ...stamp, trial: 1 } as const
    // @ts-expect-error a reward has a duration or a volume
    const noSize: EventData = { ...reward }
    // @ts-expect-error ... and never both
    const twoSizes: EventData = { ...reward, duration_ms: 70, volume_ul: 4.5 }
    // @ts-expect-error a timer that starts says when it is due
    const timer: EventData = { kind: 'timer', ...stamp, edge: 'start', timer: 'interval' }
    const cut: EventData = { kind: 'world_switch', ...stamp, from: 'w', to: 'v', spawn: 'start',
      // @ts-expect-error nothing is seen of a cut
      transition: { type: 'cut', color: '#000000' }, due_us: null }
    // @ts-expect-error a value is no list
    const list: EventData = { kind: 'variables', ...stamp, values: { laps: [1, 2] } }
    // @ts-expect-error what the task causes itself has no source
    const source: EventData = { kind: 'freeze', ...stamp, source: 'task', freeze: true }
    // @ts-expect-error an output says how long it lasted, if only that nobody knows
    const output: EventData = { kind: 'output', ...stamp, source: 'task', cmd_id: 1, action: 'reward',
      outcome: 'done', commanded_us: 70000 }
    // @ts-expect-error the agent is always in some world
    const where: LinkMessage = { type: 'session.state', t: 1, data: {
      state: 'running', session: 's', telemetry: { task: { state: 'run', trial: 4 } } } }
    // @ts-expect-error the v1 clock check has no gain field
    const report: RenderReportData = { kind: 'clock', ...clock, spread_us: 0, gain: 1 }
    // @ts-expect-error a command is a request
    const command: LinkMessage = { type: 'command', t: 1, data: { action: { freeze: true } } }
    // @ts-expect-error what an ack says of the sample is its number
    const ack: LinkMessage = { type: 'ack', t: 1, re: 'c1', data: { applied_seq: 'now' } }
    // @ts-expect-error a note has a text
    const note: OperatorAction = { note: {} }
    // @ts-expect-error a reward has a duration or a volume
    const drop: OperatorAction = { reward: {} }
    // @ts-expect-error an action that version 1 does not have
    const flush: OperatorAction = { run: 'flush' }
    const cutFor: OperatorAction = { switchWorld: { world: 'w',
      // @ts-expect-error a cut has no duration
      transition: { type: 'cut', duration: 1 } } }
    // @ts-expect-error a heartbeat is not a request
    const heartbeat: LinkMessage = { type: 'heartbeat', t: 1, id: 'x', data: { n: 0 } }
    const rejected: unknown[] = [
      hello, welcome, samples, where,
      ...[zone, noSize, twoSizes, timer, cut, list, source, output]
        .map((data) => ({ type: 'event', t: 1, data })),
      ...[note, drop, flush, cutFor]
        .map((action) => ({ type: 'command', t: 1, id: 'c1', data: { action } })),
      { type: 'render.report', t: 1, data: report }, heartbeat, command, ack
    ]
    for (const message of rejected) expect(linkErrors(message)).not.toEqual([])
  })
})
