// A task that uses every action, guard form and event of format 1.0, and random streams of zone
// changes for it, for the tests that compare whole sessions (trials.test.ts, log.test.ts).
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import {
  beginTrial, blank, cancel, endTrial, go, machine, move, reward, set, show, start, stay, stop, teleport, when,
} from './harness.ts'

/** Alternation between two zones: 24 trials in two blocks, a drawn interval and a timeout. */
export const alternation = machine({
  iti: {
    entry: [beginTrial, blank, stop, teleport('start'), start('iti', { factor: 'iti' })],
    on: { 'timer:iti': go('run', show, move) },
  },
  run: {
    entry: [start('timeout', 0.6)],
    exit: [cancel('timeout')],
    on: {
      'enter:left': [when('fresh', go('judge', set({ choice: 'left' })))],
      'enter:right': go('judge', set({ choice: 'right' })),
      'exit:box': stay(set({ left: true })),
      'timer:timeout': go('iti', endTrial('timeout')),
    },
    always: [when(
      { all: [{ var: 'left', eq: true }, { param: 'rule', eq: 'any' }] },
      stay(set({ left: false }), start('extra', 0.15)))],
  },
  judge: {
    always: [
      when({ var: 'choice', ne: { var: 'last' } },
        go('iti', set({ last: { var: 'choice' } }), reward, endTrial('correct'))),
      ...go('iti', endTrial('error')),
    ],
  },
}, {
  variables: {
    choice: { enum: ['none', 'left', 'right'], initial: 'none', resetEachTrial: true },
    last: { enum: ['none', 'left', 'right'], initial: 'none' },
    left: { initial: false },
  },
  guards: { fresh: { var: 'choice', eq: 'none' } },
  trials: {
    seed: 11,
    factors: { iti: { uniform: [0.05, 0.3] } },
    blocks: [
      { id: 'a', trials: 12, params: { rule: 'any' } }, { id: 'b', trials: 12, params: { rule: 'same' } },
    ],
  },
  record: { perTrial: ['choice', 'last', 'iti'] },
})

/** Samples 20 ms apart, now and then with a gap, with the zones box, left and right crossed at random. */
export function randomStream(seed: number, samples: number): Array<{ ms: number, events: string[] }> {
  const random = createSplitMix64(seed)
  const inside = new Set<string>()
  const zones = ['box', 'left', 'right']
  let ms = 1000
  return Array.from({ length: samples }, () => {
    ms += random.below(50) === 0 ? 20 * (2 + random.below(20)) : 20
    const exits = zones.filter((zone) => inside.has(zone) && random.below(4) === 0)
    const enters = zones.filter((zone) => !inside.has(zone) && random.below(12) === 0)
    for (const zone of exits) inside.delete(zone)
    for (const zone of enters) inside.add(zone)
    return { ms, events: [...exits.map((zone) => `exit:${zone}`), ...enters.map((zone) => `enter:${zone}`)] }
  })
}
