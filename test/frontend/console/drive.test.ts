// Keys and mouse in the place of the treadmill (src/console/drive.js), on a stand-in for a window: what
// goes to the backend, and what is left to the page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachDrive } from '../../../src/console/drive.js'
import { createMouseLook } from '../../../src/rehearsal/mouseLook.ts'

interface Element { tagName: string, type?: string, isContentEditable?: boolean }

/** A window; with `mouse` that which shows what the animal sees, on a canvas that can take the pointer */
function standIn({ mouse = false } = {}) {
  const document = Object.assign(new EventTarget(), {
    pointerLockElement: null as object | null,
    exitPointerLock: vi.fn(() => { document.pointerLockElement = null })
  })
  const target = Object.assign(new EventTarget(), { document })
  const canvas = Object.assign(new EventTarget(), {
    requestPointerLock: vi.fn(async (_how?: object) => {
      document.pointerLockElement = canvas
      document.dispatchEvent(new Event('pointerlockchange'))
    })
  })
  const sent: Array<{ forward: number, left: number, turn: number, look?: number }> = []
  const look = createMouseLook(() => Date.now())
  look.heard({ seq: 1, turned: 0, rolled: 0, gain: 1 })
  const detach = attachDrive(target as unknown as Window, data => { sent.push(data) },
    mouse ? { mouse: canvas as unknown as HTMLElement, look } : undefined)
  /** Presses or releases a key while an element has the focus; whether the page still does what it does with it */
  const key = (type: 'keydown' | 'keyup') => (code: string, more: object = {}, focused?: Element) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { code, ...more })
    if (focused) event.composedPath = () => [focused as unknown as EventTarget]
    return target.dispatchEvent(event)
  }
  return {
    target, document, canvas, sent, look, detach, press: key('keydown'), release: key('keyup'),
    move: (movementX: number) => { document.dispatchEvent(Object.assign(new Event('mousemove'), { movementX })) },
    /** What was sent since the last call, as [forward, left, turn] */
    news: () => sent.splice(0).map(({ forward, left, turn }) => [forward, left, turn].map(part => +part.toFixed(3) + 0)),
    /** ... and as [forward, turn, look], this in degrees */
    looked: () => sent.splice(0).map(({ forward, turn, look }) => [forward, turn, look! * 180 / Math.PI].map(part => +part.toFixed(2) + 0))
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the keys', () => {
  it.each([
    [['KeyW'], [0.6, 0, 0]], [['ArrowUp'], [0.6, 0, 0]], [['KeyS'], [-0.6, 0, 0]], [['ArrowDown'], [-0.6, 0, 0]],
    [['KeyA'], [0, 0.6, 0]], [['KeyD'], [0, -0.6, 0]], [['ArrowLeft'], [0, 0, 1]], [['ArrowRight'], [0, 0, -1]],
    // Shift and C change the speed, not the turn. Two keys for one way count once, against each other not at all
    [['ShiftLeft', 'KeyW'], [1, 0, 0]], [['KeyW', 'ShiftRight'], [1, 0, 0]], [['KeyC', 'ArrowUp'], [0.2, 0, 0]],
    [['ShiftLeft', 'KeyW', 'ArrowLeft'], [1, 0, 1]], [['KeyW', 'ArrowUp'], [0.6, 0, 0]], [['KeyW', 'KeyS', 'KeyA'], [0, 0.6, 0]]
  ])('%j move the animal by %j of full speed', (codes, parts) => {
    const { press, news } = standIn()
    for (const code of codes) press(code)
    expect(news().at(-1)).toEqual(parts)
  })

  it('go out at once and 20 times a second until they are let go, and then once more', () => {
    const { press, release, news } = standIn()
    press('KeyW')
    expect(news()).toEqual([[0.6, 0, 0]])
    vi.advanceTimersByTime(1000)
    expect(news()).toEqual(Array(20).fill([0.6, 0, 0]))
    press('KeyW', { repeat: true }) // as the keyboard does while the key is down
    expect(news()).toEqual([])
    release('KeyW')
    expect(news()).toEqual([[0, 0, 0]])
    vi.advanceTimersByTime(1000)
    expect(news()).toEqual([])
  })

  it('are let go when another window comes to the front, which then gets their release', () => {
    const { press, target, news } = standIn()
    press('KeyW')
    press('ArrowLeft')
    news()
    target.dispatchEvent(new Event('blur'))
    vi.advanceTimersByTime(1000)
    expect(news()).toEqual([[0, 0, 0]])
  })

  it('do nothing else in the page: the arrows do not scroll it', () => {
    const { press } = standIn()
    expect([press('ArrowDown'), press('KeyW'), press('KeyQ'), press('Enter')]).toEqual([false, false, true, true])
  })

  it.each([
    { tagName: 'INPUT', type: 'text' }, { tagName: 'INPUT', type: 'range' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' },
    { tagName: 'DIV', isContentEditable: true }
  ])('that a person types into %j stay there', (field) => {
    const { press, release, news } = standIn()
    expect([press('KeyW', {}, field), press('ArrowLeft', {}, field)]).toEqual([true, true])
    vi.advanceTimersByTime(1000)
    expect(news()).toEqual([])
    // One that was pressed before the field got the focus is let go there
    press('KeyW')
    release('KeyW', {}, field)
    expect(news()).toEqual([[0.6, 0, 0], [0, 0, 0]])
  })

  it('count beside a button or a checkbox that was clicked last', () => {
    const { press, release, news } = standIn()
    for (const focused of [{ tagName: 'BUTTON' }, { tagName: 'INPUT', type: 'checkbox' }]) {
      press('KeyW', {}, focused)
      release('KeyW', {}, focused)
    }
    expect(news()).toEqual([[0.6, 0, 0], [0, 0, 0], [0.6, 0, 0], [0, 0, 0]])
  })

  it('that a part of the page has used, such as a list, do not count', () => {
    const { target, news } = standIn()
    const used = Object.assign(new Event('keydown', { cancelable: true }), { code: 'ArrowDown' })
    used.preventDefault()
    target.dispatchEvent(used)
    expect(news()).toEqual([])
  })

  it.each(['ctrlKey', 'altKey', 'metaKey'])('with %s are a shortcut of the program', (modifier) => {
    const { press, news } = standIn()
    expect([press('KeyC', { [modifier]: true }), press('KeyW', { [modifier]: true })]).toEqual([true, true])
    expect(news()).toEqual([])
  })
})

describe('the mouse', () => {
  const captured = async () => {
    const window = standIn({ mouse: true })
    window.canvas.dispatchEvent(new Event('click'))
    await vi.advanceTimersByTimeAsync(0)
    return window
  }

  it('turns the animal only after a click', async () => {
    const { move, canvas, looked } = standIn({ mouse: true })
    move(-8)
    expect(looked()).toEqual([])
    canvas.dispatchEvent(new Event('click'))
    await vi.advanceTimersByTimeAsync(0)
    move(-8) // to the left
    expect(looked()).toEqual([[0, 0, 1.01]])
  })

  it('goes back to the person with Escape', async () => {
    const { press, move, document, news } = await captured()
    press('Escape')
    expect(document.pointerLockElement).toBeNull()
    move(-50)
    expect(news()).toEqual([])
  })

  it('stays free where nothing is given for it, as in the control window', () => {
    const { target, document, canvas, move, news } = standIn()
    for (const where of [target, document, canvas]) where.dispatchEvent(new Event('click'))
    move(-50)
    expect([document.pointerLockElement, news()]).toEqual([null, []])
  })

  it('may be refused, for example just after Escape', async () => {
    const { canvas, move, news } = standIn({ mouse: true })
    canvas.requestPointerLock.mockRejectedValue(new Error('The user has exited the lock before this request was completed.'))
    canvas.dispatchEvent(new Event('click'))
    await vi.advanceTimersByTimeAsync(0) // an unhandled rejection would fail the test run
    move(-50)
    expect(news()).toEqual([])
  })

  it('turns it by all that it has moved, at once and however fast, 8 px a degree, and says once what that comes to', async () => {
    const { move, looked } = await captured()
    move(-1000)
    expect(looked()).toEqual([[0, 0, 126.05]])
    vi.advanceTimersByTime(1000)
    move(3000)
    move(-8)
    expect(looked()).toEqual([[0, 0, -252.1], [0, 0, -251.09]])
    vi.advanceTimersByTime(1000)
    expect(looked()).toEqual([])
  })

  it('turns it while the keys run; each of their words has what the mouse has turned in all', async () => {
    const { press, release, move, looked } = await captured()
    press('KeyW')
    move(-50)
    vi.advanceTimersByTime(100)
    release('KeyW')
    expect(looked()).toEqual([[0.6, 0, 0], [0.6, 0, 6.3], [0.6, 0, 6.3], [0.6, 0, 6.3], [0, 0, 6.3]])
  })

  it('an arrow turns the picture as long as the window has the pointer, and else the ball, at the same speed', async () => {
    const { press, release, looked, look, document } = await captured()
    press('ArrowLeft')
    vi.advanceTimersByTime(250)
    expect(look.heading({ yaw: 0, seq: 1 }) * 180 / Math.PI).toBeCloseTo(30)
    expect(looked()).toEqual([[0, 0, 0], [0, 0, 6], [0, 0, 12], [0, 0, 18], [0, 0, 24], [0, 0, 30]])
    document.pointerLockElement = null
    document.dispatchEvent(new Event('pointerlockchange'))
    vi.advanceTimersByTime(50)
    release('ArrowLeft')
    expect(looked()).toEqual([[0, 1, 30], [0, 1, 30], [0, 0, 30]])
  })

  it('is asked for as the hand moves it, or as Windows has it on a computer that cannot do that', async () => {
    const { canvas, document } = standIn({ mouse: true }), take = canvas.requestPointerLock.getMockImplementation()!
    canvas.requestPointerLock.mockImplementation(async (how) => {
      if (how) throw new DOMException('The options asked for in this request are not supported on this platform.', 'NotSupportedError')
      return take()
    })
    canvas.dispatchEvent(new Event('click'))
    await vi.advanceTimersByTimeAsync(0)
    expect([canvas.requestPointerLock.mock.calls, document.pointerLockElement]).toEqual([[[{ unadjustedMovement: true }], [undefined]], canvas])
  })
})

it('stops the animal when it is detached, gives the pointer back and hears nothing more', async () => {
  const { press, move, canvas, document, detach, news } = standIn({ mouse: true })
  canvas.dispatchEvent(new Event('click'))
  await vi.advanceTimersByTimeAsync(0)
  press('KeyW')
  detach()
  expect([news(), document.pointerLockElement]).toEqual([[[0.6, 0, 0], [0, 0, 0]], null])
  press('KeyW')
  canvas.dispatchEvent(new Event('click'))
  move(-50)
  vi.advanceTimersByTime(1000)
  expect(news()).toEqual([])
})
