// The operator's steps in a session of v1 (src/control/steps.ts), with the stand-in for the rig runtime: how much water a press gives, another
// world, the end of a trial, and the values of the task.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Control } from '../../../src/control/control.ts'
import type { AskedCommand } from '../console/runtimeStandIn.ts'
import { runtimeRig } from './controlRig.ts'

let rig: ReturnType<typeof runtimeRig>, control: Control
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms), asked = () => rig.runtime.commands.map(({ action, trial }) => ({ ...action, ...trial !== undefined && { trial } }))
const LIMITS = { longest_us: 300_000, gap_us: 250_000, most_us: 60_000_000, left_us: 12_000_000 }
/** A session that runs, in its first trial. `isRead`: the page has got the experiment's file */
async function begin(isRead = true): Promise<void> {
  rig = runtimeRig()
  control = await rig.connect()
  if (!isRead) rig.main.content = null
  rig.main.start({ experiment: 'context-a-b-a', animal: 'M0417' })
  rig.runtime.begin()
  rig.runtime.numbers.water_limits = LIMITS
  rig.runtime.trialStart(1)
  await pass(300)
}
beforeEach(() => begin())
afterEach(() => rig.end())

describe('water by hand', () => {
  it('is as much as the experiment gives, or as somebody has chosen, until that is taken back', async () => {
    const { steps, view } = control
    void steps.water()
    await pass(200)
    view.amount = { ms: 40 }
    void steps.water()
    await pass(200)
    void steps.water()
    await pass(200)
    view.amount = null
    void steps.water()
    await pass(200)
    expect(asked()).toEqual([{ reward: { durationMs: 70 } }, { reward: { durationMs: 40 } }, { reward: { durationMs: 40 } }, { reward: { durationMs: 70 } }])
  })

  it('says how much came, in the unit that somebody has measured, and not that it came if nobody knows', async () => {
    const { steps, view } = control, said = async (width: number | null, more: object = {}) => {
      rig.runtime.onCommand = ({ done }: AskedCommand) => {
        rig.runtime.pulse(width, { source: 'operator', cmd_id: 90, ...more })
        done({ cmd_id: 90, outcome: 'done', width_us: width === null ? null : 1000 * width })
      }
      void steps.water()
      await pass(300)
      return view.outcomes.water!.text.replace('\u202f', ' ')
    }
    expect(await said(70)).toBe('70 ms given')
    expect(await said(70, { volume_ul: 5.575 })).toBe('5.58 \u00b5l given')
    expect(await said(31, { outcome: 'truncated', reason: 'The valve is kept closed as long as no sample comes from the motion device.' })).toBe('only 31 ms')
    expect(view.outcomes.water).toMatchObject({ tone: 'warned', why: 'The valve is kept closed as long as no sample comes from the ball' })
    expect(await said(null)).toBe('70 ms asked for')
    // Out of one that is only simulated nothing has come
    rig.runtime.simulated = ['reward']
    await pass(1000)
    expect(await said(70)).toBe('counted')
  })

  it('that the rig would refuse is not asked for, and it is said why', async () => {
    const { steps, view } = control, why = () => steps.whyNoWater()
    expect(why()).toBe('')
    view.amount = { ms: 400 }
    expect(why()).toBe('This rig gives 300 ms at most at a time (safety.reward.maxPulseMs in the rig file)')
    void steps.water()
    await pass(100)
    expect([asked(), view.outcomes.water]).toEqual([[], expect.objectContaining({ tone: 'warned', text: 'too much' })])
    view.amount = null
    rig.runtime.numbers.water_limits = { ...LIMITS, left_us: 69_000 }
    await pass(1000)
    expect(why()).toBe('The water of this session is used up: the valve was open for 59.9 s of 60 s (safety.reward.maxTotalMsPerSession in the rig file)')
    view.amount = { ms: 60 } // so much is left
    expect(why()).toBe('')
  })

  it('can be given of a size that somebody has chosen, though nobody knows how much a reward is', async () => {
    rig.end()
    await begin(false)
    const { steps, view } = control
    expect(steps.whyNoWater()).toMatch(/nobody knows how much one reward is/)
    view.amount = { ms: 30 }
    expect(steps.whyNoWater()).toBe('')
  })
})

it('another world, and the end of a trial, are done at once, and say so', async () => {
  const { steps, view } = control
  void steps.goTo('contextB')
  await pass(200)
  void steps.endTrial()
  await pass(200)
  expect(asked()).toEqual([{ switchWorld: 'contextB' }, { trial: { end: 'by_hand' } }].map((action, i) => i ? { ...action, trial: 1 } : action))
  expect(view.outcomes).toMatchObject({ world: { tone: 'good', text: 'contextB' }, more: { tone: 'good', text: 'ended' } })
})

it('a setting of the experiment is set by the name of its variable', async () => {
  void control.steps.set('rewardMs', 90)
  await pass(200)
  expect(asked()).toEqual([{ set: { rewardMs: 90 } }])
})
