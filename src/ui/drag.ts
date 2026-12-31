// Something held with the mouse: a number, a colour, the edge between two columns. It goes the same way
// everywhere. What is held follows the pointer, also outside its own element; letting go ends it; Escape,
// and whatever else takes the pointer away, puts back what was there before. While something is held
// Escape does nothing else: no panel closes under the hand, and the page does not hear it.
import { onBeforeUnmount, ref } from 'vue'
import type { Ref } from 'vue'

export interface Drag {
  move(event: PointerEvent): void
  end(event: PointerEvent): void
  /** Puts back what was there before. */
  cancel(): void
}

export function useDrag({ move, end, cancel }: Drag): {
  isHeld: Readonly<Ref<boolean>>
  /**
   * Takes hold of the element that hears the event, for pointerdown, or of the one around it that is given;
   * false for another button than the left one.
   */
  hold(event: PointerEvent, element?: HTMLElement): boolean
} {
  const isHeld = ref(false)
  let letGo: (() => void) | null = null
  function giveUp(): void {
    if (!letGo) return
    letGo()
    cancel()
  }
  onBeforeUnmount(giveUp)
  return {
    isHeld,
    hold({ button, pointerId, currentTarget }, element = currentTarget as HTMLElement) {
      if (button !== 0 || letGo) return false
      const onUp = (event: PointerEvent) => {
        letGo?.()
        end(event)
      }
      const onKey = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopImmediatePropagation()
        giveUp()
      }
      element.addEventListener('pointermove', move)
      element.addEventListener('pointerup', onUp)
      // At the document, because an element that goes while it is held hears nothing of it
      document.addEventListener('lostpointercapture', giveUp)
      addEventListener('keydown', onKey, true)
      element.setPointerCapture(pointerId)
      isHeld.value = true
      letGo = () => {
        letGo = null
        isHeld.value = false
        element.removeEventListener('pointermove', move)
        element.removeEventListener('pointerup', onUp)
        document.removeEventListener('lostpointercapture', giveUp)
        removeEventListener('keydown', onKey, true)
        if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId)
      }
      return true
    },
  }
}
