// What the strip under the picture says about a walk (src/designer/ui/walk/WalkStrip.vue): the time,
// the state and how long it lasts, the trial and those before it, the zones, the speed and the last
// events, worked out from the session as plain values and words. The interface asks for a reading some
// ten times a second and shows it; nothing here changes the walk.
import type { CompiledSetting, CompiledTask, CompiledTransition } from '../../compiler/ir.ts'
import type { Id, Scalar } from '../../experiment/types.ts'
import type { RewardAmount } from '../../task/engine.ts'
import { formatNumber } from '../../ui/numbers.ts'
import { plural } from '../core/words.ts'
import { amountsOf, endText, sumOf } from './events.ts'
import type { Tone, WalkEvent } from './events.ts'
import type { TrialMark, WalkSession } from './session.ts'
import type { Trouble, Walker } from './walker.ts'

export interface StateReading {
  name: Id
  /** Since the task is in it, s. */
  seconds: number
  /** When its timer, or the passage into another world, ends it, counted like `seconds`; null without one. */
  until: number | null
  /** The animal can end it before. */
  atMost: boolean
  /** The session ended in it: nothing of the task goes on. */
  over: boolean
}

export interface TrialReading {
  number: number
  of: number | null
  /** Its block, and the values drawn for it. */
  words: string
  /** Null while it goes on. */
  ended: { outcome: string, tone: Tone } | null
}

export interface Reading {
  seconds: number
  state: StateReading | null
  trial: TrialReading | null
  marks: readonly TrialMark[]
  /** `amount` of all of them together: '490 ms'. */
  rewards: { count: number, amount: string, text: string }
  zones: readonly Id[]
  /** Speed over the ground, cm/s. */
  speed: number
  /** Degrees, positive to the left of straight ahead (-Z), from -180 to 180. */
  heading: number
  speeds: readonly number[]
  /** The last lines of the list, oldest first. */
  events: readonly WalkEvent[]
  /** Of the task. */
  variables: Readonly<Record<Id, Scalar>>
  /** What the operator has set some of them to that counts from the next trial on. */
  waits: Readonly<Record<Id, Scalar>>
  ended: string | null
  fault: string | null
  frozen: boolean
  /** The task shows black. */
  dark: boolean
}

/** What the experiment lets its operator change and press while a session runs, in the order of the file. */
export interface Offers {
  settings: ReadonlyArray<{ id: Id } & CompiledSetting>
  buttons: ReadonlyArray<{ id: Id, label: string }>
}

/** Null if there is nothing. */
export function offersOf(task: CompiledTask | null): Offers | null {
  if (!task) return null
  const settings = Object.entries(task.variables).flatMap(([id, { setting }]) => (setting ? [{ id, ...setting }] : []))
  const buttons = Object.entries(task.buttons).map(([id, { label }]) => ({ id, label }))
  return settings.length || buttons.length ? { settings, buttons } : null
}

/** The zones for which a state of the task waits, that the animal enters them. */
export const awaitedZones = (task: CompiledTask, state: Id): Id[] => Object.entries(task.states[state]!.on)
  .flatMap(([event, transitions]) => (event.startsWith('enter:') && transitions.length ? [event.slice(6)] : []))

/** Degrees between -180 and 180. */
export function headingDegrees(yaw: number): number {
  const degrees = (yaw * 180) / Math.PI
  const near = degrees - 360 * Math.round(degrees / 360)
  return near <= -180 ? near + 360 : near
}

/** How many rewards there were and how much they come to: 7, '490 ms', '7 rewards, 490 ms in all'. */
export function rewardSum(rewards: ReadonlyArray<{ amount: RewardAmount }>): Reading['rewards'] {
  const sum = sumOf(rewards), { count } = sum, amount = amountsOf(sum).join(', ')
  return { count, amount, text: count ? `${plural(count, 'reward')}, ${amount} in all` : 'No reward yet' }
}

/** Without trials the walker's trouble is news for so long, s. */
const NEWS_S = 10

/**
 * What to tell of the walker's troubles now: the last one if it has given up over it, or if it came up since
 * this trial began, or the one that is just over: then it goes on, but not to where the reward is.
 */
export function troubleNow({ lost, errand, trouble }: Walker, { engine, seconds }: WalkSession): Trouble | null {
  if (lost || !trouble) return trouble
  if (!errand || trouble.reason === 'nothing to do') return null
  const trial = engine?.trial ?? engine?.trials.at(-1)
  return trouble.seconds >= (trial ? trial.start.t_dev_us / 1e6 : seconds - NEWS_S) ? trouble : null
}

/** Lines of the list that are kept on the page. */
const LINES = 80

/** `every`: also the steps that one need not see to follow the task. */
export function readWalk(session: WalkSession, { every = false }: { every?: boolean } = {}): Reading {
  const { engine } = session
  return {
    seconds: session.seconds,
    state: engine?.state ? stateOf(session, engine.state) : null,
    trial: trialOf(session),
    marks: session.trials,
    rewards: rewardSum(session.rewards),
    zones: session.zones,
    speed: session.speed,
    heading: headingDegrees(session.place.yaw),
    speeds: session.speeds,
    events: session.events.filter(event => every || !event.minor).slice(-LINES),
    variables: engine?.variables ?? {}, waits: engine?.waits ?? {},
    ended: session.ended ? endText(session.ended, session.trials.length) : null,
    fault: session.fault,
    frozen: session.frozen,
    dark: engine?.display === 'blank',
  }
}

/** Whether the task is no longer in the state after it. */
const leaves = ({ goto, do: actions }: CompiledTransition) => goto !== null || actions.some(action => 'endSession' in action)

function stateOf({ engine, task, seconds, stateSince }: WalkSession, name: Id): StateReading {
  const { on, always } = task!.states[name]!
  /** Whether an event can end the state; one that only does something in it does not. */
  const ends = (event: string) => (on[event] ?? []).some(leaves)
  const timer = engine!.timers.find(t => ends(`timer:${t.timer}`))?.due_us ?? Infinity
  const passage = (ends('world:switched') ? engine!.transition?.due_us : undefined) ?? Infinity
  const due = Math.min(timer, passage)
  return {
    name, seconds: seconds - stateSince, until: due < Infinity ? due / 1e6 - stateSince : null,
    atMost: always.length > 0 || Object.keys(on).some(event => /^(enter|exit):/.test(event) && ends(event)),
    over: engine!.ended !== null,
  }
}

function trialOf({ engine, task, planned, trials }: WalkSession): TrialReading | null {
  const open = engine?.trial, trial = open ?? engine?.trials.at(-1)
  if (!trial) return null
  const mark = open ? undefined : trials.at(-1)
  const drawn = Object.entries(trial.factors)
    .map(([id, value]) => `${id} ${typeof value === 'number' ? formatNumber(value, 2) : value}`)
  return {
    number: trial.trial, of: planned,
    words: [trial.block ?? (task?.trials ? 'after the last block' : ''), ...drawn].filter(Boolean).join(', '),
    ended: mark ? { outcome: mark.outcome ?? 'no outcome', tone: mark.tone } : null,
  }
}
