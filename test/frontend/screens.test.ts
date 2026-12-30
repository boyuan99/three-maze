// The screens as the pages are told of them, and the one on which a stimulus opens (electron/screens.cjs): the one
// that a person has chosen, else one that the control window is not on.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { box, screenAt } from './electronStandIn.ts'
import type { Screen } from './electronStandIn.ts'
import { startMain } from './mainProcess.ts'

let dir: string
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-screens-')) })
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})
const PREFERENCE = 'displayPreference.json'
const MAIN = screenAt(11, 0), LEFT = screenAt(22, -1920), RIGHT = screenAt(33, 1920, 2560, 1440)

/** The program on these screens, with the control window on one of them */
async function start(screens: Screen[], own = screens[0]!) {
  const main = await startMain(dir, { screens })
  if (own !== screens[0]) main.control.setBounds(box(own.bounds.x + 200, 100, 1024, 768))
  return { main, page: main.page() }
}
/** The id of the screen that a start would take, and of the one that it does take */
async function opensOn({ main, page }: Awaited<ReturnType<typeof start>>) {
  const { id } = await page.stimulusDisplay!()
  await page.openScene!('serial_custom_1', { config: {}, experimentFile: 'a.py' })
  const { x, y } = main.scenes().at(-1)!.options
  expect(main.at.displays.find(screen => screen.id === id)!.bounds).toMatchObject({ x, y })
  return id
}

describe('a page is told of each screen', () => {
  it('its name, its place, its rate, and whether it is the main one or that of the page\'s window', async () => {
    const { main, page } = await start([MAIN, { ...LEFT, label: undefined as never, displayFrequency: 144 }])
    const main1 = { id: 11, name: 'Screen 11', isPrimary: true, isOwn: true, bounds: MAIN.bounds, displayFrequency: 60, scaleFactor: 1, pixels: { width: 1920, height: 1080 } }
    const left = { ...main1, id: 22, name: '', isPrimary: false, isOwn: false, bounds: LEFT.bounds, displayFrequency: 144 }
    expect(await page.getDisplays!()).toEqual([main1, left])
    expect(await page.stimulusDisplay!()).toEqual(left)
    await page.openScene!('serial_custom_1', { config: {}, experimentFile: 'a.py' })
    const own = (await main.page(main.scenes()[0]).getDisplays!()).map(({ id, isOwn }: { id: number, isOwn: boolean }) => [id, isOwn])
    expect(own).toEqual([[11, false], [22, true]])
  })

  it.each([
    [[3840, 2160], 1.75, [2195, 1235]], [[3840, 2160], 2.25, [1707, 960]], [[1920, 1080], 1.25, [1536, 864]], [[1366, 768], 1.5, [911, 512]],
    [[2560, 1440], 1.75, [1463, 823]], [[3840, 2160], 1.7999999523162842, [2134, 1200]], [[1920, 1200], 1, [1920, 1200]]
  ] as const)('its real pixels, %j at a scaling of %f', async ([width, height], scaleFactor, [wide, high]) => {
    const { page } = await start([screenAt(1, 0, wide, high, { scaleFactor })])
    expect((await page.getDisplays!())[0].pixels).toEqual({ width, height })
  })

  it('when one comes, goes or changes, and when the control window is on another one, until it no longer listens', async () => {
    const { main, page } = await start([MAIN])
    const told: string[][] = []
    const end = page.onDisplaysChanged!((displays: Array<{ id: number, isOwn: boolean }>) => {
      told.push(displays.map(({ id, isOwn }) => `${id}${isOwn ? ' own' : ''}`))
    })
    main.at.displays = [MAIN, LEFT]
    main.screen.emit('display-added')
    main.control.setBounds(box(300, 200, 1024, 768)) // on the same screen: nobody is told
    main.control.setBounds(box(-1500, 200, 1024, 768))
    main.screen.emit('display-metrics-changed')
    main.at.displays = [MAIN]
    main.screen.emit('display-removed')
    expect(told).toEqual([['11 own', '22'], ['11', '22 own'], ['11', '22 own'], ['11 own']])
    end()
    main.screen.emit('display-added')
    expect(told).toHaveLength(4)
  })
})

describe('a stimulus opens', () => {
  it.each([
    ['on the only one', [MAIN], MAIN, null, 11],
    ['on the one that the control window is not on', [MAIN, LEFT], MAIN, null, 22],
    ['on the main one if the control window is on the other', [MAIN, LEFT], LEFT, null, 11],
    ['on one of the others if there are more', [MAIN, LEFT, RIGHT], LEFT, null, 11],
    ['on the one that a person has chosen', [MAIN, LEFT, RIGHT], MAIN, 33, 33],
    ['on the chosen one also if the control window is there', [MAIN, LEFT], LEFT, 22, 22],
    ['as without a choice if the chosen one is gone', [MAIN, LEFT], MAIN, 33, 22],
    ['on the only one that is left', [MAIN], MAIN, 33, 11]
  ] as const)('%s', async (_, screens, own, chosen, expected) => {
    if (chosen) fs.writeFileSync(path.join(dir, PREFERENCE), JSON.stringify({ displayId: chosen }))
    expect(await opensOn(await start([...screens], own))).toBe(expected)
  })

  it('on another one as soon as the screens change', async () => {
    const running = await start([MAIN, LEFT])
    running.page.setPreferredDisplay!(22)
    running.main.at.displays = [MAIN, RIGHT] // the chosen one is pulled out
    expect((await running.page.stimulusDisplay!()).id).toBe(33)
    running.main.at.displays = [MAIN, RIGHT, LEFT] // and comes back
    expect(await opensOn(running)).toBe(22)
  })
})

describe('the choice of a person', () => {
  it('is kept for the next start, and nothing is stored without one', async () => {
    const { main, page } = await start([MAIN, LEFT])
    await page.getDisplays!()
    await opensOn({ main, page })
    await main.settled()
    expect([await page.getPreferredDisplay!(), fs.existsSync(path.join(dir, PREFERENCE))]).toEqual([null, false])
    page.setPreferredDisplay!(22)
    page.setPreferredDisplay!('11') // the value of a list of the page
    await main.settled()
    expect(await page.getPreferredDisplay!()).toBe(11)
    expect(JSON.parse(fs.readFileSync(path.join(dir, PREFERENCE), 'utf8'))).toEqual({ displayId: 11 })
    expect(await (await start([MAIN, LEFT])).page.getPreferredDisplay!()).toBe(11)
  })

  it('is made in the control window only, and is a screen', async () => {
    const { main, page } = await start([MAIN, LEFT])
    await page.openScene!('hallway', { config: null })
    main.page(main.scenes()[0]).setPreferredDisplay!(22)
    for (const none of [null, undefined, 'left', NaN]) page.setPreferredDisplay!(none)
    expect(await page.getPreferredDisplay!()).toBeNull()
  })

  it('counts for nothing if its file is damaged', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const text of ['{"displayId":', '{"displayId":null}', '{}']) {
      fs.writeFileSync(path.join(dir, PREFERENCE), text)
      expect(await (await start([MAIN, LEFT])).page.getPreferredDisplay!(), text).toBeNull()
    }
  })
})

it('a page can check its frame clock against the screen of its window', async () => {
  const { main, page } = await start([MAIN, { ...LEFT, displayFrequency: 144 }])
  await page.openScene!('serial_custom_1', { config: {}, experimentFile: 'a.py' })
  const about = { isPrimary: false, displayFrequency: 144, primaryDisplayFrequency: 60, displayCount: 2, id: 22, label: 'Screen 22', scaleFactor: 1, bounds: LEFT.bounds }
  expect(await main.page(main.scenes()[0]).getWindowDisplayInfo!()).toEqual(about)
  expect(await page.getWindowDisplayInfo!()).toMatchObject({ isPrimary: true, displayFrequency: 60 })
})
