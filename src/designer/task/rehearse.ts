// A rehearsal: the task run from beginning to end by the task engine itself (src/task/engine.ts), with a
// model animal in the place of a real one. The animal runs at a constant speed, by the shortest way (./grounds.ts),
// into one of the zones that the task waits for, chosen at random; it stands still while it is frozen or has
// nothing to run to, and stays in a zone as long as leaving it would stop a timer that the task waits for. So a
// rehearsal says how long a session takes if the animal runs like that, in which world each trial is, and
// where a task gets stuck; it says nothing about what an animal will choose. One that `knows` the task does what the
// walker of walk mode does that makes no mistakes (../walk/walker.ts). That shows when a task goes on at the earliest
// that waits until the animal does well.
//
// Time jumps from one thing that happens to the next, so a session of a hundred trials is rehearsed
// in milliseconds. The same task gives the same rehearsal.
import type { CompiledAction, CompiledTask } from '../../compiler/ir.ts'
import { createSplitMix64 } from '../../compiler/splitmix64.ts'
import type { Id } from '../../experiment/types.ts'
import type { Stamp, ZoneChange } from '../../motion/core.ts'
import { createTaskEngine } from '../../task/engine.ts'
import type { EndReason, TaskHost, TaskRecord } from '../../task/engine.ts'
import { isWrong } from '../walk/events.ts'
import { createProspects, HOLD_S } from '../walk/prospects.ts'
import type { Outlook } from '../walk/prospects.ts'
import type { Grounds, Route, Spot } from './grounds.ts'
import { parseEvent } from './parts.ts'

export interface RehearsedTrial {
  trial: number
  block: Id | null
  world: Id
  /** Seconds from the beginning of the session. */
  from: number
  to: number
  outcome: Id | null
}

/** Why nothing leads on from a state. */
export type Stuck =
  /** The animal cannot move, and no timer runs. */
  | { why: 'frozen' }
  /** The task waits for zones to which no way leads. */
  | { why: 'no way', zones: Id[] }
  /** It waits for nothing that could happen there; 'undecided': it has ways on that need no event, but none of their conditions holds. */
  | { why: 'nothing' | 'undecided' }
  /** The animal goes from zone to zone, and nothing ever comes of it. */
  | { why: 'circle' }

export interface Rehearsal {
  seconds: number
  trials: RehearsedTrial[]
  rewards: number
  /**
   * The worlds in their order: which, from when on, and the first trial that began there. `black`: the display was black
   * all the while the animal came into it, so that nothing was seen of a fade.
   */
  worlds: Array<{ world: Id, from: number, trial: number, black: boolean }>
  /** Why it ended: as a session does, or because nothing could happen any more, or because it went on for too long. */
  ended: EndReason | 'stuck' | 'too long'
  /** The state it ended in. */
  state: Id | null
  stuck: Stuck | null
  /** What the engine said when it stopped with a fault. */
  fault: string | null
}

export interface RehearsalOptions {
  /** By world. */
  grounds: Readonly<Record<Id, Grounds>>
  /** cm/s. */
  speed: number
  /** The animal makes no mistakes; default: it chooses at random. */
  knows?: boolean
  /** Everything the engine logs, for tests. */
  onRecord?(record: TaskRecord): void
}

/** Which of several zones is chosen follows from it. */
const SEED = 1
/** A session longer than this is not rehearsed to its end, s. */
const LONGEST = 24 * 3600
const MOST_STEPS = 200_000
/** Steps between two looks at the clock. */
const SLICE = 20
/** Ways in a row of which nothing has come, for each zone to choose from: with more it is running in a circle. */
const MOST_IDLE = 20
/** Farther than any reward that is looked for, in zones. */
const NO_REWARD = 100

/** A rehearsal in slices: every call goes on with it for about so many milliseconds and gives the result once it is there. */
export function beginRehearsal(task: CompiledTask, options: RehearsalOptions): (budgetMs?: number) => Rehearsal | null {
  const { grounds, speed, knows, onRecord } = options
  const random = createSplitMix64(SEED)
  const lookAhead = knows ? createProspects(task, id => grounds[id]!.zones) : null
  let world = task.initialWorld
  let epoch = 0, seq = 0, now = 0
  let frozen = false
  let rewards = 0
  let fault: string | null = null
  const worlds: Rehearsal['worlds'] = [{ world, from: 0, trial: 1, black: false }]
  /** The change of worlds that is going on; one at once is over with its sample. */
  let changing: Rehearsal['worlds'][number] | null = null

  const NOWHERE: Spot = { x: 0, z: 0 }
  const ground = () => grounds[world]!
  const spawnOf = (id: Id): Spot => ground().spawn(id) ?? NOWHERE
  /** Where the animal stands, or stood when it set out. */
  let spot = spawnOf('start')
  /** Where it is running: on which way, to which zone, since when, and the border it comes to next. */
  let run: { route: Route, zone: Id, from: number, next: number } | null = null
  /** The zone it was running to when the world changed around it: it runs on, if it can. */
  let aim: Id | null = null
  const place = (): Spot => run ? run.route.place((now - run.from) * speed) : spot
  const inside = () => ground().inside(spot)

  /** The animal stops where it is. */
  function halt(): void {
    spot = place()
    run = null
  }
  /** Puts the animal on a spawn point, or leaves it where it is (null): the zones it leaves and enters by it. */
  function put(spawn: Id | null, into = world): ZoneChange[] {
    aim = spawn === null ? run?.zone ?? null : null
    halt()
    const left = inside().map((zone): ZoneChange => ({ zone, edge: 'exit' }))
    world = into
    if (spawn !== null) spot = spawnOf(spawn)
    return [...left, ...inside().map((zone): ZoneChange => ({ zone, edge: 'enter' }))]
  }
  const seconds = (us: number) => us / 1e6
  const host: TaskHost = {
    log(record) {
      onRecord?.(record)
      if (record.type === 'fault') fault = record.message
    },
    teleport: spawn => ({ epoch: ++epoch, changes: put(spawn) }),
    switchWorld(to, spawn, _transition, stamp) {
      const changes = put(spawn, to)
      const last = worlds.at(-1)!
      if (last.world !== to) {
        // Two switches at one moment are one
        if (last.from === seconds(stamp.t_dev_us)) worlds.pop()
        if (worlds.at(-1)?.world !== to) {
          changing = { world: to, from: seconds(stamp.t_dev_us), trial: engine.trials.length + 1, black: true }
          worlds.push(changing)
        }
      }
      return { epoch: ++epoch, changes }
    },
    hasRoomIn: to => grounds[to]!.hasRoom(place(), ground().height(place())),
    switched() { changing = null },
    freeze(on) {
      frozen = on
      halt()
    },
    display() {},
    reward() { rewards++ },
    endSession() {},
  }
  const engine = createTaskEngine(task, host)
  const here = () => task.states[engine.state!]!
  /** The zones of this world that the state waits for the animal to enter, or to leave. */
  const awaited = (edge: 'enter' | 'exit') => Object.keys(here().on).map(parseEvent)
    .filter(event => event.kind === edge && ground().zones.includes(event.name)).map(event => event.name)

  /** Whether the animal had better stay: leaving a zone it is in would stop a timer that the state waits for. */
  function isPatient(): boolean {
    const { on, exit } = here()
    const awaitedTimers = engine.timers.map(({ timer }) => timer).filter(timer => on[`timer:${timer}`])
    const stops = (list: readonly CompiledAction[]) => list.some(
      action => 'timer' in action && 'cancel' in action.timer && awaitedTimers.includes(action.timer.cancel)
    )
    return inside().some(zone => (on[`exit:${zone}`] ?? []).some(
      ({ do: actions, goto }) => stops(actions) || (goto !== null && stops(exit))
    ))
  }

  /**
   * Of some zones to enter, or to leave, those for an animal that knows the task: where it is not far to a reward or, if
   * there is none, where the trial ends in a way that nobody calls wrong. None if it does best to stand still.
   */
  function best(zones: Id[], way: 'enter' | 'exit', { prospects, patience, ends }: Outlook): Id[] {
    const far = zones.map((id) => {
      const { steps = Infinity, outcome = null } = prospects.find(({ zone, edge }) => zone === id && edge === way) ?? {}
      return Math.min(steps, outcome !== null && !isWrong(outcome) ? NO_REWARD : Infinity)
    })
    // Behind a long time the end may only be there for an animal that finds no reward, of which this one knows nothing yet
    const least = Math.min(...far), endsWell = ends && ends.seconds <= HOLD_S && !isWrong(ends.outcome)
    if ((patience === 'wait' && least > 0) || (least === Infinity && endsWell)) return []
    return zones.filter((_, i) => far[i] === least)
  }

  /** Sets out for one of the zones the task waits for; null if there is none to go to, or it had better stay. */
  function setOut(): typeof run {
    const outlook = lookAhead?.(engine, inside(), Math.round(now * 1e6))
    if (outlook ? outlook.patience === 'stay' : isPatient()) return null
    const enter = awaited('enter').filter(zone => ground().leads(spot, zone)), stands = inside()
    const others = enter.filter(zone => !stands.includes(zone)), again = enter.filter(zone => stands.includes(zone))
    const leave = awaited('exit').filter(zone => stands.includes(zone))
    // Where the task waits for the zone the animal is in already, that is left and entered again, if there is no other
    // or the animal knows that the reward is there
    const zones = (outlook ? [enter, leave] : [others, again, leave]).find(list => list.length)
    if (!zones) return null
    const isLeaving = zones === leave, among = outlook ? best(zones, isLeaving ? 'exit' : 'enter', outlook) : zones
    if (!among.length) return null
    const zone = aim !== null && among.includes(aim) ? aim : among[random.below(among.length)]!
    aim = null
    // Out of a zone it runs on to the next one, if it knows of one; by the shortest way it would turn back where it came in
    const onward = isLeaving && outlook?.prospects.find(one => one.edge === 'exit' && one.zone === zone)?.onward
    const route = onward ? ground().into(spot, onward) : isLeaving ? ground().outOf(spot, zone) : ground().into(spot, zone)
    return route && { route, zone, from: now, next: 0 }
  }

  const sample = (changes: ZoneChange[]) => {
    const stamp: Stamp = { seq: seq++, epoch, t_dev_us: Math.round(now * 1e6) }
    engine.sample(stamp, changes)
    if (changing && engine.display === 'on') changing.black = false
    if (!engine.transition) changing = null
  }
  /** What a rehearsal can see of the task: if none of it changes, nothing has come of what happened. */
  const sight = () => `${engine.state} ${engine.trials.length} ${rewards} ${worlds.length} ${JSON.stringify(engine.variables)}`
  const whyStuck = (): Stuck => {
    const zones = [...awaited('enter'), ...awaited('exit').filter(zone => inside().includes(zone))]
    if (!zones.length) return { why: here().always.length ? 'undecided' : 'nothing' }
    return frozen ? { why: 'frozen' } : { why: 'no way', zones }
  }
  const result = (ended: Rehearsal['ended'], stuck: Stuck | null = null): Rehearsal => ({
    seconds: now,
    trials: engine.trials.map(({ trial, block, world, start, end, outcome }) =>
      ({ trial, block, world, from: seconds(start.t_dev_us), to: seconds(end.t_dev_us), outcome })),
    rewards, worlds, ended, state: engine.state, stuck, fault,
  })

  const { maxDuration } = task.end
  let idle = 0
  /** When something last came of what the animal did, s. */
  let lively = 0
  /** Goes on to the next thing that happens; the result if there is none. */
  function step(): Rehearsal | null {
    if (engine.ended) return result(engine.ended)
    if (now > LONGEST) return result('too long')
    // Another state may wait for other zones: then the animal turns round
    if (run && ![...awaited('enter'), ...awaited('exit')].includes(run.zone)) halt()
    if (!frozen && !run) run = setOut()
    const { transition, timers } = engine
    const times = [
      ...run ? [run.from + (run.route.borders[run.next]?.at ?? run.route.length) / speed] : [],
      ...[...timers.slice(0, 1), ...transition ? [transition] : []].map(({ due_us }) => seconds(due_us)),
      ...maxDuration !== null ? [maxDuration] : [],
    ]
    if (!times.length) return result('stuck', whyStuck())
    const before = sight()
    now = Math.max(now + 1e-6, Math.min(...times))
    const changes: ZoneChange[] = []
    if (run) {
      const { borders, length } = run.route
      while (run.next < borders.length && run.from + borders[run.next]!.at / speed <= now + 1e-9) {
        const { zone, edge } = borders[run.next++]!
        changes.push({ zone, edge })
      }
      if (run.next >= borders.length && run.from + length / speed <= now + 1e-9) {
        halt()
        idle++
      }
    }
    sample(changes)
    if (before !== sight()) {
      idle = 0
      lively = now
    }
    const isIdle = idle > MOST_IDLE * (1 + awaited('enter').length)
    if (!engine.ended && isIdle && !engine.timers.length && !engine.transition && maxDuration === null) {
      now = lively
      return result('stuck', { why: 'circle' })
    }
    return null
  }

  sample([])
  // To find out where the reward is takes some milliseconds every time
  const slice = knows ? 1 : SLICE
  let steps = 0
  return (budgetMs = Infinity) => {
    const until = performance.now() + budgetMs
    while (steps < MOST_STEPS) {
      const there = step()
      if (there) return there
      if (++steps % slice === 0 && performance.now() > until) return null
    }
    return result('too long')
  }
}
