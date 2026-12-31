// With what the trials of a session of v1 have ended (src/console/outcomes.ts): the count of them, trial by trial, against one that is made of
// the whole list; the order and the shapes of the outcomes; and what is told of a share.
import { describe, expect, it } from 'vitest'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import { isTelling, kindsOf, percent, shareWords, shortTally, tableOf, tallied, voidIn, waysOf } from '../../../src/console/outcomes.ts'
import type { Tally } from '../../../src/console/outcomes.ts'

interface Trial { endedAt: number | null, rewarded: boolean, block: string | null, world: string | null, outcome: string | null }
const trial = (outcome: string | null, rewarded = outcome === 'correct', block: string | null = 'a', world: string | null = 'left'): Trial => ({ endedAt: 1, rewarded, block, world, outcome })
const tallyOf = (...trials: Trial[]) => trials.reduce<Tally[]>((tally, one) => tallied(tally, one, 1), [])
const FILE = { outcomes: ['error', 'correct', 'noChoice'] }

describe('the count', () => {
  it('has each trial once, also one whose water comes after its end', () => {
    const random = createSplitMix64(7), pick = <T>(all: readonly T[]) => all[random.below(all.length)]!
    const trials = new Map<number, Trial>()
    let tally: Tally[] = []
    for (let n = 1; n <= 1500; n++) {
      const its = trial(pick(['correct', 'error', 'noChoice', null]), false, pick(['a', 'b', null]), pick(['left', 'right']))
      trials.set(n, its)
      tally = tallied(tally, its, 1)
      if (pick([true, false])) {
        const now = { ...its, rewarded: true }
        tally = tallied(tallied(tally, its, -1), now, 1)
        trials.set(n, now)
      }
    }
    const all = [...trials.values()]
    expect(tally.reduce((sum, one) => sum + one.trials, 0)).toBe(1500)
    for (const { block, world, outcome, trials: count, rewarded } of tally) {
      const those = all.filter(one => one.block === block && one.world === world && one.outcome === outcome)
      expect([count, rewarded]).toEqual([those.length, those.filter(one => one.rewarded).length])
    }
  })

  it('has none that still runs, and those that do not count by themselves', () => {
    expect(tallied([], { ...trial('correct'), endedAt: null }, 1)).toEqual([])
    const its = trial('correct'), without = { ...its, void: 'the stimulus stood still' }, tally = tallied(tallied(tallyOf(its, its), its, -1), without, 1)
    expect(tally).toEqual([{ block: 'a', world: 'left', outcome: 'correct', trials: 1, rewarded: 1, void: 1 }])
    expect([voidIn(tally), voidIn(tallied(tally, without, -1))]).toEqual([1, 0])
    // An outcome that only such a one had is told no more than one that nobody had, and there is nothing to compare
    const alone = tallied(tallyOf(its), { ...without, outcome: 'error', block: 'b' }, 1), kinds = kindsOf(alone)
    expect([kinds.map(({ label }) => label), waysOf(alone), tableOf(alone, kinds, 'block').rows.map(({ name }) => name), tableOf(alone, kinds, 'block').all]).toEqual([['correct'], [], ['a'], { name: '', trials: 1, rewarded: 1, void: 1, counts: [1] }])
  })

  it('is short enough to be kept, first without the worlds and then without the blocks, and every trial is in it', () => {
    const of = (blocks: number, worlds: number) => tallyOf(...Array.from({ length: blocks * worlds * 2 }, (_, i) => trial(i % 2 ? 'correct' : 'error', i % 2 === 1, `b${Math.floor(i / 2) % blocks}`, `w${Math.floor(i / 2 / blocks)}`)))
    const said = (tally: Tally[]) => [tally.length, new Set(tally.map(({ block }) => block)).size, new Set(tally.map(({ world }) => world)).size, tally.reduce((sum, { trials }) => sum + trials, 0), tally.reduce((sum, { rewarded }) => sum + rewarded, 0)]
    expect(said(shortTally(of(5, 4)))).toEqual([40, 5, 4, 40, 20])
    expect(said(shortTally(of(12, 20)))).toEqual([24, 12, 1, 480, 240])
    expect(said(shortTally(of(30, 3)))).toEqual([2, 1, 1, 180, 90])
    // A trial that was taken out again has left an empty row
    expect(shortTally([{ block: 'a', world: 'left', outcome: null, trials: 0, rewarded: 0 }])).toEqual([])
    // Also those that do not count
    const many = [...of(12, 20), { block: 'b1', world: 'x', outcome: null, trials: 0, rewarded: 0, void: 2 }, { block: 'b1', world: 'y', outcome: null, trials: 0, rewarded: 0, void: 1 }]
    expect(shortTally(many).filter(one => one.void)).toEqual([{ block: 'b1', world: null, outcome: null, trials: 0, rewarded: 0, void: 3 }])
  })
})

describe('the outcomes', () => {
  it('are told with those that bring water first, then as the file has them, then the others', () => {
    const kinds = kindsOf(tallyOf(trial('error'), trial('correct'), trial(null), trial('by_hand')), FILE)
    expect(kinds.map(({ label, shape, isRewarded }) => `${label} ${shape} ${isRewarded}`)).toEqual(['correct circle true', 'error square false', 'noChoice triangle false', 'by hand diamond false', 'no outcome turned false'])
    expect(kindsOf([], FILE).map(({ outcome }) => outcome)).toEqual(FILE.outcomes)
  })

  it('keep their shape, however many trials come', () => {
    const shapes = (tally: Tally[]) => Object.fromEntries(kindsOf(tally, FILE).map(({ label, shape }) => [label, shape]))
    let tally = tallyOf(trial('error'), trial('correct'))
    const first = shapes(tally)
    for (let i = 0; i < 50; i++) tally = tallied(tally, trial(i % 7 ? 'error' : 'correct'), 1)
    expect(shapes(tally)).toEqual(first)
  })

  it('share the last shape if there are more than anybody could tell apart', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    expect(kindsOf([], { outcomes: names }).slice(-3).map(({ shape }) => shape)).toEqual(['dash', 'dash', 'dash'])
  })

  it('say something only if there is more than one', () => {
    expect([isTelling(kindsOf([], { outcomes: ['rewarded'] })), isTelling(kindsOf(tallyOf(trial('rewarded'), trial(null)), { outcomes: ['rewarded'] })), isTelling(kindsOf([]))]).toEqual([false, true, false])
  })
})

describe('the table', () => {
  const tally = tallyOf(trial('correct'), trial('correct'), trial('error'), trial('error', false, 'b', 'right'), trial('correct', false, 'b', 'right'), trial('noChoice', false, null, 'right'))

  it('has a row for each block, in the order in which they came, with what is planned for it', () => {
    const kinds = kindsOf(tally, FILE), { rows, all } = tableOf(tally, kinds, 'block', { blocks: [{ id: 'b', trials: 20 }, { id: 'a', trials: 10 }, { id: 'c', trials: 5 }] })
    expect(rows).toEqual([
      { name: 'a', trials: 3, planned: 10, rewarded: 2, void: 0, counts: [2, 1, 0] }, { name: 'b', trials: 2, planned: 20, rewarded: 0, void: 0, counts: [1, 1, 0] }, { name: '', trials: 1, rewarded: 0, void: 0, counts: [0, 0, 1] }
    ])
    expect(all).toEqual({ name: '', trials: 6, rewarded: 2, void: 0, counts: [3, 2, 1] })
  })

  it('or for each world', () => {
    expect(waysOf(tally)).toEqual(['block', 'world'])
    expect(tableOf(tally, kindsOf(tally, FILE), 'world').rows.map(({ name, trials }) => [name, trials])).toEqual([['left', 3], ['right', 3]])
    expect(waysOf(tallyOf(trial('correct'), trial('error')))).toEqual([]) // one block in one world: there is nothing to compare
  })
})

describe('a share', () => {
  it('is that of the outcome that brings water, in the block that runs', () => {
    const tally = tallyOf(trial('correct'), trial('correct'), trial('error'), trial('error', false, 'b')), kinds = kindsOf(tally, FILE), words = (block?: string | null) => shareWords(tally, kinds, block)
    expect([words('a'), words('b'), words('c'), words(null)]).toEqual(['67 % correct in a', '0 % correct in b', '50 % correct', '50 % correct'])
  })

  it('is not told if nobody knows which outcome is wanted', () => {
    const say = (...trials: Trial[]) => shareWords(tallyOf(...trials), kindsOf(tallyOf(...trials), { outcomes: [] }), 'a')
    expect(say(trial('error'), trial('noChoice'))).toBe('') // no water yet
    expect(say(trial('left', true), trial('right', true))).toBe('') // both bring it
    expect(say(trial('rewarded', true))).toBe('')
  })

  it('is 100 % only for all of them, and 0 % only for none', () => {
    expect([percent(0, 0), percent(0, 500), percent(1, 500), percent(499, 500), percent(500, 500), percent(1, 3)]).toEqual(['\u2013', '0 %', '1 %', '99 %', '100 %', '33 %'])
  })
})
