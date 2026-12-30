// Which presses count (src/control/press.ts): a button that has just come takes none, and what starts or ends something none from a
// pointer that was lying there when it came.
import type { DirectiveBinding, ObjectDirective } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settles, Weight } from '../../../src/control/press.ts'
import { followPointer, settle, takesPress, vSettles } from '../../../src/control/press.ts'
import { tellAt } from '../../../src/control/tellAt.ts'

vi.mock('../../../src/control/tellAt.ts', () => ({ tellAt: vi.fn() }))

const page = Object.assign(new EventTarget(), { documentElement: new EventTarget() })
const point = (x: number, y: number, pointerType = 'mouse') => page.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: x, clientY: y, pointerType }))
const button = (left = 100) => ({ getBoundingClientRect: () => ({ left, right: left + 50, top: 0, bottom: 20 }) }) as unknown as HTMLElement
const ON = [110, 10] as const, OFF = [300, 300] as const
const directive = vSettles as Required<Pick<ObjectDirective<HTMLElement, Settles>, 'mounted' | 'updated' | 'beforeUnmount'>>
const binding = (words: string, oldWords = '') => ({ value: { weight: 'step', words }, oldValue: { weight: 'step', words: oldWords } }) as DirectiveBinding<Settles>

let ends: () => void
beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(tellAt).mockClear()
  ends = followPointer(page as unknown as Document)
})
afterEach(() => {
  ends()
  vi.useRealTimers()
})
/** One that comes now */
function comes(weight: Weight): HTMLElement {
  const one = button()
  settle(one, weight)
  return one
}

describe('a button', () => {
  it.each(['step', 'starts', 'cancels'] as const)('that has just come takes no press for a moment, by a pointer or a key (%s)', (weight) => {
    point(...OFF)
    const one = comes(weight)
    vi.advanceTimersByTime(440)
    expect([takesPress(one, true), takesPress(one, false)]).toEqual([false, false])
    vi.advanceTimersByTime(20)
    expect([takesPress(one, true), takesPress(one, false)]).toEqual([true, true])
    expect(tellAt).not.toHaveBeenCalled()
  })

  it('takes no press that was made before that, however late a busy page hears of it', () => {
    point(...OFF)
    const one = comes('step')
    vi.advanceTimersByTime(900)
    const now = performance.now()
    expect([now - 950, now - 700, now - 400].map(at => takesPress(one, true, at))).toEqual([false, false, true])
  })

  it('that starts or ends something takes none from a pointer that was lying there, until that has left it once', () => {
    point(...ON)
    const one = comes('starts')
    vi.advanceTimersByTime(5000)
    expect(takesPress(one, true)).toBe(false)
    expect(tellAt).toHaveBeenCalledWith(one, expect.stringMatching(/^This place has just been pressed/), expect.anything())
    point(ON[0] + 3, ON[1])
    expect(takesPress(one, true)).toBe(false)
    point(...OFF)
    point(...ON)
    expect(takesPress(one, true)).toBe(true)
    // At the edge of the window it can have come back at the same place
    const other = comes('starts')
    vi.advanceTimersByTime(500)
    page.documentElement.dispatchEvent(new Event('pointerleave'))
    point(...ON)
    expect(takesPress(other, true)).toBe(true)
  })

  it('of that kind takes the key all the same, and a finger, which lies nowhere', () => {
    point(...ON)
    expect(vi.advanceTimersByTime(0) && takesPress(comes('starts'), false)).toBe(false)
    const one = comes('starts')
    vi.advanceTimersByTime(500)
    expect(takesPress(one, false)).toBe(true)
    point(...ON, 'touch')
    const other = comes('starts')
    vi.advanceTimersByTime(500)
    expect(takesPress(other, true)).toBe(true)
  })

  it('that cancels is strict only as long as the start may have been missed, and a step not at all', () => {
    point(...ON)
    const cancel = comes('cancels'), step = comes('step')
    vi.advanceTimersByTime(1000)
    expect([takesPress(cancel, true), takesPress(step, true)]).toEqual([false, true])
    vi.advanceTimersByTime(600)
    expect(takesPress(cancel, true)).toBe(true)
  })

  it('with other words is another button, with the same ones it is not', () => {
    point(...OFF)
    const one = button()
    directive.mounted(one, binding('Pause'), null as never, null)
    vi.advanceTimersByTime(500)
    directive.updated(one, binding('Pause', 'Pause'), null as never, null as never)
    expect(takesPress(one, true)).toBe(true)
    directive.updated(one, binding('Go on', 'Pause'), null as never, null as never)
    expect(takesPress(one, true)).toBe(false)
  })

  it('that has gone is forgotten: a session brings and takes away thousands', () => {
    point(...ON)
    const one = button()
    directive.mounted(one, binding('Pause'), null as never, null)
    directive.beforeUnmount(one, binding('Pause'), null as never, null)
    const look = vi.spyOn(one, 'getBoundingClientRect')
    point(...ON)
    expect(look).not.toHaveBeenCalled()
  })
})
