// A session is run again from its folder (tools/replay; docs/data-format-v1.md, section 12). Sessions of shipped
// experiments, with chance in them and several worlds, run on the simulated rig (tools/replay/simulate.ts): some to
// their end, others cut short by an operator, by a mistake in the task or by the death of the runtime, with samples
// lost and somebody who steps in. Each comes out as it was recorded, bit for bit. Then copies of them are changed in
// one place each, and the replay has to say which; or they lack something, and it has to refuse.
//
// It needs the Python environment that npm ci creates (.venv). Without it, it is skipped, but fails in CI.
import { execFile, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OperatorAction } from '../../../src/protocol/linkTypes.ts'
import { Refusal } from '../../../tools/replay/folder.ts'
import { replay } from '../../../tools/replay/session.ts'
import { playSession, PYTHON } from '../../../tools/replay/simulate.ts'
import type { Answer, Operator, Play } from '../../../tools/replay/simulate.ts'
import { REPO_ROOT } from '../v0Reference/harness.ts'

const shipped = (id: string) => path.join(REPO_ROOT, 'public', 'experiments', id, `${id}.experiment.json`)

/**
 * Asks for something until it is done or refused for good. On a computer with too much to do the runtime can
 * refuse it because it has not quite begun, or has heard nothing from the motion worker for half a second.
 */
async function ask(operator: Operator, ...what: Parameters<Operator['command']>): Promise<Answer> {
  for (;;) {
    const answer = await operator.command(...what)
    if (!/has not started yet|has been silent for/.test(answer.data.message ?? '')) return answer
    await new Promise(resolve => { setTimeout(resolve, 20) })
  }
}

/** Does one thing after another, each so many samples after the one before */
const doing = (...steps: Array<[wait: number, action: OperatorAction]>) =>
  async (operator: Operator, wait: (samples: number) => Promise<unknown>) => {
    for (const [samples, action] of steps) {
      await wait(samples)
      await ask(operator, action)
    }
  }

const SESSIONS: Record<string, Omit<Play, 'dataRoot' | 'session'>> = {
  // An hour's session in small: nobody steps in, and the launcher ends it. Its third trial is the first in a third world
  plain: { file: shipped('y-maze-gratings'), samples: 2000, animal: { pace: 300, mistakes: 0 } },
  // Somebody does everything that can be done, some of it for a sample to come, and is refused some of it
  busy: {
    file: shipped('evidence-towers'), samples: 1500, animal: { pace: 150 }, faults: [{ type: 'drop', seq: 500, count: 3 }],
    async operate(operator, wait) {
      await doing(
        [40, { note: { text: 'It sits well.' } }], [20, { timer: { start: 'interval', duration: 0.1 } }],
        [140, { teleport: 'start' }], [30, { freeze: true }], [10, { display: 'blank' }], [60, { display: 'on' }],
        [10, { freeze: false }], [90, { trial: { end: 'skipped' } }], [20, { trial: 'start' }],
        [80, { switchWorld: { world: 'left3right4e', transition: { type: 'fade', duration: 0.3 } } }],
        [150, { set: { choice: 'left', pause: { add: 1 } } }], [50, { reward: { durationMs: 40 } }],
        [10, { set: { rewardMs: 55 } }], [10, { set: { rewardMs: 900 } }],
        [10, { teleport: 'roof' }], [50, { mark: {} }],
      )(operator, wait)
      const { data: { applied_seq: seq = 0 } } = await ask(operator, { display: 'on' })
      await Promise.all([
        ask(operator, { switchWorld: 'left6right1' }, { apply_seq: seq + 60 }),
        ask(operator, { freeze: true }, { apply_seq: seq + 60 }),
        ask(operator, { timer: { cancel: 'interval' } }, { apply_seq: seq + 50 }),
        ask(operator, { timer: { start: 'interval', duration: 1 } }),
      ])
      await ask(operator, { freeze: false })
    },
  },
  // The runtime dies while the operator is at it
  killed: {
    file: shipped('cue-rotation'), samples: 1400, isKilled: true, animal: { pace: 150 },
    operate: doing([300, { teleport: 'start' }], [600, { trial: { end: 'skipped' } }], [440, { teleport: 'start' }]),
  },
  // Samples lost in more than one way, and a rate of its own
  lossy: {
    file: shipped('three-rooms'), samples: 5000, periodUs: 1000, animal: { pace: 300 },
    faults: [{ type: 'drop', seq: 900, count: 40 }, { type: 'badCrc', seq: 2000 }, { type: 'silence', seq: 3000, durationMs: 60 }],
  },
  // The operator ends it in the middle of a trial
  ended: { file: shipped('object-moved'), samples: 1400, operate: doing([1000, { endSession: {} }]) },
  // Twenty samples a second, as v0.3's ball has them, and a seed and a size of the rewards that were chosen for this session
  slow: { file: shipped('day-to-night'), samples: 110, periodUs: 50_000, animal: { pace: 100 }, seed: 5, settings: { rewardMs: 55 } },
  // A pause of less than nothing is a mistake that stops the task, and the motion worker leaves
  faulty: {
    file: shipped('context-random'), samples: 1500, animal: { pace: 300, mistakes: 0 },
    operate: async (operator) => { await ask(operator, { set: { pause: -1 } }, { apply_seq: 600 }) },
  },
  // A count over the last trials, with a trial that an operator ends, and begun anew by them
  counting: {
    file: shipped('rule-reversal'), samples: 2100, animal: { pace: 300, mistakes: 0 },
    async operate(operator, wait) {
      await wait(1300)
      const { data: { applied_seq: seq = 0 } } = await operator.command({ mark: {} })
      // Both at one sample: between two the animal could end it first
      await Promise.all(([{ trial: 'start' }, { trial: { end: 'skipped' } }] as const).map(action =>
        operator.command(action, { apply_seq: seq + 60 })))
      await doing([100, { set: { correctLately: 3 } }], [100, { set: { correctLately: 0 } }])(operator, wait)
    },
  },
  // A door that opens and shuts around the animal, once right where it is, and an operator who opens it
  door: {
    file: fileURLToPath(new URL('./door.experiment.json', import.meta.url)), samples: 1400, animal: { pace: 100 },
    operate: doing([700, { switchWorld: { world: 'open', keep: 'pose' } }]),
  },
  // The buttons of an experiment, pressed twice in a pause of their own, and one that ends the session
  pressed: {
    file: fileURLToPath(new URL('./door.experiment.json', import.meta.url)), samples: 1400, animal: { pace: 100 },
    operate: doing(
      [100, { press: 'hold' }], [80, { press: 'goOn' }], [60, { press: 'drops' }], [150, { press: 'drops' }],
      [20, { press: 'none' }], [100, { press: 'enough' }]),
  },
  // The line at which a trial ends, chosen before the session and moved in it for trials to come; and an animal that runs
  // over the edge where it does not end first, once put back by the operator, who gives water by hand and holds it
  hallway: {
    file: shipped('hallway02'), samples: 2900, move: [0.6, 0.16, 0], settings: { trialEndCm: 40 },
    operate: doing(
      [100, { set: { trialEndCm: 90 } }], [10, { set: { rewardMs: 120 } }], [220, { reward: { durationMs: 70 } }],
      [60, { teleport: 'start' }], [40, { freeze: true }], [40, { freeze: false }], [1600, { set: { trialEndCm: 30 } }],
      [10, { teleport: 'start' }], [10, { trial: { end: 'skipped' } }], [5, { trial: 'start' }]),
  },
  // No task, and a beam under which only an agent with a low eye can pass
  low: {
    file: fileURLToPath(new URL('./low-beam.experiment.json', import.meta.url)), samples: 400, move: [0.2, 0, 0], eyeHeight: 3,
  },
}

/** What a command of tools/replay is run with, by Node alone as npm does it */
const commandOf = (tool: string, ...args: string[]) =>
  ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', path.join(REPO_ROOT, 'tools', 'replay', tool), ...args]

const hasPython = existsSync(PYTHON)
if (!hasPython && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)

describe.runIf(hasPython)('a session that is run again', () => {
  let root: string
  /** What `npm run session:example` has said */
  let example: string
  /** Of one of SESSIONS, or of the example */
  const folderOf = (session: string) => (session === 'example' ? example.split('\n').find(line => line.startsWith(path.join(root, 'example')))!
    : path.join(root, session, session))

  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'three-maze-replay-'))
    const plays: Array<() => Promise<unknown>> = [
      ...Object.entries(SESSIONS).map(([session, play]) => () => playSession({ ...play, dataRoot: path.join(root, session), session })),
      () => promisify(execFile)(process.execPath, commandOf('example.ts', '--seconds', '3', 'example'), {
        encoding: 'utf8', windowsHide: true, env: { ...process.env, INIT_CWD: root },
      }).then(({ stdout }) => { example = stdout }),
    ], failed: unknown[] = []
    // A session has two programs that keep its time: with more of them than processors the operator comes too late
    await Promise.all(Array.from({ length: Math.max(1, Math.floor(availableParallelism() / 2)) }, async () => {
      // None is left behind with its runtime if another one fails
      for (let play = plays.shift(); play; play = plays.shift()) await play().catch((error: unknown) => { failed.push(error) })
    }))
    if (failed.length) throw failed[0]
  }, 300_000)
  afterAll(() => { if (root) rmSync(root, { recursive: true, force: true }) })

  // ---- the folders ----

  const read = (folder: string, file: string) => readFileSync(path.join(folder, file), 'utf8')
  const table = (folder: string, file: string): Array<Record<string, string>> => {
    const [header, ...rows] = read(folder, file).split('\n').slice(0, -1).map(line => line.split('\t'))
    return rows.map(cells => Object.fromEntries(cells.map((cell, i) => [header![i], cell])))
  }
  const log = (folder: string, file: string): Array<Record<string, any>> =>
    read(folder, file).split('\n').slice(0, -1).map(line => JSON.parse(line))
  const recordOf = (folder: string) => JSON.parse(read(folder, 'session.json'))

  it.each(Object.keys(SESSIONS))('comes out as it was recorded: %s', async (session) => {
    const folder = folderOf(session), { isSame, lines } = await replay(folder)
    const poses = table(folder, 'pose.tsv').length, trials = table(folder, 'trials.tsv').length
    const events = log(folder, 'events.jsonl').filter(({ src }) => src === 'motion' || src === 'task').length
    const isKilled = session === 'killed'
    expect(lines[1]).toMatch(isKilled ? new RegExp(`^The same, bit for bit: ${poses} poses, \\d+ events and ${trials} trials?\\.$`)
      : `The same, bit for bit: ${poses} poses, ${events} events and ${trials} trial`)
    expect(isSame).toBe(true)
    expect(lines.join('\n')).toContain('The same programs: three-maze motion core 2, three-maze scene compiler 3, '
      + 'three-maze collider partitioner 2, Rapier 0.14.0.')
    expect(lines.some(line => line.startsWith('Its runtime wrote no hashes'))).toBe(isKilled)
  })

  it('had buttons pressed: their actions are the task\'s, their water is counted as given by hand, and the end waits for it', () => {
    const folder = folderOf('pressed'), record = recordOf(folder), events = log(folder, 'events.jsonl')
    const asked = events.filter(({ src }) => src === 'operator').map(({ data }) => [data.action.press, data.outcome])
    expect(asked).toEqual([['hold', 'done'], ['goOn', 'done'], ['drops', 'done'], ['drops', 'done'], ['none', 'refused'], ['enough', 'done']])
    expect(events.filter(({ data }) => data?.button === 'drops').map(({ kind }) => kind).slice(0, 5)).toEqual(['reward', 'reward', 'variables', 'trial_end', 'trial_start'])
    const water = log(folder, 'commands.jsonl')
    expect(water.filter(({ kind, data }) => kind === 'request' && data?.source === 'operator').map(({ data }) => data.button)).toEqual(['drops', 'drops', 'drops', 'drops', 'enough'])
    expect(new Set(water.filter(({ kind }) => kind === 'outcome').map(({ outcome }) => outcome))).toEqual(new Set(['done']))
    expect(record.alarms).toEqual([])
    expect([record.status, events.filter(({ kind }) => kind === 'task_end').map(({ data }) => [data.reason, data.source])]).toEqual(['complete', [['endSession', 'operator']]])
  })

  it('had a line that was moved: at the start of the trial after, and told of as it was asked for', () => {
    const folder = folderOf('hallway'), trials = table(folder, 'trials.tsv').filter(({ outcome }) => outcome !== '')
    const values = trials.map(one => JSON.parse(one.values!) as Record<string, number>), poses = table(folder, 'pose.tsv')
    const endsAt = trials.map(({ end_seq }) => Number(poses.find(({ seq }) => seq === end_seq)!.z_cm))
    const skipped = trials.findIndex(({ outcome }) => outcome === 'skipped')
    // The second trial ran when it was asked for, and the third has only been ended by the operator, after some falls
    expect(values.slice(0, 2)).toEqual([{ rewardMs: 70, trialEndCm: 40, falls: 0 }, { rewardMs: 70, trialEndCm: 40, falls: 0 }])
    expect([skipped, values[2]]).toEqual([2, { rewardMs: 120, trialEndCm: 90, falls: expect.any(Number) }])
    expect(values[2]!.falls).toBeGreaterThan(1)
    expect(new Set(values.slice(3).map(one => JSON.stringify(one)))).toEqual(new Set(['{"rewardMs":120,"trialEndCm":30,"falls":0}']))
    for (const [i, { trialEndCm }] of values.entries()) {
      if (i === skipped) continue
      expect(endsAt[i]).toBeLessThanOrEqual(-trialEndCm!)
      expect(endsAt[i]).toBeGreaterThan(-trialEndCm! - 0.6)
      expect(Number(trials[i]!.reward_requested_us)).toBe(1000 * values[i]!.rewardMs!)
    }
    const asked = log(folder, 'events.jsonl').filter(({ kind, data }) => kind === 'variables' && data.source === 'operator').map(({ data }) => data)
    expect(asked).toEqual([{ trialEndCm: 90 }, { rewardMs: 120 }, { trialEndCm: 30 }].map(set => ({ source: 'operator', values: set, waits: true })))
    // Water by hand, in the size that holds, is none that the task has given
    const pulses = log(folder, 'commands.jsonl').filter(({ kind }) => kind === 'request')
    expect(pulses.filter(({ src }) => src === 'operator').map(({ width_us, trial }) => [width_us, trial])).toEqual([[70_000, undefined]])
    expect(pulses).toHaveLength(trials.length)
  })

  it('had something to do in them: worlds, chance, losses, an operator, and every way to end', () => {
    const [plain, busy, killed, lossy, ended, slow, faulty, low, door] =
      ['plain', 'busy', 'killed', 'lossy', 'ended', 'slow', 'faulty', 'low', 'door'].map(folderOf) as [string, string, string, string, string, string, string, string, string]
    const worlds = (folder: string) => new Set(table(folder, 'pose.tsv').map(({ world }) => world)).size
    for (const folder of [plain, busy, lossy]) expect(worlds(folder)).toBeGreaterThan(2)
    expect([plain, slow].map(folder => recordOf(folder).compiled.trials.seed)).toEqual([180598, 5])
    expect([plain, slow].map(folder => recordOf(folder).settings)).toEqual([{}, { rewardMs: 55 }])
    expect(table(plain, 'trials.tsv').filter(({ outcome }) => outcome === 'correct').length).toBeGreaterThan(1)
    const asked = log(busy, 'events.jsonl').filter(({ src }) => src === 'operator')
    const did = (outcome: string) => new Set(asked.filter(({ data }) => data.outcome === outcome).map(({ data }) => Object.keys(data.action)[0]))
    expect([...did('done')]).toEqual(expect.arrayContaining(['display', 'freeze', 'mark', 'note', 'set', 'switchWorld', 'teleport', 'timer', 'trial']))
    expect([...did('refused')]).toContain('teleport')
    expect(recordOf(lossy).statistics.gaps).toBe(3)
    expect(recordOf(lossy).statistics.samples_lost).toBeGreaterThan(90)
    expect([plain, busy, killed, lossy, ended, faulty].map(folder => recordOf(folder).status))
      .toEqual(['complete', 'complete', 'running', 'complete', 'complete', 'aborted'])
    expect(recordOf(ended).states.at(-2).reason).toMatch(/^an operator ended the session/)
    expect(recordOf(faulty).abort_reason).toMatch(/^the task stopped: The timer "interval" cannot run for -1/)
    expect(log(killed, 'events.jsonl').some(({ src }) => src === 'operator')).toBe(true)
    expect(recordOf(low)).toMatchObject({ compiled: { trials: null }, motion: { settings: { eye_height_cm: 3 }, validated: false } })
    expect(Number(table(low, 'pose.tsv').at(-1)!.z_cm)).toBeLessThan(0)
    // The first time that the door shuts the animal has no room, and is put to the start; then it is through
    const changes = log(door, 'events.jsonl').filter(({ kind }) => kind === 'world_switch')
    const inPlace = changes.filter(({ data }) => data.spawn === undefined)
    expect(changes.slice(0, 4).map(({ data }) => [data.to, data.spawn])).toEqual([['open', undefined], ['shut', 'start'], ['open', undefined], ['shut', undefined]])
    expect(inPlace.filter(({ data }) => data.source === 'operator')).toHaveLength(1)
    const zAt = (seq: number) => Number(table(door, 'pose.tsv').find(pose => pose.seq === String(seq))!.z_cm)
    for (const { seq } of inPlace) expect(Math.abs(zAt(seq + 1) - zAt(seq))).toBeLessThan(0.6)
  })

  it('says in its log what a count over the last trials was: it follows from the outcomes', () => {
    const events = log(folderOf('counting'), 'events.jsonl'), seen: number[] = [], expected: number[] = []
    let lately: boolean[] = []
    const number = () => lately.filter(right => right).length
    for (const { kind, data } of events.filter(({ src }) => src === 'task')) {
      if (kind === 'trial_end' && data.outcome !== null) lately = [...lately, data.outcome === 'correct'].slice(-10)
      if (kind === 'variables' && data.values.correctLately === 0) lately = []
      if (kind !== 'trial_start' && kind !== 'trial_end') continue
      seen.push((data.variables ?? data.values).correctLately)
      expected.push(number())
    }
    expect(seen).toEqual(expected)
    // It went up, and there was another trial after it had begun anew
    const most = Math.max(...seen)
    expect(most).toBeGreaterThan(0)
    expect(seen.lastIndexOf(0)).toBeGreaterThan(seen.indexOf(most))
    expect(events.filter(({ src }) => src === 'operator').map(({ data }) => data.reason ?? data.outcome)).toEqual([
      'done', 'done', 'done', 'The variable "correctLately" counts by itself: it cannot be set to 3, only to 0, which begins it anew.', 'done',
    ])
  })

  // ---- copies of them, with something changed ----

  let copies = 0
  /** Changes a file of a folder: its lines, or what its JSON says */
  const edit = (folder: string) => ({
    lines(file: string, change: (lines: string[]) => string[] | void) {
      const lines = read(folder, file).split('\n')
      writeFileSync(path.join(folder, file), (change(lines) ?? lines).join('\n'))
    },
    json(file: string, change: (value: any) => void) {
      const value = JSON.parse(read(folder, file))
      change(value)
      writeFileSync(path.join(folder, file), JSON.stringify(value))
    },
    /** Gives a cell of a table another value; `line` as an editor counts them */
    cell(file: string, line: number, column: string, change: (value: string) => string) {
      this.lines(file, lines => {
        const at = lines[0]!.split('\t').indexOf(column), cells = lines[line - 1]!.split('\t')
        cells[at] = change(cells[at]!)
        lines[line - 1] = cells.join('\t')
      })
    },
    remove: (file: string) => rmSync(path.join(folder, file)),
  })
  type Edit = ReturnType<typeof edit>

  function copyOf(session: string, change: (edit: Edit) => void): string {
    const folder = path.join(root, `copy${copies++}`)
    cpSync(folderOf(session), folder, { recursive: true })
    change(edit(folder))
    return folder
  }

  /** The place of a line of events.jsonl, which is another one in every run */
  const lineOf = (lines: string[], what: RegExp) => {
    const at = lines.findIndex(line => what.test(line))
    expect(at, String(what)).toBeGreaterThan(0)
    return at
  }
  const nudged = (value: string) => String(Number(value) + 1e-9)
  const changed = (file: string) => `${file} has been changed since the session: its hash is not the one in session.json.`

  const CHANGES: Array<[what: string, session: string, change: (edit: Edit) => void, says: Array<string | RegExp>]> = [
    ['a pose, by a hair', 'plain', e => e.cell('pose.tsv', 700, 'z_cm', nudged), [
      'NOT THE SAME: the first difference is at sample 698.',
      /^pose\.tsv, line 700, sample 698: z_cm \S+ then, \S+ now\. 1 of \d+ poses differs, by up to 1e-9 cm\.$/, changed('pose.tsv')]],
    ['a pose that is gone', 'plain', e => e.lines('pose.tsv', lines => { lines.splice(699, 1) }), [
      'pose.tsv has no row for sample 698, although the session went on.', changed('pose.tsv')]],
    ['the last poses, cut off', 'plain', e => e.lines('pose.tsv', lines => [...lines.slice(0, 700), '']), [
      /^pose\.tsv has no row for sample 699, although the session went on\. There are \d+ of these\.$/, changed('pose.tsv')]],
    ['a displacement', 'plain', e => e.cell('samples.tsv', 1200, 'd_fwd_cm', () => '1.5'), [
      'NOT THE SAME: the first difference is at sample 1198.', /^pose\.tsv, line 1200, sample 1198: .* poses differ, by up to \S+ cm\.$/,
      changed('samples.tsv'), /^samples\.tsv, line 1200: the calibration in rig\.json makes .* in 1 sample\.$/, /^The statistics are not those of the tables: distance_cm/]],
    ['a count of the ball', 'plain', e => e.cell('samples.tsv', 700, 'raw_1_counts', value => String(Number(value) + 1)), [
      /^The same, bit for bit/, 'But the folder is not as the session left it:', changed('samples.tsv'),
      /^samples\.tsv, line 700: the calibration in rig\.json makes .* in 1 sample\.$/]],
    ['a sample that is gone', 'plain', e => e.lines('samples.tsv', lines => { lines.splice(699, 1) }), [
      'pose.tsv, line 700: samples.tsv has no row for sample 698.', changed('samples.tsv'),
      'samples.tsv, line 700: sample 699 comes after sample 697, with a gap of 0. 1 sample does not follow the one before.']],
    ['the last samples, cut off', 'plain', e => e.lines('samples.tsv', lines => [...lines.slice(0, 700), '']), [
      /^pose\.tsv, line 701: samples\.tsv has no row for sample 699\. There are \d+ of these\.$/, changed('samples.tsv')]],
    ['the outcome in an event', 'plain', e => e.lines('events.jsonl', lines => {
      const at = lineOf(lines, /"kind":"trial_end"/)
      lines[at] = lines[at]!.replace('"outcome":"correct"', '"outcome":"error"')
    }), [/^events\.jsonl, line \d+: trial_end at sample \d+ has outcome "error" then, "correct" now\. 1 of \d+ events differs\.$/, changed('events.jsonl')]],
    // Nothing in the samples says how it went, and a rehearsal is run again without it
    ['what the walker of a rehearsal has said', 'plain', e => e.lines('events.jsonl', lines => {
      const at = lineOf(lines, /"kind":"trial_start"/)
      lines.splice(at + 1, 0, JSON.stringify({ ...JSON.parse(lines[at]!), src: 'motion', kind: 'walker', data: { trouble: 'no_way', zone: 'goal', gave_up: true } }))
    }), [/^The same, bit for bit/, changed('events.jsonl')]],
    ['an event that is gone', 'plain', e => e.lines('events.jsonl', lines => { lines.splice(lineOf(lines, /"kind":"world_switch"/), 1) }), [
      /^events\.jsonl, line \d+: teleport_applied at sample \d+ then, world_switch at sample \d+ now\. \d+ of \d+ events differ\.$/]],
    ['the last events, cut off', 'plain', e => e.lines('events.jsonl', lines => [...lines.slice(0, lineOf(lines, /"kind":"trial_end"/)), '']), [
      /^events\.jsonl ends before trial_end at sample \d+\. \d+ of \d+ events differ\.$/]],
    ['an event that nothing has caused', 'plain', e => e.lines('events.jsonl', lines => {
      const last = lines.filter(line => /"src":"task"/.test(line)).at(-1)!
      lines.splice(lines.indexOf(last), 0, last)
    }), [/^events\.jsonl, line \d+: \w+ at sample \d+ does not come now\. 1 of \d+ events differs\.$/]],
    ['the outcome of a trial', 'plain', e => e.cell('trials.tsv', 2, 'outcome', () => 'error'), [
      /^trials\.tsv, line 2: trial 1 has outcome "error" then, "correct" now\. 1 of \d trials differs\.$/, changed('trials.tsv')]],
    ['what was recorded of a trial', 'plain', e => e.cell('trials.tsv', 3, 'values', () => '{"correction":true}'), [
      /^trials\.tsv, line 3: trial 2 has values \{"correction":true\} then, \{"correction":false\} now\. /]],
    ['a trial that is gone', 'plain', e => e.lines('trials.tsv', lines => { lines.splice(1, 1) }), [/^trials\.tsv has no row for trial 1\. 1 of \d trials differs\.$/]],
    ['a trial that nobody ran', 'plain', e => e.lines('trials.tsv', lines => { lines.splice(3, 0, lines[2]!.replace(/^\d+/, '9')) }), [
      /^trials\.tsv, line 4: trial 9 does not come now\. 1 of \d trials differs\.$/]],
    ['the water of a trial, which no replay can tell', 'plain', e => e.cell('trials.tsv', 2, 'rewards_requested', () => '7'), [
      /^The same, bit for bit/, changed('trials.tsv')]],
    ['whether an operator had a part in a trial', 'plain', e => e.cell('trials.tsv', 2, 'operator', () => '1'), [
      /^trials\.tsv, line 2: trial 1 has operator true then, false now\. /]],
    ['a log that no replay reads', 'plain', e => e.lines('link.jsonl', lines => { lines.pop() }), [/^The same, bit for bit/, changed('link.jsonl')]],
    ['a file that is gone', 'plain', e => e.remove('raw/ball.tsv'), [/^The same, bit for bit/, 'raw/ball.tsv is missing.']],
    ['the seed in the record', 'plain', e => e.json('session.json', ({ compiled }) => { compiled.trials.seed = 1 }), [
      /^The same, bit for bit/, 'session.json names the seed 1, but its trials are those of the seed 180598 in experiment.json.']],
    ['the seed in the record, which is gone', 'plain', e => e.json('session.json', ({ compiled }) => { compiled.trials.seed = null }), [
      /^The same, bit for bit/, 'session.json names no seed, but its trials are those of the seed 180598 in experiment.json.']],
    ['a seed in the record of an experiment that draws nothing', 'example', e => e.json('session.json', ({ compiled }) => { compiled.trials.seed = 1 }), [
      /^The same, bit for bit/, 'session.json names the seed 1, but its trials are those of experiment.json, which has none.']],
    ['the hash of the trials', 'plain', e => e.json('session.json', ({ compiled }) => { compiled.trials.sha256 = '0'.repeat(64) }), [
      /^The same, bit for bit/, /^session\.json has compiled\.trials\.sha256 "0{64}", and the same programs make "[0-9a-f]{64}" of experiment\.json\.$/]],
    ['the hash of the colliders', 'plain', e => e.json('session.json', ({ motion }) => { motion.colliders.sha256 = '0'.repeat(64) }), [
      /^session\.json has motion\.colliders\.sha256 "0{64}", and the same programs make /]],
    ['the eye height', 'plain', e => e.json('session.json', ({ motion }) => { motion.settings.eye_height_cm = 3 }), [
      'session.json has motion.validated true, and the same programs make false of experiment.json.']],
    ['the statistics', 'plain', e => e.json('session.json', ({ statistics }) => { statistics.wall_contact_us += 4000 }), [
      /^The same, bit for bit/, /^The statistics are not those of the tables: wall_contact_us \d+ in session\.json, \d+ by the tables\.$/]],
    ['the calibration', 'plain', e => e.json('rig.json', ({ calibration }) => { calibration.ball.matrix[0][1] *= 2 }), [
      /^The same, bit for bit/, changed('rig.json'), /^samples\.tsv, line \d+: the calibration in rig\.json makes .* in \d+ samples\.$/]],
    ['the way in which the experiment is written down', 'plain', e => e.lines('experiment.json', lines => [JSON.stringify(JSON.parse(lines.join('\n')))]), [
      /^The same, bit for bit/, 'experiment.json says what it said, but is another file than the one that the session ran: its hash is another.']],
    ['the sample at which an operator did something', 'busy', e => e.lines('events.jsonl', lines => {
      const at = lineOf(lines, /"src":"operator".*"teleport":"start".*"done"/)
      lines[at] = lines[at]!.replace(/"seq":(\d+)/, (_, seq) => `"seq":${Number(seq) + 5}`)
    }), [/^NOT THE SAME/, changed('events.jsonl')]],
    ['an action that cannot be done', 'busy', e => e.lines('events.jsonl', lines => {
      const at = lineOf(lines, /"src":"operator".*"teleport":"start".*"done"/)
      lines[at] = lines[at]!.replace('"teleport":"start"', '"teleport":"roof"')
    }), [/^events\.jsonl, line \d+: what an operator had done at sample \d+, \{"teleport":"roof"\}, is refused now: The world "\w+" has no spawn "roof"\.$/]],
    ['a name in the log', 'busy', e => e.lines('events.jsonl', (lines) => {
      const at = lineOf(lines, /"src":"operator".*"display":"on".*"done"/)
      lines[at] = lines[at]!.replace('"action"', '"actiom"')
    }), [/^The same, bit for bit/, changed('events.jsonl')]],
    // Without the rows that say so, the events do
    ['the answers to an operator', 'busy', e => e.lines('events.jsonl', lines => lines.filter(line => !/"src":"operator"/.test(line))), [
      /^The same, bit for bit/, changed('events.jsonl')]],
  ]

  it.each(CHANGES)('says what is not as it was: %s', async (_what, session, change, says) => {
    const { isSame, lines } = await replay(copyOf(session, change))
    expect(isSame).toBe(false)
    for (const words of says) expect(lines).toContainEqual(typeof words === 'string' ? words : expect.stringMatching(words))
    expect(lines.filter(line => line.startsWith('The same, bit for bit') || line.startsWith('NOT THE SAME'))).toHaveLength(1)
  })

  // ---- a runtime that was killed, or could not write ----

  /** Makes the record one of a session whose runtime was killed */
  const kill = (e: Edit) => e.json('session.json', record => { Object.assign(record, { status: 'running', recording: null, statistics: null }) })
  /** Cuts the last lines of a file off, and one more in the middle, as a crash may */
  const cut = (e: Edit, file: string, by: number) => e.lines(file, lines => {
    const kept = lines.slice(0, lines.length - 1 - by), last = kept.pop()!
    return [...kept, last.slice(0, last.length / 2)]
  })

  it.each<[what: string, session: string, change: (edit: Edit) => void, says: Array<string | RegExp>]>([
    ['found by the next session', 'killed', e => e.json('session.json', (record) => { record.status = 'crashed' }), [
      /cue-rotation, cut off when its runtime was killed\. \d+ samples\.$/]],
    ['the poses are behind', 'killed', e => cut(e, 'pose.tsv', 40), [/not compared: \d+ samples?|\d+ samples have no pose/]],
    ['the samples are behind', 'killed', e => e.lines('pose.tsv', poses => e.lines('samples.tsv', lines => [...lines.slice(0, poses.length - 40), ''])), [
      /^Its files do not all end at the same moment\. .*\b39 poses/]],
    ['the samples end in the middle of a trial that is over', 'plain', (e) => {
      kill(e)
      e.lines('trials.tsv', ([, first]) => e.lines('samples.tsv', (lines) => {
        const [, , , start, , , , end] = first!.split('\t').map(Number)
        return [...lines.slice(0, Math.round((start! + end!) / 2)), '']
      }))
    }, [/^Its files do not all end at the same moment\. .*\d poses, \d+ events/]],
    ['the events are behind', 'plain', (e) => {
      kill(e)
      cut(e, 'events.jsonl', 5)
    }, [/^Its files do not all end at the same moment\. .*\d events/]],
    ['the answers to the operator are not there', 'killed',
      e => e.lines('events.jsonl', lines => lines.filter(line => !/"src":"operator"/.test(line))), []],
    ['the answers to the operator cannot be read', 'killed',
      e => e.lines('events.jsonl', lines => lines.map(line => (/"src":"operator"/.test(line) ? line.replace('"data"', '"dato"') : line))), []],
    ['its disk was full', 'plain', (e) => {
      cut(e, 'pose.tsv', 100)
      cut(e, 'trials.tsv', 0)
      e.json('session.json', ({ recording: { files } }) => {
        Object.assign(files['pose.tsv'], { dropped: 101, sha256: null })
        Object.assign(files['trials.tsv'], { sha256: null }) // nobody could count any more
      })
    }, [/^Its files do not all end at the same moment\. .*trial/,
      /^Not all lines could be written: pose\.tsv lacks 101 of \d+, trials\.tsv lacks perhaps the last ones\. Without a hash /]],
    ['the disk took nothing of what an operator asked of the runtime', 'plain', (e) => {
      e.cell('trials.tsv', 2, 'operator', () => '1')
      e.lines('trials.tsv', lines => e.json('session.json', ({ recording: { files } }) => {
        files['trials.tsv'].sha256 = sha256(lines.join('\n'))
        Object.assign(files['commands.jsonl'], { sha256: null })
      }))
    }, [/^Not all lines could be written: commands\.jsonl lacks perhaps the last ones\./]],
  ])('compares what there is of a session that was cut off: %s', async (_what, session, change, says) => {
    const { isSame, lines } = await replay(copyOf(session, change))
    expect(lines[1]).toMatch(/^The same, bit for bit: \d+ poses, \d+ events and \d+ trials?\.$/)
    expect(isSame).toBe(true)
    for (const words of says) expect(lines).toContainEqual(typeof words === 'string' ? words : expect.stringMatching(words))
  })

  it('says when what is not the same can come from something that did not reach the log any more', async () => {
    const { lines } = await replay(copyOf('busy', (e) => {
      kill(e)
      e.lines('events.jsonl', lines => [...lines.slice(0, lineOf(lines, /"src":"operator".*"freeze":true.*"done"/) - 1), ''])
    }))
    const [, first] = /^NOT THE SAME: the first difference is at sample (\d+)\.$/.exec(lines[1]!)!
    expect(lines).toContainEqual(expect.stringMatching(new RegExp(`^pose\\.tsv, line \\d+, sample ${first}: `)))
    expect(lines).toContainEqual(expect.stringMatching(/^That is behind the end of events\.jsonl, at sample \d+: what an operator did after it is not known/))
  })

  it.each<[what: string, change: (edit: Edit) => void, says: RegExp]>([
    ['a pose', e => e.cell('pose.tsv', 700, 'x_cm', nudged), /^pose\.tsv, line 700, sample 698: x_cm /],
    ['a count of the ball', e => e.cell('samples.tsv', 700, 'raw_0_counts', () => '99'), /^samples\.tsv, line 700: the calibration /],
    ['a sample that is gone', e => e.lines('samples.tsv', lines => { lines.splice(699, 1) }), /^samples\.tsv, line 700: sample 699 comes after sample 697/],
  ])('sees without any hash that %s was changed', async (_what, change, says) => {
    const { isSame, lines } = await replay(copyOf('killed', change))
    expect(isSame).toBe(false)
    expect(lines).toContainEqual(expect.stringMatching(says))
  })

  // ---- other programs than then ----

  it('says when the programs are not those of then, and by which commit they were', async () => {
    const folder = copyOf('plain', e => e.json('session.json', ({ motion, client, compiled, runtime }) => {
      motion.core = 'three-maze motion core 0'
      client.versions = { ...client.versions, electron: '30.1.2', 'rapier3d-compat': '0.13.1' }
      compiled.sha256 = '0'.repeat(64)
      Object.assign(runtime.three_maze, { git_commit: 'a'.repeat(40), git_dirty: true, version: '0.2.9' })
    }))
    const { isSame, lines } = await replay(folder)
    expect(isSame).toBe(true) // the poses, events and trials are, and the folder has not been touched
    expect(lines).toContain('Not the same programs: the motion core was "three-maze motion core 0" and is "three-maze motion core 2" now; '
      + `Rapier was "0.13.1" and is "0.14.0" now. By other rules the same samples can give something else. Commit ${'a'.repeat(40)} has the programs of then, `
      + 'but for changes in its files that it does not have.')
    expect(lines.at(-1)).toMatch(/^Then: three-maze 0\.2\.9, commit aaaaaaaa with uncommitted changes; the motion worker in Electron 30\.1\.2\. Now: three-maze .*; in Node /)
  })

  it('does not claim what nobody knows: what the experiment was compiled to', async () => {
    const { isSame, lines } = await replay(copyOf('plain', e => e.json('session.json', (record) => { record.compiled = null })))
    expect(isSame).toBe(true)
    expect(lines).toContain('The same programs: three-maze motion core 2, three-maze collider partitioner 2, Rapier 0.14.0.')
  })

  const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

  it('points to the engine of Electron if a session that ran there is not the same here, and nobody has touched it', async () => {
    const hint = expect.stringMatching(/^The session ran in Electron 44\.7\.0, .* npm\.cmd run replay -- --electron <folder>/)
    const other = (e: Edit) => {
      e.cell('pose.tsv', 700, 'x_cm', nudged)
      e.json('session.json', ({ client }) => { client.versions.electron = '44.7.0' })
    }
    expect((await replay(copyOf('plain', other))).lines).not.toContainEqual(hint)
    expect((await replay(copyOf('plain', (e) => {
      other(e)
      e.lines('pose.tsv', lines => e.json('session.json', (record) => {
        record.recording.files['pose.tsv'].sha256 = sha256(lines.join('\n'))
        record.statistics = null
      }))
    }))).lines).toContainEqual(hint)
  })

  // ---- folders that cannot be run again ----

  it.each<[what: string, change: (edit: Edit) => void, says: string | RegExp]>([
    ['the record', e => e.remove('session.json'), 'There is no session.json: this is not the folder of a session of v1.'],
    ['a record that can be read', e => e.lines('session.json', lines => lines.slice(0, 3)), /^session\.json is damaged: /],
    ['the record of a session', e => e.json('session.json', (record) => { record.format = 'something' }), 'session.json is not the record of a session of v1.'],
    ['what later drafts of the format say', e => e.json('session.json', (record) => {
      record.format_version = '1.0.0-draft.5'
      for (const name of ['subject', 'experiment', 'motion', 'compiled', 'statistics', 'unknown']) delete record[name]
    }), 'session.json does not say what a replay has to know: it has no experiment, motion, compiled, statistics and unknown. '
      + 'It was written in version 1.0.0-draft.5 of the format.'],
    ['its experiment', e => e.json('session.json', (record) => {
      record.experiment = null
      record.unknown.experiment = 'the launcher did not give the file (--experiment-file)'
    }), 'The session has no experiment to run again: the launcher did not give the file (--experiment-file).'],
    ['the experiment that ran', e => e.json('experiment.json', ({ task }) => { task.trials.seed++ }),
      'experiment.json is not the experiment that the session ran: it has been changed since.'],
    ['the copy of its experiment', e => e.remove('experiment.json'), 'The folder has no experiment.json.'],
    ['an experiment of today', (e) => {
      e.json('experiment.json', (file) => { file.version = '9.9' })
      e.lines('experiment.json', ([text]) => e.json('session.json', ({ experiment }) => { experiment.sha256 = sha256(text!) }))
    }, /^experiment\.json cannot run with this version of three-maze: /],
    ['its tables', (e) => { e.remove('samples.tsv'); e.remove('events.jsonl') }, 'The folder has no samples.tsv and events.jsonl.'],
    ['any sample, since it never ran', (e) => {
      for (const file of ['samples.tsv', 'pose.tsv', 'events.jsonl', 'trials.tsv']) e.remove(file)
      e.json('session.json', (record) => { Object.assign(record, { status: 'aborted', abort_reason: 'The scene has gone.', recording: null }) })
    }, 'The folder has no samples.tsv, pose.tsv, events.jsonl and trials.tsv. The session was aborted: The scene has gone.'],
    ['any pose', e => e.lines('pose.tsv', ([header]) => [header!, '']), 'pose.tsv has no pose: there is nothing to hold a replay against.'],
    ['any row of a sample', e => e.lines('samples.tsv', ([header]) => [header!, '']), 'samples.tsv has no sample: there is nothing to run again.'],
    ['what the motion worker said of itself', e => e.json('session.json', (record) => {
      record.motion = null
      record.unknown.motion = 'the motion worker did not say'
    }), 'session.json does not say what moved the agent: the motion worker did not say.'],
    ['a part of what it said', e => e.json('session.json', ({ motion }) => { delete motion.settings }),
      "session.json is damaged: /motion must have required property 'settings'."],
    ['the eye height', e => e.json('session.json', ({ motion }) => { delete motion.settings.eye_height_cm }),
      'session.json does not say how high the eye was (motion.settings.eye_height_cm).'],
    ['a calibration', e => e.json('rig.json', (rig) => { rig.calibration = {} }), 'rig.json is damaged: it has no calibration of the motion device ball.'],
    ['a column', e => e.lines('pose.tsv', (lines) => { lines[0] = lines[0]!.replace('x_cm', 'X_cm') }), 'pose.tsv has no column x_cm.'],
    ['a number', e => e.cell('pose.tsv', 12, 'yaw_rad', () => '0.1.'), 'pose.tsv is damaged: "0.1." in line 12 is no number for yaw_rad.'],
    ['a number that there can be', e => e.cell('pose.tsv', 12, 'z_cm', () => '-8.5e355'), 'pose.tsv is damaged: "-8.5e355" in line 12 is no number for z_cm.'],
    ['a cell', e => e.lines('samples.tsv', (lines) => { lines[4] = '1\t2\t3' }), 'samples.tsv is damaged: line 5 has 3 cells for 12 columns.'],
    ['a line of a log', e => e.lines('events.jsonl', (lines) => { lines[2] = lines[2]!.slice(5) }), 'events.jsonl is damaged: line 3 is not JSON.'],
  ])('refuses a folder that lacks %s', async (_what, change, says) => {
    const refused = replay(copyOf('plain', change))
    await expect(refused).rejects.toBeInstanceOf(Refusal)
    await expect(refused).rejects.toThrow(typeof says === 'string' ? new RegExp(`^${says.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : says)
  })

  it('is a command: it takes several folders, or one with sessions in it, and its exit code says the worst of them', () => {
    const run = (...args: string[]) => spawnSync(process.execPath, commandOf('replay.ts', ...args), {
      encoding: 'utf8', windowsHide: true, env: { ...process.env, INIT_CWD: root },
    })
    const changedOne = path.basename(copyOf('slow', e => e.lines('link.jsonl', (lines) => { lines.pop() })))
    const one = run('slow/slow')
    expect(one).toMatchObject({ status: 0, stderr: '', stdout: expect.stringMatching(/^slow: day-to-night, complete\. \d+ samples\.\n {2}The same, bit for bit: /) })
    // The data folder of that session, which has a file of no session beside it
    writeFileSync(path.join(root, 'slow', 'notes.txt'), '')
    expect(run('slow')).toMatchObject({ status: 0, stdout: one.stdout })
    expect(run(changedOne, 'slow')).toMatchObject({ status: 1, stdout: expect.stringMatching(/\n1 the same, 1 not the same, 0 cannot be run again\.\n$/) })
    expect(run('nowhere', changedOne)).toMatchObject({
      status: 2, stdout: expect.stringMatching(/^.*nowhere: cannot be run again\.\n {2}There is no such folder\.\ncopy\d+, session slow: /),
    })
    expect(run('slow/notes.txt')).toMatchObject({ status: 2, stdout: expect.stringContaining('There is no session.json') })
    expect(run()).toMatchObject({ status: 2, stderr: expect.stringContaining('npm') })
  })

  it('leaves it to the runtime whether an operator had a part in a trial by asking for water', async () => {
    const says = async (change: (edit: Edit) => void) => (await replay(copyOf('plain', change))).lines[1]
    const flag = (e: Edit) => e.cell('trials.tsv', 2, 'operator', () => '1')
    const [first] = table(folderOf('plain'), 'trials.tsv')
    const ask = (e: Edit) => e.lines('commands.jsonl', lines => [JSON.stringify({
      t_host_ns: Number(first!.start_t_host_ns), src: 'operator', kind: 'request', cmd_id: 99, action: 'reward', data: { source: 'operator' },
    }), ...lines])
    expect(await says(flag)).toMatch(/^NOT THE SAME/)
    expect(await says((e) => { flag(e); ask(e) })).toMatch(/^The same, bit for bit/)
    expect(await says(ask)).toMatch(/^The same, bit for bit/)
  })

  it('has an example for whoever wants to look at a session', async () => {
    const folder = folderOf('example')
    expect(recordOf(folder)).toMatchObject({ status: 'complete', subject: { id: 'example' }, task: { ref: 't-maze-alternation' } })
    expect((await replay(folder)).isSame).toBe(true)
    expect(spawnSync(process.execPath, commandOf('example.ts', '--experiment', 'nowhere'), { encoding: 'utf8', windowsHide: true }))
      .toMatchObject({ status: 2, stderr: 'session:example: there is no experiment nowhere in public/experiments\n' })
  })
})
