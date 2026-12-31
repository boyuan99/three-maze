// The trials of a session as a drawing and in words: a tick for every trial in the look of its block,
// and when the session ends. For the strip under the graph of the Task workspace.
import type { Id, Task } from '../../experiment/types.ts'
import { formatNumber } from '../../ui/numbers.ts'
import { plural } from '../core/words.ts'
import { actionLists, isButtonAt } from './parts.ts'
import type { Rehearsal } from './rehearse.ts'

/** The looks of blocks, told apart without colour: strong or quiet, high or low. */
const LOOKS = ['strong', 'quiet', 'strong-low', 'quiet-low'] as const
export type BlockLook = (typeof LOOKS)[number]
const lookOf = (index: number): BlockLook => LOOKS[index % LOOKS.length]!

export interface StripBlock {
  id: string
  /** From 1. */
  first: number
  last: number
  look: BlockLook
  /** Where it begins and ends on the strip, px. */
  from: number
  to: number
}

export interface Strip {
  total: number
  /** Whether every trial has its tick; else a block is one bar. */
  ticks: boolean
  blocks: StripBlock[]
  /** One path for the ticks of each look. */
  paths: Partial<Record<BlockLook, string>>
}

const HIGH = 13
/** Ticks closer than this run together. */
const LEAST_STEP = 2.6
const half = (value: number) => Math.round(value * 2) / 2

/** The place of a trial on a strip, px; the first and the last stand at its ends. */
export const trialX = (trial: number, total: number, width: number): number =>
  total < 2 ? 0.5 : 0.5 + (trial - 1) * (width - 1) / (total - 1)
/** The trial at a place of the strip. */
export const trialAt = (x: number, total: number, width: number): number =>
  Math.max(1, Math.min(total, total < 2 ? 1 : Math.round((x - 0.5) * (total - 1) / (width - 1)) + 1))

/** How many trials the blocks have together; undefined if there are none. */
export const plannedTrials = (task: Task): number | undefined =>
  task.trials?.blocks?.reduce((sum, block) => sum + block.trials, 0)

export function stripOf(task: Task, width: number): Strip {
  const blocks = task.trials?.blocks ?? [], total = plannedTrials(task) ?? 0
  const step = (width - 1) / Math.max(1, total - 1)
  const strip: Strip = { total, ticks: step >= LEAST_STEP, blocks: [], paths: {} }
  let first = 1
  blocks.forEach((block, i) => {
    const last = first + block.trials - 1, look = lookOf(i)
    strip.blocks.push({
      id: block.id, first, last, look, from: half(trialX(first, total, width)), to: half(trialX(last, total, width)),
    })
    if (strip.ticks) {
      const low = look.endsWith('low')
      let path = strip.paths[look] ?? ''
      for (let trial = first; trial <= last; trial++) {
        // Every tenth stands higher, and the first of all, as on a ruler
        const top = trial % 10 === 0 || trial === 1 ? 0 : low ? 7 : 4
        path += `M${(Math.floor(trialX(trial, total, width) * 2) / 2).toFixed(1)} ${top}V${HIGH}`
      }
      strip.paths[look] = path
    }
    first = last + 1
  })
  return strip
}

/** A while of a rehearsed session in one world, on a strip, px. */
export interface WorldBar { world: Id, from: number, to: number }

/**
 * Which world a rehearsed session is in, on a strip of its trials. Each has the same room there; where the world changes
 * within a trial, its worlds share that by their time, and what lies between two trials is not on the strip. On the
 * scale of the time if there are no trials to show.
 */
export function worldBars({ trials, worlds, seconds }: Rehearsal, total: number, width: number): WorldBar[] {
  const spans = worlds.map(({ world, from }, i) => ({ world, from, to: worlds[i + 1]?.from ?? seconds }))
  if (trials.length < 2) {
    const scale = width / Math.max(1e-6, seconds)
    return spans.map(({ world, from, to }) => ({ world, from: from * scale, to: to * scale }))
  }
  const all = Math.max(total, trials.length), half = (width - 1) / (all - 1) / 2
  const bars: WorldBar[] = []
  const add = (world: Id, from: number, to: number) => {
    const last = bars.at(-1)
    if (last?.world === world) last.to = to
    else bars.push({ world, from, to })
  }
  let first = 0
  for (const { trial, world, from, to } of trials) {
    const left = Math.max(0, trialX(trial, all, width) - half), right = Math.min(width, trialX(trial, all, width) + half)
    // One that ends as it begins has no time to share
    if (to <= from) {
      add(world, left, right)
      continue
    }
    const at = (time: number) => left + (right - left) * (Math.min(to, Math.max(from, time)) - from) / (to - from)
    while (spans[first]!.to <= from && first < spans.length - 1) first++
    for (let i = first; i < spans.length && spans[i]!.from < to; i++) add(spans[i]!.world, at(spans[i]!.from), at(spans[i]!.to))
  }
  return bars
}

export interface StripLabel {
  x: number
  text: string
  /** The number of the last trial, set against the end of the strip. */
  end?: true
}

/**
 * The numbers at which the blocks begin, with their names where a block is wide enough for its own.
 * There may not be room for all: the wide blocks come first, since the narrow ones are read from the
 * table.
 */
export function stripLabels(strip: Strip, width: number, measure: (text: string) => number): StripLabel[] {
  const { total, blocks } = strip
  const end: StripLabel = { x: width, text: String(total), end: true }
  const taken: Array<[number, number]> = total > 1 ? [[width - measure(end.text) - 8, width]] : []
  const labels: StripLabel[] = []
  const put = (x: number, text: string): boolean => {
    const to = x + measure(text) + 8
    if (taken.some(([a, b]) => x < b && to > a) || to > width + 8) return false
    taken.push([x, to])
    labels.push({ x, text })
    return true
  }
  for (const block of [...blocks].sort((a, b) => (b.to - b.from) - (a.to - a.from))) {
    const named = `${block.first}  ${block.id}`
    if (block.from + measure(named) > block.to + 4 || !put(block.from, named)) put(block.from, String(block.first))
  }
  return [...labels.sort((a, b) => a.x - b.x), ...total > 1 ? [end] : []]
}

/** Whether the task ends it. A button that does so is somebody who ends it. */
const endsSession = (task: Task) =>
  [...actionLists(task)].some(({ at, actions }) => !isButtonAt(at) && actions.some(action => 'endSession' in action))

/** After what a session ends, besides an action of the task: 'the last block', '60 min'. */
function limitsOf({ end: { maxTrials, maxDuration, whenBlocksDone = true } = {}, trials }: Task): string[] {
  const blocks = trials?.blocks?.length ?? 0
  return [
    ...blocks && whenBlocksDone ? [blocks === 1 ? 'the last trial' : 'the last block'] : [],
    ...maxTrials !== undefined ? [plural(maxTrials, 'trial')] : [],
    ...maxDuration !== undefined ? [durationText(maxDuration)] : [],
  ]
}

/** Whether a session can end without somebody who ends it. */
export const endsByItself = (task: Task): boolean => limitsOf(task).length > 0 || endsSession(task)

/** When a session ends, without its subject: 'ends after the last block, or after 60 min'. */
export function endWords(task: Task): string {
  const ways = limitsOf(task), byTask = endsSession(task)
  if (!ways.length) return byTask ? 'ends when the task ends it' : 'goes on until somebody ends it'
  return `ends after ${ways.join(', or after ')}${byTask ? ', or when the task ends it' : ''}`
}

/** A time as it was written, to the last second: '45 s', '90 s', '2 min 30 s', '60 min', '1 h 45 min'. */
export function durationText(seconds: number): string {
  if (seconds < 100) return `${formatNumber(seconds, 3)} s`
  const [minutes, rest] = [Math.floor(seconds / 60), Number((seconds % 60).toFixed(3))]
  const hours = minutes < 100 ? 0 : Math.floor(minutes / 60)
  return [
    ...hours ? [`${hours} h`] : [], ...minutes - 60 * hours ? [`${minutes - 60 * hours} min`] : [],
    ...rest ? [`${formatNumber(rest, 3)} s`] : [],
  ].join(' ')
}

/** A time that is only known roughly, as one says it: '4.3 s', '45 s', '13 min', '2 h 5 min'. */
export function roughly(seconds: number): string {
  if (seconds < 90) return `${formatNumber(seconds, seconds < 10 ? 1 : 0)} s`
  return durationText(60 * Math.round(seconds / 60))
}
