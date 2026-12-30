// The page of a scene window with a Python experiment (src/scenes/serial/PythonCustomScene.vue): whether it answers the
// samples that the backend sends to every window, and what keys and mouse do in it, which is something in a rehearsal only.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildPages } from './host.ts'
import { openSceneWindow } from './sceneWindow.ts'

let built: Awaited<ReturnType<typeof buildPages>>
beforeAll(async () => { built = await buildPages() })
afterAll(() => built.remove())
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const REGISTERED = { filename: 'room_experiment.py', state: {} }

type SceneWindow = Awaited<ReturnType<typeof openSceneWindow>>

describe('a sample', () => {
  /** How many positions the window has sent once it had another sample, and a frame for it */
  const answers = async (window: SceneWindow) => {
    await window.receive('serial_data', { seq: 1, velocity: { x: 0, y: null, z: -30 }, deltaTheta: 0 })
    window.frame()
    return window.sent('position_update').length
  }

  it('is answered by a window whose experiment runs', async () => {
    const window = await openSceneWindow(built, 'serial_custom_1')
    await window.receive('experiment_registered', REGISTERED, true)
    expect(await answers(window)).toBe(1)
    await window.close()
  })

  it('moves the player from where the experiment begins, which the backend says before it has started', async () => {
    const window = await openSceneWindow(built, 'serial_custom_1')
    window.frame() // the player stands at x 0, z 0
    await window.receive('position_confirm', { action: 'set', x: 25, y: 2, z: -30, theta: 1 }) // START of hallway_base.py
    window.frame()
    await window.receive('serial_data', { seq: 1, velocity: { x: 0, y: null, z: 0 }, deltaTheta: 0.1 }) // comes while it loads
    window.frame()
    expect(window.sent('position_update')).toEqual([])
    await window.receive('experiment_registered', REGISTERED, true)
    window.frame()
    expect(window.sent('position_update')).toEqual([
      { seq: 1, x: expect.closeTo(25), y: expect.any(Number), z: expect.closeTo(-30), theta: expect.closeTo(1.1) }])
    await window.close()
  })

  it('is not answered by one whose experiment was refused: it is that of another window', async () => {
    const window = await openSceneWindow(built, 'serial_custom_1')
    await window.receive('experiment_error', { error: 'Another experiment is already active' }, true)
    expect(window.text()).toBe('ErrorFailed to load experiment: Another experiment is already active')
    expect(await answers(window)).toBe(0)
    await window.close()
  })

  it('is not answered by one whose experiment did not begin in time, also not when it begins after all', async () => {
    const window = await openSceneWindow(built, 'serial_custom_1')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(window.text()).toBe('ErrorFailed to load experiment: Request timeout: experiment_register')
    expect(await answers(window)).toBe(0)
    await window.receive('experiment_registered', REGISTERED, true)
    expect([await answers(window), window.sent('experiment_stop')]).toEqual([0, [{}]])
    await window.close()
  })
})

describe('keys and mouse', () => {
  const press = ({ window }: SceneWindow, type: 'keydown' | 'keyup', code: string) =>
    window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }))
  /** What has been sent to the ball since the last call, as [forward, left, turn] */
  function follow(window: SceneWindow) {
    let seen = 0
    return () => {
      const news = window.sent('drive').slice(seen)
      seen += news.length
      return news.map(({ forward, left, turn }) => [forward, left, turn])
    }
  }

  it('roll the ball of a rehearsal, as long as its page is there', async () => {
    const window = await openSceneWindow(built, 'serial_custom_1?rehearsal')
    expect([window.sent('experiment_register')[0]!.rehearsal, window.document.title]).toEqual([true, 'Rehearsal: room_experiment.py'])
    const rolled = follow(window)
    press(window, 'keydown', 'KeyW') // there is no ball yet
    expect(rolled()).toEqual([])
    await window.receive('experiment_registered', { ...REGISTERED, state: { rehearsal: true } }, true)
    press(window, 'keydown', 'KeyW')
    press(window, 'keyup', 'KeyW')
    expect(rolled()).toEqual([[0.6, 0, 0], [0, 0, 0]])

    window.canvas.click() // on the picture of the maze: now the mouse turns the animal
    window.document.dispatchEvent(Object.assign(new Event('mousemove'), { movementX: -25 }))
    expect(rolled()).toEqual([[0, 0, 0.5]])
    press(window, 'keydown', 'ArrowUp')
    rolled()
    await window.close()
    expect([rolled(), window.document.pointerLockElement]).toEqual([[[0, 0, 0]], null])
    press(window, 'keydown', 'KeyW')
    expect(rolled()).toEqual([])
  })

  it('do nothing in a session', async () => {
    const window = await openSceneWindow(built, 'serial_custom_1')
    await window.receive('experiment_registered', REGISTERED, true)
    expect([window.sent('experiment_register')[0]!.rehearsal, window.document.title]).toEqual([false, 'three-maze'])
    press(window, 'keydown', 'KeyW')
    window.canvas.click()
    window.document.dispatchEvent(Object.assign(new Event('mousemove'), { movementX: -25 }))
    expect([window.sent('drive'), window.document.pointerLockElement]).toEqual([[], null])
    await window.close()
  })

  it('do nothing if a session has begun instead of the rehearsal, which is stopped at once', async () => {
    const window = await openSceneWindow(built, 'serial_custom_1?rehearsal')
    await window.receive('experiment_registered', REGISTERED, true) // of a backend that knows no rehearsals
    expect(window.sent('experiment_stop')).toEqual([{}])
    expect(window.text()).toBe('ErrorFailed to load experiment: This backend cannot rehearse, and has begun a session. It was stopped. ' +
      'Another three-maze may be open: close that one')
    press(window, 'keydown', 'KeyW')
    expect(window.sent('drive')).toEqual([])
    await window.close()
  })
})
