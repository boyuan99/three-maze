// The task engine (src/task/engine.ts) against a second interpreter that was written from the documents
// (./reference.ts): the same random tasks with several worlds, the same samples, and record for record
// the same log. Also of sessions that go on from a snapshot, taken anywhere, of a host who puts the animal
// elsewhere, and of an operator who steps in with random actions; and such a session run again from its
// samples and its log. A difference would be a mistake in one of the two, or a sentence of the documents
// that can be read in two ways.
import { describe, expect, it, vi } from 'vitest'
import { compileTask } from '../../../src/compiler/task.ts'
import type { TaskSnapshot } from '../../../src/task/engine.ts'
import { askedIn } from './harness.ts'
import {
  createPair, createRandom, kindOf, randomCase, randomSamples, refusalOf, spoilt,
} from './randomTasks.ts'
import type { Case, Pair, Random, Sample } from './randomTasks.ts'

// Hundreds of whole sessions are seconds of work, and more on a machine that is busy with something else
vi.setConfig({ testTimeout: 60_000 })

describe('the engine and the reference', () => {
  /** What a number of random sessions have come to, so that none of it is missing without a word. */
  function sessions(seed: number, count: number, samples: number, resuming: boolean) {
    const met = new Map<string, number>()
    const meet = (what: string) => met.set(what, (met.get(what) ?? 0) + 1)
    for (let n = 0; n < count; n++) {
      const random = createRandom(seed + n)
      const one = randomCase(random, n % 4 === 0)
      const { task, diagnostics } = compileTask(one.task, { worlds: one.worlds, initialWorld: one.initialWorld })
      expect(diagnostics.filter(({ code }) => code !== 'TM306' && code !== 'TM304')).toEqual([])
      const stream = randomSamples(random, samples)
      const pair = createPair(one, task)
      const about = () => `session ${seed + n}: ${JSON.stringify(one)}`
      const starts = new Set(Array.from({ length: resuming ? 4 : 0 }, () => Math.floor(random.next() * samples)))
      for (const [i, sample] of stream.entries()) {
        const difference = pair.run(sample)
        if (difference !== null) throw new Error(`sample ${i}, ${difference}\n${about()}`)
        if (pair.engine.ended) break
        if (!starts.has(i)) continue
        const snapshot = JSON.parse(JSON.stringify(pair.engine.snapshot())) as TaskSnapshot
        const place = pair.reference.place
        meet(snapshot.enter ? 'a lost trial' : 'between two trials')
        const again = createPair(one, task, { snapshot, place, inside: [] })
        for (const [k, later] of stream.slice(i + 1).entries()) {
          const other = again.run(later)
          if (other !== null) throw new Error(`resumed after sample ${i}, sample ${k}, ${other}\n${about()}`)
        }
      }
      if (pair.reference.mistake === 'no trial any more') meet('no trial any more')
      let steps = 0
      for (const record of pair.log) {
        if (record.type === 'event') steps = record.event === 'always' ? steps + 1 : 0
        if (steps > 100) meet('passed over')
        if (record.type === 'fault') meet(kindOf(record.message))
        if (record.type === 'end') meet(`end: ${record.reason}`)
        if (record.type === 'world') meet(record.edge === 'switch' ? record.transition.type : 'put')
        if (record.type === 'world' && record.edge === 'switch' && !record.spawn) meet('in place')
        if (record.type === 'event' && record.event === 'world:switched') meet('world:switched')
        if (record.type === 'event' && record.stale) meet('stale')
        if (record.type === 'trial') meet(`trial ${record.edge}`)
      }
    }
    return met
  }

  it('have the same log on random tasks with several worlds, record for record', () => {
    const met = sessions(1, 1000, 200, false)
    for (const what of [
      'cut', 'blank', 'fade', 'in place', 'put', 'world:switched', 'stale', 'trial start', 'trial end', 'trial ignored',
    ]) expect([what, (met.get(what) ?? 0) > 200]).toEqual([what, true])
    for (const what of [
      'no value', 'reward', 'timer', 'sum', 'value', 'world', 'circle', 'too long', 'no trial any more',
      'passed over', 'end: whenBlocksDone', 'end: maxTrials', 'end: maxDuration', 'end: endSession',
    ]) expect([what, met.get(what) ?? 0]).not.toEqual([what, 0])
  })

  it('go on alike from a snapshot, wherever it was taken', () => {
    const met = sessions(50_000, 250, 120, true)
    expect(met.get('a lost trial')).toBeGreaterThan(100)
    expect(met.get('between two trials')).toBeGreaterThan(30)
  })

  it('go on alike however often that happens in one session', () => {
    let resumed = 0
    for (let n = 0; n < 150; n++) {
      const random = createRandom(70_000 + n), one = randomCase(random, false)
      const { task } = compileTask(one.task, { worlds: one.worlds, initialWorld: one.initialWorld })
      let pair = createPair(one, task)
      for (const [i, sample] of randomSamples(random, 120).entries()) {
        const difference = pair.run(sample)
        if (difference !== null) throw new Error(`session ${70_000 + n}, sample ${i}, ${difference}`)
        if (pair.engine.ended) break
        if (!random.maybe(0.1)) continue
        const snapshot = JSON.parse(JSON.stringify(pair.engine.snapshot())) as TaskSnapshot
        pair = createPair(one, task, { snapshot, place: pair.reference.place, inside: [] })
        resumed++
      }
    }
    expect(resumed).toBeGreaterThan(600)
  })
})

describe('the engine and the reference with an operator', () => {
  interface Session { one: Case, pair: Pair, stream: Sample[], random: Random, about: string }

  /** Random tasks, each with a pair that has not begun; what differs between the two is an error. */
  function* sessions(seed: number, count: number, samples: number): Generator<Session> {
    for (let n = 0; n < count; n++) {
      const random = createRandom(seed + n), one = randomCase(random, n % 4 === 0)
      const { task } = compileTask(one.task, { worlds: one.worlds, initialWorld: one.initialWorld })
      const about = `session ${seed + n}: ${JSON.stringify(one)}`
      yield { one, pair: createPair(one, task), stream: randomSamples(random, samples), random, about }
    }
  }
  const same = (difference: string | null, about: string) => {
    if (difference !== null) throw new Error(`${difference}\n${about}`)
  }
  /** The operator asks for something now and then: for now, or by the number of a sample around `seq`. */
  function step({ one, pair, random, about }: Session, seq: number): void {
    while (random.maybe(0.1)) {
      const action = random.maybe(0.2) ? spoilt(random) : one.another()
      const applySeq = random.maybe(0.6) ? undefined : Math.max(0, seq - 2 + Math.floor(random.next() * 12))
      const what = `${JSON.stringify(action)} at ${applySeq} after sample ${seq}`
      same(pair.perform(action, applySeq), `${what}, ${about}`)
    }
  }
  const answersOf = async ({ pair, about }: Session) => {
    const answers = await pair.answered()
    if (typeof answers === 'string') throw new Error(`${answers}\n${about}`)
    return answers
  }

  it('do the same for every action, and refuse the same, wherever it comes', async () => {
    const met = new Map<string, number>()
    const meet = (what: string) => met.set(what, (met.get(what) ?? 0) + 1)
    for (const session of sessions(90_000, 700, 150)) {
      const { pair, stream, about } = session
      step(session, 0) // before the first sample
      for (const [i, sample] of stream.entries()) {
        same(pair.run(sample), `sample ${i}, ${about}`)
        step(session, i)
        if (pair.engine.ended && i > 20) break
      }
      for (const answer of await answersOf(session)) {
        meet(!answer ? 'never' : 'seq' in answer ? 'done' : refusalOf(answer.refused))
      }
      for (const record of pair.log) {
        if (record.source !== 'operator') continue
        const { type } = record
        if (type === 'world' && record.edge === 'switch' && !record.spawn) meet('in place')
        if (type === 'action') meet(record.waits ? 'waits' : Object.keys(record.action)[0]!)
        else if (type === 'event') meet(record.cause ?? record.event.replace(/:.*/, ''))
        else meet('edge' in record ? `${type} ${record.edge}` : type)
      }
      if (pair.engine.trials.length) meet('trials')
    }
    // each thing that can come of an action has, more than once
    for (const what of [
      'done', 'never', 'reward', 'teleport', 'freeze', 'display', 'set', 'endSession', 'timer start',
      'timer cancel', 'trial start', 'trial end', 'world switch', 'in place', 'world_switch', 'timer', 'world', 'end',
      'ended', 'not begun', 'no variable', 'no world', 'no spawn', 'no timer', 'no trial', 'last trial', 'idle timer',
      'no value', 'value', 'sum', 'trials', 'press', 'no button', 'limits', 'waits',
    ]) expect([what, (met.get(what) ?? 0) > 5]).toEqual([what, true])
  })

  it('go on alike from a snapshot, with what the operator holds and has set the settings to', async () => {
    let held = 0, kept = 0, waiting = 0
    for (const session of sessions(120_000, 450, 120)) {
      const { one, stream, about, random } = session
      const { task } = compileTask(one.task, { worlds: one.worlds, initialWorld: one.initialWorld })
      for (const [i, sample] of stream.entries()) {
        const { pair } = session
        same(pair.run(sample), `sample ${i}, ${about}`)
        step(session, i)
        if (pair.engine.ended) break
        if (!random.maybe(0.1)) continue
        await answersOf(session)
        const snapshot = JSON.parse(JSON.stringify(pair.engine.snapshot())) as TaskSnapshot
        if (snapshot.operator) held++
        if (snapshot.waits) waiting++
        // What they set in the trial that is open; at its start the variable was another number
        const [start] = pair.log.filter(({ type }) => type === 'trial').slice(-1)
        if (snapshot.enter && start && 'variables' in start && start.variables.n !== snapshot.variables.n) kept++
        session.pair = createPair(one, task, { snapshot, place: pair.reference.place, inside: [] })
      }
    }
    expect(held).toBeGreaterThan(200)
    expect(kept).toBeGreaterThan(8)
    expect(waiting).toBeGreaterThan(20)
  })

  it('give the same log when a session is run again from its samples and its log', async () => {
    let asked = 0
    for (const session of sessions(150_000, 400, 150)) {
      const { one, pair, stream, about } = session
      for (const [i, sample] of stream.entries()) {
        same(pair.run(sample), `sample ${i}, ${about}`)
        step(session, i)
      }
      const { task } = compileTask(one.task, { worlds: one.worlds, initialWorld: one.initialWorld })
      const again = { ...session, pair: createPair(one, task) }
      const actions = askedIn(pair.log, task)
      for (const { action, applySeq } of actions) again.pair.perform(action, applySeq)
      for (const [i, sample] of stream.entries()) same(again.pair.run(sample), `sample ${i} again, ${about}`)
      const [first, second] = [pair, again.pair].map(({ log }) => log.map(record => JSON.stringify(record)))
      if (String(first) !== String(second)) {
        const at = first!.findIndex((record, i) => record !== second![i])
        expect(second![at], about).toBe(first![at])
      }
      expect(await answersOf(again), about).toEqual(actions.map(({ applySeq }) => ({ seq: applySeq })))
      asked += actions.length
    }
    expect(asked).toBeGreaterThan(2000)
  })
})
