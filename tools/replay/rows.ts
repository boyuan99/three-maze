// The rows of a session folder that a replay is about (docs/data-format-v1.md, sections 3, 4 and 7): the samples with
// the poses that came of them, and the trials.
import fs from 'node:fs'
import path from 'node:path'
import { openTable, readLog, Refusal } from './folder.ts'
import type { LogLine, Table } from './folder.ts'
import { isLater } from './recorder.ts'
import type { TrialRow } from './recorder.ts'

// ---- samples.tsv and pose.tsv, side by side ----

const NUMBERS = ['seq', 'epoch', 't_dev_us', 'x_cm', 'feet_y_cm', 'z_cm', 'yaw_rad', 'contact', 'airborne'] as const

/** A pose by the names of its columns, but for when it reached the runtime */
export type Pose = Record<typeof NUMBERS[number], number> & { world: string }

export const isSamePose = (a: Pose, b: Pose): boolean => a.world === b.world && NUMBERS.every(name => a[name] === b[name])

/** A pose of the record, and the line it has in pose.tsv */
export interface PoseRow { line: number, pose: Pose }

function readPose(table: Table): PoseRow | null {
  if (!table.next()) return null
  const pose = { world: table.text('world') } as Pose
  for (const name of NUMBERS) pose[name] = table.number(name)
  return { line: table.line, pose }
}

/** A sample that the motion worker had, as it goes over the link, and its pose in the record */
export interface Step {
  seq: number
  sample: string
  /** Without one: 'hole' if the poses go on after it, 'end' if they do not */
  then: PoseRow | 'hole' | 'end'
}

export interface Steps extends Iterable<Step> {
  /** What has been read so far: samples, the gaps in them, and the samples lost in these */
  samples: number
  gaps: number
  lost: number
  /** The last sample */
  last: number
  /** Samples behind the last pose and the last event: the motion worker had gone, or the record ends there */
  unmoved: number
  /** Poses of samples that samples.tsv does not have */
  strays: PoseRow[]
}

/** `events`: those of the motion worker */
export function readSteps(dir: string, events: readonly LogLine[]): Steps {
  const samples = openTable(dir, 'samples.tsv', ['seq', 't_dev_us', 'dt_us', 'gap', 'd_fwd_cm', 'd_left_cm', 'd_yaw_rad'])
  const poses = openTable(dir, 'pose.tsv', [...NUMBERS, 'world'])
  const lastEvent: number | undefined = events.at(-1)?.said.seq
  const steps: Steps = {
    samples: 0, gaps: 0, lost: 0, last: 0, unmoved: 0, strays: [],
    * [Symbol.iterator]() {
      let row = readPose(poses)
      if (!row) throw new Refusal('pose.tsv has no pose: there is nothing to hold a replay against.')
      while (samples.next()) {
        const seq = samples.number('seq'), gap = samples.number('gap')
        steps.samples++
        steps.lost += gap
        if (gap) steps.gaps++
        steps.last = seq
        for (; row && isLater(seq, row.pose.seq); row = readPose(poses)) steps.strays.push(row)
        let then: Step['then'] = row ? 'hole' : 'end'
        if (row?.pose.seq === seq) {
          then = row
          row = readPose(poses)
        } else if (!row && (lastEvent === undefined || isLater(seq, lastEvent))) {
          steps.unmoved++
          continue
        }
        const [t, dt, ...d] = ['t_dev_us', 'dt_us', 'd_fwd_cm', 'd_left_cm', 'd_yaw_rad'].map(samples.written)
        yield { seq, then, sample: `{"seq":${seq},"t_dev_us":${t},"dt_us":${dt},"gap":${gap},"d":[${d.join()}]}` }
      }
      if (!steps.samples) throw new Refusal('samples.tsv has no sample: there is nothing to run again.')
      for (; row; row = readPose(poses)) steps.strays.push(row)
    },
  }
  return steps
}

// ---- trials.tsv ----

const START = ['trial', 'start_seq', 'start_epoch', 'start_t_dev_us'] as const
const END = ['end_seq', 'end_epoch', 'end_t_dev_us'] as const

/** A trial of the record but for its water, its line in trials.tsv, and when it began on the session clock */
export interface RecordedTrial { line: number, began: number, row: TrialRow }

/** By the number of the trial */
export function readTrials(dir: string): Map<number, RecordedTrial> {
  const table = openTable(dir, 'trials.tsv', [...START, ...END, 'start_t_host_ns', 'block', 'world', 'outcome', 'ended', 'operator', 'values'])
  const trials = new Map<number, RecordedTrial>()
  while (table.next()) {
    const row = {
      ...Object.fromEntries(START.map(name => [name, table.number(name)])),
      ...Object.fromEntries(END.map(name => [name, table.text(name) === '' ? null : table.number(name)])),
      block: table.text('block') || null, world: table.text('world'), outcome: table.text('outcome') || null,
      ended: table.number('ended') === 1, operator: table.number('operator') === 1, values: table.json('values'),
    } as TrialRow
    trials.set(row.trial, { line: table.line, began: table.number('start_t_host_ns'), row })
  }
  return trials
}

/**
 * The trials in or after which an operator asked for water. It can be a part that they had in the trial, but the
 * motion worker, which has nothing to do with water, says nothing of it. Such a request belongs to the trial that it
 * names or, without one, to the last that had begun.
 */
export function trialsWithTheirWater(dir: string, trials: ReadonlyMap<number, RecordedTrial>): Set<number> {
  const file = 'commands.jsonl'
  if (!fs.existsSync(path.join(dir, file))) return new Set()
  const byStart = [...trials].sort(([, a], [, b]) => a.began - b.began)
  return new Set(readLog(dir, file).flatMap(({ said: { kind, trial, t_host_ns, data } }) => {
    if (kind !== 'request' || data?.source !== 'operator') return []
    return trial ?? byStart.filter(([, { began }]) => began <= t_host_ns).at(-1)?.[0] ?? []
  }))
}
