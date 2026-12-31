// The keys of a rehearsal in this window (src/console/drive.js): the arrows, or W, A and D, move the animal, with Shift faster. The window of the
// stimulus has the same, and the mouse, for whoever has gone there: a press on the live view leads to it (LivePicture.vue).
//
// The arrows steer from everywhere but a list and a field, also when a row of words has the focus, which would go along with them. As long as
// the walker runs they do so only where nothing else wants them; then it gives way. S stays the key of the black stimulus.
import { onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { attachDrive } from '../../console/drive.js'
import { isPanelOpen } from '../../ui/focus.ts'
import { useControl } from '../control.ts'

export function useSteering(): void {
  const { session, store, view, isRunning, isRehearsal } = useControl()
  const isShown = ref(true)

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
  watch(() => isShown.value && isRunning.value && isRehearsal.value, (steers) => {
    detach()
    detach = steers ? attachDrive(keys as unknown as Window, store.drive) : () => {}
  }, { immediate: true })
  onActivated(() => { isShown.value = true })
  onDeactivated(() => { isShown.value = false })
  onBeforeUnmount(() => { detach() })
}
