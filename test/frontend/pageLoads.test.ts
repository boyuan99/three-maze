// What a window does when a script of its page does not arrive (src/pageLoads.js).
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { watchPageLoads } from '../../src/pageLoads.js'

const page = { render: () => null }
let kept: Map<string, string>
let load: () => Promise<object>
beforeEach(() => {
  kept = new Map()
  for (const level of ['warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  return () => { vi.restoreAllMocks() }
})

/** A window with a router whose page /scene/a loads as load() says; what it did to itself */
function openWindow() {
  const shown: string[] = [], styles: string[] = []
  const location = { href: '', reload: vi.fn() }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: page }, { path: '/scene/a', component: () => load() }]
  })
  watchPageLoads(router, {
    location,
    sessionStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) },
    document: {
      createElement: () => ({ style: {}, setAttribute() {}, textContent: '' }),
      body: { append: (element: { textContent: string, style: { cssText: string } }) => { shown.push(element.textContent); styles.push(element.style.cssText) } }
    }
  } as never)
  return { location, shown, styles, open: (path: string) => router.push(path).catch(() => {}) }
}

describe('a page whose script does not arrive', () => {
  it('is loaded once more from the beginning, then the window says what happened', async () => {
    load = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
    const first = openWindow()
    await first.open('/scene/a')
    await first.open('/scene/a') // the router tries again before the page goes: that is not the second try
    expect([first.location.href, first.location.reload.mock.calls.length, first.shown]).toEqual(['/scene/a', 1, []])

    const again = openWindow() // the window after the reload: it keeps its sessionStorage
    await again.open('/scene/a')
    expect(again.location.reload).not.toHaveBeenCalled()
    expect(again.shown).toEqual([expect.stringContaining('could not be loaded')])
    expect(again.shown[0]).toContain('Failed to fetch dynamically imported module')
    // Legible in a light window and in a dark one
    expect(again.styles[0]).toMatch(/background: #1a1a1a; color: #ddd/)
  })

  it('may fail again later: each time gets its second try', async () => {
    load = () => Promise.reject(new Error('gone'))
    await openWindow().open('/scene/a')
    load = () => Promise.resolve(page)
    const reloaded = openWindow()
    await reloaded.open('/scene/a')
    expect([reloaded.location.reload.mock.calls.length, reloaded.shown, kept.size]).toEqual([0, [], 0])

    load = () => Promise.reject(new Error('gone'))
    const later = openWindow()
    await later.open('/scene/a')
    expect(later.location.reload).toHaveBeenCalledOnce()
  })
})
