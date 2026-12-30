// What the replay makes of events, samples and requests has to be what the recorder makes of them
// (docs/data-format-v1.md, sections 7 and 10): here the cases that a session of a few seconds does not come to.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import type { EventData } from '../../../src/protocol/linkTypes.ts'
import { checkFolder } from '../../../tools/replay/check.ts'
import { sha256Of } from '../../../tools/replay/folder.ts'
import type { SessionRecord } from '../../../tools/replay/folder.ts'
import { askedIn } from '../../../tools/replay/operator.ts'
import { createStatistics, createTrials, isLater } from '../../../tools/replay/recorder.ts'
import { trialsWithTheirWater } from '../../../tools/replay/rows.ts'
import type { RecordedTrial } from '../../../tools/replay/rows.ts'

/** Events of a session, each with its sample and what else it has; the device time goes with the sample */
const told = (...events: Array<[seq: number, kind: EventData['kind'], more?: object]>) => {
  const trials = createTrials()
  for (const [seq, kind, more] of events) {
    trials.event({ kind, seq, epoch: 0, t_dev_us: 1000 * seq, world: 'a', ...more } as EventData)
  }
  return [...trials.rows.values()]
}
const start = (seq: number, trial: number, more: object = {}) => [seq, 'trial_start', { trial, block: 'main', ...more }] as const
const end = (seq: number, trial: number, more: object = {}) =>
  [seq, 'trial_end', { trial, block: 'main', outcome: 'hit', values: {}, ...more }] as const

it('puts a trial in the world that it was sent to at its first sample, and closes it as the task did', () => {
  expect(told([...start(5, 1)], [5, 'world_switch', { from: 'a', to: 'b' }], [...end(9, 1, { world: 'b', values: { laps: 2 } })],
    [...start(9, 2, { epoch: 1 })], [12, 'world_switch', { epoch: 1, from: 'a', to: 'b' }])).toEqual([
    {
      trial: 1, block: 'main', world: 'b', start_seq: 5, start_epoch: 0, start_t_dev_us: 5000, end_seq: 9, end_epoch: 0,
      end_t_dev_us: 9000, outcome: 'hit', ended: true, operator: false, values: { laps: 2 },
    },
    // Still open: a later switch does not change where it took place
    {
      trial: 2, block: 'main', world: 'a', start_seq: 9, start_epoch: 1, start_t_dev_us: 9000, end_seq: null, end_epoch: null,
      end_t_dev_us: null, outcome: null, ended: false, operator: false, values: {},
    },
  ])
  // One that is open yet has its world from its first sample only
  const worldAfter = (seq: number) => told([...start(5, 1)], [seq, 'world_switch', { from: 'a', to: 'b' }])[0]!.world
  expect([worldAfter(5), worldAfter(6)]).toEqual(['b', 'a'])
  // Of one that has ended, its end has the last word
  expect(told([...start(5, 1)], [...end(9, 1, { world: 'c' })])[0]!.world).toBe('c')
})

it('knows in which trials an operator had a part: also in one that began while they held the agent or the screen black', () => {
  const by = { source: 'operator' }
  const operators = (...events: Parameters<typeof told>) => told(...events).map(({ operator }) => operator)
  expect(operators([...start(1, 1)], [...end(2, 1)], [...start(3, 2, by)], [...end(4, 2)], [...start(5, 3)], [...end(6, 3, by)],
    [...start(7, 4)], [8, 'variables', { ...by, values: {} }], [...end(9, 4)], [...start(10, 5)])).toEqual([false, true, true, true, false])
  for (const [holds, letsGo] of [[{ freeze: true }, { freeze: false }], [{ display: 'blank' }, { display: 'on' }]]) {
    const kind = Object.keys(holds!)[0] as 'freeze' | 'display'
    expect(operators([1, kind, { ...by, ...holds }], [...start(2, 1)], [...end(3, 1)], [4, kind, { ...by, ...letsGo }], [...start(5, 2)])).toEqual([true, false])
    // What the task holds is no part of theirs, also if they have pressed a button for it
    expect(operators([1, kind, holds], [...start(2, 1)])).toEqual([false])
    expect(operators([...start(1, 1)], [2, kind, { ...by, button: 'hold', ...holds }], [...end(3, 1)], [...start(4, 2)])).toEqual([true, false])
  }
})

it('leaves out what came too late, and what cannot be', () => {
  const by = { source: 'operator' }
  expect(told([...start(1, 1, { epoch: 3 })], [2, 'freeze', { ...by, freeze: true, epoch: 2 }], [...end(3, 7, { epoch: 3 })], [...end(4, 1, { epoch: 3 })],
    [...end(5, 1, { epoch: 3, outcome: 'again' })], [...start(6, 1, { epoch: 3 })]))
    .toMatchObject([{ trial: 1, start_seq: 1, end_seq: 4, outcome: 'hit', operator: false }])
})

it('knows what an operator had done, at which sample and in which order: by the rows that say so, or by the events', () => {
  let line = 0
  const log = (...said: object[]) => said.map(one => ({ line: ++line, said: one }))
  const event = (seq: number, kind: string, data: object = {}) => ({ src: 'task', kind, seq, epoch: 0, t_dev_us: 1000 * seq, world: 'a', data: { source: 'operator', ...data } })
  const row = (action: object, outcome: string, seq?: number, more: object = {}) =>
    ({ src: 'operator', kind: 'command', ...(seq === undefined ? {} : { seq }), data: { action, outcome, ...more } })
  const all = log(
    event(2, 'variables', { values: { cue: 'c d' } }), // no answer came, so its event is all there is
    row({ note: { text: 'x' } }, 'done', 3), // the runtime's own
    row({ teleport: 'roof' }, 'refused'),
    row({ freeze: true }, 'no_answer'),
    event(9, 'freeze', { freeze: true }), row({ freeze: true }, 'done', 9, { late: true }),
    // A text goes over the link without its slash: the row has it as it was asked for
    event(9, 'variables', { values: { cue: 'a b' } }), event(9, 'timer', { edge: 'start', timer: 'x', due_us: 509_000 }), event(9, 'timer', { edge: 'cancel', timer: 'x' }),
    row({ timer: { cancel: 'x' } }, 'done', 9), row({ set: { cue: 'a/b' } }, 'done', 9), row({ timer: { start: 'x', duration: 0.5 } }, 'done', 9),
    event(12, 'trial_end', { trial: 1, outcome: null }), event(12, 'trial_start', { trial: 2 }), // nor here
  )
  expect(askedIn(all, all.filter(({ said }) => 'src' in said && said.src === 'task')).map(({ action, seq }) => [seq, action])).toEqual([
    [2, { set: { cue: 'c d' } }], [9, { freeze: true }], [9, { set: { cue: 'a/b' } }], [9, { timer: { start: 'x', duration: 0.5 } }], [9, { timer: { cancel: 'x' } }], [12, { trial: 'start' }],
  ])
})

it('knows which button an operator has pressed, and takes what it did for no actions of theirs', () => {
  let line = 0
  const event = (seq: number, kind: string, data: object = {}) => ({ line: ++line, said: { src: 'task', kind, seq, epoch: 0, t_dev_us: 1000 * seq, world: 'a', data: { source: 'operator', ...data } } })
  const row = (action: object, seq: number) => ({ line: ++line, said: { src: 'operator', kind: 'command', seq, data: { action, outcome: 'done' } } })
  const all = [
    event(3, 'variables', { button: 'more', values: { n: 1 } }), event(3, 'freeze', { button: 'more', freeze: true }), row({ press: 'more' }, 3),
    row({ press: 'silent' }, 5), // nothing came of it
    event(7, 'freeze', { freeze: false }), event(7, 'trial_start', { button: 'next', trial: 1 }), row({ freeze: false }, 7), row({ press: 'next' }, 7),
    event(9, 'variables', { button: 'more', values: { n: 2 } }), event(9, 'freeze', { button: 'more', freeze: true }), // no answer came
  ]
  const asked = askedIn(all, all.filter(({ said }) => said.src === 'task'))
  expect(asked.map(({ action, seq }) => [seq, action]).sort(([a], [b]) => Number(a) - Number(b))).toEqual([
    [3, { press: 'more' }], [5, { press: 'silent' }], [7, { freeze: false }], [7, { press: 'next' }], [9, { press: 'more' }],
  ])
  expect(asked.filter(({ isUnanswered }) => isUnanswered).map(({ seq }) => seq)).toEqual([9])
})

it('presses a button twice at one sample before what was done after it', () => {
  // As when the worker stood still meanwhile: what the operator asked for is all done when it goes on
  const by = (button: string) => ({ source: 'operator', button })
  const all = [
    { src: 'task', kind: 'variables', seq: 4, data: { ...by('more'), values: { n: 1 } } }, { src: 'task', kind: 'variables', seq: 4, data: { ...by('more'), values: { n: 2 } } },
    { src: 'task', kind: 'variables', seq: 4, data: { ...by('none'), values: { n: 0 } } },
    ...['more', 'more', 'none'].map(press => ({ src: 'operator', kind: 'command', seq: 4, data: { action: { press }, outcome: 'done' } })),
  ].map((said, i) => ({ line: i + 1, said }))
  expect(askedIn(all, all.slice(0, 3)).map(({ action }) => action)).toEqual([{ press: 'more' }, { press: 'more' }, { press: 'none' }])
  // Or while the ball is silent: everything is done at its last sample then, each with its answer
  const presses = ['more', 'more', 'none', 'more', 'more', 'none'], one = presses.flatMap(press => [
    { src: 'task', kind: 'variables', seq: 4, data: { ...by(press), values: { n: 1 } } }, { src: 'operator', kind: 'command', seq: 4, data: { action: { press }, outcome: 'done' } },
  ]).map((said, i) => ({ line: i + 1, said }))
  expect(askedIn(one, one.filter(({ said }) => said.src === 'task')).map(({ action }) => action)).toEqual(presses.map(press => ({ press })))
})

it('counts the motion as the recorder does: no way for a teleport, contact by the time of the samples, over the end of the numbers', () => {
  const statistics = createStatistics(), last = 2 ** 32 - 1
  expect([isLater(0, last), isLater(last, 0), isLater(5, 5)]).toEqual([true, false, false])
  statistics.sample(last - 1, 4000, 0, 3, 4)
  statistics.sample(last, 4000, 0, 0, 0)
  statistics.pose(last, 0, 0, 0, true) // the one before has no pose
  statistics.sample(0, 8000, 1, 0, 10)
  statistics.pose(0, 0, 3, 4, true)
  statistics.sample(1, 4000, 0, 0, 0)
  statistics.pose(1, 1, 100, 100, false)
  statistics.sample(8, 2000, 6, 0, 0)
  statistics.pose(7, 1, 100, 101, true) // of no sample that is known
  statistics.pose(8, 1, 100, 101, true)
  expect(statistics.summary()).toEqual({
    samples: 5, gaps: 2, samples_lost: 7, poses: 5, distance_cm: 15, path_cm: 6, max_speed_cm_per_s: 1250, max_speed_seq: last - 1,
    wall_contact_us: 14_000,
  })
  expect(createStatistics().summary()).toMatchObject({ samples: 0, max_speed_cm_per_s: null, max_speed_seq: null })
})

it('knows from the record who numbered the samples, and how many of them the recorder had missed', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'three-maze-check-'))
  try {
    const place = (file: string, ...lines: string[]) => writeFileSync(path.join(dir, file), lines.map(line => `${line}\n`).join(''))
    place('rig.json', '{}')
    place('pose.tsv', 'seq\tepoch\tx_cm\tz_cm\tcontact')
    const rig = { sha256: sha256Of(path.join(dir, 'rig.json')), bindings: { motion: 'ball' } }
    const says = (seq_source: 'device' | 'host', samples: Array<[seq: number, gap: number]>, seq_mismatches = 0) => {
      place('samples.tsv', 'seq\tdt_us\tgap\td_fwd_cm\td_left_cm\td_yaw_rad', ...samples.map(([seq, gap]) => [seq, 4000, gap, 0, 0, 0].join('\t')))
      const record = { rig, devices: { ball: { seq_source } }, recording: { seq_mismatches }, statistics: null } as unknown as SessionRecord
      return checkFolder({ dir, record, matrix: [[], [], []], experiment: { text: '', isAsRun: true }, events: [] })
    }
    // The numbers of a device leave out the samples that were lost; the runtime numbers those that arrive
    expect(says('device', [[0, 0], [1, 0], [4, 2]])).toEqual([])
    expect(says('host', [[0, 0], [1, 0], [2, 2]])).toEqual([])
    const jump = 'comes after sample 1, with a gap of 2. 1 sample does not follow the one before.'
    expect(says('device', [[0, 0], [1, 0], [2, 2]])).toEqual([`samples.tsv, line 4: sample 2 ${jump}`])
    expect(says('host', [[0, 0], [1, 0], [4, 2]])).toEqual([`samples.tsv, line 4: sample 4 ${jump}`])
    // One that the recorder had noticed itself is no change of the folder
    expect(says('device', [[0, 0], [3, 0]], 1)).toEqual([])
    expect(says('device', [[0, 0], [3, 0], [5, 0]], 1)).toHaveLength(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('gives the water that an operator asked for to the trial that they name, or to the last that had begun', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'three-maze-water-'))
  try {
    const trials = new Map([[1, 100], [2, 200], [3, 300]].map(([trial, began]) => [trial!, { began } as RecordedTrial]))
    expect(trialsWithTheirWater(dir, trials)).toEqual(new Set()) // no commands.jsonl
    const request = (t_host_ns: number, more: object = {}) =>
      JSON.stringify({ t_host_ns, src: 'operator', kind: 'request', cmd_id: 1, action: 'reward', data: { source: 'operator' }, ...more })
    const asked = (...lines: string[]) => {
      writeFileSync(path.join(dir, 'commands.jsonl'), lines.map(line => `${line}\n`).join(''))
      return [...trialsWithTheirWater(dir, trials)]
    }
    expect(asked(request(50))).toEqual([]) // before the first
    expect(asked(request(250))).toEqual([2])
    expect(asked(request(350, { trial: 1 }))).toEqual([1])
    expect(asked(request(250, { data: {} }), request(250, { kind: 'outcome' }))).toEqual([]) // the task's, and what came of one
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
