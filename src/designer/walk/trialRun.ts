// A whole session in a few seconds: the walker (./walker.ts) runs the task for so many trials without
// anything being drawn, on the same physics and the same task engine as any walk, and what came of it is
// summed up: trials by outcome, how long they took, the rewards, the worlds, and every place where the
// walker could not get on. It works in slices, so that the page stays alive and one can stop it.
import type { CompileResult } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import type { Rapier } from '../../motion/instantiate.ts'
import type { RigFacts } from '../analysis/rig.ts'
import { endText, sumOf } from './events.ts'
import type { RewardSum, Tone } from './events.ts'
import { createWalkSession, startOf } from './session.ts'
import type { Recording, TrialMark, WalkSession } from './session.ts'
import { createWalker } from './walker.ts'
import type { Trouble, WalkerSettings } from './walker.ts'
import type { Ways } from './ways.ts'

export interface TrialRunOptions {
  R: Rapier
  result: CompileResult
  rig: RigFacts
  waysOf: (world: Id) => Ways
  walker: WalkerSettings
  trials: number
}

export interface OutcomeCount {
  /** Null: the task started the next trial without ending this one. */
  outcome: Id | null
  count: number
  tone: Tone
}

export interface TrialRunSummary {
  trials: readonly TrialMark[]
  /** The most frequent first. */
  outcomes: OutcomeCount[]
  /** Session time, s. */
  seconds: number
  /** Duration of the trials, s; null without any. */
  perTrial: { median: number, shortest: number, longest: number } | null
  /** The trial that was not over yet when the run ended. */
  open: number | null
  /** Session time from the start of a trial to that of the next, on average, s; null without two trials. */
  apart: number | null
  rewards: RewardSum
  /** Changes of world, and the trials that took place in each world. */
  switches: number
  worlds: Array<{ world: Id, trials: number }>
  /** Where the walker could not get on, the most frequent first; places close to each other are one. */
  stuck: Array<Trouble & { times: number }>
  /** How it ended, as the end of a sentence; '' if the trials asked for were run. */
  ended: string
  /** Whether that is the end of the task, or of the trials: it was not given up, and the task has no fault. */
  isWhole: boolean
  fault: string | null
  recording: Recording
}

export interface TrialRun {
  /** Trials finished and session time so far. */
  readonly done: number
  readonly seconds: number
  /** Goes on for about so many milliseconds; the summary once it has ended. */
  advance(budgetMs?: number): TrialRunSummary | null
  /** Ends it now; the summary is of what was run. */
  stop(): TrialRunSummary
}

/** A trial that takes longer than this many minutes of session time is not going to end. */
const LONGEST_TRIAL_S = 900
/** How often the animal is put back after a fall before the run is given up. */
const FALLS = 3

export function createTrialRun({ R, result, rig, waysOf, walker: settings, trials: wanted }: TrialRunOptions): TrialRun {
  const session = createWalkSession({ R, result, rig, keepsLast: false })
  const walker = createWalker(session, waysOf, rig.samplePeriodS, settings)
  walker.send({ kind: 'task' })
  let summary: TrialRunSummary | null = null
  let falls = 0

  /** Why the run is over, or null while it goes on. */
  function over(): string | null {
    const { engine, trials, ended } = session
    if (trials.length >= wanted) return ''
    if (ended) return endText(ended, trials.length)
    if (walker.lost) {
      const { reason } = walker.troubles.at(-1)!
      if (reason === 'fell' && falls++ < FALLS) {
        // Between two trials there is none to begin again: the task goes on with the animal on its feet
        if (session.canRepeat) session.again()
        else session.put(startOf(result, session.world))
        walker.send({ kind: 'task' })
        return null
      }
      if (reason === 'fell') return 'the walker fell off the floor'
      return reason === 'nothing to do' ? `in the state ${engine?.state ?? ''} nothing an animal does leads on`
        : 'the walker cannot get on'
    }
    // Of the trial in progress, or of the pause since the last one
    const since = ((engine?.trial?.start ?? engine?.trials.at(-1)?.end)?.t_dev_us ?? 0) / 1e6
    return session.seconds - since > LONGEST_TRIAL_S ? `a trial had not ended after ${LONGEST_TRIAL_S / 60} minutes` : null
  }

  function finish(ended: string): TrialRunSummary {
    summary = summarise(session, walker.troubles, rig.samplePeriodS, ended)
    session.free()
    return summary
  }

  return {
    get done() { return session.trials.length },
    get seconds() { return session.seconds },
    advance(budgetMs = Infinity) {
      if (summary) return summary
      const until = performance.now() + budgetMs
      do {
        const reason = over()
        if (reason !== null) return finish(reason)
        // Sixteen samples between two looks at the clock: a few milliseconds
        for (let i = 0; i < 16 && !session.ended && session.trials.length < wanted; i++) session.step(walker.sample())
      } while (performance.now() < until)
      return null
    },
    stop: () => summary ?? finish('it was stopped'),
  }
}

function summarise(session: WalkSession, troubles: readonly Trouble[], periodS: number, ended: string): TrialRunSummary {
  const { engine, trials } = session
  const outcomes: OutcomeCount[] = []
  for (const { outcome, tone } of trials) {
    const known = outcomes.find(o => o.outcome === outcome)
    if (known) {
      known.count++
      // An outcome that is rewarded now and then counts as one that went right
      if (tone === 'good') known.tone = tone
    } else outcomes.push({ outcome, count: 1, tone })
  }
  const seconds = trials.map(t => t.seconds).sort((a, b) => a - b), middle = (seconds.length - 1) / 2
  const worlds = [...new Set(trials.map(t => t.world))]
    .map(world => ({ world, trials: trials.filter(t => t.world === world).length }))
  const stuck: TrialRunSummary['stuck'] = []
  for (const trouble of troubles) {
    const known = stuck.find(s => s.reason === trouble.reason && s.world === trouble.world && s.zone === trouble.zone
      && Math.hypot(s.x - trouble.x, s.z - trouble.z) < 3)
    if (known) known.times++
    else stuck.push({ ...trouble, times: 1 })
  }
  const starts = [...engine?.trials ?? [], ...engine?.trial ? [engine.trial] : []].map(({ start }) => start.seq * periodS)
  return {
    trials, outcomes: outcomes.sort((a, b) => b.count - a.count), seconds: session.seconds,
    perTrial: seconds.length ? {
      median: (seconds[Math.floor(middle)]! + seconds[Math.ceil(middle)]!) / 2, shortest: seconds[0]!, longest: seconds.at(-1)!,
    } : null,
    open: engine?.trial?.trial ?? null,
    apart: starts.length > 1 ? (starts.at(-1)! - starts[0]!) / (starts.length - 1) : null,
    rewards: sumOf(session.rewards), switches: session.switches, worlds, stuck: stuck.sort((a, b) => b.times - a.times),
    ended, isWhole: session.fault === null && (ended === '' || session.ended !== null), fault: session.fault,
    recording: session.recording(),
  }
}
