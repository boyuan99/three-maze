// A picture that stood still for less than 2 s and moves again: the runtime counts the frames it is told of (threemaze/link/telemetry.py:
// 30 looks 0.1 s apart without 10 new ones end the session, SPEC.md, R5), so it must be told of them in time
import { expect, it } from 'vitest'
import { createFrameLog } from '../../../src/render/frameLog.ts'

const P = 1000 / 60

/** The longest time without 10 more frames, as the runtime hears of them, when the picture stands still once, `after` frames into a batch */
function longestWait (after: number, stallMs: number): number {
  const sent: Array<[number, number]> = []
  let now = 0
  const log = createFrameLog({ send: r => { if (r.kind === 'frames') sent.push([now, r.frames.length]) }, world: 'a', timeOriginMs: 0 })
  log.start({ programs: 1, textures: 1 })
  const draw = (t: number) => {
    now = t
    log.maybeFlush(t)
    log.record({ tRafMs: t, tStartMs: t, tEndMs: t + 1, epoch: 0, seq: 1, seqNext: null, tDevUs: 1, blank: false, frozen: false, colorShare: 0 }, { programs: 1, textures: 1 })
  }
  let t = 0
  while (sent.length < 2) draw(t += P)
  for (let i = 1; i < after; i++) draw(t += P)
  t += stallMs
  for (const end = t + 3000; t < end; t += P) draw(t)
  let fresh = 0, last = sent[0]![0], longest = 0
  for (const [at, frames] of sent) {
    fresh += frames
    if (fresh < 10) continue
    longest = Math.max(longest, at - last)
    fresh = 0
    last = at
  }
  return longest
}

it('a picture that stood still for 1.9 s and moves again does not count as one that stands still', () => {
  const waits = Array.from({ length: 58 }, (_, i) => longestWait(i + 1, 1900))
  expect(Math.max(...waits)).toBeLessThan(2900)
})
