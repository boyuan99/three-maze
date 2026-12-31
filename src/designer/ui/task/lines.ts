// The contents list of the Task workspace as an array of lines: its sections, what is in them and the
// one figure that says most about each (how many transitions leave a state, how long a timer runs,
// what a variable starts with). TaskContents.vue draws it.
import { TIMER_UNITS } from '../../../experiment/timers.ts'
import type { Scalar, Task } from '../../../experiment/types.ts'
import { eventTable, factorValues, flowsOf, parametersOf, parseEvent, rangeOf, timersOf, usesOf } from '../../task/parts.ts'
import type { PartKind, Tasked } from '../../task/parts.ts'
import { durationText, plannedTrials } from '../../task/session.ts'
import {
  amountsText, amountWords, EVENT_ICONS, eventWords, factorText, spanText, textOf, valueText,
} from '../../task/words.ts'
import type { Phrase } from '../../task/words.ts'
import { followedBy } from '../../core/edges.ts'
import { pickKey } from './store.ts'
import type { Pick } from './store.ts'

export const SECTIONS = [
  { id: 'states', title: 'States', add: 'Add a state', none: 'What the task can be in: running, waiting, between two trials' },
  { id: 'events', title: 'Events', add: 'Add a transition', none: 'What the task waits for: a zone entered, a timer run out' },
  { id: 'timers', title: 'Timers', add: 'Start a timer', none: 'Something happens after a time' },
  { id: 'variables', title: 'Variables', add: 'Add a variable', none: 'What the task remembers: the last choice, a count' },
  { id: 'buttons', title: 'Buttons', add: 'Add a button', none: 'What the operator can press while a session runs' },
  { id: 'conditions', title: 'Conditions', add: 'Add a condition', none: 'What must hold for a transition, under a name' },
  { id: 'blocks', title: 'Blocks', add: 'Add a block', none: 'Trials in a row that share their parameters' },
  { id: 'parameters', title: 'Parameters', add: 'Add a parameter', none: '' },
  { id: 'factors', title: 'Factors', add: 'Add a factor', none: 'What is drawn for every trial: a side, a waiting time' },
] as const
export type SectionId = (typeof SECTIONS)[number]['id']

export interface TaskLine {
  key: string
  section: SectionId
  /** What it stands for. */
  pick: Pick
  name: string
  /** What stands instead of a plain name: 'enters goalLeft'. */
  words: Phrase | null
  /** Quiet words behind the name: 'first', 'per trial', what a button says. */
  note: string
  figure: string
  icon: string
  /** Nothing uses it. */
  idle: boolean
}

/** The values of something beside its name: written out where all of them have room in the list, else how many there are. */
function valuesText(name: string, values: readonly Scalar[]): string {
  const text = spanText(values), isWhole = !text.endsWith('\u2026')
  return isWhole && 6.9 * text.length < 118 && 6.6 * name.length + 6.9 * text.length < 146 ? text
    : `${new Set(values).size} values`
}

export function sectionLines(file: Tasked, section: SectionId): TaskLine[] {
  const { task } = file
  const line = (pick: Pick, more: Partial<TaskLine> & { icon: string, figure: string }): TaskLine =>
    ({ key: pickKey(pick), section, pick, name: 'id' in pick ? pick.id : '', words: null, note: '', idle: false, ...more })
  const uses = (kind: PartKind, id: string) => usesOf(task, kind, id).length
  switch (section) {
    case 'states': return Object.keys(task.stateMachine.states).map((id) => {
      const isFirst = id === task.stateMachine.initial
      return line({ kind: 'state', id }, {
        icon: 'circle', figure: String(flowsOf(task, id).length), note: isFirst ? 'first' : '',
        idle: !isFirst && !uses('state', id),
      })
    })
    case 'events': return [...eventTable(task)].map(([event, flows]) => line({ kind: 'event', event }, {
      icon: EVENT_ICONS[parseEvent(event).kind], name: textOf(eventWords(event)), words: eventWords(event),
      figure: String(flows.length),
    }))
    case 'timers': return timersOf(task).map(({ id, lengths, waits }) => {
      const [first] = lengths, unit = first ? TIMER_UNITS[first.key].unit : ''
      // One that is started in several places, for different times, says all of them
      const all = lengths.every(({ key }) => key === first!.key) ? amountsText(file, lengths.map(({ value }) => value)) : null
      const one = first ? textOf(amountWords(file, first.value, unit)) : 'never started'
      return line({ kind: 'timer', id }, {
        icon: 'timer', figure: all === null ? one : `${all} ${unit}`, idle: !first || !waits,
      })
    })
    case 'variables': return Object.entries(task.variables ?? {}).map(([id, variable]) => line({ kind: 'variable', id }, {
      icon: 'equals', idle: !uses('variable', id) && !followedBy(file, id).length,
      ...'countOf' in variable ? { figure: `last ${variable.inLast}` } : {
        figure: `${valueText(variable.initial)}${variable.setting?.unit ? ` ${variable.setting.unit}` : ''}`,
        note: variable.setting ? 'setting' : variable.resetEachTrial ? 'per trial' : '',
      },
    }))
    case 'buttons': return Object.entries(task.buttons ?? {})
      .map(([id, { label }]) => line({ kind: 'button', id }, { icon: 'cursor', figure: '', note: label }))
    case 'conditions': return Object.keys(task.guards ?? {}).map(id => line({ kind: 'guard', id }, {
      icon: 'git-branch', figure: String(uses('guard', id)), idle: !uses('guard', id),
    }))
    case 'blocks': return (task.trials?.blocks ?? [])
      .map(({ id, trials }) => line({ kind: 'block', id }, { icon: 'rows', figure: String(trials) }))
    case 'parameters': return parametersOf(file).map((id) => {
      const { values } = rangeOf(file, { kind: 'param', id })
      return line({ kind: 'parameter', id }, {
        icon: 'sliders-horizontal', figure: values ? valuesText(id, values) : '', idle: !uses('parameter', id),
      })
    })
    case 'factors': return Object.entries(task.trials?.factors ?? {}).map(([id, factor]) => {
      const what = factorValues(factor)
      return line({ kind: 'factor', id }, {
        icon: 'shuffle', figure: 'values' in what ? valuesText(id, what.values) : factorText(factor), idle: !uses('factor', id),
      })
    })
  }
}

/** The lines whose name has some typed words in it. */
export function findTaskLines(file: Tasked, query: string): TaskLine[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return SECTIONS.flatMap(section => sectionLines(file, section.id))
    .filter(line => words.every(word => `${line.name} ${line.note} ${line.section}`.toLowerCase().includes(word)))
}

/** 'Trials' at the head of the list: how many there are, or that nobody has said. */
export function trialsFigure(task: Task): string {
  const planned = plannedTrials(task) ?? task.end?.maxTrials
  if (planned !== undefined) return `${planned} trials`
  return task.end?.maxDuration !== undefined ? durationText(task.end.maxDuration) : ''
}
