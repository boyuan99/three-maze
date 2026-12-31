// The size of an element, and how fine the screen is, for what is drawn to fit them.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { Ref } from 'vue'

/**
 * Width and height of an element's inside, px; 0 until it is on the page. A change is taken over with the
 * next frame: the drawing may change the layout, which the browser forbids inside its own measuring.
 */
export function useSize(box: Readonly<Ref<HTMLElement | null>>): Ref<{ width: number, height: number }> {
  const size = ref({ width: 0, height: 0 })
  let observer: ResizeObserver | null = null
  let frame = 0
  const measure = () => {
    const { clientWidth: width = 0, clientHeight: height = 0 } = box.value ?? {}
    if (width !== size.value.width || height !== size.value.height) size.value = { width, height }
  }
  onMounted(() => {
    measure()
    observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    })
    observer.observe(box.value!)
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    cancelAnimationFrame(frame)
  })
  return size
}

/** The screen's pixels to a pixel of the page: others when the page is zoomed or goes to another screen. */
export function usePixelRatio(): Ref<number> {
  const ratio = ref(devicePixelRatio)
  const read = () => { ratio.value = devicePixelRatio }
  onMounted(() => addEventListener('resize', read))
  onBeforeUnmount(() => removeEventListener('resize', read))
  return ratio
}
