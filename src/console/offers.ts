// What an experiment of v1 offers to whoever runs it, by its text (docs/adr/0005-experiment-file-format.md): how its trials can end, the
// blocks and the end that it plans, the values of its task, which of these the operator can set, and the buttons that they can press. Plain functions.
//
//   const offers = offersIn(content)         // throws if the text is no JSON
//
// The file says itself which values are meant for the operator, how they are called there, and how far they go (`setting`). All others are
// told by their own names, and not offered.
import type { CompiledSetting } from '../compiler/ir.ts'
import type { Button, ExperimentFile, Variable } from '../experiment/types.ts'
import { rewardIn } from './designStart.ts'
import type { SessionStatus } from './sessionLink.js'

export interface ExperimentValue {
  name: string
  /** The operator can set it. `values`: to one of these only; `initial`: what it starts as if nobody does */
  setting?: CompiledSetting & { initial: number, values?: readonly number[] }
  /** Each trial begins with its first value again */
  isPerTrial: boolean
}
/** What the operator can press. `isOfTrial`: it does something to the trial that runs, and is not meant for the next one */
export interface ExperimentButton { name: string, label: string, isOfTrial: boolean }
export interface Offers {
  /** Its names, in the order of the file */
  worlds: string[]
  /** The task counts trials. One without a task counts nothing */
  hasTrials: boolean
  /** The names with which its trials can end, in the order of the file */
  outcomes: string[]
  /** Those that it plans, in order, with their numbers of trials */
  blocks: ReadonlyArray<{ id: string, trials: number }>
  /** When the task ends the session: after so many trials, or so many seconds */
  mostTrials?: number
  mostS?: number
  values: ExperimentValue[]
  buttons: ExperimentButton[]
  /** What one reward is, if all are of one size; and the setting that says it, if one does: then it is what that starts as */
  reward?: SessionStatus['reward']
  rewardSetting?: string
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** What the task does with trials, in the order of the file. A state or a zone can be called `trial`, too */
function trialsIn(part: unknown, take: (action: 'start' | { end: string }) => void): void {
  if (!isObject(part)) return
  for (const [key, value] of Object.entries(part)) {
    if (key === 'trial' && (value === 'start' || (isObject(value) && typeof value.end === 'string'))) take(value as 'start' | { end: string })
    else trialsIn(value, take)
  }
}

function valueOf([name, variable]: [string, Variable]): ExperimentValue {
  if ('countOf' in variable) return { name, isPerTrial: false }
  const { enum: all, initial, setting, resetEachTrial = false } = variable
  if (!setting) return { name, isPerTrial: resetEachTrial }
  const { label, unit = '', min, max, applies } = setting, values = all?.filter((one): one is number => typeof one === 'number' && one >= min && one <= max)
  return { name, setting: { label, unit, min, max, ...(applies === 'nextTrial' && { applies }), initial: Number(initial), ...(values && { values }) }, isPerTrial: resetEachTrial }
}

const buttonOf = ([name, { label, do: actions }]: [string, Button]): ExperimentButton => ({ name, label, isOfTrial: actions.some(action => 'trial' in action || 'teleport' in action || 'switchWorld' in action) })

export function offersIn(content: string): Offers {
  const { worlds, task } = JSON.parse(content.replace(/^\uFEFF/, '')) as Partial<ExperimentFile>, outcomes = new Set<string>()
  let hasTrials = false
  for (const [key, part] of Object.entries(task ?? {})) {
    // A button can end a trial, too, and with a name that no state has
    if (key === 'stateMachine' || key === 'buttons') trialsIn(part, (action) => {
      hasTrials = true
      if (action !== 'start') outcomes.add(action.end)
    })
  }
  const { trials: { blocks = [] } = {}, end: { maxTrials, maxDuration, whenBlocksDone = true } = {}, variables = {}, buttons = {} } = task ?? {}
  const planned = blocks.length && whenBlocksDone ? blocks.reduce((sum, { trials }) => sum + trials, 0) : Infinity, most = Math.min(maxTrials ?? Infinity, planned), { reward, setting } = rewardIn(content)
  return {
    worlds: Object.keys(worlds ?? {}), hasTrials, outcomes: [...outcomes], blocks: blocks.map(({ id, trials }) => ({ id, trials })),
    ...(most < Infinity && { mostTrials: most }), ...(maxDuration !== undefined && { mostS: maxDuration }), values: Object.entries(variables).map(valueOf), buttons: Object.entries(buttons).map(buttonOf), ...(reward && { reward }), ...(setting && { rewardSetting: setting })
  }
}
