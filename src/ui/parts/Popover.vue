<script setup lang="ts">
// A floating panel at its anchor (an element or a point of the window): menus, pickers, small forms.
// It has the focus while it is open (../focus.ts) and closes on Escape and on a press outside. It goes
// along when its anchor moves with a column that scrolls, and stays at it when what is in it gets longer
// or shorter.
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { isShortcut, keepTab, usePanel } from '../focus.ts'
import { placePanel } from '../place.ts'
import type { Align, Side } from '../place.ts'

const props = withDefaults(defineProps<{
  anchor: HTMLElement | { x: number, y: number } | null
  side?: Side
  align?: Align
  /** At least as wide as the anchor. */
  wide?: boolean
  /** What it is, for those who cannot see it; not for one whose content says so itself, as a menu does. */
  label?: string
}>(), { side: 'bottom', align: 'start', label: undefined })
const emit = defineEmits<{ close: [] }>()

/** Between the anchor and the panel, px; a panel at a point begins there. */
const GAP = 4
const panel = ref<HTMLElement | null>(null)
const style = ref<Record<string, string>>({ visibility: 'hidden' })
const { takeFocus } = usePanel(() => panel.value, onKey)
let closed = false

function place(): void {
  const el = panel.value
  if (!el || !props.anchor) return
  const isElement = props.anchor instanceof HTMLElement
  const anchor = isElement ? props.anchor.getBoundingClientRect() : { left: props.anchor.x, top: props.anchor.y, width: 0, height: 0 }
  el.style.maxHeight = 'none'
  const at = placePanel(anchor, { width: el.offsetWidth, height: el.offsetHeight }, { width: innerWidth, height: innerHeight },
    { side: props.side, align: props.align, gap: isElement ? GAP : 0 })
  style.value = {
    left: `${at.left}px`, top: `${at.top}px`, maxHeight: `${at.maxHeight}px`, ...props.wide ? { minWidth: `${anchor.width}px` } : {},
  }
}
function close(): void {
  if (closed) return
  closed = true
  emit('close')
}
function onPress(event: Event): void {
  const target = event.target as Node
  if (panel.value?.contains(target)) return
  // A press on the anchor closes too; its own click must not open it again
  if (props.anchor instanceof HTMLElement && props.anchor.contains(target)) return
  // Another panel opened from this one lies outside it on the page
  const other = (target as HTMLElement).closest?.<HTMLElement>('.popover')
  if (other && Number(other.dataset.depth) > depth) return
  close()
}
function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
  } else if (event.key === 'Tab' && panel.value) keepTab(panel.value, event)
  else if (isShortcut(event)) return
  // Letters typed here are not the page's shortcuts
  event.stopPropagation()
}
const depth = document.querySelectorAll('.popover').length

/** Something has scrolled: with the anchor in it the panel goes along, and goes when the anchor is out of sight. */
function onScroll({ target }: Event): void {
  const { anchor } = props
  if (!(anchor instanceof HTMLElement) || !(target instanceof HTMLElement) || !target.contains(anchor)) return
  const [at, view] = [anchor.getBoundingClientRect(), target.getBoundingClientRect()]
  if (at.bottom <= view.top || at.top >= view.bottom) close()
  else place()
}

let observer: ResizeObserver | null = null
onMounted(async () => {
  await nextTick()
  place()
  addEventListener('pointerdown', onPress, true)
  addEventListener('resize', close)
  addEventListener('scroll', onScroll, true)
  // It was hidden until it had its place, and what is hidden takes no focus
  await nextTick()
  if (!panel.value) return
  takeFocus()
  observer = new ResizeObserver(place)
  observer.observe(panel.value)
})
onBeforeUnmount(() => {
  closed = true
  observer?.disconnect()
  removeEventListener('pointerdown', onPress, true)
  removeEventListener('resize', close)
  removeEventListener('scroll', onScroll, true)
})
</script>

<template>
  <Teleport to=".notebook">
    <div
      ref="panel" class="popover scroll" :role="label === undefined ? undefined : 'dialog'" :aria-label="label" tabindex="-1" :data-depth="depth" :style="style"
      @keydown="onKey"
    >
      <slot :close="close" />
    </div>
  </Teleport>
</template>

<style scoped>
.popover {
  position: fixed; z-index: 60; min-width: 120px; max-width: calc(100vw - 16px); padding: 4px; border: 1px solid var(--rule-firm); border-radius: var(--radius-l); background: var(--plate);
  box-shadow: var(--shadow); outline: none; animation: arrive var(--quick) var(--ease);
}
@keyframes arrive { from { opacity: 0; transform: translateY(-3px); } }
</style>
