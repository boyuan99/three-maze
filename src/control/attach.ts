// What the window hears besides the pages: which keys do what on both of them, where the pointer is, who has the keyboard, and where a
// press leaves it.
import { isShown, toggleModule } from '../console/modules.ts'
import { isPanelOpen } from '../ui/focus.ts'
import type { Control } from './control.ts'
import { isField } from './keyboard.ts'
import type { Keyboard } from './keyboard.ts'
import { followPointer, takesPress } from './press.ts'

/** What a press of the mouse must not give the keyboard to: else the next space bar would press it again, and an arrow key would go
 *  along a row of words and not move the animal in a rehearsal */
const KEEPS_FOCUS = '[data-keeps-focus], .words button, .menu-button'

/** To be called before anything is on the page: then what the window says of a key comes before what its parts say (keyboard.ts) */
export function attachWindow(control: Control, keyboard: Keyboard): () => void {
  const { view, steps, session, isRunning } = control
  /** Presses a button for its key. Of two that show the same one nobody could say which was meant */
  function press(selector: string, { timeStamp }: KeyboardEvent): void {
    const [button, ...others] = document.querySelectorAll<HTMLButtonElement>(`.control ${selector}:not(:disabled)`)
    if (button && !others.length && takesPress(button, false, timeStamp)) button.click()
  }
  const listeners = new AbortController(), { signal } = listeners
  const listen = <K extends keyof WindowEventMap>(type: K, hear: (event: WindowEventMap[K]) => void) => window.addEventListener(type, hear, { signal })

  listen('resize', control.onResize)
  listen('mousedown', (event) => {
    const target = event.target as Element, { activeElement: field } = document
    if (target.closest?.(KEEPS_FOCUS)) event.preventDefault()
    // An empty note is left by a press on a step: the next letter is meant for the steps
    if (target.closest?.('.step') && field instanceof HTMLInputElement && field.dataset.key === 'note' && !field.value.trim()) field.blur()
  })
  // A file that is dropped where nothing takes it would be shown in the place of this page
  for (const type of ['dragover', 'drop'] as const) {
    listen(type, (event) => {
      if (event.defaultPrevented) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
    })
  }
  // The stimulus or another program may have the keyboard: then no key works here, and the page says so
  view.hasKeyboard = document.hasFocus()
  listen('focus', () => { view.hasKeyboard = true })
  listen('blur', () => { view.hasKeyboard = false })
  // While the caret is in a field the letters of the steps are faint
  const tellWriting = () => { document.documentElement.toggleAttribute('data-writing', isField(document.activeElement)) }
  listen('focusin', tellWriting)
  listen('focusout', () => { setTimeout(tellWriting, 0) })
  // What takes the keyboard from an open menu or from the list of keys comes before them, such as the question of the X. They go, else they
  // would lie over it and keep every key for themselves
  listen('focusin', ({ target }) => {
    if (!isPanelOpen() || (target as Element).closest('.popover, .dialog')) return
    control.isKeyListOpen.value = false
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })) // as a press beside a menu does
  })

  const ends = [
    followPointer(document),
    keyboard.on({
      run: event => press('[data-main]', event), help: () => { control.isKeyListOpen.value = true }, experiments: () => control.goTo('experiments'), serial: () => control.goTo('serial'),
      end: () => control.askEnd(), endNow: event => press('[data-key="end"]', event),
      water: () => steps.water(), back: () => steps.back(), pause: () => steps.pause(), black: () => steps.black(), mark: () => steps.mark(),
      action: (index) => {
        const name = session.value?.status.actions[index]?.name
        if (name) void steps.action(name)
      },
      // The field of the note is on the page of the experiments
      note: () => {
        if (!isRunning.value || view.asking || view.closing) return
        view.page = 'experiments'
        void control.focus('note')
      },
      // So are the settings, in the modules of the session; those of the next one stand below its animal
      settings: () => {
        const next = control.rest.start.fields.value[0]
        if (!session.value && next) {
          view.page = 'experiments'
          void control.focus(`start ${next.name}`)
          return
        }
        const first = session.value?.status.settings[0]
        if (!isRunning.value || view.asking || view.closing || !first) return
        if (!isShown(view.modules, 'settings')) view.modules = toggleModule(view.modules, 'settings')
        control.openList('console')
        void control.focus(`field ${first.name}`)
      },
      escape() {
        if (view.asking) control.keep()
        else if (session.value?.state === 'starting') void control.cancel()
        else return false
        return true
      },
      /** Between the two answers */
      arrow({ key }) {
        const to = view.asking && ({ ArrowLeft: 'end', ArrowRight: 'keep' } as Record<string, string>)[key]
        if (to) void control.focus(to)
        return !!to
      },
    }),
  ]
  return () => {
    listeners.abort()
    document.documentElement.removeAttribute('data-writing')
    for (const end of ends) end()
  }
}
