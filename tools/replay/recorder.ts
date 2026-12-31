// What the recorder makes of samples, poses and events (docs/data-format-v1.md, sections 7 and 10), made once more
// from those of a replay: the rows of trials.tsv, but for the water, which is the runtime's and the valve's; the
// numbers under `statistics` in session.json; and the displacements of samples.tsv out of the raw counts.
import { reached } from '../../src/motion/core.ts'
import type { EventData } from '../../src/protocol/linkTypes.ts'

/** Whether sample `seq` comes after sample `other`: their numbers begin again at 0 after 2^32 of them. */
export const isLater = (seq: number, other: number): boolean => seq !== other && reached(seq, other)

export interface TrialRow {
  trial: number
  block: string | null
  world: string
  start_seq: number
  start_epoch: number
  start_t_dev_us: number
  end_seq: number | null
  end_epoch: number | null
  end_t_dev_us: number | null
  outcome: string | null
  ended: boolean
  operator: boolean
  values: Record<string, unknown>
}

export interface Trials {
  event(event: EventData): void
  /** By their numbers, in the order in which they began */
  readonly rows: ReadonlyMap<number, TrialRow>
}

/** As threemaze/record/trials.py builds them */
export function createTrials(): Trials {
  const rows = new Map<number, TrialRow>(), holds = new Set<string>()
  let open: TrialRow | null = null, epoch = 0
  return {
    rows,
    event(event) {
      if (event.epoch < epoch) return // stale: it changes nothing any more
      epoch = event.epoch
      const isOperators = event.source === 'operator'
      if (isOperators) {
        const isTasks = event.button !== undefined // what a button holds is the task's own
        if (event.kind === 'freeze' && !isTasks) holds[event.freeze ? 'add' : 'delete']('freeze')
        if (event.kind === 'display' && !isTasks) holds[event.display === 'blank' ? 'add' : 'delete']('display')
        if (open) open.operator = true
      }
      if (event.kind === 'world_switch') {
        if (open?.start_seq === event.seq) open.world = event.to
      } else if (event.kind === 'trial_start' && !rows.has(event.trial)) {
        open = {
          trial: event.trial, block: event.block, world: event.world, start_seq: event.seq, start_epoch: event.epoch,
          start_t_dev_us: event.t_dev_us, end_seq: null, end_epoch: null, end_t_dev_us: null, outcome: null,
          ended: false, operator: isOperators || holds.size > 0, values: {},
        }
        rows.set(event.trial, open)
      } else if (event.kind === 'trial_end') {
        const its = rows.get(event.trial)
        if (!its || its.ended) return
        Object.assign(its, {
          end_seq: event.seq, end_epoch: event.epoch, end_t_dev_us: event.t_dev_us, outcome: event.outcome,
          world: event.world, values: event.values, ended: true,
        })
        if (open === its) open = null
      }
    },
  }
}

export interface Statistics {
  sample(seq: number, dtUs: number, gap: number, forward: number, left: number): void
  pose(seq: number, epoch: number, x: number, z: number, contact: boolean): void
  summary(): Record<string, number | null>
}

/** As threemaze/record/statistics.py counts them, to the last digit: in the order of the rows, with the exact root */
export function createStatistics(): Statistics {
  let samples = 0, gaps = 0, lost = 0, poses = 0, distance = 0, path = 0, contactUs = 0
  let fastest: { speed: number, seq: number } | null = null
  let last: { epoch: number, x: number, z: number } | null = null
  const waiting: Array<{ seq: number, dtUs: number }> = []
  let first = 0 // of those that wait: the ones before it have been looked at
  return {
    sample(seq, dtUs, gap, forward, left) {
      const step = Math.sqrt(forward * forward + left * left), speed = dtUs ? step / (dtUs / 1e6) : 0
      samples++
      distance += step
      if (gap) gaps++
      lost += gap
      if (!fastest || speed > fastest.speed) fastest = { speed, seq }
      waiting.push({ seq, dtUs })
    },
    pose(seq, epoch, x, z, contact) {
      poses++
      for (; first < waiting.length; first++) {
        const one = waiting[first]!
        if (isLater(one.seq, seq)) break
        if (one.seq !== seq) continue
        if (contact) contactUs += one.dtUs
        first++
        break
      }
      if (first > 1000) waiting.splice(0, first), first = 0
      if (last?.epoch === epoch) path += Math.sqrt((x - last.x) * (x - last.x) + (z - last.z) * (z - last.z))
      last = { epoch, x, z }
    },
    summary: () => ({
      samples, gaps, samples_lost: lost, poses, distance_cm: distance, path_cm: path,
      max_speed_cm_per_s: fastest && fastest.speed, max_speed_seq: fastest && fastest.seq, wall_contact_us: contactUs,
    }),
  }
}

/** Forward, left and turn of a sample: each a row of the calibration times the counts, in the order of the axes */
export const displacement = (matrix: readonly number[][], counts: readonly number[]): number[] =>
  matrix.map(row => row.reduce((sum, factor, axis) => sum + factor * (counts[axis] ?? 0), 0))
