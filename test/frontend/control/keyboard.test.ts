// What a key does in the control window (src/control/keyboard.ts): what was said of it last, by what is on the page. Which presses count is
// tested with src/console/keys.ts.
import { createRenderer, h, KeepAlive, nextTick, provide, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createKeyboard, KEYBOARD, useKeys } from '../../../src/control/keyboard.ts'

describe('a key', () => {
  class Field extends EventTarget { type = 'text'; blur = vi.fn() }
  let window: EventTarget, keyboard: ReturnType<typeof createKeyboard>, stops: () => void
  beforeEach(() => {
    vi.stubGlobal('HTMLInputElement', Field)
    vi.stubGlobal('HTMLTextAreaElement', class {})
    vi.stubGlobal('Element', class {})
    window = new EventTarget()
    keyboard = createKeyboard(() => false)
    stops = keyboard.listen(window as Window)
  })
  afterEach(() => {
    stops()
    vi.unstubAllGlobals()
  })
  let at = 0
  /** A second after the last one; whether something was made of it */
  function press(key: string, more: Partial<KeyboardEvent> = {}, target: EventTarget | null = null): boolean {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, code: `Key${key.toUpperCase()}`, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false, ...more })
    Object.defineProperties(event, { timeStamp: { value: at += 1000 }, ...target && { target: { value: target } } })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  it('does what was said last, for as long as that is on the page', () => {
    const done: string[] = [], frame = keyboard.on({ water: () => done.push('frame'), mark: () => done.push('mark') }), over = keyboard.on({ water: () => done.push('over') })
    press('g', { ctrlKey: true })
    over()
    press('g', { ctrlKey: true })
    press('m')
    expect(done).toEqual(['over', 'frame', 'mark'])
    frame()
    expect(press('m')).toBe(false)
  })

  it('with Ctrl works from a field, a letter alone does not, and Escape leaves it', () => {
    const done: string[] = [], field = new Field()
    keyboard.on({ water: () => done.push('water'), pause: () => done.push('pause') })
    expect([press('g', { ctrlKey: true }, field), press('p', {}, field)]).toEqual([true, false])
    expect(done).toEqual(['water'])
    press('Escape', { code: 'Escape' }, field)
    expect(field.blur).toHaveBeenCalledTimes(1)
    // Unless the field, which hears it before the window, has a use for it itself, as a search that it empties
    stops()
    window.addEventListener('keydown', event => event.preventDefault())
    stops = keyboard.listen(window as Window)
    press('Escape', { code: 'Escape' }, field)
    expect(field.blur).toHaveBeenCalledTimes(1)
  })

  it('that somebody has no use for goes on to the next, the window itself before its parts, and is left to the browser if nobody has', () => {
    const asked: string[] = [], uses = new Set(['frame']), says = (name: string) => ({ escape: () => { asked.push(name); return uses.has(name) } })
    for (const name of ['frame', 'page', 'part of it']) keyboard.on(says(name))
    expect([press('Escape', { code: 'Escape' }), asked.splice(0)]).toEqual([true, ['frame']])
    uses.delete('frame')
    expect([press('Escape', { code: 'Escape' }), asked]).toEqual([false, ['frame', 'part of it', 'page']])
    expect(press('ArrowLeft', { code: 'ArrowLeft' })).toBe(false)
  })

  it('Escape closes a valve that was opened by hand before anything else hears it, from a field too, and is an ordinary key again after that', () => {
    const done: string[] = [], field = new Field(), list = vi.fn()
    let isOpen = true
    window.addEventListener('keydown', list)
    keyboard.on({ escape: () => { done.push('escape'); return true } })
    keyboard.on({ halt: () => { done.push('halt'); return isOpen } })
    expect(press('Escape', { code: 'Escape' }, field)).toBe(true)
    expect([done.splice(0), field.blur.mock.calls.length, list.mock.calls.length]).toEqual([['halt'], 0, 0])
    isOpen = false
    press('Escape', { code: 'Escape' })
    expect([done, list.mock.calls.length]).toEqual([['halt', 'escape'], 1])
  })

  it('is nothing for what is not shown', () => {
    const done: string[] = []
    let isShown = true
    keyboard.on({ mark: () => done.push('frame') })
    keyboard.on({ mark: () => done.push('page') }, () => isShown)
    press('m')
    isShown = false
    press('m')
    isShown = true
    press('m')
    expect(done).toEqual(['page', 'frame', 'page'])
  })

  it('is said by the parts of a page as long as that is shown, and by the last one that came', async () => {
    interface Node { parent: Node | null, children: Node[], isConnected: boolean }
    const createNode = (): Node => ({ parent: null, children: [], get isConnected() { return this === document || this.parent?.isConnected === true } })
    const remove = (node: Node) => { node.parent = null }, insert = (node: Node, parent: Node) => { node.parent = parent }
    const document = createNode(), { createApp } = createRenderer<Node, Node>({
      insert, remove, createElement: createNode, createText: createNode, createComment: createNode, setText() {}, setElementText() {}, patchProp() {}, parentNode: ({ parent }) => parent, nextSibling: () => null,
    })
    const done: string[] = [], isShown = ref(true), isLate = ref(false), says = (name: string) => useKeys({ mark: () => done.push(name) })
    const Late = { setup() { says('late'); return () => h('p') } }
    const Page = { setup() { says('page'); return () => h('main', isLate.value ? h(Late) : 'nothing yet') } }
    const app = createApp({ setup() { provide(KEYBOARD, keyboard); return () => h(KeepAlive, null, { default: () => h(isShown.value ? Page : { render: () => h('aside') }) }) } })
    app.mount(document)
    press('m')
    isShown.value = false
    await nextTick()
    isLate.value = true // on the page that is not shown
    await nextTick()
    press('m')
    isShown.value = true
    await nextTick()
    press('m')
    expect(done).toEqual(['page', 'late'])
    app.unmount()
    press('m')
    expect(done.length).toBe(2)
  })

  it('that the window has used is heard by nothing else: a list would take Ctrl Enter for its own Enter', () => {
    const list = vi.fn()
    window.addEventListener('keydown', list)
    keyboard.on({ run: () => {} })
    expect([press('Enter', { code: 'Enter', ctrlKey: true }), list.mock.calls.length]).toEqual([true, 0])
    expect([press('Enter', { code: 'Enter' }), list.mock.calls.length]).toEqual([false, 1])
  })

  it('that is held down is nobody\u2019s', () => {
    const done: string[] = []
    keyboard.on({ mark: () => done.push('mark') })
    press('m')
    expect(press('m', { repeat: true })).toBe(true)
    expect(done).toEqual(['mark'])
  })
})
