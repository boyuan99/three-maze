// The screen of the animal after a session of v1 (electron/blackScreen.cjs): black, but never over a window in which a
// person works, nor over a stimulus. That a session leaves it so is in v1Session.test.ts.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { box, electronWith, screenAt } from './electronStandIn.ts'
import type { StandInWindow } from './electronStandIn.ts'
import { startMain } from './mainProcess.ts'

interface Black { cover(display: object): Promise<void>, lift(): void, watch(window: StandInWindow): void }
const { createBlackScreen } = createRequire(import.meta.url)('../../electron/blackScreen.cjs') as { createBlackScreen(options: object): Black }
const LEFT = screenAt(2, -1920), OWN = screenAt(1, 0)

/** The operator's window lies on the first screen */
function make(screens = [OWN, LEFT]) {
  const stand = electronWith(screens), { BrowserWindow, windows, screen } = stand
  const control = new BrowserWindow({ x: 100, y: 100, width: 1440, height: 900 })
  control.show()
  const black = createBlackScreen({ BrowserWindow, ipcMain: { handle() {} }, screen, windows: () => windows.slice(0, 1), controlWindow: () => control, isControlPage: () => true })
  black.watch(control)
  return { ...stand, control, black, shown: () => windows.slice(1).filter(window => !window.isGone), told: () => control.sent.filter(([channel]) => channel === 'black-screen').map(([, id]) => id) }
}
const gone = (window: StandInWindow) => vi.waitFor(() => expect(window.isGone).toBe(true))

describe('it is black', () => {
  it('on the screen of the stimulus, above the task bar, and takes no keyboard', async () => {
    const { black, shown, told, at, control } = make()
    await Promise.all([black.cover(LEFT), black.cover(LEFT)])
    const [window, ...others] = shown()
    expect([window!.isShown, window!.getBounds(), window!.sent, others]).toEqual([true, LEFT.bounds, [['always on top', 'screen-saver']], []])
    expect([window!.options, at.front === control]).toEqual([expect.objectContaining({ focusable: false, skipTaskbar: true, frame: false, backgroundColor: '#000000' }), true])
    // Nothing is in it, and not the pointer either
    expect(decodeURIComponent(window!.url)).toMatch(/background:#000;cursor:none/)
    expect(told()).toEqual([2])
  })

  it('until somebody gives it free', async () => {
    const { black, shown, told } = make()
    await black.cover(LEFT)
    const [window] = shown()
    black.lift()
    await gone(window!)
    black.lift()
    expect(told()).toEqual([2, null])
  })
})

describe('it is never black', () => {
  it('on the only screen, nor where a part of the operator\u2019s window lies, nor on a screen that has gone', async () => {
    const one = make([OWN])
    await one.black.cover(OWN)
    expect(one.shown()).toEqual([])
    const two = make()
    two.control.setBounds(box(-200, 100, 1440, 900))
    await two.black.cover(LEFT)
    expect(two.shown()).toEqual([])
    const away = make()
    away.at.displays = [OWN]
    await away.black.cover(LEFT)
    expect(away.shown()).toEqual([])
  })

  it('over the operator\u2019s window, however that comes there', async () => {
    for (const come of [
      (control: StandInWindow) => { control.setBounds(box(-1500, 100, 1440, 900)) },
      (control: StandInWindow) => { control.is = ''; control.bounds = box(-1500, 100, 1440, 900); control.restore() }
    ]) {
      const { black, shown, control } = make()
      control.is = 'minimized' // nobody works in it then
      await black.cover(LEFT)
      const [window] = shown()
      control.is = ''
      control.setBounds(box(100, 100, 1440, 900))
      expect(window!.isGone).toBe(false)
      come(control)
      await gone(window!)
    }
  })

  it('on another screen than its own, when that is pulled out or arranged anew', async () => {
    const { black, shown, screen, told } = make()
    await black.cover(LEFT)
    const [window] = shown()
    screen.emit('display-removed', {}, OWN)
    screen.emit('display-metrics-changed', {}, { ...LEFT, bounds: box(-1280, 0, 1280, 720) })
    expect([window!.isGone, window!.getBounds()]).toEqual([false, box(-1280, 0, 1280, 720)])
    screen.emit('display-removed', {}, LEFT)
    await gone(window!)
    expect([told(), screen.listenerCount('display-removed'), screen.listenerCount('display-metrics-changed')]).toEqual([[2, null], 0, 0])
  })

  it('once it was given free while its page was still painted', async () => {
    const { black, shown } = make(), covered = black.cover(LEFT), [window] = shown()
    black.lift()
    await covered
    await gone(window!)
    expect(window!.isShown).toBe(false)
  })
})

describe('in the program', () => {
  let dir: string
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-black-')) })
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

  it('no session of v0.3 leaves one, and the window of any scene ends one', async () => {
    const main = await startMain(dir, { screens: [OWN, LEFT] }), page = main.page()
    main.control.painted()
    for (const id of ['serial_custom_experiment_a.py', 'hallway']) {
      await page.openScene!(id, { config: null, ...id !== 'hallway' && { experimentFile: 'a.py' } })
      const window = main.scenes().at(-1)!
      window.painted()
      window.close()
      await gone(window)
      expect(main.black()).toBeNull()
    }
  })
})
