// The size of an element as it is drawn, CSS px, for what is laid into the room that it has. { width: 0, height: 0 } before it is there.
import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import type { Ref } from 'vue'

export interface Size { width: number, height: number }
export function useSize(element: Readonly<Ref<HTMLElement | null>>): Readonly<Ref<Size>> {
  const size = shallowRef<Size>({ width: 0, height: 0 })
  function look(): void {
    const { clientWidth: width = 0, clientHeight: height = 0 } = element.value ?? {}
    // A page that is kept while the other one is shown has no size meanwhile
    if (width && (width !== size.value.width || height !== size.value.height)) size.value = { width, height }
  }
  const observer = new ResizeObserver(look)
  onMounted(() => {
    look()
    observer.observe(element.value!)
  })
  onBeforeUnmount(() => observer.disconnect())
  return size
}
