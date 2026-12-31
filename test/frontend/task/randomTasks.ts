// Random tasks with several worlds, random animals, and the task engine beside the reference (./reference.ts)
// on the same samples (reference.test.ts). Whatever a file can say comes up here: every action and guard,
// every source of a value, switches in entry, exit, transitions and chains, timers and transitions that
// end at one sample, and, in one task out of four, values that stop a session where they are read. An operator
// steps in with actions of the same kinds, some of which cannot be done, changes the settings that the task
// offers, within their limits and beyond them, and presses its buttons.
import type { CompiledTask } from '../../../src/compiler/ir.ts'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import type {
  Action, GuardRef, Id, NumberOperand, Scalar, Source, State, Task, Transition, WorldTransition,
} from '../../../src/experiment/types.ts'
import type { ZoneChange } from '../../../src/motion/core.ts'
import type { Press } from '../../../src/task/actions.ts'
import { createTaskEngine } from '../../../src/task/engine.ts'
import type { Performed, TaskEngine, TaskHost, TaskRecord, TaskSnapshot } from '../../../src/task/engine.ts'
import { createReference } from './reference.ts'
import type { Answer, Mistake, Reference, Refusal } from './reference.ts'

export interface Random {
  /** From 0 up to 1. */
  next(): number
  pick<T>(list: readonly T[]): T
  maybe(p: number): boolean
  /** Up to so many of them. */
  some<T>(most: number, make: () => T): T[]
}

export function createRandom(seed: number): Random {
  const { fraction: next } = createSplitMix64(seed)
  return {
    next,
    pick: list => list[Math.floor(next() * list.length)]!,
    maybe: p => next() < p,
    some: (most, make) => Array.from({ length: Math.floor(next() * (most + 1)) }, make),
  }
}

// ---- random tasks ----

const WORLDS = ['a', 'b', 'c'], ZONES = ['Z', 'x', 'y'], SPAWNS = ['start', 'door'], TIMERS = ['T', 'r', 's']
const BUTTONS = ['b0', 'b1', 'b2']
const EVENTS = [
  ...ZONES.flatMap(zone => [`enter:${zone}`, `exit:${zone}`]), ...TIMERS.map(timer => `timer:${timer}`),
  'world:switched',
]

/** Names for `perTrial`: one of them twice, and two that every trial has anyway. */
const RECORDED = ['p', 'n', 'trial', 'h', 'w', 'c', 'world', 'g', 'p', 'hits']
/** What a trial can end with. */
const OUTCOMES = ['hit', 'miss', 'late']

/** A world as the task and the animal know it. */
export interface Land {
  taskParams?: Record<Id, Scalar>
  zones: Id[]
  /** The zones that each spawn lies in. */
  spawns: Record<Id, Id[]>
  /** The zones in whose places, in any world, there is no room in this one: an animal in one of them cannot stay. */
  filled: Id[]
}

export interface Case {
  task: Task
  worlds: Record<Id, Land>
  initialWorld: Id
  /** Another action, such as the task has them, for an operator to ask for; or one of its buttons. */
  another(): Action | Press
}

/** `wild`: with values that stop a session where they are read, now and then. */
export function randomCase({ next, pick, maybe, some }: Random, wild: boolean): Case {
  const STATES = ['s0', 's1', 's2', 's3', 's4'].slice(0, 2 + Math.floor(next() * 4))
  const risky = (p: number) => wild && maybe(p)
  const seconds = [0, 0.05, 0.1, 0.1, 0.2, 0.25, 0.5, 1]

  const number = (): Source =>
    pick<Source>([
      { var: 'n' }, { var: 'm' }, { var: 'hits' }, { var: 'lapses' }, { param: 'p' }, { factor: 'f' }, { factor: 'g' },
    ])
  const text = (): Source => pick<Source>([{ var: 'c' }, { param: 'q' }, { factor: 'e' }])
  const aWorld = (): Source => pick<Source>([{ var: 'to' }, { param: 'w' }, { factor: 'h' }])
  const readsNumber = (danger: number): NumberOperand =>
    pick<NumberOperand>(risky(danger) ? [{ var: 'n' }, { var: 'hits' }, text()] : [{ param: 'p' }, { factor: 'f' }])
  const amount = (least: number) => (maybe(0.5) ? least + Math.floor(next() * 90) : readsNumber(0.15))
  const duration = () => (maybe(0.8) ? pick(seconds) : readsNumber(0.2))

  /** `names`: the named guards that it may use. */
  const guard = (names: readonly Id[], depth = 0): GuardRef => {
    const chance = next()
    if (depth < 2 && chance < 0.12) return { all: some(3, () => guard(names, depth + 1)) }
    if (depth < 2 && chance < 0.24) return { any: some(3, () => guard(names, depth + 1)) }
    if (depth < 2 && chance < 0.34) return { not: guard(names, depth + 1) }
    if (names.length && chance < 0.42) return pick(names)
    const how = pick(['eq', 'ne', 'lt', 'le', 'gt', 'ge'] as const)
    if (chance < 0.7) {
      return { ...number(), [how]: maybe(0.6) ? Math.floor(next() * 5) - 1 : number() } as GuardRef
    }
    if (chance < 0.85) return { ...text(), [how]: maybe(0.6) ? pick(['l', 'r', true]) : text() } as GuardRef
    if (chance < 0.95) return { var: 'flag', eq: maybe(0.5) }
    return { ...aWorld(), [pick(['eq', 'ne'] as const)]: pick(WORLDS) } as GuardRef
  }
  const transition = (): WorldTransition => (maybe(0.3) ? { type: 'cut' } : {
    type: pick(['blank', 'fade'] as const), duration: pick(seconds.slice(1)),
    ...(maybe(0.3) ? { color: pick(['#102030', '#ffffff']) } : {}),
    ...(maybe(0.6) ? { motion: pick(['freeze', 'continue'] as const) } : {}),
  })
  const action = (): Action => {
    const chance = next()
    if (chance < 0.1) return { reward: maybe(0.7) ? { durationMs: amount(1) } : { volumeUl: amount(1) } }
    if (chance < 0.18) return { teleport: pick(SPAWNS) }
    if (chance < 0.26) return { freeze: maybe(0.4) }
    if (chance < 0.33) return { display: pick(['blank', 'on'] as const) }
    if (chance < 0.43) return { timer: { start: pick(TIMERS), duration: duration() } }
    if (chance < 0.46) return { timer: { start: pick(TIMERS), durationMs: maybe(0.7) ? 1000 * pick(seconds) : readsNumber(0.2) } }
    if (chance < 0.5) return { timer: { cancel: pick(TIMERS) } }
    if (chance < 0.62) return { trial: maybe(0.6) ? 'start' : { end: pick(OUTCOMES) } }
    if (chance < 0.8) return { set: assignments() }
    if (chance < 0.81) return { endSession: {} }
    if (maybe(0.3)) return { switchWorld: pick(WORLDS) }
    return {
      switchWorld: {
        world: maybe(0.6) ? pick(WORLDS) : aWorld(), ...(maybe(0.5) ? { spawn: pick(SPAWNS) } : {}),
        ...(maybe(0.5) ? { keep: maybe(0.9) ? 'pose' : 'none' } : {}),
        ...(maybe(0.7) ? { transition: transition() } : {}),
      },
    }
  }
  const more = (): NumberOperand => (maybe(0.7) ? pick([1, -1, 0.1])
    : risky(0.6) ? text() : pick<NumberOperand>([{ factor: 'g' }, { var: 'm' }]))
  const assignments = (): Extract<Action, { set: unknown }>['set'] => {
    const list: Array<[Id, Extract<Action, { set: unknown }>['set'][Id]]> = [
      ['n', maybe(0.4) ? number() : { add: more() }],
      ['m', maybe(0.7) ? pick([0, 1, 2, 3]) : risky(0.7) ? { add: 1 } : { var: 'm' }],
      ['c', maybe(0.7) ? pick(['l', 'r']) : risky(0.3) ? text() : { factor: 'e' }],
      ['flag', maybe(0.7) ? maybe(0.5) : { var: 'flag' }], ['to', maybe(0.7) ? pick(WORLDS) : aWorld()],
      ['k', maybe(0.7) ? 0 : { add: 1 }],
      // All that can be done to a count is to begin it anew
      ['hits', risky(0.1) ? pick([1, { add: 1 }, { var: 'n' }, false]) : 0], ['lapses', 0],
    ]
    const chosen = list.filter(() => maybe(0.3))
    return Object.fromEntries(chosen.length ? chosen : [pick(list)])
  }
  const actions = (most: number) => some(most, action)
  const transitions = (p: number): Transition[] => Array.from({ length: pick([1, 1, 2, 3]) }, () => ({
    ...(maybe(p) ? { if: guard(['g0', 'g1', 'g2']) } : {}), ...(maybe(0.8) ? { do: actions(3) } : {}),
    ...(maybe(0.5) ? { goto: pick(STATES) } : {}),
  }))
  /** Ends the trial and begins the next: the task passes over trials, some or all that are left. */
  const passing = ({ if: some, do: actions = [], ...one }: Transition): Transition =>
    ({ ...one, if: maybe(0.5) ? some : { all: [] }, do: [...actions, { trial: { end: 'miss' } }, { trial: 'start' }] })
  /** An `always` counts its turns, so that a chain has an end, but for a few that go round for ever. */
  const turning = (one: Transition): Transition => (risky(0.1) ? one : risky(0.4) ? passing(one) : {
    ...one,
    if: { all: [{ var: 'k', lt: pick([1, 2, 5]) }, one.if!] },
    do: [...one.do ?? [], { set: { k: { add: 1 } } }],
  })
  const handlers = () =>
    Object.fromEntries(EVENTS.filter(() => maybe(0.6)).map(event => [event, transitions(0.5)]))
  const state = (id: Id): State => ({
    ...(id === 's0' || maybe(0.7)
      ? { entry: [...(id === 's0' || maybe(0.3) ? [{ trial: 'start' } as const] : []), ...actions(3)] } : {}),
    ...(maybe(0.4) ? { exit: actions(2) } : {}),
    ...(maybe(0.95) ? { on: handlers() } : {}),
    ...(maybe(0.35) ? { always: transitions(1).map(turning) } : {}),
  })

  const params = (p: number): Record<Id, Scalar> | undefined => {
    const all: Record<Id, Scalar> = {
      p: pick([1, 2, 40, ...(wild ? [0, -1, 'no'] : [])]), q: pick(['l', 'r', true]), w: pick(WORLDS),
    }
    const kept = Object.entries(all).filter(() => maybe(p))
    return kept.length || maybe(0.5) ? Object.fromEntries(kept) : undefined
  }
  const worlds = Object.fromEntries(WORLDS.map((id): [Id, Land] => {
    const zones = ZONES.filter(() => maybe(0.8)), taskParams = params(wild ? 0.8 : 1)
    const spawns = Object.fromEntries(SPAWNS.map(spawn => [spawn, zones.filter(() => maybe(0.3))]))
    return [id, { ...(taskParams ? { taskParams } : {}), zones, spawns, filled: ZONES.filter(() => maybe(0.3)) }]
  }))
  const blocks = some(3, () => {
    const given = params(0.4)
    const block = { id: pick(['one', 'two', 'three']), trials: 1 + Math.floor(next() * 6) }
    return given ? { ...block, params: given } : block
  })
  const limits = {
    ...(maybe(0.2) ? { maxTrials: maybe(0.5) ? pick([1, 2, 3]) : 1 + Math.floor(next() * 30) } : {}),
    ...(maybe(0.15) ? { maxDuration: 1 + next() * 60 } : {}),
    ...(maybe(0.6) ? { whenBlocksDone: maybe(0.15) } : {}),
  }
  const applies = () => (maybe(0.4) ? { applies: 'nextTrial' as const } : maybe(0.1) ? { applies: 'atOnce' as const } : {})
  const buttons = Object.fromEntries(BUTTONS.filter(() => maybe(0.7)).map(id => [id, { label: id, do: [action(), ...actions(3)] }]))
  const task: Task = {
    buttons,
    variables: {
      n: { initial: 0, ...(maybe(0.5) ? { setting: { label: 'N', min: -3, max: 20, ...applies() } } : {}) },
      m: {
        enum: [0, 1, 2, 3], initial: 0,
        ...(maybe(0.5) ? { resetEachTrial: true } : { setting: { label: 'M', min: 0, max: 2, ...applies() } }),
      },
      c: { enum: ['l', 'r', true], initial: 'l', ...(maybe(0.5) ? { resetEachTrial: true } : {}) },
      flag: { initial: false, resetEachTrial: maybe(0.5) }, k: { initial: 0 },
      hits: {
        countOf: pick<Id | Id[]>(['hit', ['hit'], ['late', 'hit']]), inLast: pick([1, 2, 3, 5]),
        ...(maybe(0.4) ? { among: pick([['hit', 'miss'], ['hit', 'late']]) } : {}),
      },
      lapses: { countOf: 'miss', inLast: pick([2, 4]) },
      to: wild ? { initial: pick([...WORLDS, 'nowhere']) } : { enum: WORLDS, initial: 'b' },
    },
    guards: {
      g0: { all: [guard([])] }, g1: { any: ['g0', guard(['g0'])] },
      g2: { not: { all: ['g1', guard(['g0', 'g1'])] } },
    },
    // Without a plan nothing gives a factor its value, which stops most sessions at once
    ...(!wild || maybe(0.7) ? {
      trials: {
        seed: Math.floor(next() * 1e6), blocks: [...blocks, { id: 'last', trials: pick([1, 10, 200]) }],
        factors: {
          f: { uniform: [0.01, 0.5] }, h: { balancedShuffle: WORLDS }, e: { choice: ['l', 'r'] },
          g: { choice: [1, 2, 3, 0], weights: [1, 2, 3, wild ? 0.1 : 0] },
        },
      },
    } : {}),
    stateMachine: { initial: 's0', states: Object.fromEntries(STATES.map(id => [id, state(id)])) },
    ...(Object.keys(limits).length ? { end: limits } : {}),
    ...(maybe(0.7) ? { record: { perTrial: RECORDED.filter(() => maybe(0.7)) } } : {}),
  }
  return {
    task, worlds, initialWorld: pick(WORLDS),
    another: () => (Object.keys(buttons).length && maybe(0.25) ? { press: pick(Object.keys(buttons)) } : action()),
  }
}

/** An action with a mistake in it: a name that the experiment does not have, or a value that will not do. */
export function spoilt({ pick }: Random): Action | Press {
  return pick<Action | Press>([
    { press: 'b9' }, { set: { n: 21 } }, { set: { n: { add: 30 } } }, { set: { m: 3 } }, { set: { n: { factor: 'g' }, m: { add: 1 } } },
    { teleport: 'roof' }, { switchWorld: 'nowhere' }, { switchWorld: { world: 'b', spawn: 'roof' } },
    { switchWorld: { world: { var: 'gone' } } }, { switchWorld: { world: { var: 'c' } } },
    { timer: { start: 'U', duration: 1 } }, { timer: { cancel: 'U' } }, { timer: { start: 'T', duration: -1 } },
    { timer: { start: 'T', durationMs: -1 } },
    { timer: { start: 'r', duration: { var: 'c' } } }, { timer: { start: 's', duration: { factor: 'gone' } } },
    { reward: { durationMs: 0 } }, { reward: { volumeUl: -2 } }, { reward: { durationMs: { var: 'flag' } } },
    { reward: { durationMs: { param: 'gone' } } }, { set: { gone: 1 } }, { set: { n: 'many' } },
    { set: { m: 7 } }, { set: { n: 1, c: 'middle' } }, { set: { k: { var: 'gone' } } },
    { set: { n: { add: { var: 'c' } } } }, { set: { c: { add: 1 } } }, { set: { flag: { var: 'n' } } },
    { set: { hits: 2 } }, { set: { hits: { add: 1 } } }, { set: { n: 1, lapses: { var: 'k' } } },
  ])
}

// ---- the animal ----

/** Which zones the animal is in, in which world, as it runs about at random and is put elsewhere. */
class Animal {
  world: Id
  inside: Id[] = []
  epoch = 0
  readonly rewards: string[] = []
  private readonly lands: Record<Id, Land>

  constructor(lands: Record<Id, Land>, world: Id) {
    this.lands = lands
    this.world = world
  }

  private to(now: Id[]): ZoneChange[] {
    const left = this.inside.filter(zone => !now.includes(zone)).sort()
    const entered = now.filter(zone => !this.inside.includes(zone)).sort()
    this.inside = now
    return [
      ...left.map((zone): ZoneChange => ({ zone, edge: 'exit' })),
      ...entered.map((zone): ZoneChange => ({ zone, edge: 'enter' })),
    ]
  }

  teleport(spawn: Id): ZoneChange[] {
    this.epoch++
    return this.to(this.lands[this.world]!.spawns[spawn]!)
  }

  hasRoom(world: Id): boolean {
    return !this.inside.some(zone => this.lands[world]!.filled.includes(zone))
  }

  /** On a spawn or, without one, where it is: zones of one name lie at the same place in all worlds. */
  switchWorld(world: Id, spawn?: Id): ZoneChange[] {
    const { zones, spawns } = this.lands[world]!, here = this.inside.filter(zone => zones.includes(zone))
    const left = this.to([])
    this.world = world
    this.epoch++
    return [...left, ...this.to(spawn === undefined ? here : spawns[spawn]!)]
  }

  /** One step: each zone of the world is crossed with a chance of one in five. */
  step(chances: readonly number[]): ZoneChange[] {
    const { zones } = this.lands[this.world]!
    return this.to(zones.filter((zone, i) => this.inside.includes(zone) !== chances[i]! < 0.2))
  }
}

// ---- both, side by side ----

/** One sample: its time, how the animal steps, and whether an operator puts it elsewhere before it. */
export interface Sample { ms: number, chances: number[], put: { world: Id, spawn: Id } | null }

export function randomSamples({ next, pick, maybe }: Random, count: number): Sample[] {
  let ms = 0
  return Array.from({ length: count }, () => {
    ms += pick([50, 50, 50, 100, 20, 400, 0.001])
    return {
      ms, chances: ZONES.map(next), put: maybe(0.01) ? { world: pick(WORLDS), spawn: pick(SPAWNS) } : null,
    }
  })
}

/** The words of a fault are the engine's own; what kind of mistake it is can be compared. */
const FAULTS: Array<[RegExp, Mistake]> = [
  [/has no value/, 'no value'], [/^A reward cannot/, 'reward'], [/^The timer .* cannot run/, 'timer'],
  [/cannot be added/, 'sum'], [/^The variable .* (?:is set to|counts by itself)/, 'value'],
  [/^The task switches to the world/, 'world'], [/go round in a circle: the task is in/, 'circle'],
  [/^More than 100/, 'too long'],
]
export const kindOf = (message: string): string =>
  FAULTS.find(([words]) => words.test(message))?.[1] ?? message

/** The sentences that an operator is refused with, besides those of a fault. */
const REFUSALS: Array<[RegExp, Refusal]> = [
  [/^The task has ended \(\w+\): nothing more/, 'ended'],
  [/^The session has not begun: no sample/, 'not begun'],
  [/^The experiment has no variable "\w+"\.$/, 'no variable'],
  [/^The experiment has no world \S+\.$/, 'no world'], [/^The experiment has no timer "\w+"\.$/, 'no timer'],
  [/^The world "\w+" has no spawn "\w+"\.$/, 'no spawn'], [/^No trial is open\.$/, 'no trial'],
  [/^The timer "\w+" is not running\.$/, 'idle timer'], [/^Trial \d+ is the last one: /, 'last trial'],
  [/^The experiment has no button "\w+"\.$/, 'no button'], [/^The setting "\w+" can only be \S/, 'limits'],
]
export const refusalOf = (sentence: string): string =>
  REFUSALS.find(([words]) => words.test(sentence))?.[1] ?? kindOf(sentence)

export interface Pair {
  engine: TaskEngine
  reference: Reference
  /** Runs a sample on both and compares all that can be seen of them; says what differs, if anything. */
  run(sample: Sample): string | null
  /**
   * An operator asks both for an action, for now or for the sample with this number, and what comes of it is
   * compared in the same way; the answers are compared by answered().
   */
  perform(action: Action | Press, applySeq?: number): string | null
  /** What each of the actions has come to, or what differs. */
  answered(): Promise<Array<Performed | null> | string>
  /** The records of the engine since the pair was made. */
  log: TaskRecord[]
}

/** Where a pair goes on from. `inside`: the zones the animal is in there. */
export interface Start { snapshot: TaskSnapshot, place: Reference['place'], inside: Id[] }

export function createPair(
  { task: source, worlds, initialWorld }: Case, compiled: CompiledTask, from?: Start,
): Pair {
  const world = from?.snapshot.world ?? initialWorld
  const mine = new Animal(worlds, world), other = new Animal(worlds, from?.place.at.world ?? initialWorld)
  if (from) mine.inside = other.inside = [...from.inside]
  const log: TaskRecord[] = []
  // Whoever goes on from a snapshot holds the animal from the first sample on, if it was held
  const { frozen = false, transition, operator } = from?.snapshot ?? {}
  let held = frozen || transition?.motion === 'freeze' || !!operator?.frozen
  let shown: 'blank' | 'on' = 'on', over = 0
  let seq = 0, read = 0
  const hasSpawn = (id: Id, spawn: Id) => worlds[id]?.spawns[spawn] !== undefined
  const host: TaskHost = {
    log: record => log.push(record),
    cannotGoTo: (id, spawn) => (hasSpawn(id, spawn) ? null : `The world "${id}" has no spawn "${spawn}".`),
    teleport: spawn => {
      const changes = mine.teleport(spawn)
      return { epoch: mine.epoch, changes }
    },
    switchWorld: (to, spawn) => {
      const changes = mine.switchWorld(to, spawn ?? undefined)
      return { epoch: mine.epoch, changes }
    },
    hasRoomIn: to => mine.hasRoom(to),
    switched: () => { over++ },
    freeze: (frozen) => { held = frozen },
    display: (mode) => { shown = mode },
    reward: (amount, _, trial) => mine.rewards.push(JSON.stringify([amount, trial])),
    endSession() {},
  }
  const engine = createTaskEngine(compiled, host, from?.snapshot)
  const reference = createReference({
    task: source, worlds, initialWorld, plan: compiled.trials?.trials ?? null, resume: from?.place,
    around: {
      hasSpawn, hasRoom: to => other.hasRoom(to), teleport: spawn => other.teleport(spawn),
      switchWorld: (to, spawn) => other.switchWorld(to, spawn),
      reward: (amount, trial) => other.rewards.push(JSON.stringify([amount, trial])),
    },
  })

  function differs(): string | null {
    const say = (what: string, a: unknown, b: unknown) =>
      `${what}\n  engine    ${JSON.stringify(a)}\n  reference ${JSON.stringify(b)}`
    for (; read < Math.max(log.length, reference.log.length); read++) {
      let [a, b] = [log[read], reference.log[read]]
      if (a?.type === 'fault' && b?.type === 'fault') {
        a = { ...a, message: kindOf(a.message) }
        b = { ...b, message: String(reference.mistake) }
      }
      if (!isSame(a, b)) return say(`record ${read}`, a, b)
    }
    const { now } = reference
    const seen = {
      world: engine.world, state: engine.state, variables: engine.variables, ended: engine.ended,
      timers: engine.timers.map(({ timer, due_us }) => [timer, due_us]), open: engine.trial?.trial ?? null,
      transition: engine.transition?.due_us ?? null, over, held, display: shown,
      own: [engine.frozen, engine.display], trials: engine.trials.length, trial: lastOf(engine.trials),
      rewards: [mine.rewards.length, mine.rewards.at(-1)],
    }
    const byDueTime = (a: { due: number, id: Id }, b: { due: number, id: Id }) =>
      a.due - b.due || (a.id < b.id ? -1 : 1)
    const expected = {
      world: now.world, state: now.state, variables: now.variables, ended: reference.ended,
      timers: [...now.timers].sort(byDueTime).map(({ id, due }) => [id, due]), open: now.open?.trial ?? null,
      transition: now.passage?.due ?? null, over: reference.over, held: reference.still,
      display: reference.black ? 'blank' : 'on',
      own: [now.frozen, now.display], trials: now.finished.length, trial: lastOf(now.finished),
      rewards: [other.rewards.length, other.rewards.at(-1)],
    }
    return isSame(seen, expected) ? null : say('after the sample', seen, expected)
  }

  /** What the operator has asked for, in order, with the answer of each. */
  const asked: Array<{ action: Action | Press, mine: Performed | null, other: Answer | null }> = []

  return {
    engine, reference, log,
    perform(action, applySeq) {
      const one: (typeof asked)[number] = { action, mine: null, other: null }
      asked.push(one)
      void engine.perform(action, { source: 'operator', applySeq }).then((answer) => { one.mine = answer })
      reference.perform(action, applySeq ?? null, (answer) => { one.other = answer })
      return differs()
    },
    async answered() {
      await Promise.resolve() // the engine's answers are promises that have been kept by now
      const isRight = ({ mine, other: right }: (typeof asked)[number]) => {
        if (!mine || !right) return mine === right
        if ('seq' in mine) return 'seq' in right && mine.seq === right.seq
        return 'refused' in right && (right.refused as string[]).includes(refusalOf(mine.refused))
      }
      const wrong = asked.find(one => !isRight(one))
      return wrong ? `the answer to an action: ${JSON.stringify(wrong)}` : asked.map(({ mine }) => mine)
    },
    run({ ms, chances, put }) {
      if (put && !engine.ended) {
        const { world: to, spawn } = put
        const goes = (one: Animal) => (one.world === to ? one.teleport(spawn) : one.switchWorld(to, spawn))
        const changes = goes(mine), also = goes(other)
        engine.teleported({ epoch: mine.epoch, changes }, to)
        reference.moved(other.epoch, also, to)
      }
      const t_dev_us = Math.round(ms * 1000)
      const still = reference.still
      const walked = held ? [] : mine.step(chances), also = still ? [] : other.step(chances)
      engine.sample({ seq, epoch: mine.epoch, t_dev_us }, walked)
      reference.sample({ seq, epoch: other.epoch, t_dev_us }, also)
      seq++
      return differs()
    },
  }
}

/** Whether two values say the same, whatever the order of their keys; a key left out is undefined. */
function isSame(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Object.is(a, b)
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [one, other] = [a, b] as Array<Record<string, unknown>>
  return Object.keys({ ...one, ...other }).every(key => isSame(one![key], other![key]))
}

const lastOf = (trials: ReadonlyArray<{ trial: number, outcome: Id | null, world: Id, values: object }>) => {
  const last = trials.at(-1)
  return last && { trial: last.trial, outcome: last.outcome, world: last.world, values: last.values }
}
