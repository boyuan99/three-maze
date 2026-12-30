// Every action a task can do, for the menu that adds one: what it is called there, a line on what it
// does to the experiment, and the action to begin with. Some need something of the task to work on (a
// variable to set, a timer to stop); what is not there yet is made with them. A setting is no variable for the
// task to work on: it is there for the operator.
import type { Action, Id, Operand } from '../../experiment/types.ts'
import { freeId } from '../core/tree.ts'
import { addAction, addVariable, namesOf } from './edit.ts'
import type { Draft } from './edit.ts'
import { likelyValue } from './guards.ts'
import { settingOf } from './parts.ts'
import type { ListAt } from './parts.ts'
import { rewardSetting } from './settings.ts'

export interface ActionKind {
  id: string
  title: string
  /** What it does, in one short line. */
  help: string
  icon: string
  group: 'Animal' | 'Trial' | 'Timer' | 'Display' | 'Values' | 'Session'
  /** Makes it for a draft; `spawns`: the spawn points of the world it happens in. */
  make(draft: Draft, spawns: readonly Id[]): Action
}

export const ACTION_KINDS: readonly ActionKind[] = [
  {
    id: 'reward', title: 'Give a reward', help: 'Opens the valve for a moment', icon: 'drop', group: 'Animal',
    make: ({ file }) => ({ reward: { durationMs: rewardSetting(file.task) ?? 70 } }),
  },
  {
    id: 'teleport', title: 'Teleport', help: 'Puts the animal on a spawn point', icon: 'navigation-arrow', group: 'Animal',
    make: (_, spawns) => ({ teleport: spawns[0] ?? 'start' }),
  },
  {
    id: 'switchWorld', title: 'Go to another world', help: 'At once, or with a fade', icon: 'globe-simple', group: 'Animal',
    make: ({ file: { worlds, initialWorld } }) =>
      ({ switchWorld: Object.keys(worlds).find(id => id !== initialWorld) ?? initialWorld }),
  },
  {
    id: 'freeze', title: 'Freeze', help: 'Running has no effect from now on', icon: 'snowflake', group: 'Animal',
    make: () => ({ freeze: true }),
  },
  {
    id: 'unfreeze', title: 'Unfreeze', help: 'Running moves the animal again', icon: 'person-simple-walk', group: 'Animal',
    make: () => ({ freeze: false }),
  },
  {
    id: 'blank', title: 'Blank the display', help: 'Black instead of the world', icon: 'moon', group: 'Display',
    make: () => ({ display: 'blank' }),
  },
  {
    id: 'show', title: 'Show the world', help: 'Ends a blank display', icon: 'monitor', group: 'Display',
    make: () => ({ display: 'on' }),
  },
  {
    id: 'trialStart', title: 'Start a trial', help: 'The next one of the plan, with its values', icon: 'flag', group: 'Trial',
    make: () => ({ trial: 'start' }),
  },
  {
    id: 'trialEnd', title: 'End the trial', help: 'Its outcome goes into the trials table', icon: 'flag-checkered', group: 'Trial',
    make: ({ file }) => ({ trial: { end: namesOf(file, 'outcome')[0] ?? 'done' } }),
  },
  {
    id: 'timerStart', title: 'Start a timer', help: 'Something can happen when it runs out', icon: 'timer', group: 'Timer',
    make: ({ file }) => ({ timer: { start: freeId('wait', namesOf(file, 'timer')), duration: 2 } }),
  },
  {
    id: 'timerCancel', title: 'Stop a timer', help: 'It does not run out any more', icon: 'x-circle', group: 'Timer',
    make: ({ file }) => ({ timer: { cancel: namesOf(file, 'timer')[0] ?? 'wait' } }),
  },
  {
    id: 'set', title: 'Set a variable', help: 'Remembers a value: a side, a count', icon: 'equals', group: 'Values',
    make(draft) {
      const { file } = draft
      const id = namesOf(file, 'variable').find(name => !settingOf(file.task!, name)) ?? addVariable(draft, { initial: 0 }, 'count')
      return { set: { [id]: likelyValue({ task: file.task!, worlds: file.worlds }, { kind: 'var', id }) as Operand } }
    },
  },
  {
    id: 'count', title: 'Count', help: 'Adds 1 to a number', icon: 'plus-circle', group: 'Values',
    make(draft) {
      // One that counts over the last trials goes by itself
      const { file: { task } } = draft, id = namesOf(draft.file, 'variable').find((name) => {
        const variable = task!.variables![name]!
        return 'initial' in variable && typeof variable.initial === 'number' && !variable.enum && !variable.setting
      }) ?? addVariable(draft, { initial: 0 }, 'count')
      return { set: { [id]: { add: 1 } } }
    },
  },
  {
    id: 'endSession', title: 'End the session', help: 'All stops when this step is done', icon: 'stop', group: 'Session',
    make: () => ({ endSession: {} }),
  },
]

/** Of the kinds that were found for some words the one that is meant: whose title has them, not only its line of help. */
export function likelyKind(found: readonly ActionKind[], words: string): number {
  return Math.max(0, found.findIndex(kind => kind.title.toLowerCase().includes(words.trim().toLowerCase())))
}

/** Adds an action of a kind; says where it stands in the list. */
export function addActionOf(draft: Draft, at: ListAt, kind: ActionKind, spawns: readonly Id[], index?: number): number {
  return addAction(draft, at, kind.make(draft, spawns), index)
}
