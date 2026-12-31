// The window of a rehearsal (electron/sceneWindows.cjs): on one screen it opens beside the control window, and its
// page knows by its address what it is. With which PythonCustomScene.vue asks the backend for it runs here from its
// source text. That it never opens beside the window of a session is in sceneWindows.test.ts.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { generateRoutes } from '../../src/scenes/index.js'
import { box, screenAt } from './electronStandIn.ts'
import type { Box } from './electronStandIn.ts'
import { startMain } from './mainProcess.ts'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const LAPTOP = screenAt(1, 0)
const SECOND = screenAt(2, 1920, 2560, 1440)

let dir: string
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-rehearsal-')) })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

/** Opens the scene of an experiment, and gives its window as it is shown */
async function open(given: object, { screens = [LAPTOP], chosen, control = box(448, 136, 1024, 768), id = 'serial_custom_7' }:
  { screens?: typeof LAPTOP[], chosen?: number, control?: Box, id?: string } = {}) {
  const main = await startMain(dir, { screens })
  main.control.setBounds(control)
  const page = main.page()
  if (chosen) page.setPreferredDisplay!(chosen)
  await page.openScene!(id, { config: {}, experimentFile: 'a.py', ...given })
  const [window] = main.scenes()
  window!.painted()
  await main.settled()
  return { window: window!, place: window!.getBounds(), isFull: window!.isFullScreen(), size: (await page.shownScene!()).size }
}

describe('the window of a rehearsal', () => {
  it('opens as that of a session if there are two screens, on the chosen one', async () => {
    for (const [chosen, { bounds }] of [[undefined, SECOND], [1, LAPTOP], [2, SECOND]] as const) {
      for (const rehearsal of [true, false]) {
        fs.rmSync(path.join(dir, 'displayPreference.json'), { force: true })
        expect(await open({ rehearsal }, { screens: [LAPTOP, SECOND], chosen })).toMatchObject({ place: bounds, isFull: true })
      }
    }
  })

  /** How much of the control window lies under the other one, in its width and in its height */
  const covered = (own: Box, control: Box) => [
    Math.max(0, Math.min(own.x + own.width, control.x + control.width) - Math.max(own.x, control.x)),
    Math.max(0, Math.min(own.y + own.height, control.y + control.height) - Math.max(own.y, control.y))]

  it.each([
    ['in the middle of the screen', box(448, 136, 1024, 768)], ['at the left edge', box(0, 0, 1024, 768)],
    ['at the right edge', box(896, 0, 1024, 1040)], ['wide', box(0, 0, 1600, 1040)], ['half beyond the edge', box(-500, 0, 1024, 768)]
  ])('is an ordinary one beside the control window on a single screen: %s', async (_, control) => {
    const { place, isFull } = await open({ rehearsal: true }, { control })
    expect(isFull).toBe(false)
    expect(covered(place, control)).toContain(0)
    expect(place.width).toBeGreaterThanOrEqual(320)
    const area = LAPTOP.workArea
    expect(place.x >= area.x && place.y >= area.y && place.x + place.width <= area.width && place.y + place.height <= area.height).toBe(true)
  })

  it.each([[1920, 1080], [2560, 1440], [1920, 1200], [1280, 1024], [2195, 1235]])(
    'shows a picture of the shape of the screen, %d x %d: a narrower one would show less at its sides than a session', async (width, height) => {
      const { size } = await open({ rehearsal: true }, { screens: [screenAt(1, 0, width, height)], control: box(0, 0, width / 2, 700) })
      expect(Math.abs(size.height - size.width * height / width)).toBeLessThanOrEqual(0.5)
    })

  it('covers a corner of the control window if that fills the screen, but not its title, its menu or its left half', async () => {
    const { place } = await open({ rehearsal: true }, { control: box(-8, -8, 1936, 1056) })
    expect(place.width).toBeGreaterThanOrEqual(320)
    expect(place.x).toBeGreaterThan(960)
    expect(place.y).toBeGreaterThan(200)
  })

  it('of a session covers the only screen, as ever', async () => {
    expect(await open({})).toMatchObject({ place: LAPTOP.bounds, isFull: true, size: { width: 1920, height: 1080 } })
  })
})

it('the page asks the backend for what its window was opened for', async () => {
  const page = fs.readFileSync(path.join(REPO_ROOT, 'src', 'scenes', 'serial', 'PythonCustomScene.vue'), 'utf8')
  const [, reads] = /const rehearsal = (.+)/.exec(page)!
  const [, message] = /request\('experiment_register', (\{[^]+?\}), EXPERIMENT_REGISTER_TIMEOUT_MS\)/.exec(page)!
  const ask = new Function('route', 'experimentFile', 'settings', 'animal', `const rehearsal = ${reads}, rig = null; return ${message}`)
  const experiment = 'serial_custom_experiment_hallway04_experiment.py'
  const asked = []
  for (const [rehearsal, id] of [[true, 'serial_custom_7'], [true, experiment], [false, 'serial_custom_7'], [undefined, experiment]] as const) {
    const { window } = await open({ rehearsal }, { id })
    const router = createRouter({ history: createMemoryHistory(), routes: generateRoutes() })
    await router.push(new URL(window.url).hash.slice(1))
    const route = router.currentRoute.value
    asked.push([route.name, route.params.id, ask(route, { value: 'a.py' }, null, undefined)])
    const settings = { WATER_DURATION_MS: 40 }, animal = { id: 'm12', weight_g: 23.4 }
    expect([ask(route, { value: 'a.py' }, settings, undefined).config, ask(route, { value: 'a.py' }, {}, animal).config]).toEqual([{ settings }, { animal }])
  }
  const what = (rehearsal: boolean) => ({ filename: 'a.py', config: {}, rehearsal })
  expect(asked).toEqual([
    ['custom-serial-scene', 'serial_custom_7', what(true)], ['custom-serial-scene', experiment, what(true)],
    ['custom-serial-scene', 'serial_custom_7', what(false)], ['custom-serial-scene', experiment, what(false)]])
})
