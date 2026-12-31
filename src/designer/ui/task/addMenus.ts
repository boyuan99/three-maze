// What can be added to a task: the '+' of each section of its list, and all of it behind the one '+' at the
// top. Where a new thing can be of several kinds a menu asks for it.
import type { Id } from '../../../experiment/types.ts'
import type { MenuAction, MenuItem } from '../../../ui/parts/menu.ts'
import { ACTION_KINDS } from '../../task/catalogue.ts'
import type { TaskActions } from './actions.ts'
import type { SectionId } from './lines.ts'

/** `ends`: whether trials end with an outcome that could be counted. */
const variableItems = (actions: TaskActions, ends: boolean): MenuItem[] => [
  { title: 'A variable that is' },
  { label: 'A number', icon: 'hash', hint: 'a count, an amount', run: () => actions.addVariable({ initial: 0 }, 'count') },
  {
    label: 'True or false', icon: 'check-circle', hint: 'visited, done',
    run: () => actions.addVariable({ initial: false }, 'done'),
  },
  {
    label: 'One of several words', icon: 'list', hint: 'left, right',
    run: () => actions.addVariable({ enum: ['none', 'left', 'right'], initial: 'none' }, 'choice'),
  },
  {
    label: 'A count over the last trials', icon: 'list-checks', hint: ends ? '8 of the last 10' : 'no trial ends yet', disabled: !ends,
    run: actions.addCount,
  },
]
/** A button does something from the start: one that does nothing is a mistake. */
const buttonItems = (actions: TaskActions): MenuItem[] => [
  { title: 'A button that lets the operator' },
  ...ACTION_KINDS.map(kind => ({ label: kind.title, icon: kind.icon, run: () => actions.addButton(kind) })),
]
export const factorItems = (actions: TaskActions): MenuItem[] => [
  { title: 'For every trial' },
  {
    label: 'Each value equally often', icon: 'shuffle', hint: 'left, right',
    run: () => actions.addFactor({ balancedShuffle: ['left', 'right'] }, 'side'),
  },
  {
    label: 'One value by chance', icon: 'dice-five', hint: 'with weights',
    run: () => actions.addFactor({ choice: ['left', 'right'] }, 'side'),
  },
  {
    label: 'A number from a range', icon: 'arrows-horizontal', hint: '2 to 4',
    run: () => actions.addFactor({ uniform: [2, 4] }, 'delay'),
  },
]
export const parameterItems = (actions: TaskActions): MenuItem[] => [
  { title: 'For every block' },
  { label: 'A number', icon: 'hash', run: () => actions.addParameter(1, 'amount') },
  { label: 'A word', icon: 'text-t', run: () => actions.addParameter('either', 'rule') },
  { label: 'True or false', icon: 'check-circle', run: () => actions.addParameter(true, 'rewarded') },
]

/** For each section either `run`, which adds at once, or `items` to choose from. `state`: what belongs to a state goes there. */
export const waysToAdd = (actions: TaskActions, state: Id, ends: boolean): Record<SectionId, MenuAction> => ({
  states: { label: 'State', icon: 'circle', run: () => actions.addState() },
  events: {
    label: `Transition from ${state}`, icon: 'flow-arrow',
    items: actions.eventMenu(state, event => actions.connect(state, event, undefined)),
  },
  timers: { label: `Timer in ${state}`, icon: 'timer', run: () => actions.startTimer(state) },
  variables: { label: 'Variable', icon: 'equals', items: variableItems(actions, ends) },
  buttons: { label: 'Button', icon: 'cursor', items: buttonItems(actions) },
  conditions: { label: 'Condition', icon: 'git-branch', run: actions.addCondition },
  blocks: { label: 'Block', icon: 'rows', run: actions.addBlock },
  parameters: { label: 'Block parameter', icon: 'sliders-horizontal', items: parameterItems(actions) },
  factors: { label: 'Trial factor', icon: 'shuffle', items: factorItems(actions) },
})

/** All of them in one menu. */
export const allWays = ({
  states, events, timers, variables, buttons, conditions, blocks, parameters, factors,
}: Record<SectionId, MenuAction>): MenuItem[] =>
  [states, events, timers, 'rule', variables, buttons, conditions, 'rule', blocks, parameters, factors]
