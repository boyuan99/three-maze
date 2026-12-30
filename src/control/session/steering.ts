// The keys of a rehearsal in this window (src/console/drive.js): the arrows, or W, A and D, move the animal, with Shift faster, and after a press
// on the live view the mouse turns it, until Escape. The window of the stimulus has the same, for whoever has gone there.
//
// The arrows steer from everywhere but a list and a field, also when a row of words has the focus, which would go along with them. As long as
// the walker runs they do so only where nothing else wants them; then it gives way. S stays the key of the black stimulus.
import { onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { attachDrive } from '../../console/drive.js'
import { isPanelOpen } from '../../ui/focus.ts'
import { useControl } from '../control.ts'

/** `picture`: that of the live view, or null while there is none. Whether it holds the pointer is what this gives */
export function useSteering(picture: Readonly<Ref<HTMLElement | null>>): Readonly<Ref<boolean>> {
  const { session, store, view, isRunning, isRehearsal } = useControl()
  const holdsPointer = ref(false), isShown = ref(true)

  /** What drive.js takes for the window: it hears the keys there that are meant for the animal */
  const keys = {
    document,
    addEventListener(type: string, hear: (event: any) => void, options: AddEventListenerOptions): void {
      if (type !== 'keydown') return window.addEventListener(type, hear, options)
      const isMeant = ({ key, code, target }: KeyboardEvent) => key === 'Escape' || (code !== 'KeyS' && !isPanelOpen() && !view.asking && !view.closing && !(target as Element).closest?.('[role="listbox"]'))
      window.addEventListener('keydown', (event) => {
        if (!/^Arrow/.test(event.key) || !isMeant(event) || session.value?.status.driver === 'walker') return
        hear(event)
        if (event.defaultPrevented) event.stopPropagation()
      }, { ...options, capture: true })
      window.addEventListener('keydown', (event) => { if (isMeant(event)) hear(event) }, options)
    },
  }

  let detach = () => {}
  const hold = () => { holdsPointer.value = document.pointerLockElement !== null && document.pointerLockElement === picture.value }
  document.addEventListener('pointerlockchange', hold)
  watch(() => isShown.value && isRunning.value && isRehearsal.value ? { mouse: picture.value ?? undefined } : null, (steers, before) => {
    if (steers && before && steers.mouse === before.mouse) return
    detach()
    detach = steers ? attachDrive(keys as unknown as Window, store.drive, steers) : () => {}
  }, { immediate: true, flush: 'post' })
  onActivated(() => { isShown.value = true })
  onDeactivated(() => { isShown.value = false })
  onBeforeUnmount(() => {
    detach()
    document.removeEventListener('pointerlockchange', hold)
  })
  return holdsPointer
}
