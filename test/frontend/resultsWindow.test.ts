// The window of the results (electron/resultsWindow.cjs), with stand-ins for Electron's windows: who opens it and when, that it is never there beside a stimulus, what
// its page is told, and where a note goes that is written there. What it has in common with the window of Look (electron/sideWindow.cjs), such as its place, is
// tested there (lookWindow.test.ts). What its page does, test/control/hands/results.mjs and the scenario `window` of the end-to-end bench show.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screenAt } from './electronStandIn.ts'
import type { StandInWindow } from './electronStandIn.ts'
import { RIG, startMain } from './mainProcess.ts'

let dir: string
let settled = async () => {}
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-results-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(async () => {
  vi.useRealTimers()
  await settled()
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const SESSION = { config: { name: 'Hallway04', objects: [] }, experimentFile: 'hallway04_experiment.py' }, ID = 'serial_custom_experiment_hallway04_experiment.py'
const toldOf = (sessionId: string, note?: string) => ({ record: { sessionId, ...note && { note } }, waterShutAt: null })
const turn = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)) }

async function start(options: Parameters<typeof startMain>[1] = {}) {
  const main = await startMain(dir, { screens: [screenAt(1, 0), screenAt(2, 1920)], ...options }), page = main.page()
  main.control.painted()
  settled = main.settled
  const all = () => main.windows.filter(({ url, isGone }) => url.endsWith('#/results') && !isGone)
  /** A press on a line of the list, until the window is seen */
  async function open(given = 'the first', isAsked = true): Promise<StandInWindow> {
    expect(await page.openResults!(given, toldOf(given), isAsked)).toBe(true)
    const [window] = all()
    window!.painted()
    return window!
  }
  /** What its page hears */
  function heard(window: StandInWindow): unknown[] {
    const those: unknown[] = []
    main.page(window).onResults!((what: unknown) => those.push(what))
    return those
  }
  return { ...main, page, pageOf: main.page, all, open, heard }
}
type Program = Awaited<ReturnType<typeof start>>
const begins = ({ page }: Program, rehearsal = false) => page.openScene!(ID, { ...SESSION, rehearsal })

describe('the window of the results', () => {
  it('is an ordinary one, whose page has no Node and leads nowhere, in the colour of the theme', async () => {
    const { open, nativeTheme } = await start({ mode: 'rig' }), window = await open()
    expect(window.options).toMatchObject({ minWidth: 720, minHeight: 480, show: false, backgroundColor: '#FBFBFA', webPreferences: { nodeIntegration: false, contextIsolation: true, zoomMode: 'isolated' } })
    expect(['parent', 'modal', 'frame', 'titleBarStyle', 'skipTaskbar', 'alwaysOnTop'].filter(name => name in window.options)).toEqual([])
    const goTo = (url: string) => { const event = { url, isHeld: false, preventDefault() { this.isHeld = true } }; window.webContents.emit('will-navigate', event); return event.isHeld }
    expect([window.url, window.webContents.opens({ url: 'https://example.com' }), goTo('https://example.com'), goTo(`${RIG}/#/results`)]).toEqual([`${RIG}/#/results`, { action: 'deny' }, true, false])
    nativeTheme.themeSource = 'dark'
    expect(window.colours.at(-1)).toBe('#131211')
  })

  it('takes the keyboard for whoever has pressed something for it, and from nobody when it comes by itself, but lies in front', async () => {
    const { open, control } = await start()
    control.focus()
    const window = await open('the first', false)
    expect([window.isVisible(), window.isFocused(), control.isFocused(), window.sent.at(-1)]).toEqual([true, false, true, ['on top', null]])
    await open('the second')
    expect(window.isFocused()).toBe(true)
  })

  it('shows another session in the same window, and what has changed of the one that is there, to its own page alone', async () => {
    const { open, heard, all, page, control } = await start(), window = await open('the first'), its = heard(window), others = heard(control)
    await turn()
    page.tellResults!(toldOf('the first', 'Ran well'))
    await open('the second')
    page.tellResults!(toldOf('the second'), 'the second, with its steps')
    expect([its, others, all()]).toEqual([[
      { given: 'the first', told: toldOf('the first') }, { told: toldOf('the first', 'Ran well') }, { given: 'the second', told: toldOf('the second') }, { given: 'the second, with its steps', told: toldOf('the second') }
    ], [], [window]])
    // A page that comes late hears all of it as it is by now
    const late = heard(window)
    await turn()
    expect(late).toEqual([{ given: 'the second, with its steps', told: toldOf('the second') }])
  })

  it('opens for the page of the control window alone, and is closed by it, by its own page, or by its X, of which the first hears', async () => {
    const { open, all, pageOf, page, control, scenes } = await start(), told: string[] = []
    page.onResultsClosed!(() => told.push('closed'))
    await page.openScene!('hallway', { config: null })
    for (const other of [pageOf(scenes()[0]!), pageOf(control, { url: 'https://example.com/' })]) expect(await other.openResults!('A', toldOf('A'), true)).toBe(false)
    expect(all()).toEqual([])
    for (const end of [(window: StandInWindow) => window.close(), (window: StandInWindow) => pageOf(window).closeResults!(), (window: StandInWindow) => window.webContents.forcefullyCrashRenderer()]) {
      const window = await open()
      pageOf(scenes()[0]!).closeResults!()
      expect(await pageOf(window).openResults!('A', toldOf('A'), true)).toBe(false)
      expect(all()).toEqual([window])
      end(window)
      await turn()
      expect([all(), control.isGone]).toEqual([[], false])
    }
    expect(told).toEqual(['closed', 'closed', 'closed'])
    await open()
    page.closeResults!() // its rehearsal was deleted
    await turn()
    expect(all()).toEqual([])
  })

  it('goes with the control window, and never by itself on the screen of the animal', async () => {
    const { open, all, control, page } = await start()
    page.setPreferredDisplay!(1)
    expect((await open()).bounds.x).toBeGreaterThanOrEqual(1920)
    control.close()
    await turn()
    expect(all()).toEqual([])
  })

  it('can have a file shown in its folder, as the control window can', async () => {
    const { open, pageOf, opened, scenes, page } = await start(), file = path.join(dir, 'a session.txt')
    fs.writeFileSync(file, '')
    await page.openScene!('hallway', { config: null })
    expect([await pageOf(await open()).showSessionFile!(file), await pageOf(scenes()[0]!).showSessionFile!(file), opened]).toEqual([true, false, [file]])
  })
})

describe('beside a stimulus', () => {
  it.each([['a session', false], ['a rehearsal', true]])('there is none: it goes when %s begins, and the results of that one come once its stimulus has gone', async (_, rehearsal) => {
    const program = await start(), { open, all, page } = program, window = await open()
    expect((await begins(program, rehearsal)).isOpen).toBe(true)
    await turn()
    expect(window.isGone).toBe(true)
    // The control window hears of the end before the stimulus has gone
    expect(await page.openResults!('the next', toldOf('the next'), false)).toBe(true)
    await turn()
    expect(all()).toEqual([])
    page.tellResults!(toldOf('the next', 'Ran well'))
    await page.closeStimulusWindow!(SESSION.experimentFile)
    await vi.waitFor(() => expect(all()).toHaveLength(1))
    const [next] = all(), its = program.heard(next!)
    next!.painted()
    await turn()
    expect([next!.isVisible(), its]).toEqual([true, [{ given: 'the next', told: toldOf('the next', 'Ran well') }]])
  })

  it('there is none that was on its way, nor one that waited, when the next session begins', async () => {
    const program = await start(), { all, page } = program
    const [, begun] = await Promise.all([page.openResults!('A', toldOf('A'), true), begins(program)])
    await turn()
    expect([begun.isOpen, all()]).toEqual([true, []])
    await page.openResults!('A', toldOf('A'), false)
    await Promise.all([page.closeStimulusWindow!(SESSION.experimentFile), turn().then(() => begins(program))])
    await turn()
    expect(all()).toEqual([])
  })

  it('nothing opens when a stimulus goes for which nobody has asked for results', async () => {
    const program = await start()
    await begins(program)
    await program.page.closeStimulusWindow!(SESSION.experimentFile)
    await turn()
    expect(program.all()).toEqual([])
  })
})

describe('a note that is written there', () => {
  it('goes through the page of the control window, whose answer comes back', async () => {
    const { open, page, pageOf } = await start(), asked: unknown[] = [], own = pageOf(await open())
    page.onSaidInResults!(async (...said: unknown[]) => { asked.push(said); return said[1] === 'Too long' ? 'It is not kept' : '' })
    expect([await own.sayInResults!('the first', 'Ran well'), await own.sayInResults!('the first', 'Too long'), await page.sayInResults!('the first', 'Not from here')]).toEqual(['', 'It is not kept', false])
    expect(asked).toEqual([['the first', 'Ran well'], ['the first', 'Too long']])
  })

  it('is said not to be kept if that page does not answer', async () => {
    const { open, pageOf } = await start(), own = pageOf(await open())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const answer = own.sayInResults!('the first', 'Ran well')
    await vi.advanceTimersByTimeAsync(5000)
    expect(await answer).toBe(false)
  })
})
