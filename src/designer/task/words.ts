// A task in words: every event, action, condition and value as a few plain words ('enters goalLeft',
// 'reward 70 ms', 'if lastChoice is not choice'). The graph, the table, the lists and the messages all
// say it in the words of this file. A phrase is a list of words, so that the interface can colour a
// zone, link a state and set a figure in the monospaced face without taking a sentence apart again.
import type {
  Action, Comparison, Factor, GuardRef, Id, Operand, Scalar, TrialCount, WorldTransition,
} from '../../experiment/types.ts'
import { lengthOf, TIMER_UNITS } from '../../experiment/timers.ts'
import { enumerated } from '../../experiment/words.ts'
import { numberText, parseNumber } from '../../ui/numbers.ts'
import {
  ALWAYS, assignment, comparisonsOf, factorValues, parseEvent, rangeOf, SOURCE_PARTS, sourceOf, switchOf, trialCount, valuesHeld,
} from './parts.ts'
import type { Flow, PartKind, Source, Switch, Tasked } from './parts.ts'

/** What a word names; plain words have none. A figure is a number, a value anything else written in the file. */
export type WordKind = PartKind | 'figure' | 'value' | 'strong'

export interface Word {
  text: string
  kind?: WordKind
  /** Stands right behind the word before, without a space: a comma, a bracket. */
  tight?: true
  /** Belongs to the word before: no line ends between the two ('60 ms', 'choice = left'). */
  bound?: true
}
export type Phrase = readonly Word[]

export const word = (text: string, kind?: WordKind): Word => kind ? { text, kind } : { text }
const tight = (text: string): Word => ({ text, tight: true })
/** A phrase of plain texts and named words. */
export const say = (...parts: ReadonlyArray<string | Word | Phrase>): Phrase =>
  parts.flatMap(part => typeof part === 'string' ? [word(part)] : Array.isArray(part) ? part as Word[] : [part as Word])

/** A phrase in one piece: its words stand on one line where there is room for it. */
const together = (phrase: Phrase): Phrase => phrase.map((w, i) => i ? { ...w, bound: true } : w)

/** A phrase as text, for tooltips, for search and for those who hear the page. */
export const textOf = (phrase: Phrase): string =>
  phrase.reduce((text, { text: next, tight: joined }, i) => `${text}${i && !joined && !text.endsWith('(') ? ' ' : ''}${next}`, '')

/** Phrases one after another with commas between them. */
export const listed = (phrases: readonly Phrase[]): Phrase =>
  phrases.flatMap((phrase, i) => i < phrases.length - 1 && phrase.length ? [...phrase, tight(',')] : [...phrase])

/**
 * The worlds a state can be in, short enough for its block: 'in day and night', 'in all 6 worlds', 'in corridor120 and 1
 * more'. `all`: how many worlds there are.
 */
export function whereText(worlds: readonly Id[], all: number, most = 29): string {
  if (!worlds.length) return 'never reached'
  const names = `in ${enumerated(worlds)}`
  if (names.length <= most) return names
  if (worlds.length === all) return all === 2 ? 'in both worlds' : `in all ${all} worlds`
  const some = `in ${worlds[0]} and ${worlds.length - 1} more`
  return worlds.length > 1 && some.length <= most ? some : `in ${worlds.length} of ${all} worlds`
}

// ---- values ----

const number = (value: number) => numberText(value, 3)
export const valueText = (value: Scalar): string => typeof value === 'number' ? number(value) : String(value)
/** What somebody typed as one of several values: '0.5' is a number, for a timer or a reward to read, and not a word. */
export function typedValue(text: string): Scalar {
  const typed = /^[-\u2212]?[\d.,]+$/.test(text.trim()) ? parseNumber(text) : null
  return typed?.ok ? typed.value : text
}
const valueWord = (value: Scalar): Word => word(valueText(value), typeof value === 'number' ? 'figure' : 'value')

const sourceWord = ({ kind, id }: Source): Word => word(id, SOURCE_PARTS[kind])

const operandWords = (operand: Operand): Phrase => {
  const source = sourceOf(operand)
  return [source ? sourceWord(source) : valueWord(operand as Scalar)]
}

/** '2', '2–4', '1, 2, 4': what a list of numbers amounts to in the space of a figure. */
export function spanText(values: readonly Scalar[]): string {
  const distinct = [...new Set(values)]
  if (distinct.length <= 3 || !distinct.every(v => typeof v === 'number')) {
    const text = distinct.slice(0, 3).map(valueText).join(', ')
    return distinct.length > 3 ? `${text}, \u2026` : text
  }
  return rangeText(Math.min(...distinct as number[]), Math.max(...distinct as number[]))
}
const rangeText = (from: number, to: number) => from === to ? number(from) : `${number(from)}\u2013${number(to)}`

export function factorText(factor: Factor): string {
  const what = factorValues(factor)
  return 'values' in what ? spanText(what.values) : rangeText(what.from, what.to)
}

/** The numbers an amount can be: those of a list, or both ends of a range; null where nobody knows before the session. */
function numbersOf(file: Tasked, operand: Operand): { numbers: number[], range: boolean } | null {
  const source = sourceOf(operand)
  const factor = source?.kind === 'factor' ? file.task.trials?.factors?.[source.id] : undefined
  if (factor && 'uniform' in factor) return { numbers: [...factor.uniform], range: true }
  const values = !source ? [operand as Scalar] : source.kind === 'var' ? valuesHeld(file, source.id) : rangeOf(file, source).values
  return values?.length && values.every(value => typeof value === 'number') ? { numbers: [...values], range: false } : null
}

/**
 * An amount with its unit, short: '2 s', '2–4 s' for a duration drawn per trial, '3, 12 s' for one that a
 * variable holds. Where the values are not known before the session the name of the source stands there.
 */
export function amountWords(file: Tasked, operand: Operand, unit: string): Phrase {
  const text = amountsText(file, [operand])
  const source = sourceOf(operand)
  return together(text === null && source ? [sourceWord(source), word(`(${unit})`)]
    : [word(text ?? valueText(operand as Scalar), 'figure'), word(unit)])
}

/** All that several amounts of one kind can be, as one: '2, 6' for a timer that is started for either; null if it is not known. */
export function amountsText(file: Tasked, operands: readonly Operand[]): string | null {
  const known = operands.map(operand => numbersOf(file, operand))
  if (!known.length || known.includes(null)) return null
  const all = known.flatMap(one => one!.numbers)
  if (known.some(one => one!.range)) return rangeText(Math.min(...all), Math.max(...all))
  return spanText(known.length > 1 ? all.sort((x, y) => x - y) : all)
}

// ---- counts ----

/** 'A or B' */
export const either = (names: readonly Id[], kind: 'world' | 'outcome'): Phrase =>
  names.flatMap((name, i) => [...i ? [word('or')] : [], word(name, kind)])

/** The trials that a variable looks back on, and how those end that it counts: 'the last 10 trials ended with correct'. */
export const lastTrials = ({ countOf, inLast, among }: TrialCount): Phrase => listed([
  say(...inLast === 1 ? ['the last trial'] : ['the last', valueWord(inLast), 'trials'], 'ended with', either([countOf].flat(), 'outcome')),
  ...among ? [say('among those that ended with', either(among, 'outcome'))] : [],
])

/** What a variable counts, as a sentence: 'How many of the last 10 trials ended with correct'. */
export const countPhrase = (count: TrialCount): Phrase =>
  say(count.inLast === 1 ? '1 if' : 'How many of', lastTrials(count), ...count.inLast === 1 ? [tight(','), 'else 0'] : [])

// ---- events ----

/** What happens, as the end of 'when the animal ...' or 'when ...'. */
export function eventWords(event: string): Phrase {
  const { kind, name } = parseEvent(event)
  switch (kind) {
    case 'enter': return say('enters', word(name, 'zone'))
    case 'exit': return say('leaves', word(name, 'zone'))
    case 'timer': return say(word(name, 'timer'), 'runs out')
    case 'world': return say('the world has changed')
    case 'always': return say('at once')
  }
}

/**
 * Where the zone of an event is, if some of the worlds that its state can be in lack it: 'in cellar'. In the others the
 * event never comes. `worlds`: those of the state, null where there is only one; `most`: letters there is room for.
 */
export function zoneWords(
  { worlds: all }: Pick<Tasked, 'worlds'>, event: string, worlds: readonly Id[] | null, most?: number
): Phrase {
  const { kind, name } = parseEvent(event)
  if (!worlds || (kind !== 'enter' && kind !== 'exit')) return []
  const having = worlds.filter(id => Object.hasOwn(all[id]?.zones ?? {}, name))
  return having.length && having.length < worlds.length ? say(whereText(having, Object.keys(all).length, most)) : []
}

/** The same as a whole clause: 'when the animal enters goalLeft'. */
export function whenWords(event: string): Phrase {
  const { kind, name } = parseEvent(event)
  if (kind === 'enter' || kind === 'exit') return say('when the animal', eventWords(event))
  if (kind === 'timer') return say('when the timer', word(name, 'timer'), 'runs out')
  return kind === 'world' ? say('when the world has changed') : say('at once')
}

export const EVENT_ICONS: Record<ReturnType<typeof parseEvent>['kind'], string> = {
  enter: 'arrow-line-right', exit: 'arrow-square-out', timer: 'timer', world: 'globe-simple', always: 'lightning',
}

// ---- conditions ----

export const COMPARISON_WORDS: Record<Comparison, string> = {
  eq: 'is', ne: 'is not', lt: 'is under', le: 'is at most', gt: 'is over', ge: 'is at least',
}

/** A condition in words; `inner`: it stands inside another one, so what is joined gets brackets. */
export function guardWords(guard: GuardRef, inner = false): Phrase {
  if (typeof guard === 'string') return [word(guard, 'guard')]
  if ('all' in guard || 'any' in guard) {
    const [parts, joint] = 'all' in guard ? [guard.all, 'and'] : [guard.any, 'or']
    if (!parts.length) return say(joint === 'and' ? 'always' : 'never')
    const joined = parts.flatMap((part, i) => [...i ? [word(joint)] : [], ...guardWords(part, true)])
    return inner && parts.length > 1 ? bracketed(joined) : joined
  }
  if ('not' in guard) {
    const { not } = guard
    return typeof not === 'string' ? say('not', guardWords(not)) : say('not', bracketed(guardWords(not)))
  }
  const source = sourceOf(guard)
  const left = source ? sourceWord(source) : word('?')
  return comparisonsOf(guard).flatMap(({ op, right }, i) => [
    ...i ? [word('and')] : [], ...together([...i ? [] : [left], word(COMPARISON_WORDS[op]), ...operandWords(right)]),
  ])
}

const bracketed = (phrase: Phrase): Phrase => phrase.length
  ? [{ ...phrase[0]!, text: `(${phrase[0]!.text}` }, ...phrase.slice(1), tight(')')] : phrase

/**
 * The condition of a transition as it stands among the others for the same event: 'if correct', 'otherwise'. `alone`: for a
 * sentence that is read without them, which has to say what comes before.
 */
export function conditionWords({ transition, rank }: Pick<Flow, 'transition' | 'rank'>, alone = false): Phrase | null {
  const { if: guard } = transition
  if (rank === 'never') return say(alone ? '(never taken: one before it has no condition)' : 'never, the one before is always taken')
  if (guard === undefined) return rank !== 'otherwise' ? null : say(alone ? 'if no condition before it holds' : 'otherwise')
  if (rank !== 'next') return say('if', guardWords(guard))
  return alone ? say('if no condition before it holds and', guardWords(guard, true)) : say('else if', guardWords(guard))
}

// ---- actions ----

export interface ActionWords {
  /** A Phosphor icon (src/ui/icons.ts). */
  icon: string
  words: Phrase
  /** What stands at the right of a line: an amount, a name; empty for none. */
  figure: Phrase
  /** What else is to be said of it, for a line of its own: where the animal appears in another world, and how. */
  more?: Phrase
  /** A reward: the one thing in a task that is drawn in the colour of success. */
  good?: true
}

export function actionWords(file: Tasked, action: Action): ActionWords {
  if ('reward' in action) {
    const [unit, amount] = Object.entries(action.reward)[0] as [string, Operand]
    return {
      icon: 'drop', words: say('reward'), figure: amountWords(file, amount, unit === 'volumeUl' ? '\u00b5L' : 'ms'), good: true,
    }
  }
  if ('teleport' in action) return { icon: 'navigation-arrow', words: say('teleport to'), figure: [word(action.teleport, 'spawn')] }
  if ('freeze' in action) {
    return action.freeze ? { icon: 'snowflake', words: say('freeze'), figure: [] }
      : { icon: 'person-simple-walk', words: say('unfreeze'), figure: [] }
  }
  if ('display' in action) {
    return action.display === 'blank' ? { icon: 'moon', words: say('blank the display'), figure: [] }
      : { icon: 'monitor', words: say('show the world'), figure: [] }
  }
  if ('timer' in action) {
    const { timer } = action
    if (!('start' in timer)) return { icon: 'x-circle', words: say('stop timer'), figure: [word(timer.cancel, 'timer')] }
    const { key, value } = lengthOf(timer)
    return { icon: 'timer', words: say('timer', word(timer.start, 'timer')), figure: amountWords(file, value, TIMER_UNITS[key].unit) }
  }
  if ('trial' in action) {
    return action.trial === 'start' ? { icon: 'flag', words: say('start a trial'), figure: [] }
      : { icon: 'flag-checkered', words: say('end the trial'), figure: [word(action.trial.end, 'outcome')] }
  }
  if ('set' in action) {
    return {
      icon: 'equals', words: listed(Object.entries(action.set).map(([id, value]) => assignmentWords(file, id, value))), figure: [],
    }
  }
  if ('endSession' in action) return { icon: 'stop', words: say('end the session'), figure: [] }
  const to = switchOf(action)!
  const more = arrivalWords(to)
  return {
    icon: 'globe-simple', words: say(sourceOf(to.world) ? 'go to the world in' : 'go to world'), figure: operandWorld(to.world),
    ...more.length ? { more } : {},
  }
}

/** 'choice = left', 'laps + 1', and of one that counts over the last trials 'right begins anew' */
function assignmentWords({ task }: Tasked, id: Id, value: Parameters<typeof assignment>[0]): Phrase {
  if (value === 0 && trialCount(task, id)) return together(say(word(id, 'variable'), 'begins anew'))
  const { how, operand } = assignment(value)
  const less = how === 'add' && typeof operand === 'number' && operand < 0
  return together([
    word(id, 'variable'), word(how === 'be' ? '=' : less ? '\u2212' : '+'),
    ...operandWords(less ? -(operand as number) : operand)
  ])
}

const operandWorld = (world: Operand): Phrase => typeof world === 'string' ? [word(world, 'world')] : operandWords(world)

/** 'with a fade of 1 s', 'after 2 s of black'; empty for a switch at once. The usual is not said: black, and the animal held. */
export function transitionWords(transition: WorldTransition | null): Phrase {
  if (!transition || transition.type === 'cut') return []
  const { type, duration, color = '#000000', motion } = transition
  const time = together([word(number(duration), 'figure'), word('s')])
  const colour = color === '#000000' ? [] : [word(color, 'value')]
  return say(
    type === 'fade' ? say('with a fade of', time, ...colour.length ? ['through', ...colour] : [])
      : say('after', time, 'of', ...colour.length ? colour : ['black']),
    ...motion === 'continue' ? ['while the animal runs on'] : []
  )
}

/** Where the animal is in another world and how the world changes: 'at door with a fade of 1 s'; empty for the usual. */
export function arrivalWords({ spawn, keeps, transition }: Pick<Switch, 'spawn' | 'keeps' | 'transition'>): Phrase {
  const at = spawn !== null && spawn !== 'start' ? say('at', { ...word(spawn, 'spawn'), bound: true }) : []
  const place = !keeps ? at : say('in the same place', ...at.length ? ['or, without room there,', ...at] : [])
  return [...place, ...transitionWords(transition)]
}

/** An action as one phrase, for sentences: 'reward 70 ms', 'end the trial correct', 'go to world B with a fade of 1 s'. */
export const actionPhrase = (file: Tasked, action: Action): Phrase => {
  const { words, figure, more = [] } = actionWords(file, action)
  return [...words, ...figure.map(w => ({ ...w, bound: true as const })), ...more]
}

export const actionsPhrase = (file: Tasked, actions: readonly Action[]): Phrase =>
  listed(actions.map(action => actionPhrase(file, action)))

// ---- transitions ----

export interface FlowWords {
  /** 'enters goalLeft', 'if correct', 'at once' */
  when: Phrase
  /** In which worlds that can happen, if not in all that the state can be in; else empty. */
  where: Phrase
  /** The condition, where it is not already in `when`. */
  condition: Phrase | null
  does: Phrase
}

/** Whether a transition leaves its state and enters it again. */
const isAgain = ({ at, transition }: Pick<Flow, 'at' | 'transition'>) => transition.goto === at.state

/**
 * A transition in the parts the graph writes beside its line, or in its state for one that comes back to it. `worlds`: those
 * its state can be in, for an experiment with several.
 */
export function flowWords(file: Tasked, flow: Flow, worlds: readonly Id[] | null = null): FlowWords {
  const condition = conditionWords(flow)
  const actions = (flow.transition.do ?? []).map(action => actionPhrase(file, action))
  const does = listed(isAgain(flow) ? [...actions, say('begin again')] : actions)
  if (flow.at.event === ALWAYS) return { when: condition ?? say('at once'), where: [], condition: null, does }
  return { when: eventWords(flow.at.event), where: zoneWords(file, flow.at.event, worlds), condition, does }
}

/**
 * A transition as one sentence: 'when the animal enters goalLeft, reward 70 ms, go to iti'. `worlds`: those its state can be
 * in; `alone`: it is read without the others for the same event.
 */
export function flowSentence(file: Tasked, flow: Flow, { worlds = null, alone = false }: {
  worlds?: readonly Id[] | null, alone?: boolean
} = {}): Phrase {
  const { transition, at } = flow
  const parts: Phrase[] = [
    say(whenWords(at.event), zoneWords(file, at.event, worlds), conditionWords(flow, alone || flow.rank === 'never') ?? []),
    ...(transition.do ?? []).map(action => actionPhrase(file, action)),
    ...transition.goto === undefined ? [] : [say('go to', word(transition.goto, 'state'), ...isAgain(flow) ? ['again'] : [])],
  ]
  return listed(parts)
}

/** What a transition is called where there is room for a few words: 'run to judge', 'in forage'. */
export const flowTitle = ({ at, transition }: Pick<Flow, 'at' | 'transition'>): string =>
  transition.goto === undefined ? `in ${at.state}` : transition.goto === at.state ? `${at.state} again`
    : `${at.state} to ${transition.goto}`
