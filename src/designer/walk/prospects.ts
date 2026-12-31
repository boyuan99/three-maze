// What a task would do next: for the walker (./walker.ts), which has to know where a reward waits
// before it can fetch it, or go past it on purpose. Nothing is guessed from names. A copy of the task
// engine (src/task/engine.ts) goes on from the task's present state, is told that the animal enters or
// leaves a zone, or that time goes by, and shows what comes of it; the task that runs is not touched.
//
// A task may name zones that only some of its worlds have. Those of another world are nowhere the animal can
// go, so they are no prospects, here or in what is looked ahead to.
//
// In the copy the end of a trial is written down as a variable, because its engine did not see the trial
// start; and the session has no end, so that the last trial can be judged like the others. For the same reason
// the variables that count over the last trials are plain numbers in it, which the end of the trial sets to what
// they will be.
import type { CompiledAction, CompiledState, CompiledTask, CompiledTransition } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import type { ZoneChange } from '../../motion/core.ts'
import { numberOf, takeIn } from '../../task/counts.ts'
import { createTaskEngine } from '../../task/engine.ts'
import type { TaskEngine, TaskSnapshot } from '../../task/engine.ts'

/** Something the animal can do that the present state of the task reacts to. */
export interface Prospect extends ZoneChange {
  /** The outcome of the trial, if it ends by it. */
  outcome: Id | null
  /** The task goes to another state or world, or changes a variable by it. */
  matters: boolean
  /** Zones still to go to on the shortest way to a reward: 0 if it is given here; Infinity if none was found. */
  steps: number
  /** The world changes around the animal by it: a way that there is not may be there then, as behind a door. */
  opens: boolean
  /** Of the way out of a zone: another zone that the task waits for then, to which an animal runs on; else null. */
  onward: Id | null
}

/**
 * What the animal gets for standing still: 'stay', a reward that it loses by leaving a zone; 'wait', one
 * that comes wherever it is; or null, none.
 */
export type Patience = 'stay' | 'wait' | null

/** What a task has in store: what the animal can do now, with what would come of each, and what comes of doing nothing. */
export interface Outlook {
  prospects: Prospect[]
  patience: Patience
  /** How the trial ends by itself if the animal stands still, and in how many seconds; null if nothing ends it. */
  ends: { outcome: Id, seconds: number } | null
}

/**
 * In a trial without a reward an animal that knows the task stands still if that ends the trial in so many seconds: as long
 * as one lets an animal hold still.
 */
export const HOLD_S = 15

/** The variable that holds the outcome; no name an author chooses can be this one. */
const OUTCOME = '(outcome)'
/** How many zones ahead a reward is looked for, and how many engines may be tried for one question. */
const FAR = 4
const MOST = 160
/** Timers waited for in a place. */
const WAITS = 6

/** What it asks of a running task: its engine, or what somebody has told of that (src/rehearsal/walkerSide.ts). */
export type TaskView = Pick<TaskEngine, 'state' | 'world' | 'transition' | 'variables' | 'counts' | 'trial' | 'trials' | 'timers' | 'ended'>

interface Situation {
  /** The task, with the time counted from now. */
  snapshot: TaskSnapshot
  inside: readonly Id[]
}
interface Result extends Situation {
  /** The next trial has started: the only one whose start the copy sees. */
  isNext: boolean
  rewarded: boolean
  outcome: Id | null
  failed: boolean
  /** The world has changed around the animal. */
  opens: boolean
  /** How long that took, s. */
  seconds: number
}

/**
 * Gives a function that looks ahead from where a task is. `zonesIn`: the zones of a world; `inside`: those the animal
 * is in; `nowUs`: the time of the last sample.
 */
export function createProspects(
  task: CompiledTask, zonesIn: (world: Id) => readonly Id[],
): (engine: TaskView, inside: readonly Id[], nowUs: number) => Outlook {
  let copy = noted(task, {})

  /** The crossings a state reacts to and the animal can make: into any zone of its world, out of one it is in. */
  function crossings({ snapshot, inside }: Situation): ZoneChange[] {
    const there = zonesIn(snapshot.world!)
    return Object.entries(copy.states[snapshot.state]!.on).flatMap(([event, transitions]): ZoneChange[] => {
      const [edge, zone] = event.split(':') as [string, Id]
      if (!transitions.length || (edge !== 'enter' && edge !== 'exit')) return []
      return (edge === 'exit' ? inside : there).includes(zone) ? [{ zone, edge }] : []
    })
  }

  /**
   * Goes on from a situation with a crossing, if there is one, and then waits for some timers, or only until the
   * next trial.
   */
  function run(from: Situation, change: ZoneChange | null, waits: number, untilNext = false): Result {
    let rewarded = false, failed = false, opens = false, epoch = 0, time = 0
    let inside = change ? from.inside.filter(zone => zone !== change.zone) : from.inside
    if (change?.edge === 'enter') inside = [...inside, change.zone]
    /** Put somewhere else, in this world or another: which zones are there nobody asks. */
    const elsewhere = () => {
      inside = []
      return { epoch: ++epoch, changes: [] }
    }
    /** In the same place of another world the zones that both have are taken to be the same ones. */
    const around = (world: Id) => {
      const there = zonesIn(world)
      opens ||= world !== from.snapshot.world
      inside = inside.filter(zone => there.includes(zone))
      return { epoch: ++epoch, changes: [] }
    }
    const engine = createTaskEngine(copy, {
      log(record) { if (record.type === 'fault') failed = true },
      teleport: elsewhere,
      switchWorld: (to, spawn) => (spawn === null ? around(to) : elsewhere()),
      hasRoomIn: () => true,
      freeze() {},
      display() {},
      reward() { rewarded = true },
      endSession() {},
    }, from.snapshot)
    engine.sample({ seq: 0, epoch, t_dev_us: time }, change ? [change] : [])
    const outcome = () => engine.variables[OUTCOME]
    for (let n = 1; n <= waits && !rewarded && !engine.ended && outcome() === '' && !(untilNext && engine.trial); n++) {
      const due = Math.min(engine.timers[0]?.due_us ?? Infinity, engine.transition?.due_us ?? Infinity)
      if (due === Infinity) break
      time = Math.max(time + 1, due)
      engine.sample({ seq: n, epoch, t_dev_us: time }, [])
    }
    return {
      snapshot: situationOf(engine, time, from.snapshot), inside, isNext: engine.trial !== null, rewarded, failed, opens,
      outcome: outcome() === '' ? null : String(outcome()), seconds: time / 1e6,
    }
  }

  /**
   * What comes of a crossing. If it asks for some patience in the zone, the reward after it counts; but
   * where other zones can be gone to, the animal does not wait for a time to run out.
   */
  function after(from: Situation, change: ZoneChange): Result {
    const at = run(from, change, 0)
    if (at.rewarded || at.failed) return at
    // The reward of a trial can come after the end of it, before the next one starts
    if (at.outcome !== null) return at.isNext ? at : { ...at, rewarded: run(at, null, WAITS, true).rewarded }
    const waited = run(at, null, WAITS)
    return waited.rewarded || !crossings(at).length ? waited : at
  }

  const same = (a: TaskSnapshot, b: TaskSnapshot) => a.state === b.state && a.world === b.world
    && Object.keys(a.variables).every(id => a.variables[id] === b.variables[id])

  /** The fewest crossings that lead from a situation to a reward; Infinity if none are found. */
  function stepsTo(situation: Situation, tries: { left: number }): number {
    let level = [situation]
    const seen = [situation.snapshot]
    for (let depth = 1; depth <= FAR && level.length; depth++) {
      const next: Situation[] = []
      for (const here of level) {
        for (const change of crossings(here)) {
          if (tries.left-- <= 0) return Infinity
          const then = after(here, change)
          if (then.rewarded) return depth
          // A trial that ends without a reward leads no farther, nor does what changes nothing
          if (then.outcome !== null || then.failed || seen.some(s => same(s, then.snapshot))) continue
          seen.push(then.snapshot)
          next.push(then)
        }
      }
      level = next
    }
    return Infinity
  }

  return (engine, inside, nowUs) => {
    // Before the first sample the task has not begun
    if (engine.state === null) return { prospects: [], patience: null, ends: null }
    if (Object.keys(engine.counts).length) copy = noted(task, engine.counts)
    const here = { snapshot: situationOf(engine, nowUs, null), inside }, tries = { left: MOST }
    const prospects = crossings(here).map((change): Prospect => {
      const then = after(here, change), { outcome } = then
      const matters = then.rewarded || outcome !== null || !same(here.snapshot, then.snapshot)
      const steps = then.rewarded ? 0 : outcome !== null || then.failed || !matters ? Infinity : stepsTo(then, tries)
      const next = change.edge === 'exit' ? crossings(then).find(({ edge, zone }) => edge === 'enter' && zone !== change.zone) : null
      return { ...change, outcome, matters, steps, opens: then.opens, onward: next?.zone ?? null }
    })
    const leaving = prospects.filter(({ edge }) => edge === 'exit'), waited = run(here, null, WAITS)
    const patience = !waited.rewarded ? null
      : leaving.some(change => !run(here, change, WAITS).rewarded) ? 'stay' : 'wait'
    const { outcome, seconds } = waited
    return { prospects, patience, ends: outcome === null ? null : { outcome, seconds } }
  }
}

/**
 * Where a running task stands at a time, as a snapshot that a copy goes on from with its clock at 0. `before`: what
 * the engine went on from, if it is a copy itself; the values of the trial are in that until another one starts.
 */
function situationOf(engine: TaskView, nowUs: number, before: TaskSnapshot | null): TaskSnapshot {
  const { trial, params, factors } = engine.trial ?? engine.trials.at(-1) ?? before ?? { trial: 0, params: {}, factors: {} }
  const { world, transition } = engine
  return {
    state: engine.state!, enter: false, trial, params, factors, variables: { ...engine.variables, [OUTCOME]: '' },
    timers: engine.timers.map(({ timer, due_us }) => ({ timer, due_us: Math.max(1, due_us - nowUs) })),
    world, transition: transition && { ...transition, due_us: Math.max(1, transition.due_us - nowUs) },
    display: 'on', frozen: false, first_t_dev_us: null, trials: [],
  }
}

/** The task with every end of a trial written into variables, and without an end of the session or a button. */
function noted(task: CompiledTask, counts: TaskEngine['counts']): CompiledTask {
  /** What each count comes to with a trial that ends so. */
  const counted = (outcome: Id) => Object.fromEntries(Object.entries(counts).map(([id, trials]) =>
    [id, numberOf(takeIn(task.variables[id]!.count!, trials, outcome))]))
  const actions = (list: readonly CompiledAction[]): CompiledAction[] => list.map((action): CompiledAction =>
    'trial' in action && action.trial !== 'start'
      ? { set: { [OUTCOME]: action.trial.end, ...counted(action.trial.end) } } : action)
  const transitions = (list: readonly CompiledTransition[]) => list.map(t => ({ ...t, do: actions(t.do) }))
  const states = Object.entries(task.states).map(([id, { entry, exit, on, always }]): [Id, CompiledState] => [id, {
    entry: actions(entry), exit: actions(exit), always: transitions(always),
    on: Object.fromEntries(Object.entries(on).map(([event, list]) => [event, transitions(list)])),
  }])
  const variables = Object.entries(task.variables).map(([id, { count: _byItself, ...plain }]) => [id, plain] as const)
  return {
    ...task, states: Object.fromEntries(states), end: { maxTrials: null, maxDuration: null, whenBlocksDone: false },
    variables: { ...Object.fromEntries(variables), [OUTCOME]: { enum: null, initial: '', resetEachTrial: false, setting: null } },
    buttons: {},
  }
}
