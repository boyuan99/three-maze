// Stand-ins for what Electron gives the main process: screens, windows, their pages, dialogs. A window here is a
// number of facts and the events that a real one would emit; what real windows do, the scenario `window` of the
// end-to-end bench shows (test/e2e/window).
import { EventEmitter } from 'node:events'

export interface Box { x: number, y: number, width: number, height: number }
export const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height })

/** A screen with a task bar of 40 at its lower edge */
export const screenAt = (id: number, x: number, width = 1920, height = 1080, more = {}) => ({
  id, label: `Screen ${id}`, bounds: box(x, 0, width, height), workArea: box(x, 0, width, height - 40), size: { width, height },
  scaleFactor: 1, displayFrequency: 60, ...more
})
export type Screen = ReturnType<typeof screenAt>

const common = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
const distance = ({ bounds: { x, y, width, height } }: Screen, at: { x: number, y: number }) =>
  Math.hypot(Math.max(x - at.x, 0, at.x - x - width + 1), Math.max(y - at.y, 0, at.y - y - height + 1))

/** An object with these members; any other is a function that does nothing and has such members itself */
export const withNothingElse = <T extends object>(own: T): T => new Proxy(own, {
  get: (target, key) => key in target ? Reflect.get(target, key) : key === 'then' ? undefined : nothing // no promise
})
const nothing: () => void = withNothingElse(() => {})

/** Electron with these screens, the first of them the main one */
export function electronWith(displays: Screen[] = [screenAt(1, 0)]) {
  const windows: StandInWindow[] = []
  const at = { displays, front: null as StandInWindow | null, awake: new Set<number>(), isHoldingPages: false, larger: 0 }

  class StandInWindow extends EventEmitter {
    static getAllWindows = () => windows.filter(window => !window.isGone)
    static fromWebContents = (page: object) => StandInWindow.getAllWindows().find(({ webContents }) => webContents === page) ?? null
    static getFocusedWindow = () => at.front

    options: any
    url = ''
    bounds: Box
    /** Where it goes back to when it is no longer maximised, or arranged beside another window */
    normal: Box | null = null
    isShown = false
    isGone = false
    /** Its page forbids it to close */
    isKeptByPage = false
    isFull: boolean
    is: '' | 'maximized' | 'minimized' = ''
    /** Whether the button in the task bar flashes, the colours it was given, and whether it still has a menu */
    flashes = false
    colours: unknown[] = []
    hasMenu = true
    /** What the page was sent: [channel, what] */
    sent: Array<[string, unknown]> = []
    /** The page has loaded, or not */
    loaded = () => {}
    failed = (_: Error) => {}
    private page: any
    get webContents(): any {
      if (this.isGone) throw new TypeError('Object has been destroyed')
      return this.page
    }

    constructor(options: any) {
      super()
      windows.push(this)
      this.options = options
      this.bounds = box(options.x ?? 0, options.y ?? 0, options.width + at.larger, options.height + at.larger)
      this.isFull = options.fullscreen === true
      // Windows makes a new one no higher than the place above the task bar
      const { workArea } = [...at.displays].sort((a, b) => common(b.bounds, this.bounds) - common(a.bounds, this.bounds))[0]!
      if (!this.isFull) this.bounds.height = Math.min(this.bounds.height, workArea.height + at.larger)
      this.page = withNothingElse(Object.assign(new EventEmitter(), {
        id: windows.length, getOSProcessId: () => 1000 + this.page.id, ignoresMenu: false, heard: [] as Array<(channel: string, what: unknown) => void>,
        getURL: () => this.url,
        insertCSS: async (css: string) => { this.colours.push(css) },
        send: (channel: string, what: unknown) => {
          this.sent.push([channel, structuredClone(what)])
          for (const hear of this.webContents.heard) {
            try { hear(channel, structuredClone(what)) } catch { /* an error of the page stays in the page */ }
          }
        },
        setIgnoreMenuShortcuts: (ignores: boolean) => { this.webContents.ignoresMenu = ignores },
        setWindowOpenHandler: (opens: (of: { url: string }) => object) => { this.webContents.opens = opens },
        forcefullyCrashRenderer: () => { this.webContents.heard = []; this.webContents.emit('render-process-gone', {}, { reason: 'crashed' }) }
      }))
    }

    loadURL(url: string) {
      this.url = url
      if (url.startsWith('data:')) setImmediate(() => this.painted()) // it has nothing to wait for
      return new Promise<void>((resolve, reject) => {
        this.loaded = resolve
        this.failed = reject
        if (!at.isHoldingPages) resolve()
      })
    }
    /** The first picture of the page is there */
    painted() { this.emit('ready-to-show') }
    /** A window hears of its place when it is shown, before it has the focus */
    show() {
      if (!this.isShown) {
        this.isShown = true
        this.emit('move')
      }
      this.focus()
    }
    /** Without the keyboard */
    showInactive() { this.isShown = true }
    setAlwaysOnTop(on: boolean, level = 'normal') { this.sent.push(['always on top', on && level]) }
    /** Does not bring back one that is minimised */
    focus() {
      if (!this.isShown || at.front === this) return
      at.front?.emit('blur')
      at.front = this
      this.emit('focus')
    }
    moveTop() { this.sent.push(['on top', null]) }
    isFocused() { return at.front === this }
    isVisible() { return this.isShown && this.is !== 'minimized' }
    isDestroyed() { return this.isGone }
    isFullScreen() { return this.isFull }
    setFullScreen(on: boolean) { this.isFull = on }
    isMaximized() { return this.is === 'maximized' }
    maximize() {
      const { x, y, width, height } = screen.getDisplayMatching(this.bounds).workArea
      this.normal = this.bounds
      this.bounds = box(x - 7, y - 7, width + 14, height + 14) // as Windows does it
      this.is = 'maximized'
      this.show()
      this.emit('maximize')
    }
    isMinimized() { return this.is === 'minimized' }
    /** Keeps the focus if no other window takes it */
    minimize() { this.is = 'minimized'; this.emit('minimize') }
    restore() { this.is = ''; this.emit('restore'); this.focus() }
    /** One that is full screen and minimised has the size that it would have with a frame */
    getBounds() { return { ...this.bounds, ...(this.isFull && this.is === 'minimized' ? { width: this.bounds.width + 6, height: this.bounds.height - 47 } : {}) } }
    getNormalBounds() { return { ...this.normal ?? this.bounds } }
    /** At 100 % Windows puts a title bar of 31 and edges of 8 around the page */
    getContentBounds() { const { x, y, width, height } = this.bounds; return box(x + 8, y + 31, width - 16, height - 39) }
    setContentBounds({ x, y, width, height }: Box) { this.setBounds(box(x - 8, y - 31, width + 16, height + 39)) }
    setBounds(bounds: Box) { this.bounds = { ...bounds, width: bounds.width + at.larger, height: bounds.height + at.larger }; this.emit('move'); this.emit('resize') }
    flashFrame(on: boolean) { this.flashes = on }
    setBackgroundColor(colour: string) { this.colours.push(colour) }
    setTitleBarOverlay(colours: object) { this.colours.push(colours) }
    setMenuBarVisibility() {}
    removeMenu() { this.hasMenu = false }
    /** As its X does, and Alt + F4. A page that is still loading fails at once; the window is gone a moment later */
    close() {
      const event = { isPrevented: false, preventDefault() { this.isPrevented = true } }
      this.emit('close', event)
      if (event.isPrevented || this.isKeptByPage) return
      this.failed(new Error('ERR_FAILED (-2)'))
      this.destroy()
    }
    /** Whatever its page says */
    destroy() {
      setImmediate(() => {
        if (this.isGone) return
        this.isGone = true
        if (at.front === this) at.front = null
        this.emit('closed')
      })
    }
  }

  const screen = Object.assign(new EventEmitter(), {
    getAllDisplays: () => at.displays,
    getPrimaryDisplay: () => at.displays[0]!,
    getDisplayMatching: (place: Box) => {
      const best = [...at.displays].sort((a, b) => common(b.bounds, place) - common(a.bounds, place))[0]!
      return common(best.bounds, place) ? best : screen.getDisplayNearestPoint(place)
    },
    getDisplayNearestPoint: (point: { x: number, y: number }) => [...at.displays].sort((a, b) => distance(a, point) - distance(b, point))[0]!
  })

  class NativeTheme extends EventEmitter {
    isSystemDark = false
    private theme = 'system'
    get shouldUseDarkColors() { return this.theme === 'dark' || (this.theme === 'system' && this.isSystemDark) }
    get themeSource() { return this.theme }
    set themeSource(theme) { this.theme = theme; this.emit('updated') }
  }

  return {
    at, windows, BrowserWindow: StandInWindow, screen, nativeTheme: new NativeTheme(),
    /** What the computer does by itself: lock-screen, suspend */
    powerMonitor: new EventEmitter(),
    powerSaveBlocker: {
      start: () => { at.awake.add(at.awake.size + 1); return at.awake.size },
      isStarted: (id: number) => at.awake.has(id),
      stop: (id: number) => at.awake.delete(id)
    }
  }
}
export type StandIn = ReturnType<typeof electronWith>
export type StandInWindow = StandIn['windows'][number]
