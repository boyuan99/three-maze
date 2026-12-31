// The window of Look (electron/lookWindow.cjs), with stand-ins for Electron's windows: where it opens, that there is one, who can open it, and that
// it is never there beside a stimulus nor longer than the control window. What its page does, test/control/hands/look.mjs and the scenario `look` of the
// end-to-end bench (test/e2e/look) show.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { box, screenAt } from './electronStandIn.ts'
import type { StandInWindow } from './electronStandIn.ts'
import { RIG, startMain } from './mainProcess.ts'

let dir: string
/** Until what the program keeps is on the disk */
let settled = async () => {}
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-look-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(async () => {
  vi.useRealTimers()
  await settled()
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const ONE = [screenAt(1, 0)], TWO = [screenAt(1, 0), screenAt(2, 1920)]
const maze = (name: string) => ({ name, aspect: 16 / 9, maze: { name, objects: [{ name: 'floor' }], _basePath: 'maze://m0123456789abcdef/' } })
const ROOMS = { name: 'Three rooms', aspect: 16 / 9, design: { content: '{}', basePath: 'maze://m1/' }, worlds: ['grey', 'red'], world: 'red', eyeHeight: 4 }
const SESSION = { config: maze('Hallway04').maze, experimentFile: 'hallway04_experiment.py' }, ID = 'serial_custom_experiment_hallway04_experiment.py'
const OPEN = { isOpen: true, why: '' }, NOT_NOW = { isOpen: false, why: 'A session or a rehearsal is still on. Press Look again when it is over.' }
const turn = () => new Promise(resolve => setImmediate(resolve))

/** The program with its control window on the first screen */
async function start(options: Parameters<typeof startMain>[1] = {}) {
  const main = await startMain(dir, { screens: TWO, ...options }), page = main.page()
  main.control.painted()
  settled = main.settled
  const looks = () => main.windows.filter(({ url, isGone }) => url.endsWith('#/look') && !isGone)
  /** Presses Look, until its window is seen */
  async function look(what: object = maze('Hallway04')): Promise<StandInWindow> {
    expect(await page.openLook!(what)).toEqual(OPEN)
    const [window] = looks()
    window!.painted()
    return window!
  }
  /** What the page of a window hears */
  function told(window: StandInWindow): unknown[] {
    const all: unknown[] = []
    main.page(window).onLook!((what: unknown) => all.push(what))
    return all
  }
  return { ...main, page, pageOf: main.page, looks, look, told }
}

type Program = Awaited<ReturnType<typeof start>>

describe('the window of Look', () => {
  it('is an ordinary one beside the control window, whose page has no Node, and which it alone can lead nowhere', async () => {
    const { look, control, at } = await start({ mode: 'rig' }), window = await look()
    expect(window.options).toMatchObject({ minWidth: 640, minHeight: 440, show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, zoomMode: 'isolated' } })
    expect(['parent', 'modal', 'frame', 'titleBarStyle', 'skipTaskbar', 'alwaysOnTop'].filter(name => name in window.options)).toEqual([])
    expect([window.url, window.isShown, at.front === window, control.isVisible()]).toEqual([`${RIG}/#/look`, true, true, true])
    const goTo = (url: string) => { const event = { url, isHeld: false, preventDefault() { this.isHeld = true } }; window.webContents.emit('will-navigate', event); return event.isHeld }
    expect([window.webContents.opens({ url: 'https://example.com' }), goTo('https://example.com'), goTo(`${RIG}/#/look`)]).toEqual([{ action: 'deny' }, true, false])
  })

  it('has its page told what is looked at, and tells no other page', async () => {
    const { look, told, control, page } = await start(), window = await look(ROOMS), its = told(window), others = told(control)
    await turn()
    expect([its, others]).toEqual([[ROOMS], [null]])
    // Something else in the same window, which comes to the front. The same is shown anew, too: its images may be others by now
    control.focus()
    expect(await page.openLook!(maze('Zigzag'))).toEqual(OPEN)
    expect([its, window.isFocused()]).toEqual([[ROOMS, maze('Zigzag')], true])
    window.minimize()
    await page.openLook!(maze('Zigzag'))
    expect([its, window.isVisible(), window.isFocused()]).toEqual([[ROOMS, maze('Zigzag'), maze('Zigzag')], true, true])
  })

  it('is one, also after two presses in a row, and shows what was pressed last', async () => {
    const { page, looks, told } = await start()
    expect(await Promise.all([page.openLook!(maze('A')), page.openLook!(maze('B'))])).toEqual([OPEN, OPEN])
    const its = told(looks()[0]!)
    await turn()
    expect([looks().length, its]).toEqual([1, [maze('B')]])
  })

  it('opens for the page of the control window alone', async () => {
    const { look, looks, pageOf, page, scenes, control } = await start()
    await page.openScene!('hallway', { config: null })
    for (const other of [pageOf(scenes()[0]!), pageOf(control, { url: 'https://example.com/' })]) expect(await other.openLook!(maze('A'))).toBeNull()
    expect(looks()).toEqual([])
    const window = await look()
    expect(await pageOf(window).openLook!(maze('A'))).toBeNull()
    expect(await pageOf(window).openScene!(ID, SESSION)).toMatchObject({ isOpen: false })
  })

  it('goes with its X alone, or when its page dies, and opens anew after that', async () => {
    const { look, looks, control } = await start()
    for (const end of [(window: StandInWindow) => window.close(), (window: StandInWindow) => window.webContents.forcefullyCrashRenderer()]) {
      end(await look())
      await turn()
      expect([looks(), control.isGone]).toEqual([[], false])
    }
    await look()
    expect(looks()).toHaveLength(1)
  })

  it('is closed by its page as by its X, and by no other page', async () => {
    const { look, looks, pageOf, control, settled } = await start(), window = await look()
    pageOf(control).closeLook!()
    expect(looks()).toEqual([window])
    window.setBounds(box(50, 60, 900, 600))
    pageOf(window).closeLook!()
    await turn()
    await settled()
    expect([looks(), control.isFocused()]).toEqual([[], true])
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'lookWindow.json'), 'utf8')).place).toEqual({ ...box(50, 60, 900, 600), isMaximized: false })
  })

  it('gives the keyboard back to the control window, whose keys work again, but takes it from no other program', async () => {
    const { look, control, at } = await start()
    const end = async (window: StandInWindow) => { window.close(); await turn() }
    await end(await look())
    expect(control.isFocused()).toBe(true)
    const window = await look()
    at.front = null // somebody works in another program, and closes it in the task bar
    await end(window)
    expect(control.isFocused()).toBe(false)
    const last = await look()
    control.minimize()
    await end(last)
    expect([control.isFocused(), control.isMinimized()]).toEqual([false, true])
  })

  it('is seen after 1.5 s also if its page has no picture', async () => {
    const { page, looks } = await start()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await page.openLook!(maze('A'))
    const [window] = looks()
    vi.advanceTimersByTime(1400)
    expect(window!.isShown).toBe(false)
    vi.advanceTimersByTime(200)
    expect(window!.isShown).toBe(true)
  })
})

describe('its place', () => {
  /** The size that it has on a screen of 1920 x 1080, and where it lies there at the bottom, at the right or at the left */
  const RIGHT = box(784, 264, 1120, 760), LEFT = box(16, 264, 1120, 760)

  it('is at the bottom of the screen of the control window, where that leaves more room, so that both are seen', async () => {
    const { look, control } = await start({ screens: ONE })
    expect((await look()).bounds).toEqual(RIGHT)
    expect(control.bounds).toEqual(box(240, 70, 1440, 900))
    const aside = await start({ screens: ONE })
    aside.control.setBounds(box(900, 0, 1000, 900))
    expect((await aside.look()).bounds).toEqual(LEFT)
    expect((await (await start({ screens: [screenAt(1, 0, 1280, 720)] })).look()).bounds).toEqual(box(304, 154, 960, 510))
  })

  it.each([
    ['is not that of the control window', 2, 0], ['is, by the choice of a person', 1, 1920]
  ])('is never by itself on the screen of the animal, whether that %s', async (_, animals, x) => {
    const { look, page } = await start()
    page.setPreferredDisplay!(animals)
    expect((await look()).bounds.x - x).toBeGreaterThanOrEqual(0)
    expect((await look()).bounds.x - x).toBeLessThan(1920)
  })

  it('is where it was last, and as large, but for the screen of the animal and one that has gone', async () => {
    const own = box(50, 60, 900, 600), away = box(2000, 60, 900, 600), three = [...TWO, screenAt(3, -1920)]
    const opensAt = async (place: object, screens = three, chosen = 3) => {
      fs.writeFileSync(path.join(dir, 'lookWindow.json'), JSON.stringify({ place }))
      const main = await start({ screens })
      main.page.setPreferredDisplay!(chosen)
      const window = await main.look()
      await main.settled()
      return [window.bounds, window.isMaximized()]
    }
    expect(await opensAt(own)).toEqual([own, false])
    expect(await opensAt(away)).toEqual([away, false])
    expect((await opensAt({ ...own, isMaximized: true }))[1]).toBe(true)
    expect(await opensAt({ ...away, isMaximized: true }, three, 2)).toEqual([RIGHT, false])
    expect(await opensAt(away, ONE, 1)).toEqual([RIGHT, false])
    expect(await opensAt({ x: 'left' })).toEqual([RIGHT, false])
    expect(await opensAt({ ...own, isMaximized: false }, ONE, 1)).toEqual([own, false]) // the only screen is that of the animal, too
  })

  it('is kept when somebody moves it, makes it larger or closes it', async () => {
    const { look, settled } = await start(), window = await look()
    window.setBounds(box(50, 60, 900, 600))
    window.emit('moved')
    await settled()
    const kept = () => JSON.parse(fs.readFileSync(path.join(dir, 'lookWindow.json'), 'utf8')).place
    expect(kept()).toEqual({ ...box(50, 60, 900, 600), isMaximized: false })
    window.setBounds(box(70, 80, 1000, 700))
    window.close()
    await turn()
    await settled()
    expect(kept()).toEqual({ ...box(70, 80, 1000, 700), isMaximized: false })
  })

  it.each([
    ['a session begins', async ({ page }: Program) => { await page.openScene!(ID, SESSION) }], ['the control window closes', async ({ control }: Program) => { control.close(); await turn() }]
  ])('is kept also when %s, on whichever screen it was maximised', async (_, end) => {
    const main = await start(), window = await main.look()
    window.maximize()
    window.bounds = box(1913, -7, 1934, 1054) // Windows has taken it to the other screen as it was
    await end(main)
    await main.settled()
    // Its earlier size is there again when that ends, but on this screen
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'lookWindow.json'), 'utf8')).place).toEqual({ ...box(2704, 264, 1120, 760), isMaximized: true })
  })
})

describe('beside a stimulus', () => {
  it.each([['a session', false], ['a rehearsal', true]])('there is none: it goes when %s begins, before the stimulus is there, and comes no more until that is over', async (_, rehearsal) => {
    const { look, looks, page, scenes, windows } = await start(), window = await look(), before = windows.length
    let isThere = null as boolean | null
    window.once('closed', () => { isThere = scenes().some(one => one !== window && one.isShown) })
    const starting = page.openScene!(ID, { ...SESSION, rehearsal })
    expect(await page.openLook!(maze('A'))).toEqual(NOT_NOW)
    expect(await starting).toEqual(OPEN)
    await turn()
    expect([looks(), isThere, windows.length]).toEqual([[], false, before + 1])
    expect(await page.openLook!(maze('A'))).toEqual(NOT_NOW)
    expect([await page.closeStimulusWindow!(SESSION.experimentFile), await page.openLook!(maze('A'))]).toEqual([true, OPEN])
  })

  it('there is none that was on its way when the session began', async () => {
    const { page, looks } = await start()
    const [pressed, begun] = await Promise.all([page.openLook!(maze('A')), page.openScene!(ID, SESSION)])
    expect([pressed, begun, looks()]).toEqual([NOT_NOW, OPEN, []])
  })

  it('nor one with nothing in it, when what has begun meanwhile is no session, as a walk in the scene designer', async () => {
    const { page, looks } = await start()
    const [pressed] = await Promise.all([page.openLook!(maze('A')), page.openScene!('design:rooms.experiment.json', { design: 'C:\\rooms.experiment.json', rehearsal: true })])
    expect([pressed.isOpen, looks()]).toEqual([false, []])
  })

  it('it goes when a session of v1 begins, too, whose stimulus comes only seconds later, and also if that one does not start', async () => {
    const { look, looks, page } = await start(), window = await look(ROOMS)
    const starting = page.openScene!('design:rooms.experiment.json', { design: 'C:\\rooms.experiment.json' })
    await turn()
    expect([window.isGone, await page.openLook!(ROOMS)]).toEqual([true, NOT_NOW])
    expect([(await starting).isOpen, await page.openLook!(ROOMS), looks().length]).toEqual([false, OPEN, 1])
  })

  it('it is no window of a scene, so that a session can begin, and nothing says that a scene is open', async () => {
    const { look, page } = await start(), told: boolean[] = []
    page.onSceneWindowsChanged!((isOpen: boolean) => told.push(isOpen))
    await look()
    expect([await page.getSceneWindowState!(), await page.shownScene!(), told]).toEqual([{ open: false }, null, []])
    const covered: unknown[] = []
    page.onStimulusCovered!((is: boolean, how: string | null) => covered.push([is, how]))
    expect(await page.openScene!(ID, SESSION)).toEqual(OPEN)
    expect([(await page.shownScene!()).id, covered]).toEqual([ID, []])
  })
})

describe('the end of the program', () => {
  it('takes it along: it goes with the control window, and asks nothing', async () => {
    const { look, looks, control } = await start()
    await look()
    control.close()
    await turn()
    await turn()
    expect([control.isGone, looks()]).toEqual([true, []])
  })

  it('leaves none that was on its way', async () => {
    const { page, control, looks } = await start(), pressed = page.openLook!(maze('A'))
    control.close()
    await Promise.allSettled([pressed])
    await turn()
    expect(looks()).toEqual([])
  })
})
