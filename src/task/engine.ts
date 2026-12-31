// The interpreter of declarative tasks (ADR-0002 Decision, Motion worker, Clock and order, Stamps;
// ADR-0005 F5; plan item TS-13): runs the state machine of a compiled task (src/compiler/ir.ts) on
// the clock of the device samples. The motion worker (src/motion/experiment.ts) and the scene
// designer's walk mode run it; ./coreTask.ts joins it to the motion core.
//
// It knows no wall clock, no randomness and no geometry: a host moves the agent and hands over, for
// every sample, its stamp and the zones the agent left and entered. So one stream of samples gives
// one log, however the samples are delivered and wherever the engine runs.
//
// One sample, in this order (ADR-0002, Clock and order):
// 1. the first sample starts the task: it enters the initial state;
// 2. the zones left, then the zones entered, in the order of the zone sensor (each by id);
// 3. what is due, by due time: the end of a transition between two worlds, then the timers by id.
// (Inputs such as licks come before the zones; the format has none yet.)
//
// Each event runs to completion before the next one. Of the current state's transitions for the event
// the first one whose guard holds is taken: the state's `exit` actions run, then the transition's
// `do`, then the next state's `entry`. A transition without `goto` runs its `do` only; one whose
// `goto` names its own state leaves and enters it. Then `always` is tried, again and again until
// none of its guards holds. How that goes on depends only on the state, the world, the trial and the
// variables: if it comes back to where all of them are the same, it would never end, and the task stops
// with a fault there rather than give the same reward a hundred times. A chain that changes something
// at every turn is stopped after MAX_ALWAYS_STEPS steps for one event.
//   Passing over planned trials is not going round, however many they are: a task leaves a training block
// when the animal has reached a criterion by starting its other trials and ending each at once. So a step
// before which the next planned trial has started is taken for the first one, if the task has ended the
// trial before it itself and given no reward since the last step. A chain in which it pays for a trial that
// began there passes nothing over: it goes from trial to trial without the animal.
//
// Timers. A timer started for d seconds, or so many ms, at a sample with device time t is due at t + d and fires at
// the first later sample whose device time is at least that, so never at the sample that started it
// and, after a gap in the stream, late. It belongs to the task, not to a state: it runs until it
// fires or is cancelled. Starting a running timer starts it anew; cancelling one that is not
// running changes nothing. Times are whole microseconds; what would come after more than 2^53 of them,
// 285 years, is due then.
//
// Teleports (ADR-0001 R4; ADR-0002, Stamps; ADR-0005, Amendment 2026-12-24; protocol/v1/SPEC.md V3).
// The action moves the agent at once: the sample's own move is over, so this is between two samples.
// From there on the records carry the new epoch. The zones the agent left and entered by it are
// logged as `exit:` and `enter:` events with cause 'teleport' when the event in progress has run to
// completion, and the state machine never sees them: they are not the animal's behaviour, and since
// a guard cannot read an event's cause, a handler could not tell them from the animal's own
// crossings. An agent teleported into a reward zone thus earns nothing by it, and when it walks out
// of the zone that is an ordinary exit. What a task does because of a teleport belongs after the
// action itself.
//   Crossings of the same sample that still wait when an event teleports the agent are stale: they
// are logged with their own epoch and not dispatched, the rule ADR-0002 gives code tasks. Otherwise
// the animal's last step at the old place could end the trial that has just started at the new one.
// Timers do not depend on the place and fire as usual.
//
// Worlds (ADR-0005, Amendment 2026-12-24). The engine knows which world the agent is in: {param} reads
// that world's `taskParams` where the trial's block has no such parameter. `switchWorld` does at one
// sample what a teleport does, whatever its transition: the agent stands on the target's spawn in the
// target world at once, a new epoch begins, and the zones left in the old world and entered in the new
// one are logged, with cause 'world_switch', and never given to the state machine; crossings that still
// wait are stale. The names of zones and spawns mean those of the current world from then on.
//   With `keep` the agent stays where it is and looks where it looked, if it has room there in the target world:
// the host, which has the geometry, is asked right before. If it has none it goes to the spawn. The record of the
// switch says which of the two it was: it names the spawn only if the agent was put on it. All else is the same.
//   The transition is what is seen of it. A cut is over at once: its event `world:switched` comes when
// the event in progress has run to completion, before anything else of the sample. A blank or a fade
// ends, as a timer fires, at the first later sample whose device time is at least its duration after
// the switch, and the event comes then. Events go on meanwhile: timers fire and, with motion 'continue',
// zones are crossed in the new world. With motion 'freeze' the agent is held until the transition has
// ended. That is not the task's own `freeze`: what the task asks for in the meantime holds from the end
// of the transition on.
//   A later switch takes the place of one whose `world:switched` has not come yet, because its
// transition still runs or because one event made both: the agent goes on to the new target at once,
// what is left of the old transition is dropped, and one `world:switched` comes, at the end of the last.
// So the agent is always in the world that the task has sent it to last, whether or not the task waits
// for the event; a switch that was refused instead would leave the task in a state that was written for
// another world, with a spawn or a parameter missing there.
//   A task that cuts again at every `world:switched` would never end the sample. It stops with a fault as
// `always` does: when it comes back to where nothing has changed, or after MAX_CUTS cuts in a row.
//
// Trials. `trial: start` takes the next planned trial, or an unplanned one once the plan is used up,
// numbered on; it resets the variables that ask for it, and {param} and {factor} read that trial's
// values from then on, also after its end (a timer for the inter-trial interval needs them), until
// the next one starts. Started while another trial is open, it first closes that one without an
// outcome, as the recorder's trials table does (threemaze/record/trials.py). `trial: end` with none
// open changes nothing; both are logged.
//
// Counts. A variable that counts over the last trials takes a trial in at the moment at which that is ended
// with an outcome, by the task or by an operator, so all that is done, asked or recorded after that has it:
// what is recorded of this very trial, too. No record says so, since the log has the outcomes. Setting it to 0
// forgets the trials so far; nothing else can be set. With such a variable the end of a trial is something
// that a condition can see. So a chain comes back to where nothing has changed only if the trials that are
// counted are the same as well, and a trial is open, or none, as it was then.
//
// The end. When a condition of `end` is met, or at an `endSession` action, the session ends after
// the current sample (schema/vocabulary.json): the sample's events still run, but no new trial
// starts. If the task then reads what only a first trial would have given it, or goes round because the
// trial it asks for does not come, the rest of the sample is left out: that is no mistake. After the end
// nothing runs any more. A transition that is still running then lets the agent go, and its event does not
// come.
//
// An operator. Somebody who watches the session can step in with perform(): an action in the form of the
// file, carried out between two samples by the same functions as the task's own. It is done after the last
// sample applied or, with `applySeq`, as soon as that sample has been; one that is past means now. It runs
// to completion like an event of the task: `always` transitions whose guards hold by then are taken, the
// zones that it makes the agent leave and enter are logged, and `world:switched` comes at the end of its
// switch. Those that it leaves are given to the state machine too, unlike what a teleport of the task leaves:
// a task that waits in a zone would otherwise reward an animal that is not there any more. What the task does
// in answer is the task's own, a fault included.
//   Refused with a sentence, before anything has happened, is what the experiment does not have, a value
// that will not do, and what finds nothing to be done to: no trial is open to be ended, the open one is the last
// and none can start after it, the timer to cancel does not run. Before the first sample there is nothing to stamp a record with, and who presses a button
// means now, not the moment, perhaps much later, at which the session begins: that is refused as well,
// unless `applySeq` says to wait. After the end of the task everything is, because its `end` is the last
// record of a session.
//   What an operator asks for by `freeze` and `display` is kept apart from what the task asks for: the agent
// is held, and the screen black, as long as one of the two wants it so. Otherwise the next step of the task
// would let the agent run, or light the screen, while the operator sees to something; and an operator's
// "on", which is to end their own blank, would show the animal what the task hides from it between two
// trials.
//   `source` says of a record that an operator brought it about: the action, the crossings that it causes,
// the event of a timer they started or of a switch they made, the end of the session. In all else the log is
// as if the task had done it. So a session can be run again from its samples and its log: each action of the
// operator, with the `seq` of its record as `applySeq`, gives the same log again.
//   A setting (the `setting` of a variable) can be set only within its limits, whether the value is written in
// the action or read. The limits are for the operator: the task itself may go beyond them. What the operator
// has set a setting to outlives a trial that is lost, as their freeze does; every other variable is then again
// what it was when that trial began.
//   One that applies from the next trial on keeps its value until that starts, whoever starts it, and the record of
// the action says so with `waits`. The start of the trial is the moment at which the variable changes: its record has
// all variables as they are by then. Until then the operator can change it again, or take it back. The task
// itself, and a button, change it at once, as they do any other variable.
//   What follows a setting without the task, such as the side of a zone, the host is told of (valuesChanged()).
//
// A button. The operator can also press one of the experiment's `buttons`, with {press: <id>}. Its actions
// were written with the task, so they are done as those of the entry of a state are, in whatever state the
// task is in: what cannot be done then is passed over and logged, a freeze and a blank screen are the task's
// own, a teleport gives the state machine no exits, no limit of a setting holds, and a value that will not do
// is a fault. Only `source` is different: it says of all that comes of them that the operator has brought it
// about, and `button`, on the records of the actions themselves, which button it was. The log has a record of the
// press, right before what it does.
//
// A fault stops the task at once and says why: the endless `always` above, a {param} or {factor} that
// has no value, a variable set to a value it cannot have, a timer without a usable duration, a reward of
// nothing, a switch to a world or a teleport to a spawn that does not exist. These are mistakes in the
// experiment file. A silent default would let the session go on with something other than the experiment
// that was meant.
import { COMPARE } from '../experiment/compare.ts'
import { beyondLimits } from '../experiment/limits.ts'
import { lengthOf, TIMER_UNITS } from '../experiment/timers.ts'
import type { LengthKey } from '../experiment/timers.ts'
import { COMPARISONS } from '../experiment/types.ts'
import type { Action, GuardRef, Id, NumberOperand, Operand, Scalar } from '../experiment/types.ts'
import type {
  CompiledAction, CompiledTask, CompiledTransition, CompiledWorldTransition,
} from '../compiler/ir.ts'
import { isUint32, reached } from '../motion/core.ts'
import type { Stamp, ZoneChange } from '../motion/core.ts'
import {
  canHold, cannotAdd, cannotHold, isAmount, isDuration, noAmount, noDuration, readAction,
} from './actions.ts'
import type { Press } from './actions.ts'
import { numberOf, takeIn } from './counts.ts'
import type { Counted } from './counts.ts'

/** The most `always` transitions one event may take: more is taken for an endless loop. */
export const MAX_ALWAYS_STEPS = 100
/** The most cuts to another world in a row, each made at the event of the one before, for the same reason. */
export const MAX_CUTS = 100

export type RewardAmount = { durationMs: number } | { volumeUl: number }
export type DisplayState = 'blank' | 'on'
/** Why the agent left or entered a zone: by its own movement, or because the task put it elsewhere. */
export type CrossingCause = 'move' | 'teleport' | 'world_switch'
/** Who can have an action carried out besides the task. */
export type ActionSource = 'operator'
type Values = Record<Id, Scalar>

/**
 * Why a session ended: its `endSession` action, one of the conditions of its `end` (by its name in
 * the file), the host (stop()), or a fault.
 */
export type EndReason = 'endSession' | 'maxTrials' | 'maxDuration' | 'whenBlocksDone' | 'stopped' | 'fault'

/**
 * An action as it was carried out: the file's form, with every operand replaced by its value; of `set`,
 * the values that the variables have now. Timers, trials and switches have records of their own.
 */
export type DoneAction =
  | { reward: RewardAmount }
  | { teleport: Id }
  | { freeze: boolean }
  | { display: DisplayState }
  | { set: Values }
  | { endSession: Record<string, never> }

/** What a record says, without the stamp. */
type Happening =
  /** A state was entered; its entry actions follow. from: null when the task started or resumed. */
  | { type: 'state', state: Id, from: Id | null, resumed?: true }
  /**
   * An event, taken up in `state`. transition: the index of the transition it took, in the state's
   * list for that event; null if it took none.
   * - 'enter:<zone>', 'exit:<zone>': with the cause of the crossing. Those with cause 'teleport' or
   *   'world_switch', but for an exit that an operator caused, and stale ones, were not given to the state
   *   machine (see the file comment). Of a
   *   switch, the zones left are the old world's and the zones entered the new one's.
   * - 'timer:<timer>': the timer fired; due_us is when it was due.
   * - 'world:switched': the transition of the last switch has ended; due_us is when it was due, for all
   *   but a cut.
   * - 'always': an `always` transition was taken.
   */
  | {
    type: 'event', event: string, state: Id | null, transition: number | null,
    cause?: CrossingCause, stale?: true, due_us?: number,
  }
  /**
   * An action was carried out. trial, for a reward only: the trial it belongs to, the open one or,
   * between two trials, the one that ended last (docs/data-format-v1.md, trials.tsv). waits, for settings that an
   * operator has set: the variables get these values with the start of the next trial.
   */
  | { type: 'action', action: DoneAction, trial?: number | null, waits?: true }
  | { type: 'timer', edge: 'start', timer: Id, due_us: number }
  /** running: false for a timer that was not running; nothing changed then. */
  | { type: 'timer', edge: 'cancel', timer: Id, running: boolean }
  /**
   * The agent was put into another world, or the same one again: it is in `to` from here on, and the
   * records after this one have the new epoch. spawn: where it stands there; absent if it has kept its place.
   * due_us: when the transition ends and the event 'world:switched' comes, unless another switch comes before
   * it; null for a cut.
   */
  | {
    type: 'world', edge: 'switch', from: Id, to: Id, spawn?: Id, transition: CompiledWorldTransition,
    due_us: number | null,
  }
  /**
   * The host put the agent into another world (teleported()), or the session begins or goes on in one:
   * from is null then. Without this record it begins in the one the experiment names.
   */
  | { type: 'world', edge: 'put', from: Id | null, to: Id }
  /**
   * block: null for an unplanned trial. world: the one the agent is in. variables: all of them after the
   * reset; with the trial's number they are what ADR-0002 asks to log at a trial boundary.
   */
  | {
    type: 'trial', edge: 'start', trial: number, block: Id | null, world: Id, params: Values,
    factors: Values, variables: Values,
  }
  /**
   * outcome: null if the task started the next trial without ending this one. world: the one it took place
   * in (OpenTrial.world).
   */
  | {
    type: 'trial', edge: 'end', trial: number, block: Id | null, world: Id, outcome: Id | null,
    values: Record<Id, Scalar | null>,
  }
  /** A `trial` action that changed nothing. */
  | {
    type: 'trial', edge: 'ignored', request: 'start' | 'end',
    reason: 'no trial is open' | 'the session is ending',
  }
  /** The operator has pressed a button; what it does follows. */
  | { type: 'press', button: Id }
  | { type: 'fault', message: string, state: Id | null }
  /** The last record of a session. trial: the trial that was still open, if any. */
  | { type: 'end', reason: EndReason, trial: number | null }

/**
 * One line of the task's log, stamped with the sample it belongs to (ADR-0002, Stamps): seq and
 * t_dev_us are the sample's, epoch the one in force. The records of a session, with its compiled
 * task, are enough to follow its state, variables, timers and trials from sample to sample.
 * source: who brought it about, if it was not the task (see the file comment, An operator). button: it is an
 * action of this button, which they have pressed.
 */
export type TaskRecord = Stamp & { source?: ActionSource, button?: Id } & Happening

export interface TeleportResult {
  /** The epoch the teleport began. */
  epoch: number
  /** The zones the agent left and entered by it: exits, then entries, each by id. */
  changes: readonly ZoneChange[]
}

/**
 * What the engine asks of its host while it runs a sample: each call comes at its action, right after
 * the action's record, with the triggering sample's stamp and the epoch in force. None of them may
 * call a method of the engine; reading its properties is fine.
 */
export interface TaskHost {
  /** Receives everything that happens, in order; each record is a new plain object. */
  log(record: TaskRecord): void
  /**
   * Moves the agent to a spawn now, before the next sample, with its feet on the floor (ADR-0001
   * R4), and starts a new epoch. Throws a TaskFault if the world has no such spawn, as when an operator has
   * put the agent into a world that the task did not expect.
   */
  teleport(spawn: Id, stamp: Stamp): TeleportResult
  /**
   * Puts the agent into a world now, before the next sample, on a spawn of it with its feet on the
   * floor or, with null, where it is, and starts a new epoch, as teleport() does; the transition begins to
   * show with it, in the place of one that still runs. The changes are the zones left in the old world, then
   * those entered in the new one. A host with a single world can leave this out: a task that switches worlds
   * then cannot run on it.
   */
  switchWorld?(world: Id, spawn: Id | null, transition: CompiledWorldTransition, stamp: Stamp): TeleportResult
  /**
   * Whether the agent has room in a world where it is now. Asked right before a switch that is to keep its place,
   * whose record says what came of it. Without it no place is kept.
   */
  hasRoomIn?(world: Id): boolean
  /**
   * Why the agent cannot be put on a spawn of a world, in a sentence; null if it can. Asked before a
   * teleport or a switch of an operator, so that nothing has happened if it cannot; also before a switch that is
   * to keep its place, which may need the spawn. Without it every spawn is taken to be there.
   */
  cannotGoTo?(world: Id, spawn: Id): string | null
  /**
   * The transition of the last switch has ended: the new world is to be seen. Right before the event
   * `world:switched`; not called for a cut, which has nothing to end, nor when the session ends before
   * the transition does.
   */
  switched?(world: Id, stamp: Stamp): void
  /**
   * Discards the agent's locomotion from the next sample on (true), or applies it again: because the
   * task or an operator says so, or for as long as a transition holds the agent.
   */
  freeze(frozen: boolean, stamp: Stamp): void
  /** Shows black, or the world again. */
  display(mode: DisplayState, stamp: Stamp): void
  /** Asks for one reward; trial is the trial it belongs to, null before the first. */
  reward(amount: RewardAmount, stamp: Stamp, trial: number | null): void
  /** What an operator has set counts from now on. The variables are all of them, for whatever follows one. */
  valuesChanged?(variables: Readonly<Values>): void
  /** The task has ended, after its last record. Not called when the host itself called stop(). */
  endSession(reason: EndReason, stamp: Stamp): void
}

export interface RunningTimer {
  timer: Id
  /** Device time at which it is due, µs. */
  due_us: number
  /** Who started it, if not the task. */
  source?: ActionSource
}

/** A transition between two worlds that has not ended. */
export interface RunningTransition {
  /** Device time at which it ends, µs. */
  due_us: number
  /** 'freeze': it holds the agent until then. */
  motion: 'freeze' | 'continue'
  /** Who made the switch, if not the task. */
  source?: ActionSource
}

/** What the task and an operator ask for, each on their own. */
export interface Asked {
  display: DisplayState
  frozen: boolean
}

export interface OpenTrial {
  /** From 1, counted over the session. */
  trial: number
  /** Null for an unplanned trial. */
  block: Id | null
  /**
   * The world it began in. A switch at the sample that started it counts, whichever of the two the task
   * does first: a trial that starts and at once goes to another world takes place there.
   */
  world: Id
  params: Values
  factors: Values
  /** The sample at which it started. */
  start: Stamp
}

export interface FinishedTrial extends OpenTrial {
  /** Null if the task started the next trial without ending this one. */
  outcome: Id | null
  /**
   * The values of `record.perTrial` at the end; null for a parameter that neither the trial's block nor the
   * world it took place in has.
   */
  values: Record<Id, Scalar | null>
  end: Stamp
}

/**
 * Where a session can go on after its worker was restarted (ADR-0002, Rig runtime: resume at a trial
 * boundary). Plain JSON.
 *
 * Between two trials it is the whole state of the task, and a resumed task goes on from it exactly.
 * While a trial is open it is where that trial started: the trial is lost, and the resumed task
 * enters the state it was started in and starts the next planned one.
 *
 * Actions of an operator that still wait for their sample are not part of it.
 */
export interface TaskSnapshot {
  state: Id
  /** The state is entered again, with its entry actions; false: the task goes on inside it. */
  enter: boolean
  /** Trials started so far, a lost one included: the next one has the number after it. */
  trial: number
  /** What {param} and {factor} read. */
  params: Values
  factors: Values
  variables: Values
  /** The trials that each variable looks back on that counts over the last ones. Absent: there is none. */
  counts?: Record<Id, Counted>
  /** What an operator has set settings to that count from the next trial on. Absent: nothing waits. */
  waits?: Values
  timers: RunningTimer[]
  /**
   * The world the agent is in; a host that resumes puts it there. Without it: the one a session starts
   * in, as in a snapshot of a task that knows no worlds.
   */
  world?: Id
  /**
   * The transition that was running, if any. Its event and its hold on the agent are resumed, not what
   * was seen of it. With `enter`, a switch that the entry actions make takes its place.
   */
  transition?: RunningTransition | null
  /**
   * A cut had been made and its event `world:switched` was still to come, as when the state that begins the
   * trial is entered by one: the event comes when the state has been entered again. Who made the cut; true
   * is the task.
   */
  arrived?: true | ActionSource
  display: DisplayState
  /** The task's own freeze, whatever a transition or an operator does. */
  frozen: boolean
  /** What an operator asked for when the snapshot was taken, also if a trial is lost. Absent: nothing. */
  operator?: Asked
  /** Device time of the session's first sample, from which `end.maxDuration` counts; null before it. */
  first_t_dev_us: number | null
  trials: FinishedTrial[]
}

export interface PerformOptions {
  source: ActionSource
  /**
   * The sample after which to do it, as soon as that has been applied or, if it is lost, the first one
   * after it. Without it, and for a sample that is past: after the last one applied.
   */
  applySeq?: number
  /**
   * The trial that had started last when it was asked for, or 0 if none had. If another one has started when
   * it is to be done, it is refused: it was not meant for that one.
   */
  trial?: number
}

/** What has become of an action: the sample after which it took effect, or why nothing has happened. */
export type Performed = { seq: number } | { refused: string }

export interface TaskEngine {
  /**
   * Runs one sample, after the host moved the agent by it: its stamp, and the zones the agent left
   * and entered with that move, in the zone sensor's order (src/motion/core.ts ZoneSensor). To be
   * called for every applied sample, in seq order. Does nothing once the task has ended.
   */
  sample(stamp: Stamp, changes: readonly ZoneChange[]): void
  /**
   * The host moved the agent of its own accord, between two samples (an operator's reset, a placement at
   * the start): the zone changes are logged with cause 'teleport', and nothing else. `world`: the world
   * it is in now, if that is another one; then the cause is 'world_switch'. A transition that runs is not
   * touched by either.
   */
  teleported(result: TeleportResult, world?: Id): void
  /**
   * Does an action of the experiment file for an operator, or presses a button of the experiment for them (see
   * the file comment), and answers when it has been done or refused. `action` may be any JSON value: it comes
   * from outside. Those that wait for one sample are done in the order in which they were asked for; one whose
   * sample never comes is not answered, unless the task ends. An error of the host is thrown at whoever called:
   * here or, if it waited, at sample().
   */
  perform(action: Action | Press, options: PerformOptions): Promise<Performed>
  /** Ends the task from outside, between two samples: with a message as a fault, else as 'stopped'. */
  stop(fault?: string): void
  /** The current state; null before the first sample. */
  readonly state: Id | null
  /** The world the agent is in; after a switch the new one at once, whatever is still seen. */
  readonly world: Id
  /** The transition between two worlds that is running; null if there is none. */
  readonly transition: RunningTransition | null
  /** The variables' values now, a copy. */
  readonly variables: Values
  /** The trials that those of them look back on that count over the last ones. */
  readonly counts: Readonly<Record<Id, Counted>>
  /** What an operator has set settings to that count from the next trial on, a copy. */
  readonly waits: Values
  readonly trial: OpenTrial | null
  /** The running timers, by due time, then by id. */
  readonly timers: readonly RunningTimer[]
  /** The finished trials, in order. */
  readonly trials: readonly FinishedTrial[]
  /** What the task last asked for; 'on' and false at the start. Transitions and operators change neither. */
  readonly display: DisplayState
  readonly frozen: boolean
  /** Why the task ended; null while it runs. */
  readonly ended: EndReason | null
  /** Where the session can go on from, for createTaskEngine's `resume`; between two samples only. */
  snapshot(): TaskSnapshot
}

/**
 * A mistake in the experiment that shows only when it runs. A host that cannot do what the task asks for,
 * because the experiment has no such thing, throws one as well: the task stops with it, and says why.
 */
export class TaskFault extends Error {}
/** The session ends before a trial for which the task asks, and it goes on as if that had started. */
class NoTrialAnyMore extends Error {}

interface Rule {
  holds: () => boolean
  do: Array<() => void>
  goto: Id | null
}

/** An action to be done for somebody other than the task, or a button that they press, and what does it. */
interface Job {
  wanted: CompiledAction | Press
  act: () => void
  source: ActionSource
  /** The trial it is meant for, by its number. */
  trial?: number
}

interface StateRules {
  entry: Array<() => void>
  exit: Array<() => void>
  on: Map<string, Rule[]>
  always: Rule[]
}

/** Steps that lead from one to the next at one sample, with no event in between. */
interface Chain {
  /** Where the task was at each step so far, as far as it decides what comes next. */
  places: Set<string>
  /** How many trials had started and how many rewards had been given by the last one. */
  started: number
  rewards: number
  /** How many trials had started at the first of them. */
  first: number | null
}
const noSteps = (): Chain => ({ places: new Set(), started: 0, rewards: 0, first: null })

/** The event of a switch between worlds. */
const SWITCHED = 'world:switched'

const microseconds = (seconds: number) => Math.round(seconds * 1e6)
const shown = (value: unknown) => JSON.stringify(value)
/** The field that says who it was, if it was not the task. */
const by = (source: ActionSource | undefined) => (source ? { source } : {})
/** A value by name, or undefined: a name an author chose may be one every object has (constructor). */
const own = <T>(values: Readonly<Record<Id, T>>, id: Id): T | undefined =>
  Object.hasOwn(values, id) ? values[id] : undefined

/** By due time, then by id, compared by character code (ADR-0002, Clock and order; ADR-0005 F4). */
const byDueTime = (a: RunningTimer, b: RunningTimer) =>
  a.due_us - b.due_us || (a.timer < b.timer ? -1 : a.timer > b.timer ? 1 : 0)

/**
 * An engine for one session of a task. The task must be one that compiled without errors: a
 * reference to a state, guard, variable or world that does not exist throws a TypeError here, as does a
 * switch between worlds on a host that has no switchWorld(). With `resume` the session goes on from a
 * snapshot instead of starting anew. `startWorld`: the world the agent is in, if it is neither the
 * snapshot's nor the one the experiment starts in.
 */
export function createTaskEngine(
  task: CompiledTask, host: TaskHost, resume?: TaskSnapshot, startWorld?: Id,
): TaskEngine {
  const plan = task.trials?.trials ?? []
  const { maxTrials, maxDuration, whenBlocksDone } = task.end
  const states = new Map<Id, StateRules>()
  /** The named guards; null while one is being compiled. */
  const guards = new Map<Id, (() => boolean) | null>()

  const variables = new Map<Id, Scalar>()
  const waits = new Map<Id, Scalar>(Object.entries(resume?.waits ?? {}))
  const counts = new Map<Id, Counted>()
  for (const [id, { initial, count }] of Object.entries(task.variables)) {
    if (count) look(id, own(resume?.counts ?? {}, id) ?? [])
    else variables.set(id, own(resume?.variables ?? {}, id) ?? initial)
  }
  const timers = new Map<Id, RunningTimer & { since: number }>()
  for (const running of resume?.timers ?? []) timers.set(running.timer, { ...running, since: 0 })
  const finished: FinishedTrial[] = structuredClone(resume?.trials ?? [])

  // The stamp of the sample in progress, with the epoch in force
  const at: Stamp = { seq: 0, epoch: 0, t_dev_us: 0 }
  let samples = 0
  let firstTDev = resume?.first_t_dev_us ?? null
  let state: Id | null = null
  let open: OpenTrial | null = null
  let started = resume?.trial ?? 0
  /** The values {param} and {factor} read: those of the trial that started last. */
  let values: { params: Values, factors: Values } = {
    params: { ...resume?.params }, factors: { ...resume?.factors },
  }
  let world = startWorld ?? resume?.world ?? task.initialWorld
  if (!Object.hasOwn(task.worlds, world)) missing('world', world)
  let transition: (RunningTransition & { since: number }) | null = null
  /** A cut was made, and its event is still to come: who made it, or true for the task. */
  let arrived: boolean | ActionSource = false
  /** The cuts that have led to one another. */
  let cuts = noSteps()
  let rewards = 0
  /** The trial that the last of them was given for. */
  let paid = 0
  /** How many of these there were when the task had ended its last trial and asked in vain for another one. */
  let inVain: number | null = null
  const asked: Record<'task' | ActionSource, Asked> = {
    task: { display: 'on', frozen: false }, operator: { display: 'on', frozen: false },
  }
  /** Who the action in progress is done for, if not for the task. */
  let actor: ActionSource | undefined
  /** ... which is the task's own all the same: an action of this button, which they have pressed. */
  let pressed: Id | null = null
  /** Actions that wait for their sample, those for an earlier one first. */
  const waiting: Array<Job & { applySeq: number, answer(result: Performed): void }> = []
  /** Why the session ends after this sample, and who has brought that about. */
  let ending: { reason: EndReason, source?: ActionSource } | null = null
  let ended: EndReason | null = null
  let busy = false
  /** Zone changes waiting for their turn, each with the epoch it belongs to. */
  const crossings: Array<ZoneChange & {
    cause: CrossingCause, epoch: number, source?: ActionSource, isTold: boolean,
  }> = []
  /** Where a trial that is lost would be started again: the state of the task when it started. */
  let boundary: Omit<TaskSnapshot, 'trials'> = resume ? structuredClone(resume) : capture(true)

  /** Lets a count look back on these trials, and no others. */
  function look(id: Id, trials: Counted): void {
    counts.set(id, trials)
    variables.set(id, numberOf(trials))
  }

  const stamp = (): Stamp => ({ ...at })
  const log = ({ type, ...rest }: Happening & { source?: ActionSource }, epoch = at.epoch) =>
    host.log({ type, ...at, epoch, ...rest, ...by(actor), ...(pressed === null ? {} : { button: pressed }) } as TaskRecord)

  // ---- the task's rules, compiled once ----

  function missing(what: string, id: Id): never {
    throw new TypeError(`the task has no ${what} '${id}'; a task that compiled with errors cannot run`)
  }
  /** For what the types rule out: a later version of the format must not run as something else. */
  function unknown(what: string, value: never): never {
    throw new TypeError(`this task engine does not know the ${what} ${shown(value)}`)
  }

  /** Reads an operand; whether a variable exists is checked now, its value is read each time. */
  function reader(operand: Operand): () => Scalar {
    if (typeof operand !== 'object') return () => operand
    if ('var' in operand) {
      const id = operand.var
      if (!variables.has(id)) missing('variable', id)
      return () => variables.get(id) as Scalar
    }
    if ('param' in operand) {
      const id = operand.param
      return () => parameter(id)
        ?? withoutValue(`parameter "${id}"`, `, and world "${world}" gives none either`)
    }
    if ('factor' in operand) {
      const id = operand.factor
      return () => own(values.factors, id) ?? withoutValue(`factor "${id}"`)
    }
    return unknown('operand', operand)
  }

  /** The parameter of the block of the trial that started last or, if that has none, of the world it is in. */
  const parameter = (id: Id, inWorld = world): Scalar | undefined =>
    own(values.params, id) ?? own(task.worlds[inWorld].taskParams, id)

  function withoutValue(what: string, more = ''): never {
    if (ending && started === 0) throw new NoTrialAnyMore()
    const why = started === 0 ? 'no trial has started yet'
      : started > plan.length ? `trial ${started} is not a planned one`
        : `block "${plan[started - 1].block}" of trial ${started} gives none`
    throw new TaskFault(`The ${what} has no value: ${why}${more}.`)
  }

  function guard(ref: GuardRef): () => boolean {
    if (typeof ref === 'string') {
      const known = guards.get(ref)
      if (known) return known
      if (known === null) throw new TypeError(`the guard '${ref}' refers to itself`)
      if (!Object.hasOwn(task.guards, ref)) missing('guard', ref)
      guards.set(ref, null)
      const holds = guard(task.guards[ref])
      guards.set(ref, holds)
      return holds
    }
    if ('all' in ref) {
      const parts = ref.all.map(guard)
      return () => parts.every((holds) => holds())
    }
    if ('any' in ref) {
      const parts = ref.any.map(guard)
      return () => parts.some((holds) => holds())
    }
    if ('not' in ref) {
      const holds = guard(ref.not)
      return () => !holds()
    }
    const left = reader(ref)
    const comparisons = COMPARISONS.flatMap((name) => {
      const operand = ref[name]
      return operand === undefined ? [] : [{ compare: COMPARE[name], right: reader(operand) }]
    })
    if (!comparisons.length) throw new TypeError(`the guard ${shown(ref)} compares nothing`)
    return () => comparisons.every(({ compare, right }) => compare(left(), right()))
  }

  function action(source: CompiledAction): () => void {
    if ('reward' in source) {
      const [[unit, operand]] = Object.entries(source.reward) as [['durationMs' | 'volumeUl', NumberOperand]]
      const amount = reader(operand)
      return () => giveReward(unit, amount())
    }
    if ('teleport' in source) {
      return () => {
        log({ type: 'action', action: { teleport: source.teleport } })
        moved(host.teleport(source.teleport, stamp()), 'teleport')
      }
    }
    if ('freeze' in source) return () => setFrozen(source.freeze)
    if ('display' in source) return () => setDisplay(source.display)
    if ('timer' in source) {
      const { timer } = source
      if ('cancel' in timer) {
        const id = timer.cancel
        return () => log({ type: 'timer', edge: 'cancel', timer: id, running: timers.delete(id) })
      }
      const { key, value } = lengthOf(timer), length = reader(value)
      return () => startTimer(timer.start, key, length())
    }
    if ('trial' in source) {
      const { trial } = source
      return () => (trial === 'start' ? startTrial() : endTrial(trial.end))
    }
    if ('set' in source) {
      const assignments = Object.entries(source.set).map(([id, value]) => {
        if (!variables.has(id)) missing('variable', id)
        if (typeof value !== 'object' || !('add' in value)) return [id, reader(value)] as const
        const addend = reader(value.add)
        return [id, () => sum(id, addend())] as const
      })
      return () => assign(assignments.map(([id, read]) => [id, read()]))
    }
    if ('endSession' in source) {
      return () => {
        log({ type: 'action', action: { endSession: {} } })
        ending ??= { reason: 'endSession', ...by(actor) }
      }
    }
    if ('switchWorld' in source) {
      const { world: target, keep, spawn, transition: how } = source.switchWorld
      if (!host.switchWorld) throw new TypeError('the task switches between worlds, which this host cannot do')
      if (typeof target === 'string' && !Object.hasOwn(task.worlds, target)) missing('world', target)
      const to = reader(target)
      return () => switchTo(to(), spawn, how, keep === 'pose')
    }
    return unknown('action', source)
  }

  const rule = (source: CompiledTransition): Rule => {
    if (source.goto !== null && !Object.hasOwn(task.states, source.goto)) missing('state', source.goto)
    return {
      holds: source.if === null ? () => true : guard(source.if), do: source.do.map(action), goto: source.goto,
    }
  }

  for (const [id, source] of Object.entries(task.states)) {
    states.set(id, {
      entry: source.entry.map(action),
      exit: source.exit.map(action),
      on: new Map(Object.entries(source.on).map(([event, list]) => [event, list.map(rule)])),
      always: source.always.map(rule),
    })
  }
  const buttons = new Map(Object.entries(task.buttons).map(([id, button]) => [id, button.do.map(action)]))
  if (!states.has(boundary.state)) missing('state', boundary.state)

  // ---- actions ----

  /** Device time so many seconds from now, µs: always a number that the log can hold. */
  const after = (seconds: number) => Math.min(at.t_dev_us + microseconds(seconds), Number.MAX_SAFE_INTEGER)

  /** The host has moved the agent: a new epoch, and zones left and entered that are only logged. */
  function moved({ epoch, changes }: TeleportResult, cause: CrossingCause): void {
    at.epoch = epoch
    for (const { zone, edge } of changes) {
      crossings.push({ zone, edge, cause, epoch, ...by(actor), isTold: isByHand() && edge === 'exit' })
    }
  }

  function switchTo(to: Scalar, spawn: Id, how: CompiledWorldTransition, keeps: boolean): void {
    if (typeof to !== 'string' || !Object.hasOwn(task.worlds, to)) {
      throw new TaskFault(`The task switches to the world ${shown(to)}, which the experiment does not have.`)
    }
    const lasting = how.type !== 'cut'
    const due_us = lasting ? after(how.duration) : null
    const stays = keeps && host.hasRoomIn?.(to) === true
    log({
      type: 'world', edge: 'switch', from: world, to, ...(stays ? {} : { spawn }), transition: { ...how }, due_us,
    })
    world = to
    if (open?.start.seq === at.seq) open.world = to
    moved(host.switchWorld!(to, stays ? null : spawn, { ...how }, stamp()), 'world_switch')
    arrived = lasting ? false : actor ?? true
    setTransition(lasting ? { due_us: due_us as number, motion: how.motion, ...by(actor) } : null)
  }

  /** Begins a transition, or ends the one that runs, and holds the agent or lets it go accordingly. */
  function setTransition(next: RunningTransition | null, since = samples): void {
    const held = isHeld()
    transition = next && { ...next, since }
    if (isHeld() !== held && !asked.task.frozen && !asked.operator.frozen) host.freeze(!held, stamp())
  }

  const isHeld = () => transition?.motion === 'freeze'

  function endTransition({ due_us, source }: RunningTransition): void {
    host.switched?.(world, stamp())
    setTransition(null)
    dispatch(SWITCHED, { due_us, ...by(source) })
  }

  function giveReward(unit: 'durationMs' | 'volumeUl', value: Scalar): void {
    if (!isAmount(value)) throw new TaskFault(noAmount(unit, value))
    const amount = () => ({ [unit]: value }) as RewardAmount
    const trial = open?.trial ?? finished.at(-1)?.trial ?? null
    rewards++
    paid = trial ?? 0
    log({ type: 'action', action: { reward: amount() }, trial })
    host.reward(amount(), stamp(), trial)
  }

  /** The action in progress is an operator's own, and not one of a button. */
  const isByHand = () => actor !== undefined && pressed === null

  /** What whoever acts asks for, and what the other one does. */
  const sides = (): [mine: Asked, other: Asked] =>
    (isByHand() ? [asked[actor!], asked.task] : [asked.task, asked.operator])

  function setFrozen(value: boolean): void {
    const [mine, other] = sides()
    mine.frozen = value
    log({ type: 'action', action: { freeze: value } })
    // A transition that holds the agent, or the other one, has the last word until it lets it go
    if (!isHeld() && !other.frozen) host.freeze(value, stamp())
  }

  function setDisplay(mode: DisplayState): void {
    const [mine, other] = sides()
    mine.display = mode
    log({ type: 'action', action: { display: mode } })
    if (other.display === 'on') host.display(mode, stamp())
  }

  function startTimer(timer: Id, key: LengthKey, length: Scalar): void {
    if (!isDuration(length)) throw new TaskFault(noDuration(timer, key, length))
    const due_us = after(length * TIMER_UNITS[key].seconds)
    timers.set(timer, { timer, due_us, since: samples, ...by(actor) })
    log({ type: 'timer', edge: 'start', timer, due_us })
  }

  /** What an operator sets this variable to counts from the next trial on. */
  const isForNext = (id: Id) => task.variables[id].setting?.applies === 'nextTrial'

  /** What a variable has with a number added to it: for an operator, to the one that waits. */
  function sum(id: Id, addend: Scalar, isTheirs = isByHand()): number {
    if (counts.has(id)) throw new TaskFault(cannotAdd(id))
    const value = isTheirs && waits.has(id) ? waits.get(id) : variables.get(id)
    if (typeof value !== 'number' || typeof addend !== 'number' || !Number.isFinite(value + addend)) {
      throw new TaskFault(`${shown(addend)} cannot be added to the variable "${id}", which is ${shown(value)}: `
        + 'only numbers can.')
    }
    return value + addend
  }

  /** All the values were read before the first is assigned: the order of the keys means nothing. */
  function assign(pairs: Array<[Id, Scalar]>): void {
    for (const [id, value] of pairs) {
      const variable = task.variables[id]
      if (!canHold(variable, value)) throw new TaskFault(cannotHold(id, variable, value))
    }
    const later = isByHand() ? pairs.filter(([id]) => isForNext(id)) : []
    const now = pairs.filter((pair) => !later.includes(pair))
    if (later.length) {
      for (const [id, value] of later) {
        if (value === variables.get(id)) waits.delete(id)
        else waits.set(id, value)
        boundary.waits = { ...boundary.waits, [id]: value }
      }
      log({ type: 'action', action: { set: Object.fromEntries(later) }, waits: true })
    }
    if (!now.length) return
    for (const [id, value] of now) {
      if (counts.has(id)) look(id, [])
      else variables.set(id, value)
      // What an operator has chosen is not lost with a trial
      if (isByHand() && task.variables[id].setting) boundary.variables[id] = value
    }
    log({ type: 'action', action: { set: Object.fromEntries(now) } })
    if (isByHand()) host.valuesChanged?.(Object.fromEntries(variables))
  }

  /** What an operator has set for the trial that starts now. */
  function takeWaiting(): void {
    if (!waits.size) return
    for (const [id, value] of waits) variables.set(id, value)
    waits.clear()
    host.valuesChanged?.(Object.fromEntries(variables))
  }

  function startTrial(): void {
    if (open) closeTrial(open, null)
    else if (ending) inVain ??= rewards
    if (ending) {
      log({ type: 'trial', edge: 'ignored', request: 'start', reason: 'the session is ending' })
      return
    }
    started++
    boundary = capture(true)
    const { block, params, factors } = started <= plan.length ? plan[started - 1]
      : { block: null, params: {}, factors: {} }
    values = { params: { ...params }, factors: { ...factors } }
    for (const [id, { initial, resetEachTrial }] of Object.entries(task.variables)) {
      if (resetEachTrial) variables.set(id, initial)
    }
    takeWaiting()
    open = { trial: started, block, world, params: { ...params }, factors: { ...factors }, start: stamp() }
    log({
      type: 'trial', edge: 'start', trial: started, block, world, params: { ...params },
      factors: { ...factors }, variables: Object.fromEntries(variables),
    })
  }

  function endTrial(outcome: Id): void {
    if (open) closeTrial(open, outcome)
    else log({ type: 'trial', edge: 'ignored', request: 'end', reason: 'no trial is open' })
  }

  function closeTrial(trial: OpenTrial, outcome: Id | null): void {
    if (outcome !== null) {
      for (const [id, trials] of counts) look(id, takeIn(task.variables[id].count!, trials, outcome))
    }
    const recorded = Object.fromEntries(task.recordPerTrial.map((id) => [id, recordedValue(id, trial.world)]))
    finished.push({ ...trial, outcome, values: recorded, end: stamp() })
    open = null
    log({
      type: 'trial', edge: 'end', trial: trial.trial, block: trial.block, world: trial.world, outcome,
      values: { ...recorded },
    })
    checkTrialsDone()
  }

  /** Why no trial starts any more once so many have ended; null if there is to be another one. */
  const isOverAfter = (trials: number): EndReason | null =>
    (whenBlocksDone && plan.length > 0 && started >= plan.length ? 'whenBlocksDone'
      : maxTrials !== null && trials >= maxTrials ? 'maxTrials' : null)

  /** With no trial open: whether there is to be another one. */
  function checkTrialsDone(): void {
    const reason = isOverAfter(finished.length)
    if (reason) ending ??= { reason, ...by(actor) }
  }

  /** The value of a variable or, if none has the name, of a factor or parameter of the trial or of its world. */
  const recordedValue = (id: Id, inWorld: Id): Scalar | null =>
    variables.get(id) ?? own(values.factors, id) ?? parameter(id, inWorld) ?? null

  // ---- events ----

  const run = (actions: ReadonlyArray<() => void>) => { for (const act of actions) act() }
  const here = () => states.get(state as Id) as StateRules

  function enter(next: Id, resumed = false): void {
    const from = state
    state = next
    log({ type: 'state', state: next, from, ...(resumed ? { resumed } : {}) })
    run(here().entry)
  }

  function take({ do: actions, goto }: Rule): void {
    if (goto !== null) run(here().exit)
    run(actions)
    if (goto !== null) enter(goto)
  }

  /** The index of the first rule whose guard holds, or null. */
  function choose(rules: readonly Rule[]): number | null {
    const index = rules.findIndex(({ holds }) => holds())
    return index < 0 ? null : index
  }

  function dispatch(
    event: string, details: { cause?: CrossingCause, due_us?: number, source?: ActionSource },
  ): void {
    const rules = here().on.get(event) ?? []
    const transition = choose(rules)
    log({ type: 'event', event, state, transition, ...details })
    if (transition !== null) take(rules[transition])
    settle()
  }

  /** Takes `always` transitions until none holds. */
  function settle(): void {
    const steps = noSteps()
    for (;;) {
      const { always } = here()
      const transition = choose(always)
      if (transition === null) return
      goOn(steps, '"always" transitions', MAX_ALWAYS_STEPS)
      log({ type: 'event', event: 'always', state, transition })
      take(always[transition])
    }
  }

  /** One more step of a chain, which stops the task if the chain has no end (see the file comment). */
  function goOn(chain: Chain, what: string, most: number): void {
    const { places } = chain
    // A trial that has begun in this chain and was given a reward has not been passed over
    const hasPaid = paid > (chain.first ??= started)
    const isPassingOver = !hasPaid && started > chain.started && started <= plan.length
      && rewards === chain.rewards && typeof finished.at(-1)?.outcome === 'string'
    if (isPassingOver) places.clear()
    chain.started = started
    chain.rewards = rewards
    const { size } = places
    const counted = counts.size ? [open !== null, ...counts.values()] : []
    places.add(shown([state, world, started, ...variables.values(), ...counted]))
    const isAgain = places.size === size
    if (!isAgain && places.size <= most) return
    // For the trial that it asks for, it would have gone on
    if (inVain === rewards && !hasPaid) throw new NoTrialAnyMore()
    throw new TaskFault(isAgain
      ? `The ${what} go round in a circle: the task is in state "${state}" again, and `
        + 'nothing that a condition can see has changed.'
      : `More than ${most} ${what} in a row, now in state "${state}": they go round in a circle.`)
  }

  function cross({ zone, edge, cause, epoch, source, isTold }: (typeof crossings)[number]): void {
    const event = `${edge}:${zone}`
    if (isTold && epoch === at.epoch) dispatch(event, { cause, ...by(source) })
    else {
      const stale = cause === 'move' ? { stale: true as const } : {}
      log({ type: 'event', event, state, transition: null, cause, ...stale, ...by(source) }, epoch)
    }
  }

  /** Whether a timer or a transition is over at this sample; never at the one that started it. */
  const isDue = ({ due_us, since }: { due_us: number, since: number }) =>
    since < samples && due_us <= at.t_dev_us

  /** The timer to fire next at this sample: a handler may have started or cancelled others. */
  const nextDue = (): RunningTimer | undefined => [...timers.values()].filter(isDue).sort(byDueTime)[0]

  function begin(): void {
    // Who reads the log takes it that a session begins in the experiment's initial world
    const isElsewhere = resume ? Object.keys(task.worlds).length > 1 : world !== task.initialWorld
    if (isElsewhere) log({ type: 'world', edge: 'put', from: null, to: world })
    if (!resume) enter(task.initial)
    else {
      checkTrialsDone() // the lost trial may have been the last one of the plan
      // A restarted worker shows the world and lets the agent run
      if (resume.display !== asked.task.display) setDisplay(resume.display)
      if (resume.frozen !== asked.task.frozen) setFrozen(resume.frozen)
      const { operator } = resume
      if (operator) {
        doFor('operator', () => {
          if (operator.display === 'blank') setDisplay('blank')
          if (operator.frozen) setFrozen(true)
        })
      }
      // What the last switch before the snapshot still brings; as a timer, it may be due at this sample
      setTransition(resume.transition ?? null, 0)
      arrived = resume.arrived ?? false
      if (!resume.enter) {
        state = resume.state
        log({ type: 'state', state, from: null, resumed: true })
        return
      }
      enter(resume.state, true)
    }
    settle()
  }

  function runSample(): void {
    if (firstTDev === null) firstTDev = at.t_dev_us
    const isTimeUp = maxDuration !== null && at.t_dev_us - firstTDev >= microseconds(maxDuration)
    if (isTimeUp) ending = { reason: 'maxDuration' }
    if (state === null) begin()
    runOn()
  }

  /** Runs whatever there is to do at this sample, one after another, until there is nothing more. */
  function runOn(): void {
    for (;;) {
      const crossing = crossings.shift()
      if (crossing) {
        cross(crossing)
        continue
      }
      if (arrived) {
        const source = arrived === true ? undefined : arrived
        arrived = false
        goOn(cuts, `cuts at "${SWITCHED}"`, MAX_CUTS)
        dispatch(SWITCHED, by(source))
        continue
      }
      cuts = noSteps()
      const timer = nextDue()
      if (transition && isDue(transition) && !(timer && timer.due_us < transition.due_us)) {
        endTransition(transition)
      } else if (timer) {
        timers.delete(timer.timer)
        dispatch(`timer:${timer.timer}`, { due_us: timer.due_us, ...by(timer.source) })
      } else return
    }
  }

  function end({ reason, source }: NonNullable<typeof ending>): void {
    ended = reason
    timers.clear()
    crossings.length = 0
    setTransition(null)
    arrived = false
    log({ type: 'end', reason, trial: open?.trial ?? null, ...by(source) })
    refuseWaiting()
  }

  // ---- an operator ----

  const tooLate = () => `The task has ended (${ended}): nothing more can be done in this session.`

  /** After the end of the task no sample brings them their turn. */
  function refuseWaiting(): void {
    for (const { answer } of waiting.splice(0)) answer({ refused: tooLate() })
  }

  /** The records that are made meanwhile say who it was. */
  function doFor(source: ActionSource, act: () => void, button: Id | null = null): void {
    actor = source
    pressed = button
    try {
      act()
    } finally {
      actor = undefined
      pressed = null
    }
  }

  function press(button: Id): void {
    log({ type: 'press', button })
    run(buttons.get(button)!)
  }

  const cannotGoTo = (to: Id, spawn: Id) => host.cannotGoTo?.(to, spawn) ?? null

  /** Why the agent cannot be put where an action says, whichever world it is in by then; null if it might. */
  function nowhere(action: Job['wanted']): string | null {
    if ('teleport' in action) {
      const whys = [world, ...Object.keys(task.worlds)].map((id) => cannotGoTo(id, action.teleport))
      return whys.includes(null) ? null : whys[0]
    }
    if (!('switchWorld' in action) || typeof action.switchWorld.world !== 'string') return null
    return cannotGoTo(action.switchWorld.world, action.switchWorld.spawn)
  }

  /** What stands in the way of an action as things are now; null if nothing does. */
  function hindrance(action: CompiledAction): string | null {
    if ('teleport' in action) return cannotGoTo(world, action.teleport)
    if ('switchWorld' in action) {
      const to = reader(action.switchWorld.world)()
      if (typeof to !== 'string' || !Object.hasOwn(task.worlds, to)) {
        return `The experiment has no world ${shown(to)}.`
      }
      return cannotGoTo(to, action.switchWorld.spawn)
    }
    if ('trial' in action) {
      if (action.trial !== 'start') return open ? null : 'No trial is open.'
      return open && isOverAfter(finished.length + 1)
        ? `Trial ${started} is the last one: no other can start after it.` : null
    }
    if ('set' in action) {
      const whys = Object.entries(action.set).map(([id, value]) => beyondLimits(task.variables[id],
        typeof value === 'object' && 'add' in value ? sum(id, reader(value.add)(), true) : reader(value)()))
      return whys.find((why) => why !== null) ?? null
    }
    if (!('timer' in action) || !('cancel' in action.timer)) return null
    const { cancel } = action.timer
    return timers.has(cancel) ? null : `The timer "${cancel}" is not running.`
  }

  /** Why an action that is meant for one trial does not fit now; null if it does. */
  function meantForAnother(trial: number | undefined): string | null {
    if (trial === undefined || trial === started) return null
    return trial < started ? `Trial ${started} has started since.` : `Trial ${trial} has not started yet.`
  }

  /** Does a job after the last sample applied, with all that comes of it. */
  function carryOut({ wanted, act, source, trial }: Job): Performed {
    let refused = meantForAnother(trial)
    complete(() => {
      if (refused !== null) return
      if ('press' in wanted) doFor(source, act, wanted.press)
      else {
        try {
          refused = hindrance(wanted)
          if (refused === null) doFor(source, act)
        } catch (error) {
          // An action reads all its values before it does anything: one of them will not do
          if (!(error instanceof TaskFault)) throw error
          refused = error.message
        }
        if (refused !== null) return
      }
      settle()
      runOn()
    })
    return refused === null ? { seq: at.seq } : { refused }
  }

  function perform(asks: Action | Press, { source, applySeq, trial }: PerformOptions): Promise<Performed> {
    idle('perform')
    const refuse = (refused: string) => Promise.resolve<Performed>({ refused })
    if (ended) return refuse(tooLate())
    if (applySeq === undefined && samples === 0) {
      return refuse('The session has not begun: no sample has come yet after which it could be done.')
    }
    if (applySeq !== undefined && !isUint32(applySeq)) {
      return refuse(`The number of a sample is from 0 to 4294967295, and not ${shown(applySeq)}.`)
    }
    if (trial !== undefined && !(Number.isSafeInteger(trial) && trial >= 0)) {
      return refuse(`The number of a trial is 1 or more, or 0 for none yet, and not ${shown(trial)}.`)
    }
    const read = readAction(asks, task)
    if ('refused' in read) return refuse(read.refused)
    const wanted = 'press' in read ? read : read.action
    if ('switchWorld' in wanted && !host.switchWorld) return refuse('This session cannot change worlds.')
    const act = 'press' in wanted ? () => press(wanted.press) : action(wanted)
    const job: Job = { wanted, act, source, trial }
    if (applySeq === undefined || (samples > 0 && reached(at.seq, applySeq))) {
      return Promise.resolve(carryOut(job))
    }
    const why = nowhere(wanted)
    if (why !== null) return refuse(why)
    return new Promise((answer) => {
      const later = waiting.findIndex((other) => !reached(applySeq, other.applySeq))
      waiting.splice(later < 0 ? waiting.length : later, 0, { ...job, applySeq, answer })
    })
  }

  // ---- the engine ----

  function idle(call: string): void {
    if (busy) throw new Error(`${call}() was called while the task engine was running a sample`)
  }

  function sample(next: Stamp, changes: readonly ZoneChange[]): void {
    idle('sample')
    if (ended) return
    at.seq = next.seq
    at.epoch = next.epoch
    at.t_dev_us = next.t_dev_us
    samples++
    for (const { zone, edge } of changes) {
      crossings.push({ zone, edge, cause: 'move', epoch: next.epoch, isTold: true })
    }
    complete(runSample)
    while (waiting.length && reached(at.seq, waiting[0].applySeq)) {
      const { answer, ...job } = waiting.shift()!
      answer(carryOut(job))
    }
  }

  /** Runs something to its end, and ends the session if that or a fault is what came of it. */
  function complete(run: () => void): void {
    busy = true
    try {
      run()
    } catch (error) {
      if (error instanceof TaskFault) {
        log({ type: 'fault', message: error.message, state })
        ending = { reason: 'fault' }
      } else if (!(error instanceof NoTrialAnyMore)) {
        ended = 'fault' // the host failed half way through an action; whoever called hears of it
        refuseWaiting()
        throw error
      }
    } finally {
      busy = false
    }
    if (ending) {
      end(ending)
      host.endSession(ending.reason, stamp())
    }
  }

  function teleported(result: TeleportResult, into: Id = world): void {
    idle('teleported')
    if (!Object.hasOwn(task.worlds, into)) missing('world', into)
    const from = world
    world = into
    if (ended) return
    moved(result, into === from ? 'teleport' : 'world_switch')
    if (into !== from && samples > 0) log({ type: 'world', edge: 'put', from, to: into })
    // before the first sample there is nothing to stamp them with: they wait for it
    if (samples > 0) for (const crossing of crossings.splice(0)) cross(crossing)
  }

  function stop(fault?: string): void {
    if (ended) return
    idle('stop')
    const reason = fault === undefined ? 'stopped' : 'fault'
    if (samples === 0) {
      ended = reason
      refuseWaiting()
      return
    }
    if (fault !== undefined) log({ type: 'fault', message: fault, state })
    end({ reason })
  }

  /** The state of the task, but for the finished trials. */
  function capture(enterAgain: boolean): Omit<TaskSnapshot, 'trials'> {
    return {
      state: state ?? task.initial,
      enter: enterAgain,
      trial: started,
      params: { ...values.params },
      factors: { ...values.factors },
      variables: Object.fromEntries(variables),
      ...(counts.size ? { counts: Object.fromEntries(counts) } : {}),
      ...(waits.size ? { waits: Object.fromEntries(waits) } : {}),
      timers: runningTimers(),
      world,
      transition: runningTransition(),
      ...(arrived ? { arrived } : {}),
      ...asked.task,
      first_t_dev_us: firstTDev,
    }
  }

  function snapshot(): TaskSnapshot {
    idle('snapshot')
    const place = open || state === null ? boundary : capture(false)
    const { operator } = asked
    const asksNothing = operator.display === 'on' && !operator.frozen
    return structuredClone({ ...place, trials: finished, ...(asksNothing ? {} : { operator }) })
  }

  function runningTransition(): RunningTransition | null {
    return transition && { due_us: transition.due_us, motion: transition.motion, ...by(transition.source) }
  }

  function runningTimers(): RunningTimer[] {
    return [...timers.values()].sort(byDueTime)
      .map(({ timer, due_us, source }) => ({ timer, due_us, ...by(source) }))
  }

  return {
    sample,
    teleported,
    perform,
    stop,
    get state() { return state },
    get world() { return world },
    get transition() { return runningTransition() },
    get variables() { return Object.fromEntries(variables) },
    get counts() { return Object.fromEntries(counts) },
    get waits() { return Object.fromEntries(waits) },
    get trial() { return open },
    get timers() { return runningTimers() },
    get trials() { return finished },
    get display() { return asked.task.display },
    get frozen() { return asked.task.frozen },
    get ended() { return ended },
    snapshot,
  }
}
