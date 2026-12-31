// What --expect holds a dry run to (./dryRun.ts), in a few words such as "at least 80 % correct". Words, because
// "correct>80%" makes the shell of Windows write into a file 80%, and nobody would hear that nothing was held.
import { shareOf } from '../../src/designer/ui/walk/figures.ts'
import type { TrialMark } from '../../src/designer/walk/session.ts'
import type { TrialRunSummary } from '../../src/designer/walk/trialRun.ts'
import type { Id } from '../../src/experiment/types.ts'
import { enumerated } from '../../src/experiment/words.ts'
import { formatNumber, tidy } from '../../src/ui/numbers.ts'

/** The command cannot be read; the message says why. */
export class Mistake extends Error {}

/** Of a name that the experiment does not have, and those that it has. */
export const noSuch = (kind: string, name: string, names: readonly Id[]): string =>
  `the experiment has no ${kind} ${name}. It has ${enumerated(names) || 'none'}`

/** How expectations are written: with an outcome and a world of the experiment, if that is known. */
export const examples = (outcome = 'correct', world = 'night'): string => 'Expectations are written like these:\n' + [
  `at least 80 % ${outcome}`, '100 % with a reward', '60 to 100 trials', `at least 20 trials in ${world}`, 'at most 45 minutes', 'at most 30 s a trial',
].map(way => `  "${way}"`).join('\n')

/** Whether a run keeps to it, and the number that the run has. */
export type Expectation = (run: TrialRunSummary) => { holds: boolean, found: string }

const LIMITS = String.raw`(?:(?<limit>at least|at most) )?(?<from>\d+(?:\.\d+)?)(?: to (?<to>\d+(?:\.\d+)?))? ?`
// "percent", since in a batch file Windows takes what stands between two % for the name of a variable
const TRIALS = String.raw`(?:(?<share>%|percent)|trials?)(?: (?:(?<rewarded>with a reward)|(?<isIn>in )?(?<name>\w+)))?`
const TIME = String.raw`(?:(?<minutes>min|minutes?)|(?<seconds>s|seconds?))(?<each> a trial)?`
const FORM = new RegExp(`^${LIMITS}(?:${TRIALS}|${TIME})$`)

/** `outcomes` and `worlds`: the names there are. */
export function readExpectation(text: string, outcomes: readonly Id[], worlds: readonly Id[]): Expectation {
  // With the capital of a sentence, or a blank too many, it says the same
  const words = text.trim().replace(/\s+/g, ' ').replace(/^At /, 'at ')
  const { limit, from, to, share, rewarded, isIn, name, minutes, seconds, each } = FORM.exec(words)?.groups ?? {}
  const low = limit === 'at most' ? 0 : Number(from), high = limit === 'at least' ? Infinity : Number(to ?? from)
  const names = isIn ? worlds : outcomes
  const why = !from || (limit && to) || low > high || (share && !rewarded && !name) ? 'this cannot be read'
    : share && Number(to ?? from) > 100 ? 'there are no more than 100 %'
    : name && !names.includes(name) ? noSuch(isIn ? 'world' : 'outcome', name, names) : null
  if (why) throw new Mistake(`"${text}": ${why}. ${examples(outcomes[0], worlds[0])}`)

  const isCounted = ({ rewards, world, outcome }: TrialMark) => (rewarded ? rewards > 0 : !name || name === (isIn ? world : outcome))
  /** What the run has of it, as it is printed: whoever has read 33.3 % can expect 33.3 %. */
  function numbersOf({ trials, seconds: whole }: TrialRunSummary): number[] {
    if (minutes || seconds) {
      return (each ? trials.map(trial => trial.seconds) : [whole]).map(time => tidy(time / (minutes ? 60 : 1), 1))
    }
    const count = trials.filter(isCounted).length
    return !share ? [count] : trials.length ? [shareOf(count, trials.length)] : []
  }
  return (run) => {
    const numbers = numbersOf(run), least = Math.min(...numbers), most = Math.max(...numbers)
    if (!numbers.length) return { holds: false, found: 'no trial was over' }
    const figures = [...new Set([least, most])].map(value => formatNumber(value, 2)).join(' to ')
    const unit = share ? '%' : minutes ? 'min' : seconds ? 's' : most === 1 ? 'trial' : 'trials'
    return { holds: least >= low && most <= high, found: `${figures} ${unit}` }
  }
}
