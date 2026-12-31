// What is drawn oftener than the words of the page, such as the animal on the map: once for each picture of the window at most, and not at all
// while nobody sees the window, for then no requestAnimationFrame() comes, or while the other page is shown.
//
//   useDrawing(draw, () => store.trackChanges)     draws when it is mounted, and whenever this has changed
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, watch } from 'vue'
import type { WatchSource } from 'vue'

export function useDrawing(draw: () => void, ...on: WatchSource[]): void {
  let frame = 0, isShown = false
  function ask(): void {
    if (!isShown || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      draw()
    })
  }
  const begin = () => {
    isShown = true
    ask()
  }
  const stop = () => {
    isShown = false
    cancelAnimationFrame(frame)
    frame = 0
  }
  watch(on, ask, { flush: 'post' })
  onMounted(begin)
  onActivated(begin)
  onDeactivated(stop)
  onBeforeUnmount(stop)
}
