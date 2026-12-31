// The windows of the scenes (electron/sceneWindows.cjs), with stand-ins for Electron's windows: one for each scene,
// known to the main process before its page loads, and none beside that of a session. What the page of a window and
// the control window are told of it, where the keyboard goes, and whether the control window lies over the stimulus.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { box, screenAt } from './electronStandIn.ts'
import type { StandInWindow } from './electronStandIn.ts'
import { startMain } from './mainProcess.ts'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-scenes-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const ID = 'serial_custom_experiment_hallway04_experiment.py'
const maze = (name: string) => ({ name, objects: [{ name: 'floor' }], _basePath: 'maze://m0123456789abcdef/' })
const SESSION = { config: maze('Hallway04'), basePath: 'maze://m0123456789abcdef/', experimentFile: 'hallway04_experiment.py' }
const REHEARSAL = { ...SESSION, rehearsal: true }
const OPEN = { isOpen: true, why: '' }
const TWO = [screenAt(1, 0), screenAt(2, 1920)]

/** The program, and what the control window hears of its scene windows */
async function start(screens = TWO) {
  const main = await startMain(dir, { screens })
  main.control.painted()
  const page = main.page()
  const told: boolean[] = []
  page.onSceneWindowsChanged!((isOpen: boolean) => told.push(isOpen))
  const covered: Array<string | null> = []
  page.onStimulusCovered!((is: boolean, how: string | null) => covered.push(is === (how !== null) ? how : `${is}, but ${how}`))
  return { ...main, page, told, covered, pageOf: main.page, last: () => main.scenes().at(-1)!, loadsPages: (at: boolean) => { main.at.isHoldingPages = !at } }
}
/** The window is gone a moment after it was closed */
const gone = (window: StandInWindow) => new Promise<void>(resolve => { window.once('closed', () => resolve()) })

describe('the window of a scene', () => {
  it('is the only one of its scene: a second click brings it to the front, also while it loads', async () => {
    const { page, scenes, loadsPages, last } = await start()
    loadsPages(false)
    const first = page.openScene!('serial_custom_1', { config: maze('A') })
    expect(await page.openScene!('serial_custom_1', { config: maze('Edited') })).toEqual(OPEN)
    last().loaded()
    expect(await first).toEqual(OPEN)
    last().painted()
    page.openScene!('scene1', { config: null })
    last().painted()
    expect(last().isFocused()).toBe(true)
    scenes()[0]!.minimize()
    await page.openScene!('serial_custom_1', { config: maze('A') })
    expect(scenes()[0]!.isVisible()).toBe(true)
    expect(scenes().map(window => [window.url.split('/#/')[1], window.isFocused()])).toEqual([['scene/custom/serial_custom_1', true], ['scene/scene1', false]])
  })

  it.each([
    ['serial_custom_1', 'scene/custom/serial_custom_1'], [ID, `scene/custom/${ID}`], ['hallway', 'scene/hallway']
  ])('%s has its page', async (id, route) => {
    const { page, last } = await start()
    await page.openScene!(id, { config: null })
    expect(last().url).toBe(`http://localhost:5173/#/${route}`)
  })

  it('gives its page its own configuration as soon as the page asks, and no other page any', async () => {
    const { page, pageOf, scenes, control, loadsPages } = await start()
    loadsPages(false)
    page.openScene!('serial_custom_1', { config: maze('A') })
    page.openScene!(ID, SESSION)
    const [other, session] = scenes().map(window => pageOf(window))
    expect(await other!.getSceneConfig!()).toEqual({ sceneName: 'serial_custom_1', config: maze('A'), experimentFile: null, settings: null })
    expect(await session!.getSceneConfig!()).toEqual({ sceneName: ID, config: SESSION.config, experimentFile: SESSION.experimentFile, settings: null })
    expect(await pageOf(control).getSceneConfig!()).toBeNull()
  })

  it('gives the page of a session the settings of this start, also if it is loaded again, and none of an earlier one', async () => {
    const { page, pageOf, last } = await start(), settings = { WATER_DURATION_MS: 40, TRIAL_END_Y: 55 }
    const given = async () => [(await pageOf(last()).getSceneConfig!()).settings, (await page.shownScene!()).settings]
    for (const [begins, expected] of [[{ ...SESSION, settings }, settings], [{ ...REHEARSAL, settings }, settings], [SESSION, null]] as const) {
      await page.openScene!(ID, begins)
      expect([await given(), await given()]).toEqual([[expected, expected], [expected, expected]])
      await page.closeStimulusWindow!('hallway04_experiment.py')
    }
  })

  it('gives the page of a session what was said of the animal, which has run once that says that the backend has begun it', async () => {
    const { page, pageOf, last, scenes } = await start(), subject = { id: 'm12', weight_g: 23.4 }, animals = async () => (await page.getAnimals!()).animals
    await page.keepTypedAnimal!({ values: { id: 'm12' } })
    await page.openScene!('serial_custom_1', { config: maze('A') })
    await page.openScene!(ID, { ...SESSION, subject })
    expect((await pageOf(last()).getSceneConfig!()).animal).toEqual(subject)
    expect(await page.shownScene!()).not.toHaveProperty('subject') // nobody else needs it
    // The start can still fail; and no other window can say so
    pageOf(scenes()[0]!).sessionBegan!()
    page.sessionBegan!()
    expect(await page.getAnimals!()).toEqual({ animals: [], typed: { values: { id: 'm12' } } })
    pageOf(last()).sessionBegan!()
    await vi.waitFor(async () => expect(await page.getAnimals!()).toEqual({ animals: [{ subject, ranAt: expect.any(Number) }], typed: null }))
    // Without one, and in a rehearsal, there is nothing to keep
    for (const given of [{ ...SESSION, subject: null }, { ...REHEARSAL, subject: { id: 'm13' } }]) {
      await page.closeStimulusWindow!('hallway04_experiment.py')
      await page.openScene!(ID, given)
      pageOf(last()).sessionBegan!()
    }
    await page.keepTypedAnimal!({ values: {} }) // which comes after whatever was kept before it
    expect((await animals()).map(({ subject: { id } }: { subject: { id: string } }) => id)).toEqual(['m12'])
  })

  it('counts as open from the click until it is gone, and keeps the displays awake', async () => {
    const { page, at, last, told, loadsPages } = await start()
    loadsPages(false)
    const opened = page.openScene!(ID, SESSION)
    expect([await page.getSceneWindowState!(), told, at.awake.size]).toEqual([{ open: true }, [true], 1])
    last().loaded()
    await opened
    last().close()
    await gone(last())
    expect([await page.getSceneWindowState!(), told, at.awake.size]).toEqual([{ open: false }, [true, false], 0])
  })

  it('has a zoom of its own, goes on in the background, and has no menu with keys that close, load or zoom it', async () => {
    const { page, last } = await start()
    await page.openScene!(ID, SESSION)
    expect(last().options.webPreferences).toMatchObject({ zoomMode: 'isolated', backgroundThrottling: false, nodeIntegration: false, contextIsolation: true })
    expect(last().hasMenu).toBe(false)
  })

  it('goes with its page, if that dies: nothing would be seen in it, and it would be in the way of the next start', async () => {
    const { page, last, told } = await start()
    await page.openScene!(ID, SESSION)
    last().painted()
    last().webContents.forcefullyCrashRenderer()
    await gone(last())
    expect(told).toEqual([true, false])
    expect(await page.openScene!(ID, SESSION)).toEqual(OPEN)
  })

  it('opens for the control window only', async () => {
    const { page, pageOf, scenes, last, control } = await start()
    await page.openScene!('hallway', { config: null })
    for (const other of [pageOf(last()), pageOf(control, { url: 'http://localhost:51730/' })]) {
      expect(await other.openScene!(ID, SESSION)).toEqual({ isOpen: false, why: 'Only the control window opens scenes.' })
    }
    expect(scenes()).toHaveLength(1)
  })
})

describe('while the window of a session or a rehearsal is open', () => {
  const refusal = (what: string) => ({ isOpen: false, why: `The window of a ${what} is open already (hallway04_experiment.py). Close it first.` })

  it.each([['session', SESSION, REHEARSAL], ['rehearsal', REHEARSAL, SESSION]])('no other scene opens: %s', async (what, first, other) => {
    const { page, scenes, last, loadsPages } = await start()
    // A scene without an experiment is in nobody's way
    await page.openScene!('hallway', { config: null })
    loadsPages(false)
    page.openScene!(ID, first)
    const window = last()
    // Also while its page loads: two starts in a row
    for (const [id, given] of [[ID, first], [ID, other], ['serial_custom_2', first], ['scene1', { config: null }]] as const) {
      expect(await page.openScene!(id, given)).toEqual(refusal(what))
    }
    expect([scenes().length, window.isFocused()]).toEqual([2, false])
    window.close()
    await gone(window)
    loadsPages(true)
    expect(await page.openScene!(ID, other)).toEqual(OPEN)
  })

  it('the control window can ask what that window was given, whatever is chosen or started since', async () => {
    const { page, pageOf, last } = await start()
    expect(await page.shownScene!()).toBeNull()
    await page.openScene!('serial_custom_1', { config: maze('A') })
    expect(await page.shownScene!()).toBeNull()
    await page.openScene!(ID, SESSION)
    await page.openScene!('serial_custom_2', { config: maze('Other'), experimentFile: 'other.py', rehearsal: true })
    const shown = { id: ID, ...SESSION, rehearsal: false, settings: null, size: { width: 1920, height: 1080 } }
    expect(await page.shownScene!()).toEqual(shown)
    expect(await pageOf(last()).shownScene!()).toBeNull()
    last().painted()
    last().minimize()
    expect(await page.shownScene!()).toEqual(shown)

    // The first one is gone, and so is what it was given
    await page.closeStimulusWindow!('hallway04_experiment.py')
    expect(await page.shownScene!()).toBeNull()
    await page.openScene!('serial_custom_2', { config: maze('Other'), experimentFile: 'other.py', rehearsal: true })
    expect(await page.shownScene!()).toEqual({ ...shown, id: 'serial_custom_2', config: maze('Other'), basePath: null, experimentFile: 'other.py', rehearsal: true })
  })

  it('it closes by the name of its experiment, and that is answered when it is gone', async () => {
    const { page, pageOf, scenes, last } = await start()
    await page.openScene!('hallway', { config: null })
    await page.openScene!(ID, SESSION)
    // A scene without an experiment is not that of a session without a name
    for (const name of ['hallway01_experiment.py', undefined, null, '']) expect(await page.closeStimulusWindow!(name)).toBe(false)
    expect(await pageOf(last()).closeStimulusWindow!('hallway04_experiment.py')).toBe(false)
    expect(scenes().map(window => window.isGone)).toEqual([false, false])
    const closed = page.closeStimulusWindow!('hallway04_experiment.py').then((was: boolean) => [was, last().isGone])
    expect(await closed).toEqual([true, true])
    expect(await page.openScene!(ID, SESSION)).toEqual(OPEN)
  })
})

describe('a start that fails', () => {
  it('says that the page could not be loaded, and leaves nothing behind', async () => {
    const { page, last, told, at, loadsPages } = await start()
    loadsPages(false)
    const opened = page.openScene!(ID, SESSION)
    last().failed(Object.assign(new Error('ERR_CONNECTION_REFUSED (-102) loading ...'), { code: 'ERR_CONNECTION_REFUSED' }))
    expect(await opened).toEqual({ isOpen: false, why: 'The page of the window could not be loaded (ERR_CONNECTION_REFUSED).' })
    expect([last().isGone, told, at.awake.size, await page.shownScene!()]).toEqual([true, [true, false], 0, null])
    loadsPages(true)
    expect(await page.openScene!(ID, SESSION)).toEqual(OPEN) // at once
  })

  it('or that the window was closed meanwhile', async () => {
    const { page, last, loadsPages } = await start()
    loadsPages(false)
    for (const close of [() => last().close(), () => { page.closeStimulusWindow!('hallway04_experiment.py') }]) {
      const opened = page.openScene!(ID, SESSION)
      close()
      expect(await opened).toEqual({ isOpen: false, why: 'The window was closed before its page was loaded.' })
      expect(await page.getSceneWindowState!()).toEqual({ open: false })
    }
  })
})

describe('the keyboard', () => {
  it.each([['session', SESSION], ['rehearsal', REHEARSAL]])('stays in the control window when a %s opens on another screen', async (_, given) => {
    const { page, last, control } = await start()
    await page.openScene!(ID, given)
    expect([last().isShown, control.isFocused()]).toEqual([false, true])
    last().painted()
    expect([last().isShown, last().isFullScreen(), last().isFocused(), control.isFocused()]).toEqual([true, true, false, true])
  })

  it('goes to a stimulus that opens on the screen of the control window, and to every other scene', async () => {
    for (const [screens, id, given] of [[TWO.slice(0, 1), ID, SESSION], [TWO, 'hallway', { config: null }]] as const) {
      const { page, last, control } = await start([...screens])
      await page.openScene!(id, given)
      last().painted()
      expect([last().isFullScreen(), last().isFocused(), control.isFocused()]).toEqual([true, true, false])
    }
  })

  it('goes to the stimulus if the control window was moved to its screen meanwhile: it would lie over the maze', async () => {
    const { page, last, control } = await start()
    await page.openScene!(ID, SESSION)
    control.setBounds(box(2000, 100, 1024, 768))
    last().painted()
    expect([last().isFocused(), control.isFocused()]).toEqual([true, false])
  })
})

describe('the control window over the stimulus', () => {
  it('on one screen: it says so when it comes to the front, and when it no longer hides the maze', async () => {
    const { page, last, control, covered } = await start(TWO.slice(0, 1))
    expect(await page.showStimulus!()).toBe(false)
    await page.openScene!(ID, SESSION)
    control.setBounds(control.bounds) // the stimulus is not to be seen yet
    last().painted()
    expect(covered).toEqual([])
    control.focus()
    control.setBounds(box(300, 200, 1024, 768))
    expect(covered).toEqual(['covered'])
    expect(await page.showStimulus!()).toBe(true)
    expect([covered, last().isFocused()]).toEqual([['covered', null], true])
    control.focus()
    control.minimize()
    control.restore()
    control.focus()
    expect(covered).toEqual(['covered', null, 'covered', null, 'covered'])
    last().close()
    await gone(last())
    expect(covered).toEqual(['covered', null, 'covered', null, 'covered', null])
  })

  it('counts the scene designer too: it can be dragged over the stimulus, or open on the only screen', async () => {
    const { page, scenes, control, covered } = await start(TWO.slice(0, 1))
    await page.openScene!(ID, SESSION)
    const stimulus = scenes().at(-1)!
    stimulus.painted()
    await page.openDesigner!()
    const designer = scenes().find(({ url }) => url.includes('/#/designer'))!
    designer.show()
    expect(covered).toEqual(['covered'])
    designer.setBounds(box(1920, 0, 1280, 800))
    expect(covered).toEqual(['covered', null])
    designer.setBounds(box(300, 200, 1280, 800))
    control.focus() // both lie over it now
    control.minimize()
    expect(covered).toEqual(['covered', null, 'covered'])
    designer.destroy()
    await gone(designer)
    expect(covered).toEqual(['covered', null, 'covered', null])
  })

  it('tells one from the other, also where the stimulus is minimised under it and comes back there', async () => {
    const { page, last, control, covered } = await start(TWO.slice(0, 1))
    await page.openScene!(ID, SESSION)
    last().painted()
    control.focus()
    last().minimize()
    control.setBounds(box(300, 200, 1024, 768)) // changes nothing for the animal
    last().restore() // which brings it to the front
    control.focus()
    expect(covered).toEqual(['covered', 'minimised', 'covered', null, 'covered'])
  })

  it('on two: when it is moved over it, and not where only its invisible edge is', async () => {
    const { page, last, control, covered } = await start()
    control.setBounds(box(-7, -7, 1934, 1054)) // maximised
    await page.openScene!(ID, SESSION)
    last().painted()
    expect(covered).toEqual([])
    control.setBounds(box(1500, 100, 1024, 768))
    expect(covered).toEqual(['covered'])
    control.setBounds(box(200, 100, 1024, 768))
    expect(covered).toEqual(['covered', null])
  })

  it.each([['one screen', TWO.slice(0, 1)], ['two', TWO]])('on %s: a stimulus that is minimised is hidden as well, until it is back', async (_, screens) => {
    const { page, last, control, covered } = await start([...screens])
    await page.openScene!(ID, SESSION)
    expect(covered).toEqual([]) // it is not shown yet
    last().painted()
    last().minimize()
    expect(covered).toEqual(['minimised'])
    control.focus()
    expect(await page.showStimulus!()).toBe(true)
    expect([covered.at(-1), last().isVisible()]).toEqual([null, true])
    last().minimize()
    last().close()
    await gone(last())
    expect(covered.slice(-2)).toEqual(['minimised', null])
  })

  it.each([['covered'], ['minimised']])('is told to a page that comes later, such as one that is loaded again: %s', async (how) => {
    const { page, last, control, pageOf } = await start(TWO.slice(0, 1))
    await page.openScene!(ID, SESSION)
    last().painted()
    control.focus()
    if (how === 'minimised') last().minimize()
    const later: unknown[] = [], none: unknown[] = [], other: unknown[] = []
    pageOf(control).onStimulusCovered!((...told: unknown[]) => none.push(told))() // which listens no more at once
    pageOf(last()).onStimulusCovered!((...told: unknown[]) => other.push(told))
    pageOf(control).onStimulusCovered!((...told: unknown[]) => later.push(told))
    await vi.waitFor(() => expect(later).toEqual([[true, how]]), { interval: 1 })
    expect([none, other]).toEqual([[], []])
    expect(await pageOf(last()).showStimulus!()).toBe(false)
  })

  it('a stimulus on another screen comes to the front there without the keyboard', async () => {
    const { page, last, control } = await start()
    await page.openScene!(ID, SESSION)
    last().painted()
    last().minimize()
    expect(await page.showStimulus!()).toBe(true)
    expect([last().isVisible(), last().sent.at(-1), control.isFocused()]).toEqual([true, ['on top', null], true])
  })

  it('but that of a rehearsal with it: whoever asks for it wants to move the animal there', async () => {
    const { page, last, control } = await start()
    await page.openScene!(ID, { ...SESSION, rehearsal: true })
    last().painted()
    control.focus()
    expect(await page.showStimulus!()).toBe(true)
    expect([last().isFocused(), control.isFocused()]).toEqual([true, false])
  })
})
