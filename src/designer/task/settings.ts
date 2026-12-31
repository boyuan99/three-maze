// What an experiment offers the operator, as the designer helps to write it down: what a setting begins with when a
// variable is offered (what it is called, its unit and its limits, from what reads the variable), what a label can be,
// and in which steps a setting is changed.
import { LONGEST_LABEL, LONGEST_UNIT } from '../../experiment/types.ts'
import type { Id, PlainVariable, Setting, Task } from '../../experiment/types.ts'
import { lengthOf, TIMER_UNITS } from '../../experiment/timers.ts'
import { actionLists, isSame, settingOf, sourceOf } from './parts.ts'

/**
 * How long a reward opens the valve. The highest value is that of the lab's experiments of v0.3, and as long as the
 * simulated rig lets it open. The lowest is half of theirs: some of the ready-made designs give no more than 40 ms.
 */
export const REWARD: Readonly<Setting> = { label: 'Reward', unit: 'ms', min: 20, max: 300 }

/** Units as the last part of a name, as this format writes them: rewardMs, pauseS. */
const UNITS: ReadonlyArray<[RegExp, string]> = [[/Ms$/, 'ms'], [/Ul$/, '\u00b5L'], [/Cm$/, 'cm'], [/(?<=[a-z0-9])S$/, 's']]

/** 'longestTrialS' -> { label: 'Longest trial', unit: 's' } */
function inWords(id: Id): Pick<Setting, 'label' | 'unit'> {
  const [end, unit] = UNITS.find(([end]) => end.test(id)) ?? []
  const words = (end ? id.replace(end, '') : id).replaceAll('_', ' ').replace(/([a-z0-9])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`)
  const label = (words.trim() || id).slice(0, LONGEST_LABEL)
  return { label: label.charAt(0).toUpperCase() + label.slice(1), ...unit ? { unit } : {} }
}

/** The next number of one digit, such as 300 for 240, or the one before. */
function round(value: number, way: 'ceil' | 'floor'): number {
  const step = 10 ** Math.floor(Math.log10(value))
  return Number((Math[way](Number((value / step).toFixed(6))) * step).toPrecision(1))
}

/** What the variable is read for, with its unit: a reward, or else a timer, which can run as long as the pulse of one. */
function readFor(task: Task, id: Id): { isReward: boolean, unit: string } | null {
  const isIt = (operand: unknown) => isSame(sourceOf(operand), { kind: 'var', id })
  const actions = [...actionLists(task)].flatMap(list => list.actions)
  for (const action of actions) {
    if (!('reward' in action)) continue
    const isMs = 'durationMs' in action.reward
    if (isIt(Object.values(action.reward)[0])) return { isReward: true, unit: isMs ? 'ms' : '\u00b5L' }
  }
  for (const action of actions) {
    if (!('timer' in action) || !('start' in action.timer)) continue
    const { key, value } = lengthOf(action.timer)
    if (isIt(value)) return { isReward: false, unit: TIMER_UNITS[key].unit }
  }
  return null
}

const isPulse = (use: ReturnType<typeof readFor>) => use?.isReward === true && use.unit === 'ms'

/** Where the task reads the size of its rewards, if the operator can change it: another reward is to be as large. */
export function rewardSetting(task: Task | undefined): { var: Id } | null {
  const id = Object.keys(task?.variables ?? {}).find(name => settingOf(task!, name) && isPulse(readFor(task!, name)))
  return id === undefined ? null : { var: id }
}

/** The setting that a number begins as. Its limits lie around what it starts as, with room on both sides. */
export function likelySetting(task: Task, id: Id): Setting {
  const start = Number((task.variables![id] as PlainVariable).initial), use = readFor(task, id), named = inWords(id)
  const isReward = use?.isReward === true, most = start === 0 ? 10 : round(4 * Math.abs(start), 'ceil')
  if (isPulse(use) && start >= REWARD.min && start <= REWARD.max) return { ...REWARD }
  return {
    ...named, ...isReward ? { label: REWARD.label } : {}, ...use ? { unit: use.unit } : {},
    // A reward of nothing would stop the session
    min: isReward && start > 0 ? round(start / 4, 'floor') : start < 0 ? -most : 0, max: most,
  }
}

/** How far one press of an arrow key goes: a hundredth of the way from the lowest value to the highest, or a whole number. */
export function stepOf({ min, max }: Setting, value: number): number {
  const fine = max > min ? Number(`1e${Math.floor(Math.log10((max - min) / 100))}`) : 1
  return [min, max, value].every(Number.isInteger) ? Math.max(1, fine) : fine
}

const tooLong = (text: string, most: number): string | null =>
  [...text.trim()].length > most ? `At most ${most} characters` : null
/** Why the operator cannot read this on a button or beside a number; null if they can. */
export const labelProblem = (text: string): string | null => text.trim() === '' ? 'It needs a name' : tooLong(text, LONGEST_LABEL)
export const unitProblem = (text: string): string | null => tooLong(text, LONGEST_UNIT)
