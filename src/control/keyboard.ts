// The keys of the window: one place that hears them, by the rules of src/console/keys.ts, and tells whoever has said what a key does.
//
//   useKeys({ view: () => toggle('view'), escape: () => letGo() })     in the setup of a component, as long as it is on the page
//
// The names are those of KEYS there; `action` is one that the experiment offers, by its place. If several have said it, the one that came
// last does it. `escape` and `arrow` answer whether there was something to do: first the window is asked (attach.ts), whose question and
// whose start that can be cancelled come before everything on a page, and then the parts, the last one first. What a key does in a field, a
// list or a chart is the matter of that part: it hears its keys first, and says preventDefault() to those that it has used. Only `halt` comes before
// all of that, also from a field and over an open menu: Escape closes a valve that somebody has opened by hand. It answers as `escape` does.
import { getCurrentInstance, inject, onBeforeMount, onBeforeUnmount } from 'vue'
import type { InjectionKey } from 'vue'
import { createKeys } from '../console/keys.ts'
import type { KeyAct, KeyName, Where } from '../console/keys.ts'
import { isPanelOpen } from '../ui/focus.ts'

export type KeyActs = Partial<Record<KeyName, (event: KeyboardEvent) => unknown>> & { action?(index: number): unknown, halt?(): boolean, escape?(): boolean, arrow?(event: KeyboardEvent): boolean }

/** What takes text: there a letter is a letter */
export const isField = (target: EventTarget | null): boolean => (target instanceof HTMLInputElement && target.type !== 'button') || target instanceof HTMLTextAreaElement

export function createKeyboard(isRehearsal: () => boolean) {
  /** The window itself, which has said it before its parts were there, and these in the order in which they came */
  const keys = createKeys(), all: Array<{ acts: KeyActs, isShown(): boolean }> = []
  const whereOf = ({ target }: KeyboardEvent): Where =>
    ({ isField: isField(target), isCovered: isPanelOpen(), isRehearsal: isRehearsal(), isOnButton: target instanceof Element && target.closest('button') !== null })

  /** Whether somebody has used it, so that nothing else is made of the key */
  function act({ name, index }: KeyAct, event: KeyboardEvent): boolean {
    if (!name) return true
    const said = all.filter(one => one.acts[name] && one.isShown()).map(({ acts }) => acts)
    const inTurn = [...said.slice(0, 1), ...said.slice(1).reverse()], last = said.at(-1)
    if (name === 'escape') return inTurn.some(acts => acts.escape!())
    if (name === 'arrow') return inTurn.some(acts => acts.arrow!(event))
    if (name === 'action') last?.action!(index)
    else last?.[name]!(event)
    return last !== undefined
  }
  function first(event: KeyboardEvent): void {
    if (event.key === 'Escape' && all.some(({ acts, isShown }) => acts.halt && isShown() && acts.halt())) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    const what = keys.first(event, whereOf(event))
    if (!what || !act(what, event)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  function last(event: KeyboardEvent): void {
    const where = whereOf(event), what = keys.last(event, where, event.defaultPrevented)
    if (what && act(what, event)) event.preventDefault()
    // A field that has no use for it itself is left
    if (event.key === 'Escape' && where.isField && !where.isCovered && !event.defaultPrevented) (event.target as HTMLElement).blur()
  }

  return {
    /** Returns what ends it. While what has said it is not shown its keys do nothing */
    on(acts: KeyActs, isShown = () => true): () => void {
      const one = { acts, isShown }
      all.push(one)
      return () => { all.splice(all.indexOf(one), 1) }
    },
    /** Whether a press on the button of a step counts, or is the same as the one before, by its button or its key */
    click: (step: string, at: number): boolean => keys.click(step, at),
    listen(to: Window): () => void {
      to.addEventListener('keydown', first, true)
      to.addEventListener('keydown', last)
      return () => {
        to.removeEventListener('keydown', first, true)
        to.removeEventListener('keydown', last)
      }
    },
  }
}
export type Keyboard = ReturnType<typeof createKeyboard>

export const KEYBOARD: InjectionKey<Keyboard> = Symbol('the keys of the control window')
export function useKeyboard(): Keyboard {
  const keyboard = inject(KEYBOARD)
  if (!keyboard) throw new Error('useKeyboard() outside the control window')
  return keyboard
}
export function useKeys(acts: KeyActs): void {
  const keyboard = useKeyboard(), own = getCurrentInstance()!
  let end = () => {}
  // The page that is not shown stays alive, and parts of it come and go meanwhile. But it is not in the document
  onBeforeMount(() => { end = keyboard.on(acts, () => own.vnode.el?.isConnected === true) })
  onBeforeUnmount(() => end())
}
