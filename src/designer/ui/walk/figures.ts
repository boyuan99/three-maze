// The words and the small drawings of the strip (WalkStrip.vue) and of a run of many trials
// (TrialRunDialog.vue), worked out from what the walk and the run say (src/designer/walk).
import { plural } from '../../core/words.ts'
import { valueText } from '../../task/words.ts'
import { amountsOf, clockText } from '../../walk/events.ts'
import type { WalkEvent } from '../../walk/events.ts'
import type { Reading, StateReading } from '../../walk/reading.ts'
import type { TrialMark } from '../../walk/session.ts'
import type { TrialRunSummary } from '../../walk/trialRun.ts'
import { troubleText } from '../../walk/walker.ts'
import { formatNumber, numberText, tidy } from '../../../ui/numbers.ts'

/** With one decimal, also a zero, so that a number that changes does not jump; and a proper minus sign. */
export const one = (value: number): string => value.toFixed(1).replace('-', '\u2212')

/** How long the task has been in its state, and how long at most if a timer ends it: '3.7 s of at most 60 s'. */
export function stateWords(state: StateReading): string {
  if (state.over) return 'when the session ended'
  // The tenths that are over, as the clock beside it has them (clockText)
  const gone = `${one(Math.floor(10 * state.seconds + 1e-6) / 10)} s`
  return state.until === null ? `for ${gone}` : `${gone} of ${state.atMost ? 'at most ' : ''}${formatNumber(state.until, 1)} s`
}

/** How far a zone is to walk, behind its name: 'in 83.4 cm', with the unit on the line of its number. */
export const distanceWords = (distance: number): string =>
  (distance < Infinity ? `in ${one(distance)}\u00a0cm` : 'cannot be reached')

/** Which way the animal looks: 0 is up on the plan, and it grows to the left, as headings do in the file. */
export const headingWords = (degrees: number): string => `heading ${numberText(degrees, 0)}\u00b0`

/** The part of the state's time that is over, 0 to 1; null without a timer. */
export const stateShare = (state: StateReading | null): number | null =>
  (state?.until ? Math.min(1, Math.max(0, state.seconds / state.until)) : null)

/** How many of the finished trials were rewarded: what one wants to know of a whole session. */
export const rewardedOf = (marks: readonly TrialMark[]): string =>
  (marks.length ? `in ${marks.filter(mark => mark.rewards > 0).length} of ${plural(marks.length, 'trial')}` : '')

/** What a mark in the row of trials stands for, with what a session would record of it. */
export function markTip({ trial, outcome, seconds, values }: Pick<TrialMark, 'trial' | 'outcome' | 'seconds' | 'values'>): string {
  const recorded = Object.entries(values).map(([id, value]) => `${id} ${value === null ? 'nothing' : valueText(value)}`)
  return `Trial ${trial}: ${outcome ?? 'no outcome'}, ${one(seconds)} s${recorded.length ? `; recorded: ${recorded.join(', ')}` : ''}`
}

/** A line of the events in full: what happened, more about it, and the state the task went on to. */
export function eventTip({ before, name, after, detail, state }: WalkEvent): string {
  const said = [before, name, after].filter(Boolean).join(' ')
  return `${said}${detail ? `: ${detail}` : ''}${state ? `, then the state ${state}` : ''}`
}

/** Where something is on the plan. */
export const placeText = ({ x, z }: { x: number, z: number }): string =>
  `x ${numberText(x, 1)}, z ${numberText(z, 1)} cm`

/** Why the walker could not get on at a place: 'It is stuck on its way to goalLeft, 3 times'. */
export const spotText = (spot: TrialRunSummary['stuck'][number]): string =>
  `It ${troubleText(spot)}${spot.times > 1 ? `, ${spot.times} times` : ''}`

/** A part of a whole in percent, with one decimal. But 100 is all of it and 0 nothing: 1999 of 2000 are 99.95. */
export function shareOf(count: number, all: number): number {
  const percent = all ? (100 * count) / all : 0, rounded = tidy(percent, 1)
  return rounded % 100 === 0 ? tidy(percent, 2) : rounded
}

/** The same as one reads it: '33.3 %', '90 %'. */
export const shareText = (count: number, all: number): string => `${formatNumber(shareOf(count, all), 2)} %`

/** How far a run of many trials got: '100 trials', or why it ended before all that were asked for. */
export function runEnd({ trials, open, ended }: Pick<TrialRunSummary, 'trials' | 'open' | 'ended'>): string {
  if (!ended) return plural(trials.length, 'trial')
  return `Ended ${open !== null ? `in trial ${open}` : trials.length ? `after ${plural(trials.length, 'trial')}` : 'before the first trial'}: ${ended}`
}

/** What a run of many trials came to, a line each: what it is, and its figures. */
export function runFacts({ seconds, perTrial, apart, rewards, worlds, switches }: TrialRunSummary): Array<[string, string]> {
  const figure = (value: number) => formatNumber(value, 1)
  const facts: Array<[string, string]> = [['Session time', clockText(seconds)]]
  if (perTrial) {
    const { median, shortest, longest } = perTrial
    facts.push(['A trial takes', `${figure(median)} s, from ${figure(shortest)} to ${figure(longest)} s`])
  }
  if (apart) facts.push(['From start to start', `${figure(apart)} s on average`])
  // With a word between the figures: '10, 600 ms' looks like a single one
  facts.push(['Rewards', rewards.count ? `${rewards.count}, together ${amountsOf(rewards).join(' and ')}` : 'none'])
  if (switches || worlds.length > 1) {
    const each = worlds.map(({ world, trials }) => `${world} ${plural(trials, 'trial')}`).join(', ')
    facts.push(['Worlds', `${each}; ${plural(switches, 'change')}`])
  }
  return facts
}

/** Everything the trial carries: its block, its factors, the variables of the task. */
export const trialTip = ({ trial, variables }: Pick<Reading, 'trial' | 'variables'>): string =>
  [trial?.words, ...Object.entries(variables).map(([id, value]) => `${id}: ${value}`)].filter(Boolean).join(', ')

/** The speed of the last ten seconds as a line with its end; the scale goes up to a slow run at least. */
export function speedTrace(speeds: readonly number[], width: number, height: number): { d: string, x: number, y: number } | null {
  if (speeds.length < 2) return null
  const top = Math.max(20, ...speeds), right = width - 4
  const yOf = (speed: number) => height - 1.5 - (speed / top) * (height - 3)
  const points = speeds.map((speed, i) => `${((i * right) / (speeds.length - 1)).toFixed(1)} ${yOf(speed).toFixed(1)}`)
  return { d: `M${points.join('L')}`, x: right, y: yOf(speeds.at(-1)!) }
}
