// The real control window on a pretended PC (standIn/), in the state that the address names: page.html#state=running&theme=dark&still.
// Without a state it begins at rest. `data-ready` on the root says that the state is there, with its letters and its pictures; `still`
// lets its time stand, for a picture, and `held` lets it go on only while somebody waits for it (clock.during), for a check. globalThis.hands
// has the pretended PC and the page, for tools and for the console of the browser.
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import type { Component } from 'vue'
import type { Control } from '../../src/control/control.ts'
import ControlWindow from '../../src/control/ControlWindow.vue'
import LookWindow from '../../src/control/look/LookWindow.vue'
import ResultsWindow from '../../src/control/results/ResultsWindow.vue'
import type { Theme } from '../../src/electron.d.ts'
import { clock } from './standIn/clock.ts'
import { loadDesigns } from './standIn/designs.ts'
import { newerLibrary } from './standIn/newerLibrary.ts'
import { createWorld } from './standIn/world.ts'
import type { Hands } from './state.ts'
import { REST, STATES } from './states.ts'
import { drawSystemButtons } from './systemButtons.ts'

const address = new URLSearchParams(location.hash.slice(1)), name = address.get('state') ?? '', state = STATES[name]
if (name && !state) throw new Error(`There is no state ${name}`)
const root = document.documentElement
// Another address is another state, and begins anew
addEventListener('hashchange', () => location.reload())

/** Real time: for what the browser does */
const wait = (ms: number) => new Promise<void>((resolve) => { const from = performance.now(), look = () => performance.now() - from >= ms ? resolve() : requestAnimationFrame(look); look() })

clock.take()
clock.set(REST)
const world = await createWorld()
if (name) localStorage.clear()
const theme = address.get('theme')
world.theme = (theme ?? (name ? 'light' : 'system')) as Theme
if (state?.designs) world.designs = await loadDesigns(state.designs)
await state?.world?.(world)
/** The page has only the timers of clock.ts, and so not the worker of src/console/wake.ts. That which reads the image of a sky it has */
const Real = window.Worker
class OnlySkies {
  constructor(url: URL, options: WorkerOptions) { if (url.href.includes('skyReader')) return new Real(url, options) as unknown as OnlySkies }
  postMessage(): void {}
  terminate(): void {}
}
/** So many images are on their way. Each has a time limit, which would be over at once if a session were played on meanwhile (standIn/runtime.ts) */
let loads = 0
const { fetch } = window
Object.assign(window, {
  electron: world.electron, WebSocket: world.Socket, Worker: OnlySkies,
  fetch: (...asked: Parameters<typeof fetch>) => {
    loads++
    return fetch(...asked).finally(() => { loads-- })
  },
})

await Promise.all(['400 13px Geist', '500 13px Geist', '600 13px Geist', '400 13px "Geist Mono"', '400 30px "Instrument Serif"'].map(font => document.fonts.load(font)))
const app = createApp(ControlWindow)
app.use(createPinia().use(newerLibrary(world)))
const { control } = app.mount('#app') as unknown as { control: Control }
if (!state?.look && !state?.results) drawSystemButtons(() => world.pressX(), () => world.isWindowClosed)

const byKey = (key: string) => document.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)
const there = (key: string): HTMLElement => {
  const found = byKey(key)
  if (!found) throw new Error(`Nothing on the page is called ${key}`)
  return found
}
const hands: Hands = {
  world,
  control,
  async settle() {
    for (let isLate = true; isLate;) {
      isLate = loads > 0
      await wait(12)
    }
  },
  isLoading: () => loads > 0,
  async press(key) {
    await hands.settle()
    const label = /^menu (.*)$/.exec(key)?.[1], target = label ? [...document.querySelectorAll<HTMLElement>('.menu__item')].find(one => one.textContent?.trim().startsWith(label)) : byKey(key)
    if (!target) throw new Error(`Nothing on the page is called ${key}`)
    await wait(460) // what has just come takes no press yet
    clock.advanceTo(clock.now() + 1) // Vue keeps an event from a handler that was attached in the same millisecond, and here time may stand
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    await wait(40)
  },
  async focus(key) {
    await hands.settle()
    const target = there(key).querySelector('input') ?? there(key)
    target.focus()
    if (target instanceof HTMLInputElement) target.setSelectionRange(target.value.length, target.value.length)
  },
  async hover(key) {
    await hands.settle()
    const { left, top, width, height } = there(key).getBoundingClientRect()
    there(key).dispatchEvent(new PointerEvent('pointerenter', { clientX: left + width / 2, clientY: top + height / 2 }))
    const at = clock.now()
    clock.advanceTo(at + 600)
    clock.set(at)
  },
}
Object.assign(globalThis, { hands, clock })

/** The window of Look, or that of the results, in the place of the control window, which has opened it */
async function showOther(page: Component, act: NonNullable<typeof state.look>): Promise<void> {
  app.unmount()
  // So the main process says the theme to every window
  const { matchMedia } = window
  window.matchMedia = query => query !== '(prefers-color-scheme: dark)' || world.theme === 'system' ? matchMedia.call(window, query)
    : Object.assign(new EventTarget(), { matches: world.theme === 'dark', media: query }) as unknown as MediaQueryList
  createApp(page).mount('#app')
  await hands.settle()
  await act(hands)
}
/** ... for a tool, too, that has ended a session here */
async function showResults(act: NonNullable<typeof state.look> = () => {}): Promise<void> {
  if (!world.results) throw new Error('No session has ended: there is no window of its results')
  await showOther(ResultsWindow, act)
}
Object.assign(globalThis, { showResults })

// The window is there before anything happens, as in the program: it hears of the backend, and has read the list
for (let i = 0; i < 100 && (world.backend.isUp ? !control.isConnected.value : control.store.link.state !== 'down'); i++) await wait(5)
await hands.settle()
try {
  await state?.then?.(hands)
} catch (error) {
  console.error(`The state ${name} is not whole:`, error)
}
if (state?.look) {
  if (!world.looked) throw new Error(`Nobody has pressed Look in the state ${name}`)
  await showOther(LookWindow, state.look)
} else if (state?.results) await showResults(state.results)
if (!address.has('still')) {
  if (!address.has('held')) clock.go()
  world.backend.goOn()
  world.v1.runtime.goOn()
}
// What waits for a picture that is being drawn, or for a file that is read, says so
for (let i = 0; i < 600 && document.querySelector('.control [aria-busy="true"]'); i++) await wait(25)
await wait(30)
await Promise.all([...document.images].map(image => image.decode().catch(() => {})))
root.dataset.ready = 'yes'
