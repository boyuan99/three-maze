// The timer that comes in time also in a hidden window (src/console/wake.ts), with a worker in which the test lets time pass.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/** What was asked of the worker, and its answer */
let asked: Array<{ id: number, ms: number }>, answer: (id: number) => void
beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules() // the page has one worker for all
  asked = []
  vi.stubGlobal('Worker', class {
    onmessage = (_: { data: number }) => {}
    constructor() { answer = id => this.onmessage({ data: id }) }
    postMessage(what: { id: number, ms: number }) { asked.push(what) }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const load = () => import('../../../src/console/wake.ts')

it('comes when the worker says so, also if the timer of the page is late, and comes once', async () => {
  const { wakeIn } = await load(), call = vi.fn()
  wakeIn(1000, call)
  expect([asked, call.mock.calls.length]).toEqual([[{ id: 1, ms: 1000 }], 0])
  answer(1)
  expect(call).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(60_000)
  answer(1)
  expect(call).toHaveBeenCalledTimes(1)
})

it('comes by the timer of the page if the worker says nothing, if there is none, or if the page must not load it', async () => {
  const { wakeIn } = await load(), call = vi.fn()
  wakeIn(1000, call)
  vi.advanceTimersByTime(1000)
  expect(call).toHaveBeenCalledTimes(1)
  for (const none of [undefined, class { constructor() { throw new Error('SecurityError') } }]) {
    vi.stubGlobal('Worker', none)
    vi.resetModules()
    call.mockClear()
    ;(await load()).wakeIn(1000, call)
    vi.advanceTimersByTime(1000)
    expect(call).toHaveBeenCalledTimes(1)
  }
})

it('does not come once it was taken back, also if the word of the worker is on its way', async () => {
  const { wakeIn } = await load(), [first, second] = [vi.fn(), vi.fn()], end = wakeIn(1000, first)
  wakeIn(2000, second)
  end()
  answer(1)
  vi.advanceTimersByTime(1500)
  answer(2)
  expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1])
})
