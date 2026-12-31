// When the designer draws (src/designer/viewport/frames.ts): with every frame of the display, but beside a scene window,
// where the picture in front of the animal comes first, some 20 times a second. The display is stood in for by a list
// of callbacks and a clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFrames, giveWayTo } from '../../../../src/designer/viewport/frames.ts'

let waiting: Map<number, (now: number) => void>, now: number, handles: number
beforeEach(() => {
  [waiting, now, handles] = [new Map(), 0, 0]
  vi.stubGlobal('requestAnimationFrame', (work: (now: number) => void) => {
    waiting.set(++handles, work)
    return handles
  })
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => { waiting.delete(handle) })
})
afterEach(async () => {
  giveWayTo(async () => false)
  await draw(createFrames(), 1)
  vi.unstubAllGlobals()
})

/** The display shows so many frames, `hz` a second, a little early or late as displays are. */
async function show(frames: number, hz = 60) {
  for (let i = 0; i < frames; i++) {
    now += 1000 / hz + (i % 2 ? 0.4 : -0.4)
    const due = [...waiting.values()]
    waiting.clear()
    for (const work of due) work(now)
    await Promise.resolve().then(() => {}) // the answer of the main process
  }
}
/** Draws again and again, as while the view is turned; gives the number of pictures in so many frames. */
async function draw(frames = createFrames(), shown = 60, hz = 60) {
  let pictures = 0
  const again = () => {
    pictures++
    frames.request(again)
  }
  frames.request(again)
  await show(shown, hz)
  frames.cancel()
  return pictures
}

describe('the frames of the designer', () => {
  it('are those of the display, also in a program without scene windows', async () => {
    expect(await draw()).toBe(60)
    giveWayTo(async () => { throw new Error('no such question') })
    expect(await draw()).toBe(60)
  })

  it.each([[60, 20], [57, 19], [75, 19], [144, 21]])('are fewer beside a scene window on a display with %i a second: %i', async (hz, most) => {
    giveWayTo(async () => true)
    await draw(createFrames(), 2, hz)
    const pictures = await draw(createFrames(), hz, hz)
    expect(pictures).toBeGreaterThan(most - 3)
    expect(pictures).toBeLessThanOrEqual(most)
  })

  it('are asked about once a second, and all there again when the scene is gone', async () => {
    let isOpen = true, questions = 0
    giveWayTo(async () => {
      questions++
      return isOpen
    })
    expect(await draw(createFrames(), 90)).toBeLessThan(35)
    expect(questions).toBe(2)
    isOpen = false
    await draw()
    expect(await draw()).toBe(60)
  })

  it('stop when they are called off, also while one waits for its time', async () => {
    giveWayTo(async () => true)
    const frames = createFrames(), work = vi.fn(() => { frames.request(work) })
    frames.request(work)
    await show(2)
    expect([work.mock.calls.length, waiting.size]).toEqual([1, 1])
    frames.cancel()
    await show(10)
    expect(work).toHaveBeenCalledTimes(1)
  })
})
