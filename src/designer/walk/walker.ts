// The automatic walker: it stands in for the author's hands and walks to a chosen place, or runs the
// task by itself. In the task it goes for the reward: of the zones the present state reacts to it picks
// one that leads to a reward by the fewest further zones (./prospects.ts asks the task engine), and with
// the chosen share of mistakes one that does not. Between equally good ones it picks at random, so that
// a long session sees them all. Where the reward is for staying in a zone, or for going nowhere, it stands; so it
// does where there is none, if that ends the trial with an outcome that is not called wrong (./events.ts).
// With a habit it asks for no reward, as an animal that has learned nothing: it goes where it always goes,
// or anywhere.
//
// It walks as an animal might: by the shortest way that keeps off the walls (./ways.ts), looking a
// little ahead, turning only so fast, slowing down for bends, with a light sway.
// All of it is only displacements for the motion core, so walls stop it like any other. Its choices and
// its sway come from a seeded generator: the same seed gives the same walk.
//
// When it does not get nearer for some seconds it is stuck; it says where, tries to get free, and gives
// that goal up after a few times.
import type { CompiledWorld } from '../../compiler/ir.ts'
import { createSplitMix64 } from '../../compiler/splitmix64.ts'
import type { SplitMix64 } from '../../compiler/splitmix64.ts'
import type { Id } from '../../experiment/types.ts'
import type { ZoneChange } from '../../motion/core.ts'
import { isWrong } from './events.ts'
import { createProspects, HOLD_S } from './prospects.ts'
import type { Outlook, TaskView } from './prospects.ts'
import type { Locomotion, WalkSession } from './session.ts'
import type { Goal, Way, Ways } from './ways.ts'

export type Errand =
  /** Runs the task; without one it goes from zone to zone. */
  | { kind: 'task' }
  /** Goes to a place and stays there. */
  | { kind: 'go', to: { zone: Id } | { x: number, z: number } }

/** The session that it walks in, as far as it looks at it: a walk of the scene designer, or a rehearsal (src/rehearsal/). */
export interface Walked extends Pick<
  WalkSession, 'task' | 'world' | 'place' | 'airborne' | 'frozen' | 'samples' | 'seconds' | 'epoch' | 'steps' | 'zones' | 'zonesIn'
> {
  readonly engine: TaskView | null
  /** The worlds by their ids, for where their zones are. */
  readonly bodies: Readonly<Record<Id, { readonly world: Pick<CompiledWorld, 'zones'> }>>
  /** What has happened: another number behind the last one says that something has. */
  readonly events: ReadonlyArray<{ readonly n: number }>
}

export interface WalkerSettings {
  /** cm/s */
  pace: number
  /** The share of choices that go past the reward on purpose, 0 to 1. */
  mistakes: number
  /** Of its choices and its sway; taken once, when the walker is made. */
  seed: number
  /**
   * The zone that it goes to whenever the task waits for it, or 'chance': to any that the task waits for, and then
   * on to the next one, also where it would pay to stay. Where its habit has no say it does as always.
   */
  habit?: Id
  /** The fastest turn, rad/s; by default that of a quick animal, about 230 degrees. */
  turning?: number
}

/** Why the walker could not get on, and where; of a zone to which no way leads, how far one gets towards it. */
export interface Trouble {
  reason:
    /** It walked, but came no nearer. */
    | 'stuck'
    /** No way leads there. */
    | 'no way'
    /** The task waits for nothing that an animal could do, and for no time either. */
    | 'nothing to do'
    /** It fell off the floor. */
    | 'fell'
  seconds: number
  world: Id
  x: number
  z: number
  /** The zone it was going to, if it was one. */
  zone: Id | null
}

export interface Walker {
  settings: WalkerSettings
  readonly errand: Errand | null
  /** Gives it something to do; null: it stops. */
  send(errand: Errand | null): void
  /** Where it is going now, or null while it waits. */
  readonly goal: Goal | null
  /**
   * The displacement of the next sample. A way it does not know yet it may look for during about
   * `budgetMs`, by default as long as it takes; it stands until it has found it.
   */
  sample(budgetMs?: number): Locomotion
  /** Every time it could not get on, oldest first; not that there was no way if the world has changed around it since. */
  readonly troubles: readonly Trouble[]
  /** The last of them, unless it has another errand since, or has found the way that there was not. */
  readonly trouble: Trouble | null
  /** It has given up: nothing it can do leads on, and `trouble` says why. */
  readonly lost: boolean
}

/** What happened to the walker, as the end of a sentence that begins with it. */
export function troubleText({ reason, zone }: Pick<Trouble, 'reason' | 'zone'>): string {
  switch (reason) {
    case 'stuck': return `is stuck${zone === null ? '' : ` on its way to ${zone}`}`
    case 'no way': return `finds no way${zone === null ? ' there' : ` to ${zone}`}`
    case 'nothing to do': return 'has nothing to do'
    case 'fell': return `fell off the floor${zone === null ? '' : ` on its way to ${zone}`}`
  }
}

export const DEFAULT_WALKER: Readonly<WalkerSettings> = { pace: 30, mistakes: 0, seed: 1 }

const TURNING = 4
/** Seconds in which it would turn to where it wants to look. */
const AIM_S = 0.18
/** Seconds from standing to its pace. */
const START_S = 0.3
/** The sway: how far off its way it looks, rad, and for how long, s; and how much its speed varies, as a share. */
const SWAY = 0.07
const SWAY_S = 0.45
const TEMPO = 0.12
const TEMPO_S = 2.5

/** How it moves: what the ball measures of it, sample by sample, wherever it wants to go. */
function createGait(settings: WalkerSettings, random: SplitMix64, periodS: number) {
  let speed = 0, sway = 0, tempo = 0

  /** One step of a value that wanders about 0 by about `size`, and turns back in about `seconds`. */
  const wander = (value: number, size: number, seconds: number) => value - (periodS / seconds) * value
    + size * Math.sqrt((2 * periodS) / seconds) * 2 * (random.fraction() + random.fraction() + random.fraction() - 1.5)

  return {
    /** cm/s */
    get speed() { return speed },
    stand(): Locomotion {
      speed = 0
      return [0, 0, 0]
    },
    /** Straight on, slowly. */
    creep(): Locomotion {
      speed = Math.min(settings.pace, 5)
      return [speed * periodS, 0, 0]
    },
    /** Turns from the heading it has towards another, but for its sway, and walks on, at most so fast, cm/s. */
    go(yaw: number, heading: number, most: number): Locomotion {
      sway = wander(sway, SWAY, SWAY_S)
      tempo = wander(tempo, TEMPO, TEMPO_S)
      const angle = heading + sway - yaw, off = angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI))
      const fastest = (settings.turning ?? TURNING) * periodS, turn = Math.max(-fastest, Math.min(fastest, off * Math.min(1, periodS / AIM_S)))
      // Slower the more it still has to turn
      const pace = settings.pace * Math.max(0.5, 1 + tempo) * Math.max(0, Math.cos(off)) ** 1.5
      speed = Math.min(pace, most, speed + (settings.pace * periodS) / START_S)
      return [speed * periodS, 0, turn]
    },
  }
}

/** How far it looks ahead, cm and seconds of its pace. */
const LOOK = 6
const LOOK_S = 0.35
/** Without coming nearer for so many seconds it is stuck; after so many times it gives the goal up. */
const STUCK_S = 3
const TRIES = 3
/** Seconds it goes somewhere else to get free. */
const FREE_S = 0.8
/** Nothing to do for so long: it has lost the task. Without one there is nothing to wait for. */
const IDLE_S = 5
/** So near to a point it is there, cm. */
const THERE = 0.4
/** A fall this deep ends in no floor, cm. */
const DEEP = 60

/** What the walker is after, and the way there. */
interface Course {
  /** Into a zone or out of it, or to a point. */
  target: ZoneChange | { x: number, z: number }
  /** Where that leads now: into a zone it is in already it first has to go out. */
  goal: Goal
  /** Out of a zone it runs on: to this one. */
  onward: Id | null
  /** Whether it is after it by mistake. */
  slip: boolean
  /** The world changes around it there: what it could not get to may have a way then. */
  opens: boolean
  way: Way
  /** Whether it was in the zone when it set out. */
  wasInside: boolean
  /** The least distance to the goal so far, and at which sample that was; null: the way is not known yet. */
  nearest: number | null
  nearestAt: number
  /** How often it got stuck. */
  tries: number
}

/** `waysOf` gives the ways of a world; they are asked for when the walker first walks there. */
export function createWalker(
  session: Walked, waysOf: (world: Id) => Ways, periodS: number, initial: Partial<WalkerSettings> = {},
): Walker {
  const settings: WalkerSettings = { ...DEFAULT_WALKER, ...initial }
  const lookAhead = session.task && createProspects(session.task, session.zonesIn)
  const random = createSplitMix64(settings.seed)
  const gait = createGait(settings, random, periodS), { stand } = gait
  const troubles: Trouble[] = []
  let trouble: Trouble | null = null
  let errand: Errand | null = null
  let lost = false
  let course: Course | null = null

  /** The situation of the task, as a text; what led to nothing in it, and whether it said why. */
  let situation = ''
  let spent = new Set<string>()
  let isTold = false
  /**
   * By zone the worlds in which no way led there but the world was about to change: that was no trouble yet. In one that
   * comes back without a way in between it is, or the animal would go to and fro for ever without a word.
   */
  const hoped = new Map<Id, Set<Id>>()
  /** The last line of the log that it knows of, and where the animal was then. */
  let seen = -1
  let epoch = -1
  let world = session.world
  /** Since which sample there is nothing to go for. */
  let idleSince = 0

  /** It is getting free: until which sample, and which way it looks. */
  let freeUntil = -1, freeHeading = 0
  /** The height of its feet at the last sample, and of the floor it stood on last. */
  let height = session.place.feetY, level = height

  const keyOf = ({ edge, zone }: ZoneChange) => `${edge}:${zone}`
  const centreOf = (zone: Id) => {
    const { position } = session.bodies[session.world]!.world.zones[zone] ?? {}
    return position ? { x: position[0], z: position[2] } : null
  }

  function report(reason: Trouble['reason']): void {
    const { world, x, z } = session.place, target = course?.target
    const zone = target && 'zone' in target ? target.zone : null
    const there = zone !== null ? centreOf(zone) : target && 'x' in target ? target : null
    const at = reason === 'no way' && there ? waysOf(world).asFarAs({ x, z }, there) : { x, z }
    trouble = { reason, seconds: session.seconds, world, ...at, zone }
    troubles.push(trouble)
  }

  /** Takes the trouble of now back, that no way leads to a zone, as the world changes; not a second time in a world. */
  function hope(): void {
    if (trouble?.reason !== 'no way' || trouble.zone === null) return
    const worlds = hoped.get(trouble.zone) ?? new Set()
    if (worlds.has(trouble.world)) return
    hoped.set(trouble.zone, worlds.add(trouble.world))
    takeBack()
  }
  function takeBack(): void {
    troubles.splice(troubles.indexOf(trouble!), 1)
    trouble = null
  }

  // ---- what to go for ----

  /** What the task is in: as long as it stays the same, a choice stands. */
  function situationNow(): string {
    const { engine } = session
    return JSON.stringify([session.world, engine?.state, engine?.trial?.trial, engine?.variables])
  }

  /** Without a task every zone is as good as another, but for the one it is in. */
  const anyZone = (): Outlook => ({
    prospects: session.zonesIn(session.world).filter(zone => !session.zones.includes(zone))
      .map(zone => ({ zone, edge: 'enter', outcome: null, matters: true, steps: Infinity, opens: false, onward: null })),
    patience: null, ends: null,
  })

  /**
   * Picks what to go for next, of what has not come to nothing in this situation. No course: nothing is
   * left, or it does best to stand and wait. `aim`: what it is running to while the world changes around it; it
   * goes on if that is as good as anything there.
   */
  function choose(aim?: Course['target']): void {
    const before = course?.onward ?? null
    course = null
    const { engine } = session
    if (engine?.ended) return
    const { prospects, patience, ends } = engine && lookAhead
      ? lookAhead(engine, session.zones, Math.round(session.seconds * 1e6)) : anyZone()
    const options = prospects.filter(option => !spent.has(keyOf(option)))
    if (!options.length) return
    const { habit } = settings
    // By chance also to where nothing comes of it: to pass those by would be to know the task
    const usual = habit === 'chance' ? options : options.filter(({ zone, edge }) => zone === habit && edge === 'enter')
    if (usual.length) return setOut(usual[random.below(usual.length)]!)
    const steps = Math.min(...options.map(option => option.steps))
    let good = options.filter(option => option.steps === steps && (steps < Infinity || option.matters))
    if (!good.length) good = options
    // A reward that comes by itself is as good as one that a zone gives at once, and better than any other
    if (patience === 'stay' || (patience === 'wait' && steps > 0)) good = []
    const wrong = options.filter(option => !good.includes(option))
    const slip = settings.mistakes > 0 && random.fraction() < settings.mistakes
    // Nothing is rewarded now, as in a probe trial: it stands until the trial ends, before it goes in and out for
    // ever; but only by mistake if that is called wrong, such as a false alarm
    if (steps === Infinity && ends && ends.seconds <= HOLD_S && slip === isWrong(ends.outcome)) return
    const among = slip && wrong.length ? wrong : good
    if (!among.length) return
    // Out of a zone it runs on: by the shortest way it would turn back where it came in, and never get past
    const chosen = among.find(({ edge, zone }) => edge === 'enter' && zone === before)
      ?? among.find(({ edge, zone }) => aim && 'zone' in aim && edge === aim.edge && zone === aim.zone)
      ?? among[random.below(among.length)]!
    setOut(chosen, chosen.onward, wrong.includes(chosen))
    course!.opens = chosen.opens
  }

  /** From here to a target, for the way out of a zone by way of another one; the way there is not known yet. */
  function setOut(target: Course['target'], onward: Id | null = null, slip = false): void {
    const inside = 'zone' in target && session.zones.includes(target.zone)
    const goal = onward !== null ? { zone: onward }
      : 'zone' in target ? { zone: target.zone, outside: target.edge === 'exit' || inside } : target
    course = { target, goal, onward, slip, opens: false, way: waysOf(session.world).to(goal, session.bodies[session.world]!.world.zones), wasInside: inside, nearest: null, nearestAt: 0, tries: 0 }
  }

  /**
   * Goes on looking for the way for about so many milliseconds; false if that was not enough. Where no
   * way leads to the target it says so and turns to another one.
   */
  function find(course: Course, budgetMs: number): boolean {
    const { target, onward, slip, way } = course, { x, z } = session.place
    if (!way.advance(budgetMs)) return false
    course.nearest = way.roughly(x, z)
    course.nearestAt = session.samples
    if (course.nearest === Infinity) {
      if (onward !== null) setOut(target, null, slip)
      else giveUp('no way')
    } else if ('zone' in target) {
      const isHoped = hoped.delete(target.zone)
      if (trouble?.reason === 'no way' && target.zone === trouble.zone) {
        if (isHoped) takeBack()
        else trouble = null
      }
    }
    return true
  }

  /** Says why it does not get to the target, and turns to another one if the task has one. */
  function giveUp(reason: Trouble['reason']): void {
    const { target, slip } = course!
    // Where the only way out of a zone is over an open edge, it has no mistake to make, and the maze has no fault
    const isFault = !(slip && reason === 'no way' && 'zone' in target && target.edge === 'exit')
    if (isFault) report(reason)
    if ('zone' in target) {
      spent.add(keyOf(target))
      if (isFault) isTold = true
      choose()
      // On its way to a door that opens it has no trouble yet: if there is no way then either, it says so there
      if (isFault && reason === 'no way' && (course as Course | null)?.opens) hope()
    } else {
      end()
      lost = true
    }
  }

  /** Looks at what has happened since the last sample: is the target still the right one? */
  function look(): void {
    let aim: Course['target'] | undefined
    if (session.epoch !== epoch) {
      // Put somewhere else: the way from here is another one, and a point in another world is nowhere, unless the
      // animal is in the same place there
      epoch = session.epoch
      if (session.world !== world && errand?.kind === 'go' && !session.steps) return send(null)
      world = session.world
      if (session.steps) {
        aim = course?.target
        // A way that there was not may have come with the change, as through a door that opens
        hope()
      }
      if (course) setOut(course.target, null, course.slip)
    }
    if (errand?.kind !== 'task') return
    const news = session.events.at(-1)?.n ?? 0
    if (news !== seen) {
      seen = news
      const now = situationNow()
      if (now !== situation) {
        situation = now
        spent = new Set()
        lost = isTold = false
        choose(aim)
      } else if (course && 'zone' in course.target) {
        const target = course.target, inside = session.zones.includes(target.zone)
        if (inside !== course.wasInside) {
          // It went where it wanted, and the task took no notice: that one is spent. Coming out of a
          // zone it was to go into, it turns round
          if (inside === (target.edge === 'enter')) {
            if (!lookAhead) spent.clear() // without a task it goes round and round
            spent.add(keyOf(target))
            choose()
          } else setOut(target)
        }
      } else choose()
    }
    // Nothing to go for: it waits for a timer or for the end of a passage between two worlds, or in vain
    const { engine } = session
    if (course || engine?.ended || engine?.timers.length || engine?.transition) idleSince = session.samples
    else if (!lost && (session.samples - idleSince) * periodS > (lookAhead ? IDLE_S : 0)) {
      if (!isTold) report('nothing to do')
      lost = true
    }
  }

  // ---- walking there ----

  /** Whether it got stuck, and what then. */
  function check(course: Course, distance: number): void {
    if (distance < course.nearest! - 0.5) {
      course.nearest = distance
      course.nearestAt = session.samples
    }
    if ((session.samples - course.nearestAt) * periodS < STUCK_S) return
    // In the zone, if not in the middle of it
    if (errand?.kind === 'go' && 'zone' in errand.to && session.zones.includes(errand.to.zone)) return end()
    course.nearestAt = session.samples
    course.nearest = distance
    freeUntil = session.samples + Math.round(FREE_S / periodS)
    freeHeading = session.place.yaw + Math.PI + 2 * (random.fraction() - 0.5)
    if (++course.tries < TRIES) report('stuck')
    else giveUp('stuck')
  }

  /** It is where it was sent. */
  function end(): void { errand = course = null }

  function sample(budgetMs = Infinity): Locomotion {
    if (!errand) return stand()
    const { x, z, feetY, yaw } = session.place
    // Over an edge the body can come to rest on the rim: then it is off the floor, but does not fall
    const falls = session.airborne && feetY < height
    height = feetY
    if (!session.airborne) level = feetY
    else if (feetY < level - DEEP) {
      if (!lost) report('fell')
      lost = true
      return stand()
    }
    look()
    while (course && course.nearest === null) if (!find(course, budgetMs)) return stand()
    if (!course) return stand()
    if (session.frozen || falls) {
      course.nearestAt = session.samples // this is not being stuck
      return stand()
    }

    const { target, way } = course, point = 'zone' in target ? null : target
    // At the last place the way has no length any more: a point is so far away as it is
    const distance = Math.max(way.roughly(x, z), point ? Math.hypot(point.x - x, point.z - z) : 0)
    const ahead = way.ahead(x, z, Math.max(LOOK, LOOK_S * gait.speed)) ?? (point && [point.x, point.z])
    if (point && distance < THERE) end()
    else check(course, distance)
    if (!course) return stand()
    if (!ahead) return gait.creep() // a zone whose border it stands on is entered by going on a little
    const heading = session.samples < freeUntil ? freeHeading : Math.atan2(x - ahead[0], z - ahead[1])
    // To a point it goes slower the nearer it is
    return gait.go(yaw, heading, point ? Math.max(1, distance / START_S) : Infinity)
  }

  function send(next: Errand | null): void {
    errand = next
    course = null
    lost = false
    trouble = null
    situation = '' // so that it looks at the task anew
    seen = -1
    epoch = session.epoch
    world = session.world
    idleSince = session.samples
    freeUntil = -1
    hoped.clear()
    if (next?.kind !== 'go') return
    // As near as one can stand to the point: it may lie in a wall
    const ways = waysOf(session.world), { x, z } = session.place
    const wanted = 'zone' in next.to ? centreOf(next.to.zone) : next.to
    let spot: { x: number, z: number } | null = wanted && ways.nearest(wanted.x, wanted.z)
    // Where a thing stands in the middle of a zone that is the top of it, and no way leads there. The zone
    // is reached all the same, and its middle as nearly as one gets to it
    if (spot && 'zone' in next.to && ways.to({ x: spot.x, z: spot.z }).distance(x, z) === Infinity
      && ways.to({ zone: next.to.zone }).distance(x, z) < Infinity) {
      spot = ways.asFarAs({ x, z }, wanted!)
    }
    if (spot) setOut({ x: spot.x, z: spot.z })
    else errand = null
  }

  return {
    settings,
    get errand() { return errand },
    send,
    get goal() { return course && course.goal },
    sample,
    troubles,
    get trouble() { return trouble },
    get lost() { return lost },
  }
}
