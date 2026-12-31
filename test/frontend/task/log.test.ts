// The task's log on whole sessions of random samples: it says enough to follow the session without the
// engine, it is the same for the same samples, and nothing in the task code could make it differ.
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Scalar, Task } from '../../../src/experiment/types.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'
import { session, set, stay } from './harness.ts'
import { alternation, randomStream } from './streams.ts'

const spawns = { start: ['exit:left', 'enter:box'] }

/** With a variable that counts the good ones of the last five choices, and begins anew now and then. */
const counting: Task = structuredClone(alternation)
counting.variables!.lately = { countOf: 'correct', inLast: 5, among: ['correct', 'error'] }
counting.stateMachine.states.run!.on!['timer:extra'] = stay(set({ lately: 0 }))

/** The session as the records alone give it. */
class Reader {
  state: string | null = null
  variables: Record<string, Scalar> = { choice: 'none', last: 'none', left: false, lately: 0 }
  /** No record says what a count has become: the outcomes of the trials do. */
  choices: boolean[] = []
  timers = new Map<string, number>()
  display = 'on'
  frozen = false
  open: number | null = null
  trials: Array<[number, string | null, unknown]> = []
  ended: string | null = null

  read(r: TaskRecord): void {
    if (r.type === 'state') this.state = r.state
    if (r.type === 'timer') {
      if (r.edge === 'start') this.timers.set(r.timer, r.due_us)
      else this.timers.delete(r.timer)
    }
    if (r.type === 'event' && r.event.startsWith('timer:')) this.timers.delete(r.event.slice('timer:'.length))
    if (r.type === 'action') {
      if ('set' in r.action) {
        Object.assign(this.variables, r.action.set)
        if ('lately' in r.action.set) this.choices = []
      }
      if ('display' in r.action) this.display = r.action.display
      if ('freeze' in r.action) this.frozen = r.action.freeze
    }
    if (r.type === 'trial' && r.edge === 'start') {
      this.open = r.trial
      this.variables = { ...r.variables }
    }
    if (r.type === 'trial' && r.edge === 'end') {
      if (r.outcome === 'correct' || r.outcome === 'error') this.choices.push(r.outcome === 'correct')
      this.variables.lately = this.choices.slice(-5).filter(Boolean).length
      this.open = null
      this.trials.push([r.trial, r.outcome, r.values])
    }
    if (r.type === 'end') {
      this.ended = r.reason
      this.timers.clear()
    }
  }
}

describe('the log', () => {
  it('is enough to follow the session: state, variables, timers and trials after every sample', () => {
    const outcomes = new Set<string | null>()
    let stale = 0, byTeleport = 0, begunAnew = 0, most = 0
    for (let seed = 1; seed <= 20; seed++) {
      const s = session(counting, { spawns })
      const reader = new Reader()
      let read = 0
      for (const { ms, events } of randomStream(seed, 700)) {
        s.at(ms, ...events)
        while (read < s.log.length) reader.read(s.log[read++])
        const { engine } = s
        expect([reader.state, reader.variables, reader.open, reader.ended])
          .toEqual([engine.state, engine.variables, engine.trial?.trial ?? null, engine.ended])
        expect([reader.display, reader.frozen]).toEqual([engine.display, engine.frozen])
        expect(reader.timers).toEqual(new Map(engine.timers.map(({ timer, due_us }) => [timer, due_us])))
        expect(reader.trials).toEqual(engine.trials.map((t) => [t.trial, t.outcome, t.values]))
        most = Math.max(most, engine.variables.lately as number)
        if (engine.ended) break
      }
      expect([s.engine.ended, s.engine.trials.length]).toEqual(['whenBlocksDone', 24])
      for (const { outcome } of s.engine.trials) outcomes.add(outcome)
      stale += s.log.filter((r) => r.type === 'event' && r.stale).length
      byTeleport += s.log.filter((r) => r.type === 'event' && r.cause === 'teleport').length
      begunAnew += s.log.filter((r) => r.type === 'action' && 'set' in r.action && 'lately' in r.action.set).length
      // plain JSON: it can be posted, written and read back
      expect(JSON.parse(JSON.stringify(s.log))).toEqual(s.log)
    }
    // the streams reach what they are for
    expect(outcomes).toEqual(new Set(['correct', 'error', 'timeout']))
    expect(stale).toBeGreaterThan(0)
    expect(byTeleport).toBeGreaterThan(900)
    expect(begunAnew).toBeGreaterThan(10)
    expect(most).toBe(5)
  })

  it('is the same for the same samples', () => {
    const run = () => {
      const s = session(alternation, { spawns })
      for (const { ms, events } of randomStream(3, 700)) s.at(ms, ...events)
      return JSON.stringify(s.log)
    }
    expect(run()).toBe(run())
  })
})

describe('the task code', () => {
  // As src/motion (test/frontend/motion/core.test.ts), so that a session can be computed again from
  // its samples, and so that the code runs in the page, in a worker and in Node alike
  const FORBIDDEN = new RegExp(['Date', 'performance', 'Math\\s*\\.\\s*random', 'hrtime', 'getRandomValues',
    'setTimeout', 'setInterval', 'window', 'document', 'postMessage', 'rapier3d', 'from .three'].join('|'))
  const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

  it('uses no clock, no randomness of its own, no page and no physics', () => {
    const at = (path: string) => new URL(`../../../src/${path}`, import.meta.url)
    const files = [
      ...readdirSync(at('task/')).map((name) => `task/${name}`), 'compiler/task.ts', 'compiler/trials.ts',
    ]
    expect(files).toContain('task/engine.ts')
    expect(files.flatMap((file) => FORBIDDEN.exec(code(readFileSync(at(file), 'utf8'))) ?? [])).toEqual([])
    expect(FORBIDDEN.test(code('const now = performance.now()'))).toBe(true)
    expect(FORBIDDEN.test(code('// not Math.random()\nconst a = 1'))).toBe(false)
  })
})
