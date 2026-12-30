// The scene designer's window (electron/designer.cjs, createDesignerWindow) without Electron: when it is
// shown, what it lets through, how it closes, what happens when its page dies. The same in the real
// program: test/e2e/designer.
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { createDesignerWindow } = createRequire(import.meta.url)('../../../../electron/designer.cjs')
const URL = 'http://127.0.0.1:8785/#/designer?open=C%3A%5Cmaze.json'

/** What the window uses of Electron's BrowserWindow and webContents */
class FakeWindow extends EventEmitter {
  static focused: FakeWindow | null = null
  static getFocusedWindow() { return FakeWindow.focused }
  options: Record<string, unknown>
  shown = false
  gone = false
  /** The page has its layout and its fonts */
  layOut!: () => void
  laidOut = new Promise<void>((resolve) => { this.layOut = resolve })
  loadURL = vi.fn(async () => {})
  setTitleBarOverlay = vi.fn()
  setBackgroundColor = vi.fn()
  webContents = Object.assign(new EventEmitter(), {
    id: 3, executeJavaScript: vi.fn(() => this.laidOut), insertCSS: vi.fn(async () => ''), getURL: () => URL,
    setWindowOpenHandler: vi.fn(), setIgnoreMenuShortcuts: vi.fn(), send: vi.fn(),
  })

  constructor(options: Record<string, unknown>) {
    super()
    this.options = options
  }
  setMenuBarVisibility() {}
  getBounds() { return { x: -1500, y: 100, width: 1000, height: 700 } }
  isVisible() { return this.shown }
  isDestroyed() { return this.gone }
  show() { this.shown = true }
  close() {
    const event = { prevented: false, preventDefault() { this.prevented = true } }
    this.emit('close', event)
    if (event.prevented) return
    this.gone = true
    this.emit('closed')
  }
}

const displays = { left: { workArea: { x: -1920, y: 0, width: 1920, height: 1040 } }, primary: { workArea: { x: 0, y: 0, width: 2560, height: 1400 } } }
const screen = { getPrimaryDisplay: () => displays.primary, getDisplayMatching: ({ x }: { x: number }) => x < 0 ? displays.left : displays.primary }
let files: { mayClose: ReturnType<typeof vi.fn>, forget: ReturnType<typeof vi.fn>, askAfterCrash: ReturnType<typeof vi.fn> }
let designer: { window: FakeWindow, open(file: string, walk?: boolean): void, mayClose(): Promise<boolean>, setTheme(dark: boolean): void }
const open = () => createDesignerWindow({ BrowserWindow: FakeWindow, url: URL, preload: 'preload.cjs', files, screen, isDark: false })

beforeEach(() => {
  vi.useFakeTimers()
  FakeWindow.focused = null
  files = { mayClose: vi.fn(async () => true), forget: vi.fn(() => 'kept'), askAfterCrash: vi.fn(async () => true) }
  designer = open()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const page = () => designer.window.webContents
const settled = () => vi.advanceTimersByTimeAsync(0)

describe('opening', () => {
  it('has no Node, its own world for the bridge, and a zoom of its own', () => {
    // Chromium zooms every page of one origin together, the stimulus window's included
    expect(designer.window.options.webPreferences).toEqual({ nodeIntegration: false, contextIsolation: true, preload: 'preload.cjs', zoomMode: 'isolated' })
  })

  it('comes on the display of the window it is opened from', () => {
    const inside = ({ options }: FakeWindow) => [options.x, options.y, options.width, options.height]
    expect(inside(designer.window)).toEqual([480, 200, 1600, 1000])
    FakeWindow.focused = designer.window
    expect(inside(open().window)).toEqual([-1760, 42, 1600, 957])
  })

  it('is shown when its page is laid out, not before', async () => {
    page().emit('did-navigate')
    page().emit('ipc-message') // the first word of the designer
    await vi.advanceTimersByTimeAsync(500)
    expect(designer.window.shown).toBe(false)
    designer.window.layOut()
    await settled()
    expect(designer.window.shown).toBe(true)
  })

  it('is shown after a second in any case, and at once when the page cannot be loaded', async () => {
    await vi.advanceTimersByTimeAsync(1000)
    expect(designer.window.shown).toBe(true)
    designer = open()
    page().emit('did-fail-load')
    expect(designer.window.shown).toBe(true)
  })
})

describe('light and dark', () => {
  it('are those of the page also around it: in the ground of the window and in its buttons', () => {
    designer.setTheme(true)
    expect(designer.window.setBackgroundColor.mock.lastCall).toEqual(['#131211'])
    expect(designer.window.setTitleBarOverlay.mock.lastCall).toEqual([{ color: '#00000000', symbolColor: '#EDEBE6' }])
    designer.setTheme(false)
    expect(designer.window.setBackgroundColor.mock.lastCall).toEqual(['#FBFBFA'])
  })
})

describe('another file', () => {
  it('is asked for when the page listens, also when it is loaded anew', async () => {
    const asked = () => page().send.mock.calls
    designer.open('second.json')
    await settled()
    expect(asked()).toEqual([]) // it would be lost
    page().emit('ipc-message')
    await settled()
    expect(asked()).toEqual([['designer:open-file', 'second.json', { walk: false }]])
    designer.open('third.json', true)
    await settled()
    expect(asked()[1]).toEqual(['designer:open-file', 'third.json', { walk: true }])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    page().emit('render-process-gone', {}, { reason: 'crashed' })
    await settled()
    designer.open('fourth.json')
    await settled()
    expect(asked()).toHaveLength(2)
    page().emit('ipc-message')
    await settled()
    expect(asked().at(-1)).toEqual(['designer:open-file', 'fourth.json', { walk: false }])
  })
})

describe('staying', () => {
  it('goes to no other page and opens no window, but may load its own page again', () => {
    const leads = (url: string) => {
      const event = { url, preventDefault: vi.fn() }
      page().emit('will-navigate', event)
      return event.preventDefault.mock.calls.length === 0
    }
    expect(['https://example.org/', 'file:///C:/x.html', 'http://127.0.0.1:8785/other.html'].map(leads)).toEqual([false, false, false])
    expect(leads('http://127.0.0.1:8785/#/designer')).toBe(true)
    expect(page().setWindowOpenHandler.mock.calls[0]![0]()).toEqual({ action: 'deny' })
  })

  it('leaves reloading and zooming to nobody but the page, whatever the keyboard', () => {
    const ignored = (key: string, code: string, control = true) => {
      page().emit('before-input-event', {}, { control, meta: false, key, code })
      return page().setIgnoreMenuShortcuts.mock.lastCall![0]
    }
    expect([['r', 'KeyR'], ['R', 'KeyR'], ['к', 'KeyR'], ['0', 'Digit0'], ['+', 'NumpadAdd'], ['=', 'Equal'], ['-', 'Minus']].map(([key, code]) => ignored(key!, code!))).toEqual(Array(7).fill(true))
    // Closing the window and the developer tools stay where they were, and letters are letters
    expect([ignored('w', 'KeyW'), ignored('I', 'KeyI'), ignored('r', 'KeyR', false)]).toEqual([false, false, false])
  })
})

describe('closing', () => {
  it('asks first, and closes only if it may', async () => {
    files.mayClose.mockResolvedValueOnce(false)
    designer.window.close()
    await settled()
    expect(designer.window.gone).toBe(false)
    designer.window.close()
    await settled()
    expect(designer.window.gone).toBe(true)
    expect(files.mayClose).toHaveBeenCalledTimes(2)
    expect(files.forget).toHaveBeenCalledWith(3)
  })

  it('does not ask again after it was asked for quitting', async () => {
    expect(await designer.mayClose()).toBe(true)
    designer.window.close()
    expect(designer.window.gone).toBe(true)
    expect(files.mayClose).toHaveBeenCalledTimes(1)
    expect(await designer.mayClose()).toBe(true)
  })
})

describe('a page that dies', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

  it('is loaded again at its first page, which has the work that was not saved', async () => {
    page().emit('render-process-gone', {}, { reason: 'crashed' })
    await settled()
    expect(files.forget).toHaveBeenCalledWith(3) // the dead page holds nothing that could be saved
    expect(files.askAfterCrash).toHaveBeenCalledWith(designer.window, 'kept')
    expect(designer.window.loadURL.mock.lastCall).toEqual(['http://127.0.0.1:8785/#/designer'])
  })

  it('takes its window along if nobody wants it back', async () => {
    files.askAfterCrash.mockResolvedValueOnce(false)
    page().emit('render-process-gone', {}, { reason: 'oom' })
    await settled()
    expect(designer.window.gone).toBe(true)
    expect(files.mayClose).not.toHaveBeenCalled()
  })

  it('is no accident while the window closes', async () => {
    await designer.mayClose()
    page().emit('render-process-gone', {}, { reason: 'killed' })
    expect(files.askAfterCrash).not.toHaveBeenCalled()
  })
})
