// Light or dark (src/designer/ui/context.ts): the designer's own setting in a browser, that of the whole program in the
// program, whose main process keeps it (electron/controlWindow.cjs). A page is stood in for by an event target.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import type { EffectScope } from 'vue'
import { createModel } from '../../../../src/designer/app/model.ts'
import { emptyExperiment } from '../../../../src/designer/core/worlds.ts'
import { createDesignerUi } from '../../../../src/designer/ui/context.ts'
import { memoryFiles } from '../app/fakes.ts'

type Theme = 'system' | 'light' | 'dark'
const settled = () => new Promise(resolve => setImmediate(resolve))

let page: EventTarget, scheme: EventTarget & { matches: boolean }, kept: Map<string, string>, scope: EffectScope
beforeEach(() => {
  page = new EventTarget()
  scheme = Object.assign(new EventTarget(), { matches: false })
  kept = new Map()
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) })
  vi.stubGlobal('matchMedia', (query: string) => (query.includes('dark') ? scheme : Object.assign(new EventTarget(), { matches: false })))
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page))
  vi.spyOn(console, 'warn').mockImplementation(() => {}) // what tidies up when the page goes has no page here
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** What the system, or the program, says of light and dark. */
function says(isDark: boolean) {
  scheme.matches = isDark
  scheme.dispatchEvent(new Event('change'))
}
function open(program?: Parameters<typeof createDesignerUi>[2]) {
  const files = memoryFiles()
  const model = createModel({ files, rapierVersion: '0.14.0', file: emptyExperiment(), after: () => () => {} })
  return scope.run(() => createDesignerUi(model, files, program))!
}
/** The main process with its one setting, which prefers-color-scheme follows; the system itself is light. */
function program(theme: Theme) {
  const chosen: Theme[] = []
  const follow = () => says(theme === 'dark')
  follow()
  return {
    chosen,
    /** Another window chooses. */
    choose(next: Theme) { theme = next; follow() },
    electron: {
      getTheme: async () => theme,
      setTheme: async (next: Theme) => { chosen.push(next); theme = next; follow(); return true },
    },
  }
}

describe('light or dark', () => {
  it('in a browser is what was chosen here, or else what the system says', async () => {
    const ui = open()
    expect([ui.bench.theme, ui.theme.value]).toEqual(['system', 'light'])
    says(true)
    expect(ui.theme.value).toBe('dark')
    ui.bench.theme = 'light'
    expect(ui.theme.value).toBe('light')
  })

  it('in the program is that of the program from the first picture on, whatever was chosen here before', async () => {
    kept.set('designer.workbench', JSON.stringify({ theme: 'light' }))
    const ui = open(program('dark').electron)
    expect(ui.theme.value).toBe('dark')
    await settled()
    expect([ui.bench.theme, ui.theme.value]).toEqual(['dark', 'dark'])
  })

  it('is handed to the program when it is chosen here', async () => {
    const { electron, chosen } = program('system'), ui = open(electron)
    await settled()
    ui.bench.theme = 'dark'
    await settled()
    expect([chosen, ui.theme.value]).toEqual([['dark'], 'dark'])
    // Also where nothing is to be seen of it, and back again
    for (const theme of ['light', 'system', 'light', 'system'] as const) {
      ui.bench.theme = theme
      await settled()
    }
    expect([chosen, ui.theme.value]).toEqual([['dark', 'light', 'system', 'light', 'system'], 'light'])
  })

  it('follows what the control window chooses, at once or when the designer has the focus again', async () => {
    const { electron, chosen, choose } = program('system'), ui = open(electron)
    await settled()
    choose('dark')
    await settled()
    expect([ui.bench.theme, ui.theme.value]).toEqual(['dark', 'dark'])
    choose('light')
    await settled()
    choose('system') // which is light, too: nothing is to be seen of it
    page.dispatchEvent(new Event('focus'))
    await settled()
    expect([ui.bench.theme, ui.theme.value]).toEqual(['system', 'light'])
    expect(chosen).toEqual([]) // or it could undo what is chosen there a moment later
  })
})
