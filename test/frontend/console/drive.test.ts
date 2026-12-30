// Keys and mouse in the place of the treadmill (src/console/drive.js), on a stand-in for a window: what
// goes to the backend, and what is left to the page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachDrive } from '../../../src/console/drive.js'

interface Element { tagName: string, type?: string, isContentEditable?: boolean }

/** A window with a canvas that can take the mouse pointer */
function standIn({ mouse = false } = {}) {
  const document = Object.assign(new EventTarget(), {
    pointerLockElement: null as object | null,
    exitPointerLock: vi.fn(() => { document.pointerLockElement = null })
  })
  const target = Object.assign(new EventTarget(), { document })
  const canvas = Object.assign(new EventTarget(), {
    requestPointerLock: vi.fn(async () => { document.pointerLockElement = canvas })
  })
  const sent: Array<{ forward: number, left: number, turn: number }> = []
  const detach = attachDrive(target as unknown as Window, data => { sent.push(data) },
    mouse ? { mouse: canvas as unknown as HTMLElement } : undefined)
  /** Presses or releases a key while an element has the focus; whether the page still does what it does with it */
  const key = (type: 'keydown' | 'keyup') => (code: string, more: object = {}, focused?: Element) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { code, ...more })
    if (focused) event.composedPath = () => [focused as unknown as EventTarget]
    return target.dispatchEvent(event)
  }
  return {
    target, document, canvas, sent, detach, press: key('keydown'), release: key('keyup'),
    move: (movementX: number) => { document.dispatchEvent(Object.assign(new Event('mousemove'), { movementX })) },
    /** What was sent since the last call, as [forward, left, turn] */
    news: () => sent.splice(0).map(({ forward, left, turn }) => [forward, left, turn].map(part => +part.toFixed(3) + 0))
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

  it('turns the animal only after a click, at full speed with 1000 px a second', async () => {
    const { move, canvas, news } = standIn({ mouse: true })
    move(-25)
    expect(news()).toEqual([])
    canvas.dispatchEvent(new Event('click'))
    await vi.advanceTimersByTimeAsync(0)
    move(-25) // to the left
    move(-25)
    vi.advanceTimersByTime(50)
    move(10)
    vi.advanceTimersByTime(1000)
    expect(news()).toEqual([[0, 0, 0.5], [0, 0, 0.5], [0, 0, -0.2], [0, 0, 0]])
  })

  it('loses nothing of a quick move, up to 90 degrees', async () => {
    const { move, news } = await captured()
    const turned = () => news().reduce((sum, [, , turn]) => sum + turn, 0) * 0.05 * 120 // degrees
    move(130)
    vi.advanceTimersByTime(1000)
    expect(turned()).toBeCloseTo(-15.6)
    move(-9000)
    vi.advanceTimersByTime(2000)
    expect(turned()).toBeCloseTo(90)
  })

  it('turns while the keys run', async () => {
    const { press, move, news } = await captured()
    press('KeyW')
    move(-50)
    vi.advanceTimersByTime(100)
    expect(news()).toEqual([[0.6, 0, 0], [0.6, 0, 1], [0.6, 0, 0]])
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
