// The control window while nobody sees it: after some minutes Chromium wakes the timers of its page once a minute only. An alarm has to come all
// the same, above all when nothing is heard any more, for then no message wakes the page either.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { controlRig } from './controlRig.ts'

let rig: ReturnType<typeof controlRig>, isSlow = false
beforeEach(() => {
  isSlow = false
  vi.useFakeTimers()
  const inTime = setTimeout, minute = 60_000
  // Its timers go on in time
  vi.stubGlobal('Worker', class {
    onmessage = (_: { data: number }) => {}
    postMessage({ id, ms }: { id: number, ms: number }) { inTime(() => this.onmessage({ data: id }), ms) }
  })
  rig = controlRig()
  const usual = setTimeout
  vi.stubGlobal('setTimeout', (call: () => void, ms = 0, ...given: unknown[]) => usual(call, isSlow ? Math.ceil((Date.now() + ms) / minute) * minute - Date.now() : ms, ...given))
})
afterEach(() => rig.end())

it('tells within a second that nothing is heard of the backend any more', async () => {
  const { voice } = await rig.connect()
  rig.backend.begin({ samples: { count: 400, perSecond: 20, ageMs: 20 }, window: { connected: true, ageMs: 20, warnings: [], lateFrames: 0, picture: 'shown' } })
  await rig.backend.goOn(20)
  isSlow = true
  await rig.backend.goOn(3)
  expect(voice.value.text).toBe('Running')
  // 2.5 s without a status, and a second look half a second later
  await vi.advanceTimersByTimeAsync(4000)
  expect(voice.value.text).toMatch(/^No news for [34] s$/)
  expect(rig.askAttention).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(voice.value.text).toMatch(/^No news for 1[34] s$/)
})
