import { describe, expect, it } from 'vitest'
import {
  durationText, endsByItself, endWords, roughly, stripLabels, stripOf, trialAt, trialX, worldBars,
} from '../../../../src/designer/task/session.ts'
import type { Rehearsal } from '../../../../src/designer/task/rehearse.ts'
import type { Block, Task } from '../../../../src/experiment/types.ts'
import { alternation, timed } from './tasks.ts'

const planned = (...blocks: Block[]): Task => ({ ...alternation().task!, trials: { blocks } })
const measure = (text: string) => text.length * 6.4

describe('the strip of trials', () => {
  it('has a tick for every trial, in the look of its block', () => {
    const strip = stripOf(timed().task!, 800)
    expect(strip.blocks.map(({ id, first, last, look }) => [id, first, last, look]))
      .toEqual([['shaping', 1, 10, 'strong'], ['alternation', 11, 120, 'quiet']])
    expect(strip.ticks).toBe(true)
    expect(Object.fromEntries(Object.entries(strip.paths).map(([look, path]) => [look, path.split('M').length - 1])))
      .toEqual({ strong: 10, quiet: 110 })
  })
  it('draws bars where the ticks would run together', () => {
    const strip = stripOf(planned({ id: 'one', trials: 400 }, { id: 'two', trials: 600 }), 800)
    expect([strip.ticks, strip.paths]).toEqual([false, {}])
    expect(strip.blocks[0]).toMatchObject({ from: 0.5, first: 1, last: 400 })
    expect(strip.blocks[1]!.to).toBeCloseTo(799.5)
  })
  it('knows the trial at a place, for any number of trials', () => {
    for (const total of [1, 2, 7, 120, 5000]) {
      for (const trial of new Set([1, Math.ceil(total / 2), total])) {
        expect(trialAt(trialX(trial, total, 640), total, 640)).toBe(trial)
      }
      expect([trialAt(-50, total, 640), trialAt(9999, total, 640)]).toEqual([1, total])
    }
  })
  it('writes numbers and names that do not run into each other', () => {
    const task = planned(...Array.from({ length: 14 }, (_, i): Block => ({ id: `block${i}`, trials: i % 3 === 0 ? 2 : 25 })))
    const strip = stripOf(task, 500)
    const labels = stripLabels(strip, 500, measure)
    const spans = labels.map(({ x, text, end }) => end ? [x - measure(text), x] : [x, x + measure(text)])
    spans.forEach(([from], i) => { if (i) expect(from).toBeGreaterThan(spans[i - 1]![1]!) })
    expect(labels.at(-1)).toEqual({ x: 500, text: String(strip.total), end: true })
    // A single block has its name, a single trial no end
    expect(stripLabels(stripOf(planned({ id: 'main', trials: 1 }), 500), 500, measure)).toHaveLength(1)
  })
})

describe('when a session ends', () => {
  const ending = (end: Task['end'], blocks = true) =>
    endWords({ ...blocks ? timed().task! : { ...timed().task!, trials: undefined }, end })
  it('says every way in which it does', () => {
    expect(ending(undefined)).toBe('ends after the last block')
    expect(ending({ maxDuration: 3600 })).toBe('ends after the last block, or after 60 min')
    expect(ending({ whenBlocksDone: false, maxTrials: 80 })).toBe('ends after 80 trials')
    expect(ending(undefined, false)).toBe('goes on until somebody ends it')
    const byTask = timed().task!
    byTask.stateMachine.states.consume!.entry!.push({ endSession: {} })
    expect(endWords(byTask)).toBe('ends after the last block, or when the task ends it')
    // A state that is called so ends nothing
    const named = timed().task!
    named.stateMachine.states.run!.on!['timer:timeout'] = [{ goto: 'endSession' }]
    named.stateMachine.states.endSession = {}
    expect(endWords(named)).toBe('ends after the last block')
  })
  it('knows a session that nobody but a person ends', () => {
    const task = timed().task!
    expect(endsByItself(task)).toBe(true)
    expect(endsByItself({ ...task, end: { whenBlocksDone: false } })).toBe(false)
    expect(endsByItself({ ...task, end: { whenBlocksDone: false, maxDuration: 60 } })).toBe(true)
    expect(endsByItself({ ...task, trials: undefined })).toBe(false)
  })
  it('writes a time to the second as it is meant, and one that is only expected roughly', () => {
    expect([0.05, 4.26, 45, 90, 100, 150, 2700, 5940, 6000, 7200, 7261].map(durationText)).toEqual([
      '0.05 s', '4.26 s', '45 s', '90 s', '1 min 40 s', '2 min 30 s', '45 min', '99 min', '1 h 40 min', '2 h', '2 h 1 min 1 s',
    ])
    expect([4.26, 44.7, 89, 90, 750, 5940, 7261].map(roughly))
      .toEqual(['4.3 s', '45 s', '89 s', '2 min', '13 min', '99 min', '2 h 1 min'])
  })
})

describe('the worlds of a rehearsed session', () => {
  /** Trials of 8 s with 2 s between them, and when the world changes. */
  const session = (trials: string[], worlds: Array<[string, number]>) => ({
    trials: trials.map((world, i) => ({ trial: i + 1, world, from: 10 * i, to: 10 * i + 8, block: null, outcome: null })),
    worlds: worlds.map(([world, from]) => ({ world, from, trial: 1, black: false })), seconds: 10 * trials.length,
  }) as Partial<Rehearsal> as Rehearsal
  const bars = (rehearsal: Rehearsal, total: number, width: number) =>
    worldBars(rehearsal, total, width).map(({ world, from, to }) => [world, Math.round(from), Math.round(to)])

  it('are bars over whole trials where the world changes between two of them', () => {
    // Trial 1 stands at the left end of the strip and trial 5 at the right one, 100 px apart
    expect(bars(session(['A', 'A', 'B', 'B', 'A'], [['A', 0], ['B', 18], ['A', 39.5]]), 5, 401)).toEqual([['A', 0, 151], ['B', 151, 351], ['A', 351, 401]])
    expect(bars(session(['A', 'A'], [['A', 0]]), 5, 401)).toEqual([['A', 0, 151]])
  })
  it('share a trial in which the world changes, by the time in each', () => {
    // A door that opens after 2 s of every trial, and is shut again between two
    const door: Array<[string, number]> = [0, 10, 20].flatMap((at): Array<[string, number]> => [['shut', at], ['open', at + 2]])
    expect(bars(session(['shut', 'shut', 'shut'], door.map(([world, at]) => [world, world === 'shut' && at ? at - 1 : at])), 3, 201)).toEqual([
      ['shut', 0, 13], ['open', 13, 51], ['shut', 51, 76], ['open', 76, 151], ['shut', 151, 163], ['open', 163, 201],
    ])
  })
  it('stand on the scale of the time without trials', () => {
    expect(bars({ ...session([], [['A', 0], ['B', 30]]), seconds: 40 }, 0, 200)).toEqual([['A', 0, 150], ['B', 150, 200]])
  })
})
