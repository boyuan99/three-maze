// A blank that is taken back at the same sample is never seen: a fade that covers the old world goes on as if there had been none
import { describe, expect, it } from 'vitest'
import { createFreeMover } from '../../../src/motion/core.ts'
import { createPresentation } from '../../../src/render/presentation.ts'
import type { RenderStateChange } from '../../../src/render/presentation.ts'
import { createCoreTask } from '../../../src/task/coreTask.ts'
import type { TaskWorld } from '../../../src/task/coreTask.ts'
import { blank, boxZones, compiled, go, goTo, machine, show, start, stay } from './harness.ts'

const world = (x: number): TaskWorld => ({ mover: createFreeMover({ x }), zones: boxZones({}), spawns: { start: { position: [x, 0, 0], yaw: 0 } } })
function film(states: object, seconds = 2, hz = 20) {
  const screen = createPresentation({ mode: 'latest', samplePeriodUs: 1e6 / hz })
  screen.startIn('a')
  const core = createCoreTask({ task: compiled(machine(states as never), { worlds: { a: {}, b: {} }, initialWorld: 'a' }), worlds: { a: world(0), b: world(500) }, initialWorld: 'a', log() {},
    renderState: (change: RenderStateChange) => screen.change(change) })
  const out: string[] = []
  let seq = 0
  for (let frame = 0; frame < seconds * 60; frame++) {
    const ms = frame * 1000 / 60
    for (; seq * 1000 / hz + 3 <= ms; seq++) screen.push(core.apply({ seq, seq_source: 'device', t_dev_us: seq * 1e6 / hz, dt_us: 1e6 / hz, d: [0, 0, 0] })!, seq * 1000 / hz + 3)
    const { pose, display, world: w, color, colorShare } = screen.frame(ms)
    if (pose) out.push(`${display === 'blank' ? 'BLANK' : `${w} under ${colorShare.toFixed(2)} of ${color}`}`)
  }
  return out
}
const runs = (items: string[]) => items.filter((one, i) => one !== items[i - 1])
describe('a blank that is taken back at the same sample', () => {
  const fade = { type: 'fade', duration: 1, color: '#ffffff' } as const
  it('while a fade runs', () => {
    const states = (...actions: object[]) => ({ s: { entry: [start('go', 0.5), start('x', 0.6)], on: { 'timer:go': stay(goTo({ world: 'b', transition: fade })), 'timer:x': go('t', ...actions as never[]) } }, t: {} })
    expect(runs(film(states(blank, show)))).toEqual(runs(film(states())))
  })
  it('at the sample of the fade itself, behind it', () => {
    const states = (...actions: object[]) => ({ s: { entry: [start('go', 0.5)], on: { 'timer:go': go('t', ...actions as never[]) } }, t: {} })
    const to = goTo({ world: 'b', transition: fade })
    expect(runs(film(states(to, blank, show)))).toEqual(runs(film(states(to))))
  })
})
