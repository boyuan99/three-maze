// The control window (electron/controlWindow.cjs), with stand-ins for Electron's windows: where it opens, its theme,
// what its X, its keys and a page that hangs or dies do while a session runs, and what the main process does for its
// page alone.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { box, screenAt } from './electronStandIn.ts'
import type { StandInWindow } from './electronStandIn.ts'
import { RIG, startMain } from './mainProcess.ts'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-control-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const TWO = [screenAt(1, 0, 2195, 1235), screenAt(2, -2195, 2195, 1235)]
const SESSION = { config: { name: 'Hallway04' }, experimentFile: 'hallway04_experiment.py' }
const turn = () => new Promise(resolve => setImmediate(resolve))
/** Electron before it closes the windows; whether somebody holds it */
function quit(app: { emit(event: string, ...args: unknown[]): unknown }, event = 'before-quit') {
  let isHeld = false
  app.emit(event, { preventDefault: () => { isHeld = true } })
  return isHeld
}

/** The program with its control window on the screen, and a session if it is asked for */
async function start({ session = null as object | null, ...options }: { session?: object | null } & Parameters<typeof startMain>[1] = {}) {
  const main = await startMain(dir, { screens: TWO, ...options })
  main.control.painted()
  const page = main.page()
  if (session) await page.openScene!('serial_custom_1', session)
  main.scenes()[0]?.painted()
  return { ...main, page, pageOf: main.page, stimulus: main.scenes()[0]! }
}
/** Presses the X; whether the window is gone then */
async function pressX(window: StandInWindow) {
  window.close()
  await turn()
  return window.isGone
}

describe('the place of the window', () => {
  it('is the middle of the main screen the first time, with the system\'s buttons over the page\'s own bar', async () => {
    const { control } = await start()
    expect(control.bounds).toEqual(box(378, 148, 1440, 900))
    expect(control.options).toMatchObject({
      minWidth: 960, minHeight: 600, show: false, titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#2F3437', height: 43 },
      webPreferences: { nodeIntegration: false, contextIsolation: true }
    })
    expect((await start({ screens: [screenAt(1, 0, 1280, 800)] })).control.bounds).toEqual(box(0, 0, 1280, 760))
  })

  it('is where it was last, and no larger, however often it is opened', async () => {
    // At 175 % Windows makes a window some pixels larger than it is asked for
    const larger = (at: { at: { larger: number } }) => { at.at.larger = 5 }
    let place = box(-1900, 77, 1333, 777)
    const { control, settled } = await start()
    control.setBounds(place)
    control.emit('moved')
    await settled()
    for (let i = 0; i < 3; i++) {
      const next = await start({ before: larger })
      expect(next.control.bounds).toEqual(place)
      if (i === 1) {
        next.at.larger = 0
        next.control.setBounds(place = box(100, 90, 1000, 700))
      }
      await pressX(next.control)
      await next.settled()
    }
  })

  it('is maximised again, and has its earlier size when that ends', async () => {
    const first = await start()
    first.control.setBounds(box(-1900, 77, 1333, 777))
    first.control.maximize()
    await first.settled()
    const { control } = await start()
    expect([control.isShown, control.isMaximized(), control.getNormalBounds()]).toEqual([true, true, box(-1900, 77, 1333, 777)])
  })

  it('is on the screen on which it was maximised, also if its earlier place is on another', async () => {
    const first = await start()
    first.control.maximize()
    first.control.bounds = box(-2202, -7, 2209, 1209)
    first.control.emit('moved')
    await first.settled()
    const { control, page } = await start()
    expect([control.isMaximized(), control.bounds.x, control.getNormalBounds()]).toEqual([true, -2202, box(-1817, 148, 1440, 900)])
    expect((await page.stimulusDisplay!()).id).toBe(1)
  })

  it('is the half of the screen that Windows has given it, and not where it was before that', async () => {
    const first = await start()
    first.control.setBounds(box(0, 0, 1097, 1187))
    first.control.normal = box(300, 200, 1440, 900)
    await pressX(first.control)
    await first.settled()
    expect((await start()).control.bounds).toEqual(box(0, 0, 1097, 1187))
  })

  it.each([
    ['its screen is gone', box(-1900, 77, 1333, 777), TWO.slice(0, 1), box(378, 148, 1440, 900)],
    ['its bar is above every screen', box(300, -800, 1000, 700), TWO, box(378, 148, 1440, 900)],
    ['the file holds something else', { x: 'left' }, TWO, box(378, 148, 1440, 900)],
    ['its screen is smaller now', box(100, 50, 2000, 1100), [screenAt(1, 0, 1600, 900)], box(100, 50, 1600, 860)]
  ])('is one where it can be seen if %s', async (_, place, screens, expected) => {
    fs.writeFileSync(path.join(dir, 'controlWindow.json'), JSON.stringify({ place }))
    expect((await start({ screens })).control.bounds).toEqual(expected)
  })

  it('and its theme are read when they are damaged as well: it opens', async () => {
    fs.writeFileSync(path.join(dir, 'controlWindow.json'), '{"place":')
    const { control, page } = await start()
    expect(control.isShown).toBe(true)
    expect(await page.getStoreProblems!()).toEqual([expect.stringMatching(/^The file with the place and the theme of this window was damaged\. A new one was begun; the old one is kept as .*controlWindow\.json\.broken\.$/)])
  })

  it('is shown when its page has a picture, or after 3 s without one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { control } = await startMain(dir)
    expect(control.isShown).toBe(false)
    vi.advanceTimersByTime(2900)
    expect(control.isShown).toBe(false)
    vi.advanceTimersByTime(200)
    expect(control.isShown).toBe(true)
  })
})

describe('the theme', () => {
  const LIGHT = { color: '#00000000', symbolColor: '#2F3437' }, DARK = { color: '#00000000', symbolColor: '#EDEBE6' }

  it('is that of the system until one is chosen, which is kept', async () => {
    const { page, nativeTheme, settled } = await start()
    expect(await page.getTheme!()).toBe('system')
    for (const theme of ['light', 'dark']) expect([await page.setTheme!(theme), nativeTheme.themeSource]).toEqual([true, theme])
    for (const none of ['blue', null, undefined]) expect(await page.setTheme!(none)).toBe(false)
    await settled()
    const next = await start()
    expect([await next.page.getTheme!(), next.nativeTheme.themeSource]).toEqual(['dark', 'dark'])
    expect(next.control.options).toMatchObject({ backgroundColor: '#131211', titleBarOverlay: DARK })
  })

  it('is chosen in the control window or in the scene designer, which have one between them, and in no other', async () => {
    const { page, pageOf, nativeTheme, scenes } = await start()
    await page.openScene!('hallway', {})
    expect([await pageOf(scenes()[0]).setTheme!('dark'), nativeTheme.themeSource]).toEqual([false, 'system'])
    await page.openDesigner!()
    const [, designer] = scenes(), its = pageOf(designer)
    expect([await its.setTheme!('dark'), await page.getTheme!()]).toEqual([true, 'dark'])
    expect([await page.setTheme!('light'), await its.getTheme!()]).toEqual([true, 'light'])
    designer!.isGone = true
    expect([await its.setTheme!('dark'), nativeTheme.themeSource]).toEqual([false, 'light'])
  })

  it('colours the title bar, also when the system changes its own', async () => {
    const { control, nativeTheme, page } = await start()
    control.colours = []
    nativeTheme.isSystemDark = true
    nativeTheme.emit('updated')
    await page.setTheme!('light')
    expect(control.colours).toEqual(['#131211', DARK, '#FBFBFA', LIGHT])
  })

  it('is the ground of the page from its first picture on', async () => {
    const { control } = await start({ before: ({ nativeTheme }) => { nativeTheme.isSystemDark = true } })
    expect(control.options.backgroundColor).toBe('#131211')
    control.webContents.emit('did-navigate')
    expect(control.colours.at(-1)).toMatch(/body \{ background: #FBFBFA !important \}[^]*prefers-color-scheme: dark[^]*body \{ background: #131211 !important \}/)
  })

  it('the colours are those of the design tokens', () => {
    const tokens = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'src', 'ui', 'tokens.css'), 'utf8')
    const [light, dark] = [/\[data-theme="light"\] \{([^}]+)/, /\[data-theme="dark"\] \{([^}]+)/].map(theme => theme.exec(tokens)![1]!)
    expect([light!.includes('--page: #FBFBFA;'), light!.includes('--ink-2: #2F3437;'), dark!.includes('--page: #131211;'), dark!.includes('--ink: #EDEBE6;')]).toEqual([true, true, true, true])
    expect(tokens).toContain('--bar: 44px;')
  })
})

describe('the X', () => {
  it('closes the window if no session is open, also beside another scene', async () => {
    const { page, control, asked } = await start()
    await page.openScene!('hallway', {})
    expect([await pressX(control), asked]).toEqual([true, []])
  })

  it.each([['session', SESSION], ['rehearsal', { ...SESSION, rehearsal: true }]])('asks the page during a %s, and the window goes only when the page says so', async (_, session) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { page, control, asked, stimulus } = await start({ session })
    let questions = 0
    const end = page.onCloseAsked!(() => { questions++ })
    // The task bar has an X for a window that nobody sees: the question is to be seen
    for (const hide of [() => control.minimize(), () => stimulus.focus()]) {
      hide()
      expect(await pressX(control)).toBe(false)
      expect([control.isVisible(), control.isFocused()]).toEqual([true, true])
    }
    expect(questions).toBe(2)
    vi.advanceTimersByTime(5000)
    expect(asked).toEqual([])
    // The page has ended the session by then. If it could not, the session ends with its window
    expect(await page.closeWindow!()).toBe(true)
    await turn()
    expect([stimulus.isGone, control.isGone]).toEqual([true, true])
    end()
  })

  it('asks in the next session as well if the window did not close when the page had said so', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { page, control, scenes } = await start({ session: SESSION })
    control.isKeptByPage = true // a page can forbid it (beforeunload)
    expect(await page.closeWindow!()).toBe(true)
    await turn()
    expect([scenes()[0]!.isGone, control.isGone]).toEqual([true, false])
    control.isKeptByPage = false
    await page.openScene!('serial_custom_1', SESSION)
    expect([await pressX(control), scenes()[1]!.isGone]).toEqual([false, false])
  })

  it('is answered by the main process if the page does not say within 2 s that it has heard', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { control, asked, buttons, quits, stimulus } = await start({ session: SESSION })
    buttons.push('Keep running')
    expect(await pressX(control)).toBe(false)
    vi.advanceTimersByTime(1500)
    await pressX(control) // the time runs from the first press on
    expect(asked).toEqual([])
    vi.advanceTimersByTime(600)
    await turn()
    expect(asked).toEqual([{ title: 'three-maze', message: 'This window does not answer.', detail: 'The session goes on, also if you load the window again. Quitting ends it: the valve is closed and the data file is completed first.', onEnter: 'Keep running' }])
    for (const [button, times] of [[null, 0], ['Quit', 1]] as const) {
      expect([control.isGone, stimulus.isGone, quits()]).toEqual([false, false, 0])
      if (button) buttons.push(button) // else the question is closed: that ends nothing
      await pressX(control)
      vi.advanceTimersByTime(2100)
      await turn()
      expect(quits()).toBe(times)
    }
    expect(asked).toHaveLength(3)
  })

  it.each([
    ['cannot show its question', (main: Awaited<ReturnType<typeof start>>) => main.page.onCloseAsked!(() => { throw new Error('a mistake in the page') })],
    ['is none of the program', (main: Awaited<ReturnType<typeof start>>) => main.pageOf(main.control, { url: 'file:///C:/Users/x/Downloads/page.html' }).onCloseAsked!(() => {})]
  ])('is answered by the main process as well if the page %s', async (_, listen) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const main = await start({ session: SESSION })
    listen(main)
    await pressX(main.control)
    vi.advanceTimersByTime(2100)
    await turn()
    expect(main.asked).toHaveLength(1)
  })

  it('asks once: another press while the question of the main process is open does nothing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { control, asked, buttons } = await start({ session: { ...SESSION, rehearsal: true } })
    let press = (_: string) => {}
    buttons.push(new Promise<string>(resolve => { press = resolve }))
    await pressX(control)
    vi.advanceTimersByTime(2100)
    await turn()
    await pressX(control)
    vi.advanceTimersByTime(2100)
    await turn()
    expect(asked).toHaveLength(1)
    expect(asked[0]!.detail).toBe('The rehearsal goes on, also if you load the window again. Quitting ends it.')
    press('Keep running')
    await turn()
    await pressX(control)
    vi.advanceTimersByTime(2100)
    await turn()
    expect(asked).toHaveLength(2)
  })

  it('means the window again if the session has ended while a silent page was asked', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { control, stimulus, asked } = await start({ session: SESSION })
    await pressX(control)
    stimulus.close()
    await turn()
    vi.advanceTimersByTime(2100)
    await turn()
    expect([control.isGone, asked]).toEqual([true, []])
  })

  it('a page that hangs is loaded again if a person wants that, and the session goes on', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { control, stimulus, buttons, quits } = await start({ session: SESSION })
    buttons.push('Load the window again')
    const load = vi.spyOn(control, 'loadURL')
    await pressX(control)
    vi.advanceTimersByTime(2100)
    await turn()
    vi.advanceTimersByTime(0)
    expect([load.mock.calls, control.isGone, stimulus.isGone, quits()]).toEqual([[['http://localhost:5173/']], false, false, 0])
  })

  it('does not keep the program from quitting', async () => {
    const { app, control } = await start({ session: SESSION })
    quit(app)
    expect(await pressX(control)).toBe(true)
  })

  it('leaves the program running if the scene designer holds work that is to be kept', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { page, control, buttons, designer, quits } = await start({ session: SESSION })
    await page.openDesigner!()
    designer.mayClose = false
    for (const expected of [0, 1]) {
      buttons.push('Quit')
      await pressX(control)
      vi.advanceTimersByTime(2100)
      await turn()
      expect(quits()).toBe(expected)
      designer.mayClose = true
    }
  })
})

describe('the keys of the hidden menu', () => {
  const press = (window: StandInWindow, code: string, { control = true, shift = false, alt = false } = {}) => {
    window.webContents.emit('before-input-event', {}, { type: 'keyDown', control, shift, alt, code })
    return window.webContents.ignoresMenu
  }

  it('do nothing while a session is open, all of them, and work again afterwards', async () => {
    const { page, control } = await start()
    expect(press(control, 'KeyR')).toBe(false)
    await page.openScene!('serial_custom_1', SESSION)
    // Ctrl + W, R, 0, +, -, F5, and Alt + F, which opens the menu
    for (const code of ['KeyW', 'KeyR', 'Digit0', 'Equal', 'Minus', 'NumpadAdd', 'F5']) expect(press(control, code)).toBe(true)
    expect(press(control, 'KeyF', { control: false, alt: true })).toBe(true)
    expect(press(control, 'F4', { control: false, alt: true })).toBe(false) // the X, which asks
    expect(press(control, 'F4')).toBe(true)
    await page.closeStimulusWindow!('hallway04_experiment.py')
    expect(press(control, 'KeyR')).toBe(false)
  })

  it('but for the tools for developers in development', async () => {
    for (const [mode, ignored] of [['development', false], ['rig', true]] as const) {
      const { control, stimulus } = await start({ session: SESSION, mode })
      expect(press(control, 'KeyI', { shift: true })).toBe(ignored)
      let tools = 0
      stimulus.webContents.toggleDevTools = () => { tools++ }
      press(stimulus, 'KeyI', { shift: true })
      press(stimulus, 'KeyR', { shift: true })
      expect(tools).toBe(ignored ? 0 : 1)
    }
  })
})

it('nothing leads out of the program: on another page nobody could end the session', async () => {
  for (const [mode, own] of [['development', 'http://localhost:5173/'], ['rig', `${RIG}/`]] as const) {
    const { control } = await start({ mode })
    const isLed = (url: string) => {
      let isPrevented = false
      control.webContents.emit('will-navigate', { url, preventDefault: () => { isPrevented = true } })
      return !isPrevented
    }
    expect([own, `${own}#/`].map(isLed)).toEqual([true, true]) // loaded again
    expect(['https://example.com/', 'file:///C:/Users/x/Downloads/page.html', `${own.slice(0, -1)}1/`, `${own}assets/wall.jpg`].map(isLed)).toEqual([false, false, false, false])
    expect(control.webContents.opens({ url: own })).toEqual({ action: 'deny' })
  }
})

describe('a page that dies', () => {
  it('is loaded again at once where it was, and after 5 s each time that it dies again soon', async () => {
    vi.useFakeTimers()
    const { control } = await start({ session: SESSION })
    control.url = 'http://localhost:5173/#/'
    const load = vi.spyOn(control, 'loadURL')
    const die = () => control.webContents.emit('render-process-gone', {}, { reason: 'crashed' })
    die()
    vi.advanceTimersByTime(0)
    expect(load.mock.calls).toEqual([['http://localhost:5173/#/']])
    for (const times of [1, 2, 3]) {
      vi.advanceTimersByTime(1000)
      die()
      vi.advanceTimersByTime(4900)
      expect(load).toHaveBeenCalledTimes(times)
      vi.advanceTimersByTime(200)
      expect(load).toHaveBeenCalledTimes(times + 1)
    }
    vi.advanceTimersByTime(60_000)
    die()
    vi.advanceTimersByTime(0)
    expect(load).toHaveBeenCalledTimes(5)
  })

  it('comes back as a page of the program, wherever it was when it died', async () => {
    vi.useFakeTimers()
    const { control } = await start({ session: SESSION })
    const load = vi.spyOn(control, 'loadURL')
    for (const elsewhere of ['http://127.0.0.1:55595/', 'http://localhost:5173/assets/wall.jpg', '']) {
      control.url = elsewhere
      vi.advanceTimersByTime(60_000)
      control.webContents.emit('render-process-gone', {}, { reason: 'crashed' })
      vi.advanceTimersByTime(0)
      expect(load).toHaveBeenLastCalledWith('http://localhost:5173/')
    }
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('stays away when the program quits', async () => {
    vi.useFakeTimers()
    const { control, app } = await start()
    const load = vi.spyOn(control, 'loadURL')
    quit(app)
    control.webContents.emit('render-process-gone', {}, { reason: 'killed' })
    vi.advanceTimersByTime(10_000)
    expect(load).not.toHaveBeenCalled()
  })
})

it('the button in the task bar flashes until the window has the focus', async () => {
  const { page, control, scenes } = await start()
  expect([await page.askAttention!(true), control.flashes]).toEqual([true, false]) // it has the focus
  await page.openScene!('hallway', {})
  scenes()[0]!.painted()
  await page.askAttention!(true)
  expect(control.flashes).toBe(true)
  await page.askAttention!(false)
  expect(control.flashes).toBe(false)
  await page.askAttention!(true)
  control.focus()
  expect(control.flashes).toBe(false)
  control.minimize() // which nobody else has taken the focus from
  await page.askAttention!(true)
  expect(control.flashes).toBe(true)
})

describe('the program around the window', () => {
  it('stops the backend when Windows shuts down, which does not quit it', async () => {
    const { control, told } = await start()
    control.emit('session-end')
    expect(told).toEqual(['shutdown'])
  })

  it('ends only when the place of the window is on the disk', async () => {
    const { app, control, settled, quits } = await start()
    control.setBounds(box(100, 90, 1000, 700))
    expect([await pressX(control), quit(app, 'will-quit')]).toEqual([true, true])
    await settled()
    await vi.waitFor(() => expect(quits()).toBe(1), { interval: 1 })
    expect(quit(app, 'will-quit')).toBe(false)
  })

  it('watches it in gate mode, and the stimulus', async () => {
    const { watched, control, stimulus } = await start({ gate: true, session: SESSION })
    expect(watched).toEqual([[control, 'control'], [stimulus, 'scene']])
  })
})

describe('a second start of the program', () => {
  it('ends at once, before it starts a backend or opens a window', async () => {
    for (const mode of ['rig', 'packaged'] as const) {
      let windows: StandInWindow[] = []
      await expect(startMain(dir, { mode, isSecond: true, before: (electron) => { windows = electron.windows } })).rejects.toThrow('exit')
      expect(windows).toEqual([])
    }
    // Several checkouts are worked on side by side
    expect((await startMain(dir, { mode: 'development', isSecond: true })).control.url).toContain('localhost')
  })

  it('brings the window of the first to the front', async () => {
    const { app, control, stimulus } = await start({ session: SESSION, mode: 'rig' })
    stimulus.focus()
    control.minimize()
    app.emit('second-instance')
    expect([control.isMinimized(), control.isFocused()]).toEqual([false, true])
    stimulus.focus()
    app.emit('second-instance')
    expect(control.isFocused()).toBe(true)
  })

  it('opens it again, once, if only the scene designer has stayed open', async () => {
    const { app, control, page, windows } = await start({ mode: 'rig' })
    await page.openDesigner!()
    await pressX(control)
    app.emit('second-instance')
    app.emit('second-instance') // somebody is impatient
    await vi.waitFor(() => expect(windows).toHaveLength(3))
    await turn()
    expect(windows).toHaveLength(3)
    windows[2]!.painted()
    expect([windows[2]!.url, windows[2]!.isFocused()]).toEqual([`${RIG}/`, true])
  })
})

describe('for the page of the control window alone', () => {
  const DATA = () => path.join(dir, 'hallway04_experiment-20261225-090000.txt')

  it('is the token of an operator, from the backend that runs now', async () => {
    for (const [mode, url] of [['development', 'http://localhost:5173/'], ['rig', `${RIG}/`], ['packaged', pathToFileURL(path.resolve(import.meta.dirname, '..', '..', 'dist', 'index.html')).href]] as const) {
      const { pageOf, control, setBackend } = await start({ mode })
      expect(control.url).toBe(url)
      const page = pageOf(control, { url: `${url}#/` })
      expect(await page.getOperatorToken!()).toMatch(/^[\da-f-]{36}$/)
      setBackend({ operatorToken: 'another' })
      expect(await page.getOperatorToken!()).toBe('another')
      setBackend(null)
      expect(await page.getOperatorToken!()).toBeNull()
    }
  })

  it('and whatever else acts: nobody else gets it, nor does anything happen', async () => {
    fs.writeFileSync(DATA(), '')
    const main = await start({ session: SESSION, mode: 'rig' })
    main.setBackend({ operatorToken: 'the token' })
    const others = [
      main.pageOf(main.stimulus), // a scene window
      main.pageOf(main.control, { url: 'file:///C:/Users/x/Downloads/page.html' }), // another page in the control window
      main.pageOf(main.control, { url: `${RIG}1/#/` }) // one at an address that only begins alike
    ]
    for (const page of others) {
      expect([await page.getOperatorToken!(), await page.shownScene!()]).toEqual([null, null])
      expect([
        await page.closeStimulusWindow!('hallway04_experiment.py'), await page.showSessionFile!(DATA()), await page.openFolder!('mazes'),
        await page.closeWindow!(), await page.askAttention!(true), await page.showStimulus!()
      ]).toEqual(Array(6).fill(false))
    }
    expect([main.stimulus.isGone, main.control.isGone, main.opened]).toEqual([false, false, []])
  })

  it('shows a file of any session in its folder if it is there', async () => {
    fs.writeFileSync(DATA(), '')
    const { page, opened } = await start()
    expect(await page.showSessionFile!(DATA().replaceAll('\\', '/'))).toBe(true)
    expect(opened).toEqual([DATA()])
    for (const file of [`${DATA()}.operator.jsonl`, path.basename(DATA()), undefined, null, 7]) expect(await page.showSessionFile!(file)).toBe(false)
    expect(opened).toHaveLength(1)
  })

  it('asks for the file of a maze over its own window, which takes no press meanwhile', async () => {
    const { page, over, control, answers } = await start()
    answers.push(null)
    expect(await page.selectMazeFile!()).toBeNull()
    expect(over).toEqual([control])
  })

  it('opens the folders of the experiments and of the mazes', async () => {
    fs.mkdirSync(path.join(dir, 'public', 'mazes'), { recursive: true })
    const { page, opened } = await start({ checkout: dir })
    expect([await page.openFolder!('mazes'), await page.openFolder!('experiments')]).toEqual([true, false]) // it is not there
    expect(opened).toEqual([path.join(dir, 'public', 'mazes'), path.join(dir, 'experiments')])
    for (const other of ['electron', 'constructor', undefined]) expect(await page.openFolder!(other)).toBe(false)
    expect(opened).toHaveLength(2)
  })

  it('shows one file of these folders in its place, and gives a shipped maze to the scene designer', async () => {
    const mazes = path.join(dir, 'public', 'mazes'), experiments = path.join(dir, 'experiments')
    for (const file of [path.join(mazes, 'Own', 'Own.json'), path.join(mazes, 'Beside.json'), path.join(experiments, 'a_experiment.py'), path.join(dir, 'package.json')]) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, '')
    }
    const { page, opened, scenes } = await start({ checkout: dir })
    for (const [which, name] of [['mazes', 'Own'], ['mazes', 'Beside'], ['experiments', 'a_experiment.py']]) expect(await page.openFolder!(which, name)).toBe(true)
    expect(opened.splice(0)).toEqual([path.join(mazes, 'Own', 'Own.json'), path.join(mazes, 'Beside.json'), path.join(experiments, 'a_experiment.py')])
    // What is not there, or lies elsewhere, opens the folder alone
    for (const name of ['gone.py', '../package.json', '..', '.', '', 'C:x', 7]) await page.openFolder!('experiments', name)
    expect(new Set(opened)).toEqual(new Set([experiments]))
    await page.openDesigner!({ maze: 'Own' })
    expect(scenes()[0]!.url).toContain(encodeURIComponent(path.join(mazes, 'Own', 'Own.json')))
    scenes()[0]!.close()
    await turn()
    await page.openDesigner!({ maze: 'Gone' })
    expect(scenes().at(-1)!.url).toMatch(/#\/designer$/)
  })
})
