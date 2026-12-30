// A task in the motion worker's link (src/motion/link.ts; plan items TS-14, TS-09): the records of its
// log as events of the protocol; and whole sessions with the real engine, the worlds of shipped
// experiments and their walls (Rapier), on a mock socket. What the runtime and the render host get is held
// to what the core with its task gives alone (experimentHarness.ts), byte for byte, however the samples
// arrive, and at the moments that are easy to get wrong: a switch at the first sample or at the end of a
// batch, two at once, one during a blank, with a freeze or a teleport; the end of a task; a fault. And with an
// operator who steps in: each of their commands is answered once, after what came of it, which says that it
// was them; and a session can be run again from what the runtime got.
//
// The messages that are sent here are validated strictly against protocol/v1 (rule E4).
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import type { Action, Id, State, SwitchWorld, Task } from '../../../src/experiment/types.ts'
import { linkEvent, linkTaskEvent } from '../../../src/motion/link.ts'
import type { PortPose, RenderStateChange } from '../../../src/motion/port.ts'
import type { EventData, Sample } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import { createPresentation } from '../../../src/render/index.ts'
import type { CoreTask } from '../../../src/task/coreTask.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'
import {
  beginTrial, blank, cancel, endSession, endTrial, go, goTo, machine, move, press, reward, set, show, start,
  stay, stop, teleport, when,
} from '../task/harness.ts'
import {
  alone, askedIn, chunks, eventsOf, initOf, posesOf, randomWalk, shipped, startSession, straight,
} from './experimentHarness.ts'
import type { Asked, ExperimentInit, Said, Session } from './experimentHarness.ts'
import { batches, sampleBatch, sessionState } from './linkHarness.ts'

beforeAll(async () => { await RAPIER.init() })

const text = (value: unknown) => JSON.stringify(value)

function expectValid({ rt }: Session): void {
  for (const message of rt.sent) expect(linkErrors(message), text(message)).toEqual([])
}

describe('the records of a task as events of the protocol', () => {
  const at = { seq: 2028, epoch: 3, t_dev_us: 9_112_000 }
  const stamp = { ...at, world: 'hallway' }
  const crossing = { state: 'run', transition: null, cause: 'move', stale: true } as const
  const entered = { event: 'enter:goal', state: 'run', transition: 0, cause: 'move' } as const
  const values = { n: 3, half: 0.5, done: true, side: ' left ', none: '' }, long = 'x'.repeat(497)
  const cut = { from: 'hallway', to: 'field', spawn: 'door', transition: { type: 'cut' }, due_us: null } as const
  const trial = { trial: 1, block: 'training' }
  const ended = { outcome: 'hit', values: { laps: 1, x: null } }
  const drawn = { params: { ms: 70 }, factors: { side: 'left' }, variables: { laps: 0 } }
  const cases: Array<[string, TaskRecord, EventData | null]> = [
    ['the first state', { type: 'state', ...at, state: 'run', from: null },
      { kind: 'task_state', ...stamp, state: 'run', from: null }],
    ['a zone entered', { type: 'event', ...at, ...entered }, { kind: 'task_event', ...stamp, ...entered }],
    ['a stale crossing', { type: 'event', ...at, event: 'exit:goal', ...crossing },
      { kind: 'task_event', ...stamp, event: 'exit:goal', ...crossing }],
    ['a timer that fired',
      { type: 'event', ...at, event: 'timer:iti', state: null, transition: 1, due_us: 9_100_000 },
      { kind: 'task_event', ...stamp, event: 'timer:iti', state: null, transition: 1, due_us: 9_100_000 }],
    ['a transition without an event', { type: 'event', ...at, event: 'always', state: 'run', transition: 2 },
      { kind: 'task_event', ...stamp, event: 'always', state: 'run', transition: 2 }],
    ['a timer started', { type: 'timer', ...at, edge: 'start', timer: 'iti', due_us: 9_200_000 },
      { kind: 'timer', ...stamp, edge: 'start', timer: 'iti', due_us: 9_200_000 }],
    ['a timer cancelled', { type: 'timer', ...at, edge: 'cancel', timer: 'iti', running: false },
      { kind: 'timer', ...stamp, edge: 'cancel', timer: 'iti', running: false }],
    ['variables, whose texts lose what the link may not carry (E3), and only that',
      { type: 'action', ...at, action: { set: { ...values, cue: 'a/b.py' } } },
      { kind: 'variables', ...stamp, values: { ...values, cue: 'a b py' } }],
    // cut in the middle of a word, it must not end as the name of a Python file does
    ['a text that is too long', { type: 'action', ...at, action: { set: { long: `${long}.pyramid` } } },
      { kind: 'variables', ...stamp, values: { long: `${long} py` } }],
    ['a blank screen', { type: 'action', ...at, action: { display: 'blank' } },
      { kind: 'display', ...stamp, display: 'blank' }],
    ['a freeze', { type: 'action', ...at, action: { freeze: true } },
      { kind: 'freeze', ...stamp, freeze: true }],
    ['a reward by its duration', { type: 'action', ...at, action: { reward: { durationMs: 70.5 } }, trial: 4 },
      { kind: 'reward', ...stamp, trial: 4, duration_ms: 70.5 }],
    ['a reward by its volume, before any trial',
      { type: 'action', ...at, action: { reward: { volumeUl: 4 } }, trial: null },
      { kind: 'reward', ...stamp, trial: null, volume_ul: 4 }],
    ['a teleport: teleport_applied tells it', { type: 'action', ...at, action: { teleport: 'start' } }, null],
    ['the end asked for: task_end tells it', { type: 'action', ...at, action: { endSession: {} } }, null],
    ['a button that was pressed: the command tells it', { type: 'press', ...at, button: 'probes' }, null],
    ['a cut', { type: 'world', ...at, edge: 'switch', ...cut }, { kind: 'world_switch', ...stamp, ...cut }],
    ['a fade', {
      type: 'world', ...at, edge: 'switch', from: 'hallway', to: 'hallway', spawn: 'start', due_us: 9_462_000,
      transition: { type: 'fade', duration: 0.35, color: '#1a2B3c', motion: 'continue' },
    }, {
      kind: 'world_switch', ...stamp, from: 'hallway', to: 'hallway', spawn: 'start', due_us: 9_462_000,
      transition: { type: 'fade', duration_us: 350_000, color: '#1a2B3c', motion: 'continue' },
    }],
    ['a cut that keeps the place, which names no spawn',
      { type: 'world', ...at, edge: 'switch', from: 'hallway', to: 'field', transition: { type: 'cut' }, due_us: null },
      { kind: 'world_switch', ...stamp, from: 'hallway', to: 'field', transition: { type: 'cut' }, due_us: null }],
    ['a blank that is never to end', {
      type: 'world', ...at, edge: 'switch', ...cut, due_us: Number.MAX_SAFE_INTEGER,
      transition: { type: 'blank', duration: 1e12, color: '#000000', motion: 'freeze' },
    }, {
      kind: 'world_switch', ...stamp, ...cut, due_us: 9_007_199_254_740_991,
      transition: { type: 'blank', duration_us: 9_007_199_254_740_991, color: '#000000', motion: 'freeze' },
    }],
    ['the world a session begins in, which its welcome names',
      { type: 'world', ...at, edge: 'put', from: null, to: 'field' }, null],
    ['the start of a trial', { type: 'trial', ...at, edge: 'start', ...trial, world: 'hallway', ...drawn },
      { kind: 'trial_start', ...stamp, ...trial, ...drawn }],
    ['the end of a trial, which names the world it took place in',
      { type: 'trial', ...at, edge: 'end', ...trial, world: 'field', ...ended },
      { kind: 'trial_end', ...stamp, world: 'field', ...trial, ...ended }],
    ['an unplanned trial that the next one ended',
      { type: 'trial', ...at, edge: 'end', trial: 9, block: null, world: 'hallway', outcome: null, values: {} },
      { kind: 'trial_end', ...stamp, trial: 9, block: null, outcome: null, values: {} }],
    ['a trial action that changed nothing',
      { type: 'trial', ...at, edge: 'ignored', request: 'end', reason: 'no trial is open' },
      { kind: 'trial_ignored', ...stamp, request: 'end', reason: 'no trial is open' }],
    ['a fault', { type: 'fault', ...at, message: 'The value of "path" is\nassets/a.png.', state: 'run' },
      { kind: 'task_fault', ...stamp, message: 'The value of "path" is assets a.png.', state: 'run' }],
    ['the end', { type: 'end', ...at, reason: 'maxTrials', trial: null },
      { kind: 'task_end', ...stamp, reason: 'maxTrials', trial: null }],
  ]

  it.each(cases)('%s', (_what, record, expected) => {
    const data = linkTaskEvent(record, 'hallway')
    expect(data).toEqual(expected)
    if (data) expect(linkErrors({ type: 'event', t: 1, data })).toEqual([])
  })

  it('cover every kind of record and of event', () => {
    const kinds = new Set(cases.flatMap(([, , event]) => (event ? [event.kind] : [])))
    expect([...kinds].sort()).toEqual(['display', 'freeze', 'reward', 'task_end', 'task_event', 'task_fault',
      'task_state', 'timer', 'trial_end', 'trial_ignored', 'trial_start', 'variables', 'world_switch'])
    expect(new Set(cases.map(([, { type }]) => type)))
      .toEqual(new Set(['state', 'event', 'action', 'press', 'timer', 'world', 'trial', 'fault', 'end']))
  })

  it.each(cases)('%s, brought about by an operator: the same, with its source', (_what, record, expected) => {
    const data = linkTaskEvent({ ...record, source: 'operator' }, 'hallway')
    expect(data).toEqual(expected && { ...expected, source: 'operator' })
    if (data) expect(linkErrors({ type: 'event', t: 1, data })).toEqual([])
  })

  it('come with the motion core\'s own of a switch, which say how the agent got there', () => {
    const now = { ...at, epoch: 4 }, place = { x: 1, z: 2, yaw: 0.5 }
    const arrival = { cause: 'world_switch', spawn: 'door' } as const
    const zone = { type: 'zone', ...now, zone: 'goal', edge: 'exit', cause: 'teleport' } as const
    const teleported = { after_seq: 2028, cmd_id: null, cause: 'switchWorld', ...place, feetY: 0 } as const
    const events = [
      linkEvent({ type: 'teleport', ...now, ...teleported }, 'field', arrival),
      linkEvent(zone, 'hallway', arrival),
      linkEvent({ ...zone, edge: 'enter', cause: 'move' }, 'field', arrival),
    ]
    expect(events).toEqual([
      { kind: 'teleport_applied', ...now, world: 'field', spawn: 'door', ...place, feet_y: 0 },
      { kind: 'zone', ...now, world: 'hallway', zone: 'goal', edge: 'exit', cause: 'world_switch' },
      { kind: 'zone', ...now, world: 'field', zone: 'goal', edge: 'enter', cause: 'move' },
    ])
    // and who had it put there; what the animal does in that epoch is its own doing
    const byHand = { ...arrival, source: 'operator' } as const
    const theirs = [
      linkEvent({ type: 'teleport', ...now, ...teleported }, 'field', byHand),
      linkEvent(zone, 'hallway', byHand), linkEvent({ ...zone, cause: 'move' }, 'field', byHand),
    ]
    expect(theirs.map((data) => (data !== 'unstamped' ? data?.source : data)))
      .toEqual(['operator', 'operator', undefined])
    for (const data of [...events, ...theirs]) expect(linkErrors({ type: 'event', t: 1, data })).toEqual([])
  })
})

// ---- sessions ----

/** Compares two long lists and shows where they differ first. */
function expectSame(actual: readonly unknown[], expected: readonly unknown[], what: string): void {
  const lines = actual.map(text)
  const at = expected.findIndex((item, i) => text(item) !== lines[i])
  if (at >= 0) expect({ what, at, is: lines[at] }).toEqual({ what, at, is: text(expected[at]) })
  expect(lines, what).toHaveLength(expected.length)
}

/**
 * The world in which a host that takes the messages as they come knows each pose to be: that of the last
 * change whose epoch has begun by then. A frame can be drawn after any message.
 */
function worldsKnown({ host }: Session, initial: Id): Id[] {
  const changes: RenderStateChange[] = []
  let last: PortPose | null = null
  const worlds: Id[] = []
  for (const message of host) {
    if (message.type === 'pose') {
      last = message.pose
      const { epoch } = last
      worlds.push(changes.filter((change) => change.epoch <= epoch).at(-1)?.world ?? initial)
    } else if (message.type === 'render_state' && message.change.world !== undefined) {
      // before any pose of a later sample, and so before the first of an epoch that it begins
      if (last) expect(message.change.seq).toBeGreaterThanOrEqual(last.seq)
      changes.push(message.change)
    }
  }
  return worlds
}

/** Stops a session, and holds all that has come of it to what the core does alone. */
function expectAsAlone(
  session: Session, init: ExperimentInit, samples: Sample[], asked: readonly Asked[] = [],
): void {
  const expected = alone(init, samples, 0, asked)
  expect(session.link.state).toBe('running')
  session.link.stop()
  expectSame(session.said, expected.said, 'the runtime')
  expectSame(session.host, expected.host, 'the render host')
  expect(worldsKnown(session, init.experiment.initialWorld))
    .toEqual(posesOf(session.said).map(({ world }) => world))
  expectValid(session)
}

/** A session that gets its samples in these batches, compared so. */
function play(init: ExperimentInit, samples: Sample[], given: Sample[][] = [samples]): Session {
  const session = startSession(init).give(...given)
  expectAsAlone(session, init, samples)
  return session
}

/** What the link has answered to commands so far, in order: the id of each and the data of its answer. */
const answers = ({ rt }: Session): Array<[id: string, data: any]> =>
  rt.sent.flatMap(({ re, data }) => (re === undefined ? [] : [[re, data]]))

const blankFor = (duration: number, color?: string) => ({ type: 'blank', duration, color }) as const

describe('a session of several worlds', () => {
  const to = { factor: 'to' }
  /** Round the three worlds by every kind of switch, with everything else that a task can do. */
  const busy: Task = machine({
    run: {
      entry: [beginTrial, show, start('limit', 2)],
      on: {
        'enter:spot1': go('change', { reward: { durationMs: { param: 'ms' } } }, endTrial('found')),
        'enter:spot4': go('change', { reward: { volumeUl: 4.5 } }, endTrial('found')),
        'exit:spot1': stay(set({ crossings: { add: 1 }, last: 'spot1' })),
        'timer:limit': go('change', endTrial('late'), endTrial('late'), blank),
      },
      exit: [cancel('limit')],
    },
    change: {
      always: [
        when({ factor: 'how', eq: 'cut' }, go('run', goTo({ world: to }))),
        when({ factor: 'how', eq: 'twice' }, go('run', goTo('dusk'), goTo({ world: to }))),
        when({ factor: 'how', eq: 'held' },
          go('wait', stop, goTo({ world: to, transition: blankFor(0.3, '#404040') }), move)),
        when({ factor: 'how', eq: 'open' },
          go('wait', goTo({ world: to, transition: { type: 'fade', duration: 0.5, motion: 'continue' } }))),
        when({ factor: 'how', eq: 'inPlace' },
          go('wait', goTo({ world: to, keep: 'pose', transition: { type: 'fade', duration: 0.5, motion: 'continue' } }))),
        ...go('run', teleport('start')),
      ],
    },
    // sometimes another switch comes before the first one is over
    wait: {
      entry: [start('early', { factor: 'early' })],
      on: { 'world:switched': go('run'), 'timer:early': stay(goTo('night')) },
    },
  }, {
    variables: { crossings: { initial: 0 }, last: { initial: '', resetEachTrial: true } },
    trials: {
      seed: 20261224,
      factors: {
        to: { choice: ['day', 'dusk', 'night'] }, how: { choice: ['cut', 'twice', 'held', 'open', 'inPlace', 'stay'] },
        early: { uniform: [0.1, 1] },
      },
      blocks: [{ id: 'main', trials: 1000, params: { ms: 40 } }],
    },
    record: { perTrial: ['how', 'crossings', 'last'] },
  })
  const isEnd = (event: EventData) => event.kind === 'task_event' && event.event === 'world:switched'

  it.each([
    ['day-to-night', 3000, busy], ['y-maze-gratings', 2500], ['context-random', 2500],
  ] as const)('%s: %i random samples give the same however they arrive, and what the core gives alone',
    (id, count, task?: Task) => {
      const init = initOf(shipped(id, task))
      const samples = randomWalk(count, { seed: 7, gaps: { 300: 2, 1501: 7 } })
      const whole = play(init, samples, chunks(samples, 1))
      for (const given of [chunks(samples, 1000), batches(samples, 60, 3)]) {
        const other = startSession(init).give(...given)
        other.link.stop()
        expect(text(other.said)).toBe(text(whole.said))
        expect(text(other.host)).toBe(text(whole.host))
      }
      const events = eventsOf(whole.said)
      const switches = events.flatMap((event) => (event.kind === 'world_switch' ? [event] : []))
      expect(switches.length).toBeGreaterThan(3)
      if (!task) return
      // it is about something: every kind of event but the end, every kind of switch, two at one sample,
      // and some whose end never came, because another took their place
      const kinds = new Set(events.map(({ kind }) => kind))
      for (const kind of ['zone', 'teleport_applied', 'seq_gap', 'task_state', 'task_event', 'timer', 'reward',
        'variables', 'display', 'freeze', 'trial_start', 'trial_end', 'trial_ignored'] as const) {
        expect(kinds).toContain(kind)
      }
      const types = new Set(switches.map(({ transition }) => transition.type))
      expect(types).toEqual(new Set(['cut', 'blank', 'fade']))
      expect(switches.filter(({ spawn }) => spawn === undefined).length).toBeGreaterThan(2)
      const at = new Set(switches.map(({ seq }) => seq))
      expect(at.size).toBeLessThan(switches.length)
      expect(events.filter(isEnd).length).toBeLessThan(at.size)
    })

  it('with an operator is the same however it arrives, and again from what the runtime has got', async () => {
    const init = initOf(shipped('day-to-night', busy))
    const samples = randomWalk(2500, { seed: 11, gaps: { 300: 2, 1501: 7 } })
    const random = createSplitMix64(12)
    const actions: Action[] = [
      reward, { reward: { volumeUl: 2 } }, teleport('start'), stop, move, blank, show, goTo('dusk'), beginTrial,
      goTo({ world: 'night', transition: blankFor(0.3, '#404040') }), start('limit', 0.5), start('early', 0.2),
      cancel('limit'), endTrial('by_hand'), set({ crossings: { add: 1 } }), set({ last: 'by hand' }),
      goTo({ world: 'day', transition: { type: 'fade', duration: 0.2, motion: 'continue' } }),
      goTo({ world: 'dusk', keep: 'pose' }),
    ]
    // some of them for one sample, some for a sample that is lost
    const asked = Array.from({ length: 200 }, (): Asked =>
      ({ action: actions[random.below(actions.length)]!, applySeq: random.below(2509) }))
    asked.push({ action: reward, applySeq: 301 }, { action: stop, applySeq: 1506 })
    const operated = async (given: Sample[][]) => {
      const session = startSession(init)
      for (const { action, applySeq } of asked) void session.ask(action, applySeq)
      for (const batch of given) {
        session.give(batch)
        await null // to the next message of the runtime
      }
      return session
    }
    const whole = await operated(chunks(samples, 1))
    expectAsAlone(whole, init, samples, asked)
    // every command has one answer, right after the events of its action
    const told = answers(whole)
    expect(told.map(([id]) => id).sort()).toEqual(asked.map((_, i) => `c${i}`).sort())
    expect(told.filter(([, data]) => data.code === 'refused').length).toBeGreaterThan(5)
    let last = -1
    for (const { type, data } of whole.rt.sent) {
      if (type === 'event') last = data.seq
      if (type === 'ack') expect(data).toEqual({ applied_seq: last })
    }
    for (const given of [chunks(samples, 1000), batches(samples, 60, 3)]) {
      const other = await operated(given)
      other.link.stop()
      expect(text(other.said)).toBe(text(whole.said))
      expect(text(other.host)).toBe(text(whole.host))
      expect(answers(other)).toEqual(told)
    }
    // the events say what the operator did: with that and the samples the session is the same again
    const recorded = askedIn(eventsOf(whole.said))
    expect(new Set(recorded.map(({ action }) => Object.keys(action)[0])).size).toBe(8)
    expect(recorded.length).toBeGreaterThan(120)
    expect(text(alone(init, samples, 0, recorded).said)).toBe(text(whole.said))

    // and so is one in which nobody said a sample: whatever comes, between two batches
    const live = startSession(init), done: number[] = []
    for (const batch of batches(samples, 60, 4)) {
      const answer = await live.give(batch).ask(actions[random.below(actions.length)]!)
      if (answer?.type === 'ack') done.push(answer.data.applied_seq)
    }
    live.link.stop()
    expectValid(live)
    expect(answers(live)).toHaveLength(batches(samples, 60, 4).length)
    const again = askedIn(eventsOf(live.said))
    expect(again.map(({ applySeq }) => applySeq)).toEqual(done)
    expect(done.length).toBeGreaterThan(40)
    expect(text(alone(init, samples, 0, again).said)).toBe(text(live.said))
    expect(worldsKnown(live, init.experiment.initialWorld))
      .toEqual(posesOf(live.said).map(({ world }) => world))
  })
})

// ---- short sessions, in two corridors ----

/** What an event says besides its stamp, in short. */
function about(event: EventData): string {
  switch (event.kind) {
    case 'zone': return ` ${event.edge} ${event.zone}, ${event.cause}`
    case 'teleport_applied': return ` at ${event.spawn ?? 'no spawn'}`
    case 'world_switch': return ` to ${event.to}, ${event.transition.type}`
    case 'task_state': return ` ${event.state}`
    case 'task_event':
      return [` ${event.event}`, event.cause, event.stale && 'stale'].filter(Boolean).join(', ')
    case 'freeze': return ` ${event.freeze}`
    default: return ''
  }
}

/** One line for every pose and event: '<seq>/<epoch> <world> <what>'. */
const lines = (said: readonly Said[]): string[] => said.map((one) => ('pose' in one
  ? `${one.pose.seq}/${one.pose.epoch} ${one.world} pose`
  : `${one.event.seq}/${one.event.epoch} ${one.event.world} ${one.event.kind}${about(one.event)}`
    + (one.event.source ? ` (${one.event.source})` : '')))
const at = ({ said }: Session, seq: number) => lines(said).filter((line) => line.startsWith(`${seq}/`))

/** Two corridors, contextA and contextB: 159 cm straight ahead from `start` to the zone `reward`. */
const corridors = (states: Record<Id, State>, rest?: Omit<Task, 'stateMachine'>) =>
  initOf(shipped('context-a-b-a', machine(states, rest)))
/** Straight on, into the zone at the 52nd sample. */
const running = (count: number, first = 0): Sample[] => straight(count, 3.1, first)
const CROSSED = 51
const START_Z = 84

describe('the moments of a switch', () => {
  it('at the first sample: its pose is the only one in the old world, and nobody sees it', () => {
    const task = { entry: [beginTrial, goTo('contextB')], on: { 'world:switched': stay(reward) } }
    const session = play(corridors({ s: task }), running(3), chunks(running(3), 1))
    expect(lines(session.said)).toEqual([
      '0/0 contextA pose', '0/0 contextA task_state s', '0/0 contextA trial_start',
      '0/0 contextA world_switch to contextB, cut', '0/1 contextB teleport_applied at start',
      '0/1 contextB task_event world:switched', '0/1 contextB reward',
      '1/1 contextB pose', '2/1 contextB pose',
    ])
    // the black comes first: the host applies changes in the order in which they come
    expect(session.host.slice(0, 5)).toMatchObject([
      { type: 'render_state', change: { seq: 0, epoch: 0, display: 'blank' } },
      { type: 'render_state', change: { seq: 0, epoch: 1, world: 'contextB', transition: { type: 'cut' } } },
      { type: 'render_state', change: { seq: 0, epoch: 1, display: 'on' } },
      { type: 'pose', pose: { seq: 0, epoch: 0 } },
      { type: 'pose', pose: { seq: 1, epoch: 1 } },
    ])
  })

  it('and all else that the task does at a sample is seen with that sample, whenever a frame is drawn', () => {
    // Black from the first sample on, the world from sample 3 on, and red, in the place of the other, from 9 on
    const red = goTo({ world: 'contextB', transition: { type: 'blank', duration: 9, color: '#ff0000' } })
    const { host } = startSession(corridors({
      s: {
        entry: [blank, start('on', 0.06), start('red', 0.18)],
        on: { 'timer:on': stay(show), 'timer:red': stay(red) },
      },
    })).give(running(12))
    for (const mode of ['latest', 'smooth'] as const) {
      const screen = createPresentation({ mode, samplePeriodUs: 20_000 })
      screen.startIn('contextA')
      const seen: string[] = []
      let ms = 0
      for (const message of host) {
        if (message.type === 'pose') screen.push(message.pose, ms += 20)
        else if (message.type === 'render_state') screen.change(message.change)
        const { pose, display, color } = screen.frame(ms)
        if (pose) seen.push(`${pose.seq_shown} ${display === 'blank' ? 'black' : color ?? 'world'}`)
      }
      const shown = [...new Set(seen)], last = mode === 'latest' ? 11 : 9
      expect(shown).toEqual(Array.from({ length: last + 1 }, (_, seq) =>
        `${seq} ${seq < 3 ? 'black' : seq < 9 ? 'world' : '#ff0000'}`))
      expect(screen.late).toBe(0)
    }
  })

  it('in the middle or at the end of a batch, wherever the batches are cut', () => {
    const init = corridors({ s: { on: { 'enter:reward': stay(goTo('contextB')) } } })
    const samples = running(60)
    const whole = play(init, samples)
    expect(at(whole, CROSSED)).toEqual([
      '51/0 contextA pose', '51/0 contextA zone enter reward, move',
      '51/0 contextA task_event enter:reward, move',
      '51/0 contextA world_switch to contextB, cut', '51/1 contextB teleport_applied at start',
      // left in the old world, although the epoch is the new one's
      '51/1 contextA zone exit reward, world_switch', '51/1 contextA task_event exit:reward, world_switch',
      '51/1 contextB task_event world:switched',
    ])
    for (let cut = 1; cut < samples.length; cut++) {
      const other = startSession(init).give(samples.slice(0, cut), samples.slice(cut))
      other.link.stop()
      expectSame(other.said, whole.said, `cut at ${cut}`)
      expectSame(other.host, whole.host, `cut at ${cut}`)
    }
    // P3: no batch of poses spans the switch
    const sent = whole.rt.sent.flatMap(({ type, data }) => (type === 'pose.batch' ? [data] : []))
    for (const { world, poses } of sent) {
      for (const { epoch } of poses) expect(world).toBe(epoch ? 'contextB' : 'contextA')
    }
  })

  it('two at one sample: zones of the same name are left and entered each in its own world', () => {
    const file = shipped('context-a-b-a', machine({
      s: { entry: [start('t', 0.05)], on: { 'timer:t': stay(goTo('contextB'), goTo('contextA')) } },
    }))
    // one around the start of either world
    for (const { zones } of Object.values(file.worlds)) {
      zones!.home = { position: [0, 3, START_Z], size: [10, 6, 10] }
    }
    const session = play(initOf(file), straight(6, 0))
    expect(at(session, 3)).toEqual([
      '3/0 contextA pose', '3/0 contextA task_event timer:t',
      '3/0 contextA world_switch to contextB, cut', '3/1 contextB teleport_applied at start',
      '3/1 contextA zone exit home, world_switch', '3/1 contextB zone enter home, world_switch',
      '3/1 contextB world_switch to contextA, cut', '3/2 contextA teleport_applied at start',
      '3/2 contextB zone exit home, world_switch', '3/2 contextA zone enter home, world_switch',
      '3/1 contextA task_event exit:home, world_switch', '3/1 contextB task_event enter:home, world_switch',
      '3/2 contextB task_event exit:home, world_switch', '3/2 contextA task_event enter:home, world_switch',
      '3/2 contextA task_event world:switched',
    ])
    expect(at(session, 4)).toEqual(['4/2 contextA pose'])
  })

  it('two at one sample, the second at the event of the first; and into the same world again', () => {
    const init = corridors({
      s: { entry: [start('t', 0.05)], on: { 'timer:t': go('on', goTo('contextB')) } },
      on: { on: { 'world:switched': go('off', goTo('contextB')) } },
      off: {},
    })
    expect(at(play(init, straight(6, 0)), 3)).toEqual([
      '3/0 contextA pose', '3/0 contextA task_event timer:t', '3/0 contextA world_switch to contextB, cut',
      '3/1 contextB teleport_applied at start', '3/1 contextB task_state on',
      '3/1 contextB task_event world:switched', '3/1 contextB world_switch to contextB, cut',
      '3/2 contextB teleport_applied at start', '3/2 contextB task_state off',
      '3/2 contextB task_event world:switched',
    ])
  })

  const fade = { world: 'contextA', transition: { type: 'fade', duration: 0.4 } } as const
  it.each<[string, Id | SwitchWorld, number]>([['cut', 'contextA', 10], ['fade', fade, 30]])(
    'during a blank, by a %s: one end comes, that of the last', (type, to, over) => {
      const init = corridors({
        s: { entry: [goTo({ world: 'contextB', transition: blankFor(0.4) }), start('t', 0.2)],
          on: { 'timer:t': stay(goTo(to)), 'world:switched': stay(reward) } },
      })
      const session = play(init, running(40)), said = lines(session.said)
      expect(said.filter((line) => /world_switch|world:switched/.test(line))).toEqual([
        '0/0 contextA world_switch to contextB, blank', `10/1 contextB world_switch to contextA, ${type}`,
        `${over}/2 contextA task_event world:switched`,
      ])
      // held on the spawn until then, in whichever world it is
      const moved = posesOf(session.said).find(({ epoch, z }) => epoch > 0 && z !== START_Z)
      expect(moved?.seq).toBe(over + 1)
    })

  it('with a freeze of the task\'s own, which holds longer or shorter than the transition', () => {
    const session = (letGo: number) => play(corridors({
      s: { entry: [stop, goTo({ world: 'contextB', transition: blankFor(0.2) }), start('t', letGo)],
        on: { 'timer:t': stay(move) } },
    }), running(25))
    const moves = ({ said }: Session) => posesOf(said).find(({ epoch, z }) => epoch > 0 && z !== START_Z)?.seq
    // the task lets it go at 100 ms, the transition at 200; then the other way round
    const [short, long] = [session(0.1), session(0.3)]
    expect([moves(short), moves(long)]).toEqual([11, 16])
    // the task's own word is told when it is given, whatever holds the agent
    expect(lines(short.said).filter((line) => /freeze/.test(line)))
      .toEqual(['0/0 contextA freeze true', '5/1 contextB freeze false'])
  })

  it('with a teleport at the same sample, before it or after it', () => {
    const order = (...actions: Action[]) => {
      const init = corridors({ s: { on: { 'enter:reward': stay(...actions) } } })
      return at(play(init, running(55)), CROSSED).slice(3)
    }
    expect(order(teleport('start'), goTo('contextB'))).toEqual([
      '51/1 contextA teleport_applied at start', '51/1 contextA zone exit reward, teleport',
      '51/1 contextA world_switch to contextB, cut', '51/2 contextB teleport_applied at start',
      '51/1 contextA task_event exit:reward, teleport', '51/2 contextB task_event world:switched',
    ])
    expect(order(goTo('contextB'), teleport('start'))).toEqual([
      '51/0 contextA world_switch to contextB, cut', '51/1 contextB teleport_applied at start',
      '51/1 contextA zone exit reward, world_switch', '51/2 contextB teleport_applied at start',
      '51/1 contextA task_event exit:reward, world_switch', '51/2 contextB task_event world:switched',
    ])
  })

  it('that keeps the place: it goes on from there in the new world, and the render host is told so', () => {
    const open = (...actions: Action[]) => {
      const init = corridors({ s: { on: { 'enter:reward': stay(...actions) } } })
      const session = play(init, running(55))
      return { said: at(session, CROSSED).slice(3), poses: posesOf(session.said), host: session.host }
    }
    const here = goTo({ world: 'contextB', keep: 'pose' }), { said, poses, host } = open(here)
    expect(said).toEqual([
      '51/0 contextA world_switch to contextB, cut', '51/1 contextB teleport_applied at no spawn',
      // the same place in either world, and yet it is left in the one and entered in the other
      '51/1 contextA zone exit reward, world_switch', '51/1 contextB zone enter reward, world_switch',
      '51/1 contextA task_event exit:reward, world_switch', '51/1 contextB task_event enter:reward, world_switch',
      '51/1 contextB task_event world:switched',
    ])
    expect(poses.slice(CROSSED).map(({ world, z }) => `${world} ${z.toFixed(1)}`))
      .toEqual(['contextA -77.2', 'contextB -80.3', 'contextB -83.4', 'contextB -86.5'])
    const changes = (messages: typeof host) =>
      messages.flatMap((message) => (message.type === 'render_state' ? [message.change] : []))
    expect(changes(host)).toMatchObject([{ seq: CROSSED, epoch: 1, world: 'contextB', kept: true }])
    // put somewhere before, it is not where the picture has it, although it keeps that place
    expect(changes(open(teleport('start'), here).host)).toEqual([
      expect.not.objectContaining({ kept: true }),
    ])
    // and a switch to a spawn says nothing of it, as before
    expect(changes(open(goTo('contextB')).host)[0]).not.toHaveProperty('kept')
  })

  it('by the first of two crossings: the other one comes too late, in its own epoch and world', () => {
    const task = machine({ s: { on: { 'exit:reward': stay(goTo('bars')) } } })
    // 64 cm into the zone `reward`, then 122 cm out of it and into `trackEnd`
    const samples = [...straight(1, 64), ...straight(1, 122, 1), ...straight(1, 0, 2)]
    const session = play(initOf(shipped('context-random', task)), samples)
    expect(at(session, 1)).toEqual([
      '1/0 dots pose', '1/0 dots zone exit reward, move', '1/0 dots zone enter trackEnd, move',
      '1/0 dots task_event exit:reward, move', '1/0 dots world_switch to bars, cut',
      '1/1 bars teleport_applied at start', '1/1 dots zone exit trackEnd, world_switch',
      '1/0 dots task_event enter:trackEnd, move, stale', '1/1 dots task_event exit:trackEnd, world_switch',
      '1/1 bars task_event world:switched',
    ])
  })
})

describe('samples that are lost or refused in the middle of a trial', () => {
  it('leave the task as it is: a gap is told in the world it is met in, a refused sample does nothing', () => {
    const init = corridors({ s: { entry: [beginTrial], on: { 'enter:reward': stay(goTo('contextB')) } } })
    const samples = running(60)
    // three are lost right after the switch
    samples.splice(CROSSED + 1, 4, { ...samples[CROSSED + 4], gap: 3 })
    const whole = play(init, samples)
    expect(at(whole, CROSSED + 4)).toEqual(['55/1 contextB pose', '55/1 contextB seq_gap'])
    // the same with four that are not after the last one, two of them around the switch
    const refused = startSession(init).give(
      [...samples.slice(0, 31), samples[30], samples[7], ...samples.slice(31, CROSSED + 1), samples[CROSSED]],
      [samples[CROSSED - 1], ...samples.slice(CROSSED + 1)])
    refused.link.stop()
    expectSame(refused.said, whole.said, 'the runtime')
    expectSame(refused.host, whole.host, 'the render host')
    expect(refused.link.stats).toMatchObject({ regressions: 4, samples: samples.length })
    const errors = refused.rt.sent.flatMap(({ type, data }) => (type === 'error' ? [data.message] : []))
    expect(errors).toEqual([[30, 30], [7, 30], [51, 51], [50, 51]].map(([seq, last]) =>
      `sample ${seq} is not after sample ${last}: it was not applied`))
    expectValid(refused)
  })
})

describe('the end of a task', () => {
  /** One trial from the first sample on; `atReward`: what the task does in the reward zone. */
  const oneTrial = (atReward: Action, rest?: Omit<Task, 'stateMachine'>) =>
    corridors({ s: { entry: [beginTrial], on: { 'enter:reward': stay(atReward) } } }, rest)
  const OF_CORE = /^(zone|fall|land|teleport_applied|seq_gap|guard)$/
  const onlyBlock = { trials: { blocks: [{ id: 'only', trials: 1 }] } }

  it.each<[string, Action, Omit<Task, 'stateMachine'>, number, number | null]>([
    ['endSession', endSession, {}, CROSSED, 1],
    ['maxTrials', endTrial('done'), { end: { maxTrials: 1 } }, CROSSED, null],
    ['maxDuration', reward, { end: { maxDuration: 0.4 } }, 20, 1],
    ['whenBlocksDone', endTrial('done'), onlyBlock, CROSSED, null],
  ])('by %s: its last event; the agent moves on without it', (reason, atReward, rest, seq, trial) => {
    const session = play(oneTrial(atReward, rest), running(70))
    const { t_dev_us } = running(1, seq)[0]
    const events = eventsOf(session.said), ofTask = events.filter(({ kind }) => !OF_CORE.test(kind))
    const end = { kind: 'task_end', seq, epoch: 0, t_dev_us, world: 'contextA', reason, trial }
    expect(ofTask.at(-1)).toEqual(end)
    expect(ofTask.filter(({ kind }) => kind === 'task_end')).toHaveLength(1)
    const poses = posesOf(session.said)
    expect(poses).toHaveLength(70)
    expect(poses[seq + 1].z).toBeLessThan(poses[seq].z)
    // the motion core's own events come as before
    expect(events.some((event) => event.kind === 'zone' && event.zone === 'reward')).toBe(true)
  })

  it('is no fault while the runtime reads all that was said before it closes the link', () => {
    const session = startSession(oneTrial(endSession)).give(running(60)), { rt, link, statuses } = session
    rt.deliver(sessionState('complete'))
    // its heartbeats end with the state; the close comes once it has read what is on the way
    rt.advance(1000)
    expect(link.state).toBe('running')
    rt.close(4004, 'the session ended')
    expect(statuses.at(-1)).toMatchObject({ state: 'ended', reason: 'the session ended (complete)' })
    expectValid(session)
  })

  it('from outside, between two samples: goes out with the next heartbeat', () => {
    const session = startSession(oneTrial(endSession)).give(running(10))
    ;(session.link.core as unknown as CoreTask).engine.stop()
    session.rt.advance(20)
    const { t_dev_us } = running(1, 9)[0]
    expect(eventsOf(session.said).at(-1)).toEqual({
      kind: 'task_end', seq: 9, epoch: 0, t_dev_us, world: 'contextA', reason: 'stopped', trial: 1,
    })
    session.give(running(50, 10))
    expect(eventsOf(session.said).at(-1)?.kind).toBe('zone')
    expect(session.link.state).toBe('running')
    expectValid(session)
  })

  it('by a mistake in the experiment: the runtime hears of it, then the link fails for good', () => {
    const init = corridors({
      s: { entry: [beginTrial], on: { 'enter:reward': go('bad', goTo('contextB')) } },
      bad: { entry: [set({ ms: 0 }), { reward: { durationMs: { var: 'ms' } } }, blank] },
    }, { variables: { ms: { initial: 70 } } })
    const samples = running(60)
    const session = startSession(init).give(samples)
    const { rt, link, host, statuses } = session
    const message = 'A reward cannot have the size 0: it needs a number of milliseconds above 0.'
    // all of the sample that stopped it, and no sample after it
    const expected = alone(init, samples.slice(0, CROSSED + 1))
    expectSame(session.said, expected.said, 'the runtime')
    expect(at(session, CROSSED).slice(-3))
      .toEqual(['51/1 contextB variables', '51/1 contextB task_fault', '51/1 contextB task_end'])
    expect(eventsOf(session.said).slice(-2)).toMatchObject([
      { kind: 'task_fault', message, state: 'bad' }, { kind: 'task_end', reason: 'fault', trial: 1 },
    ])
    const reason = `the task stopped: ${message}`
    expect(link.state).toBe('fault')
    expect(statuses.at(-1)).toEqual({ type: 'status', state: 'fault', reason, code: 1000 })
    expect(rt.closes).toEqual([{ code: 1000, reason: reason.slice(0, 120) }])
    // the picture stands at the last pose there is, which is of the old world
    const { t_dev_us } = samples[CROSSED], frozen = { seq: CROSSED, epoch: 0, t_dev_us, freeze: true }
    expectSame(host.slice(0, -1), expected.host, 'the render host')
    expect(host.at(-1)).toEqual({ type: 'render_state', change: frozen })
    const sent = rt.sent.length
    rt.advance(1000)
    session.give(running(5, 60))
    expect([rt.sent.length, rt.liveTimers, rt.connects]).toEqual([sent, 0, 1])
    expectValid(session)
    // at once, also where the batch ends with that sample: not at the next heartbeat
    const short = startSession(init)
    short.rt.deliver(sampleBatch(samples.slice(0, CROSSED + 1)))
    expect([short.link.state, eventsOf(short.said).at(-1)?.kind]).toEqual(['fault', 'task_end'])
  })
})

describe('an operator between two samples', () => {
  const waiting = { s: { entry: [beginTrial], on: { 'world:switched': stay(reward) } } }
  const OVER_BY_FAULT = 'The task has ended (fault): nothing more can be done in this session.'
  const doneAfter = (seq: number) => ({ type: 'ack', data: { applied_seq: seq } })
  const refused = (message: string | RegExp) =>
    ({ type: 'error', data: { code: 'refused', message: expect.stringMatching(message) } })

  it('changes the picture at once; the runtime hears what came of it, and then that it is done', async () => {
    const session = startSession(corridors(waiting)).give(running(3)), { host, rt } = session
    const before = [host.length, rt.sent.length]
    const answer = session.ask(goTo('contextB'))
    const { t_dev_us } = running(1, 2)[0], stamp = { seq: 2, epoch: 1, t_dev_us }
    expect(host.slice(before[0])).toEqual([
      { type: 'render_state', change: { ...stamp, world: 'contextB', transition: { type: 'cut' } } },
    ])
    expect(await answer).toMatchObject(doneAfter(2))
    // the poses that were still to go come first
    expect(rt.sent.slice(before[1]).map(({ type }) => type))
      .toEqual(['pose.batch', 'event', 'event', 'event', 'event', 'ack'])
    expect(at(session, 2)).toEqual([
      '2/0 contextA pose', '2/0 contextA world_switch to contextB, cut (operator)',
      '2/1 contextB teleport_applied at start (operator)', '2/1 contextB task_event world:switched (operator)',
      '2/1 contextB reward',
    ])
    // the next sample is the first in the new world
    expect(await session.ask(stop)).toMatchObject(doneAfter(2))
    session.give(running(2, 3))
    rt.advance(20)
    expect(lines(session.said).slice(-3))
      .toEqual(['2/1 contextB freeze true (operator)', '3/1 contextB pose', '4/1 contextB pose'])
    expect(posesOf(session.said).slice(-2).map(({ z }) => z)).toEqual([START_Z, START_Z])
    expect(worldsKnown(session, 'contextA'))
      .toEqual(['contextA', 'contextA', 'contextA', 'contextB', 'contextB'])
    expect(host.flatMap((message) => (message.type === 'render_state' ? [message.change.freeze] : [])))
      .toEqual([undefined, true])
    expectValid(session)
  })

  it.each(['latest', 'smooth'] as const)('blanks what is seen now, also right after they moved the agent (%s)', async (mode) => {
    for (const actions of [[blank], [teleport('start'), blank], [goTo('contextB'), blank], [blank, teleport('start')]]) {
      const session = startSession(corridors(waiting)).give(running(3)), { host } = session
      for (const action of actions) expect(await session.ask(action)).toMatchObject(doneAfter(2))
      const picture = createPresentation({ mode, samplePeriodUs: 20_000 })
      picture.startIn('contextA')
      let seen = 0
      const frame = (ms: number) => {
        for (const message of host.slice(seen)) {
          if (message.type === 'pose') picture.push(message.pose, 0)
          if (message.type === 'render_state') picture.change(message.change)
        }
        seen = host.length
        return picture.frame(ms).display
      }
      // the ball is silent: no other sample comes
      expect(frame(5000)).toBe('blank')
      // and the place that the agent has left does not light up again
      await session.ask(show)
      expect(frame(5010)).toBe(actions.length > 1 ? 'blank' : 'on')
      session.give(running(1, 3))
      expect(frame(9000)).toBe('on')
      expectValid(session)
    }
  })

  it('has the zones that they make the agent leave told in the world that these belong to', async () => {
    const session = startSession(corridors({ s: { on: { 'exit:reward': stay(reward) } } }))
    await session.give(running(CROSSED + 1)).ask(teleport('start'))
    await session.give(running(1, CROSSED + 1)).ask(goTo('contextB'))
    expect(at(session, CROSSED).slice(3)).toEqual([
      '51/1 contextA teleport_applied at start (operator)',
      '51/1 contextA zone exit reward, teleport (operator)',
      '51/1 contextA task_event exit:reward, teleport (operator)',
      '51/1 contextA reward', // the task is told: it may have been waiting there
    ])
    expect(at(session, CROSSED + 1)).toEqual([
      '52/1 contextA pose', '52/1 contextA world_switch to contextB, cut (operator)',
      '52/2 contextB teleport_applied at start (operator)',
      '52/2 contextB task_event world:switched (operator)',
    ])
    expectValid(session)
  })

  it('presses a button of the experiment: what it does is told as theirs, and then that it is done', async () => {
    const session = startSession(corridors(waiting, {
      variables: { left: { initial: 0 }, ms: { initial: 70, setting: { label: 'Reward', unit: 'ms', min: 40, max: 300 } } },
      buttons: { probes: { label: 'Five trials without water', do: [set({ left: 5 }), goTo('contextB')] } },
    })).give(running(3)), { rt } = session, before = rt.sent.length
    expect(await session.ask(press('probes'))).toMatchObject(doneAfter(2))
    expect(at(session, 2)).toEqual([
      '2/0 contextA pose', '2/0 contextA variables (operator)', '2/0 contextA world_switch to contextB, cut (operator)',
      '2/1 contextB teleport_applied at start (operator)',
      '2/1 contextB task_event world:switched (operator)', '2/1 contextB reward',
    ])
    // Which button it was stands on what its actions did, and not on what the task does then
    const told = rt.sent.slice(before).filter(({ type }) => type === 'event').map(({ data }) => data as EventData)
    expect(told.map(({ kind, source, button }) => [kind, source, button])).toEqual([
      ['variables', 'operator', 'probes'], ['world_switch', 'operator', 'probes'], ['teleport_applied', 'operator', 'probes'],
      ['task_event', 'operator', undefined], ['reward', undefined, undefined],
    ])
    expect(askedIn(told)).toEqual([{ action: press('probes'), applySeq: 2 }])
    expect(rt.sent.slice(before).at(-1)!.type).toBe('ack')
    expect(await session.ask(press('prob'))).toMatchObject(refused('^The experiment has no button "prob"\\.$'))
    expect(await session.ask(set({ ms: 500 })))
      .toMatchObject(refused('^The setting "Reward" can only be 40 to 300 ms, not 500\\.$'))
    expect(await session.ask(set({ ms: 50 }))).toMatchObject(doneAfter(2))
    expectValid(session)
  })

  it('is refused with a sentence as the link can carry it, and nothing has happened', async () => {
    const session = startSession(corridors(waiting)).give(running(3)), { link, host, rt } = session
    rt.advance(20)
    const before = [host.length, rt.sent.length]
    const wrong: Array<[action: unknown, why: string]> = [
      [teleport('roof'), 'The world "contextA" has no spawn "roof".'], [endTrial('a/b'), 'not {"end":"a b"}'],
      [{ note: { text: 'x' } }, 'There is no action "note", only reward, '],
      [undefined, 'An action is an object with one key, its name, ']]
    for (const [action, why] of wrong) expect(await session.ask(action as Action)).toMatchObject(refused(why))
    expect(await session.ask(stop, -1)).toMatchObject(refused('^The number of a sample is from 0 to '))
    expect([host.length, rt.sent.length]).toEqual([before[0], before[1] + wrong.length + 1])
    // and one that nobody could be told of, or that says nothing, is not done either
    rt.deliver({ type: 'command', t: 1, data: { action: stop } })
    rt.deliver({ type: 'command', t: 1, id: 'x1' })
    await null
    expect(rt.sent.slice(-2).map(({ re, data }) => [re, data.code]))
      .toEqual([[undefined, 'bad_message'], ['x1', 'bad_message']])
    expect(host).toHaveLength(before[0])
    expect(link.state).toBe('running')
    expectValid(session)
  })

  it('comes too early before the first sample, unless it says for which, and too late after the end', async () => {
    const session = startSession(corridors({ s: { on: { 'enter:reward': stay(endSession) } } }))
    expect(await session.ask(stop)).toMatchObject(refused('^The session has not begun: '))
    expect(await session.ask(blank, 0)).toBeUndefined()
    expect(await session.ask(show, 1000)).toBeUndefined()
    session.give(running(CROSSED + 1))
    await null
    const over = 'The task has ended (endSession): nothing more can be done in this session.'
    expect(answers(session).slice(1))
      .toEqual([['c1', { applied_seq: 0 }], ['c2', { code: 'refused', message: over }]])
    expect(at(session, 0)).toContain('0/0 contextA display (operator)')
    expect(await session.ask(stop)).toMatchObject({ type: 'error', data: { code: 'refused', message: over } })
    // task_end stays the last event of the task (V4), and the agent moves on
    session.give(running(2, CROSSED + 1)).link.stop()
    expect(lines(session.said).slice(-3))
      .toEqual(['51/0 contextA task_end', '52/0 contextA pose', '53/0 contextA pose'])
    expectValid(session)
  })

  it('is meant for one trial: once another one has started, nothing is done, now or later', async () => {
    const session = startSession(corridors(waiting)).give(running(3))
    const later = session.ask(endTrial('mine'), 5, 1)
    expect(await session.ask(endTrial('mine'), undefined, 1)).toMatchObject({ type: 'ack', data: { applied_seq: 2 } })
    await session.ask(beginTrial)
    expect(await session.ask(endTrial('mine'), undefined, 1)).toMatchObject(refused('^Trial 2 has started since\\.$'))
    session.give(running(3, 3))
    await later
    expect(answers(session).at(-1)).toEqual(['c0', { code: 'refused', message: 'Trial 2 has started since.' }])
    expectValid(session)
  })

  it('is several: each has its own answer, in the order in which they are done', async () => {
    const session = startSession(corridors(waiting)).give(running(3))
    // two at once that both want to end the one trial, between two for samples to come, the later one first
    await Promise.all([session.ask(goTo('contextB'), 5), session.ask(endTrial('mine')),
      session.ask(endTrial('theirs')), session.ask(beginTrial, 4)])
    session.give(running(3, 3))
    await null
    expect(answers(session)).toEqual([
      ['c1', { applied_seq: 2 }], ['c2', { code: 'refused', message: 'No trial is open.' }],
      ['c3', { applied_seq: 4 }], ['c0', { applied_seq: 5 }],
    ])
    expectValid(session)
  })

  it('leads the task to a mistake of the experiment: the runtime hears of it, the link fails', async () => {
    const init = corridors({
      s: { always: [when({ var: 'ms', lt: 1 }, go('bad'))] },
      bad: { entry: [{ reward: { durationMs: { var: 'ms' } } }] },
    }, { variables: { ms: { initial: 70 } } })
    const session = startSession(init).give(running(3)), { link, rt } = session
    expect(await session.ask(set({ ms: 0 }))).toMatchObject(doneAfter(2))
    expect(link.state).toBe('fault')
    expect(session.statuses.at(-1)?.reason)
      .toBe('the task stopped: A reward cannot have the size 0: it needs a number of milliseconds above 0.')
    expect(lines(session.said).slice(-5)).toEqual([
      '2/0 contextA variables (operator)', '2/0 contextA task_event always', '2/0 contextA task_state bad',
      '2/0 contextA task_fault', '2/0 contextA task_end',
    ])
    expect([rt.sent.at(-1)?.type, rt.closes.length]).toEqual(['ack', 1])
    expectValid(session)
    // nor does a sample get in between, where the runtime sent it right behind the command. Whoever waits
    // for a later one hears that nothing comes of it
    const quick = startSession(init).give(running(3)), { length } = quick.host
    const waits = quick.ask(stop, 9), answer = quick.ask(set({ ms: 0 }))
    quick.give(running(3, 3))
    expect(await answer).toMatchObject(doneAfter(2))
    await waits
    expect(answers(quick)).toEqual([['c0', { code: 'refused', message: OVER_BY_FAULT }], ['c1', { applied_seq: 2 }]])
    expect([quick.link.state, lines(quick.said).at(-1)]).toEqual(['fault', '2/0 contextA task_end'])
    expect(quick.host.slice(length)).toMatchObject([{ change: { seq: 2, freeze: true } }])
    expectValid(quick)
    // and so it is when the task comes to the mistake by itself
    const later = startSession(corridors({
      s: { on: { 'enter:reward': go('bad', set({ ms: 0 })) } },
      bad: { entry: [{ reward: { durationMs: { var: 'ms' } } }] },
    }, { variables: { ms: { initial: 70 } } })).give(running(3))
    expect(await later.ask(stop, 1000)).toBeUndefined()
    later.give(running(CROSSED + 5, 3))
    expect(later.link.state).toBe('running') // until the answer is out
    await null
    expect(answers(later)).toEqual([['c0', { code: 'refused', message: OVER_BY_FAULT }]])
    expect([later.link.state, posesOf(later.said).at(-1)?.seq]).toEqual(['fault', CROSSED])
    expectValid(later)
  })

  it('has no answer from a link that has ended before it was done, nor from a core that failed', async () => {
    const ends: Array<(session: Session) => void> = [
      ({ rt }) => rt.close(1006), ({ link }) => link.stop(), ({ rt }) => rt.advance(2100),
      ({ rt }) => { rt.deliver(sessionState('complete')); rt.close(4004) },
    ]
    for (const end of ends) {
      const session = startSession(corridors(waiting)).give(running(3)), { rt } = session
      expect(await session.ask(stop, 9)).toBeUndefined()
      const last = session.ask(blank) // done, but the link ends before it could say so
      end(session)
      const { length } = rt.sent
      expect(await last).toBeUndefined()
      session.give(running(9, 3))
      await null
      expect([rt.sent.length, answers(session)]).toEqual([length, []])
      expect(session.link.stats.events).toBe(eventsOf(session.said).length)
      expectValid(session)
    }
    const session = startSession(corridors(waiting)).give(running(3))
    session.link.core!.perform = () => { throw new Error('the query world failed') }
    expect(await session.ask(stop)).toBeUndefined()
    expect(session.statuses.at(-1)).toMatchObject({ state: 'fault',
      reason: 'the motion worker failed on a command message: the query world failed' })
  })
})

describe('besides the task', () => {
  it('somebody else can move the agent between two samples: without a spawn, and the task is told', () => {
    const init = corridors({ s: { entry: [goTo('contextB')], on: { 'enter:reward': stay(reward) } } })
    const session = startSession(init).give(running(5))
    session.link.core!.teleport({ x: 0, z: -80 })
    session.rt.advance(20)
    session.link.core!.teleport({ x: 0, z: 0 })
    session.give(running(1, 5)).link.stop()
    expect(lines(session.said).slice(-7)).toEqual([
      '4/2 contextB teleport_applied at no spawn', '4/2 contextB zone enter reward, teleport',
      '4/2 contextB task_event enter:reward, teleport', '4/3 contextB teleport_applied at no spawn',
      '4/3 contextB zone exit reward, teleport', '4/3 contextB task_event exit:reward, teleport',
      '5/3 contextB pose',
    ])
    expectValid(session)
  })

  it('an experiment without a task moves the agent in its first world, as one world\'s manifest does', () => {
    const { experiment, ...rest } = initOf(shipped('context-a-b-a'))
    const { manifest, spawns: { start: { position: [x, feetY, z], yaw } } } = experiment.worlds.contextA
    const inits = [{ ...rest, experiment: { ...experiment, task: null } },
      { ...rest, manifest, start: { x, feetY, z, yaw } }]
    const [session, plain] = inits.map((init) =>
      startSession(init as ExperimentInit, { world: 'contextA' }).give(...batches(running(60), 9)))
    for (const { link } of [session, plain]) link.stop()
    expectSame(session.said, plain.said, 'the runtime')
    expect(lines(session.said).filter((line) => !line.endsWith('pose')))
      .toEqual([`${CROSSED}/0 contextA zone enter reward, move`])
    expect(session.host.every(({ type }) => type === 'pose')).toBe(true)
    expectValid(session)
  })

  it('the session begins at the spawn `start`, with its heading, and in the epoch of the welcome', () => {
    const file = shipped('context-a-b-a', machine({ s: { on: { 'enter:reward': stay(goTo('contextB')) } } }))
    file.worlds.contextA.spawns.start = { position: [1, 0, 60], heading: 2 }
    const init = initOf(file), yaw = (2 * Math.PI) / 180
    const session = startSession(init, { epoch: 7 }).give(running(50))
    session.link.stop()
    const expected = alone(init, running(50), 7)
    expectSame(session.said, expected.said, 'the runtime')
    expectSame(session.host, expected.host, 'the render host')
    const poses = posesOf(session.said)
    expect(poses[0]).toMatchObject({ seq: 0, epoch: 7, yaw })
    expect(poses[0].z).toBeCloseTo(60 - 3.1 * Math.cos(yaw), 5)
    expect(poses.at(-1)).toMatchObject({ epoch: 8, yaw: 0 })
    expectValid(session)
  })

  it('a link that is lost at the sample of a switch stops the picture in the old world, where it is', () => {
    const init = corridors({ s: { on: { 'enter:reward': stay(goTo('contextB')) } } })
    const session = startSession(init).give(running(CROSSED + 1)), { rt, link, host } = session
    rt.close(1006)
    expectValid(session)
    const { t_dev_us } = running(1, CROSSED)[0], frozen = { seq: CROSSED, epoch: 0, t_dev_us, freeze: true }
    expect([link.state, link.core?.epoch]).toEqual(['fault', 1])
    expect(host.at(-1)).toEqual({ type: 'render_state', change: frozen })
  })
})
