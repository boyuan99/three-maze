<script setup lang="ts" generic="T">
// A long list of which only the lines in view are on the page: one of a thousand lines scrolls like one
// of ten. The lines may have different heights, as the title of a section that stands apart from what is
// above it. The list also says which line lies at a height of the window, for dragging. Its scroll bar
// lies over the lines instead of beside them, so that the figures at the right edge stay where they are
// when it comes.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useDrag } from '../drag.ts'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{
  items: readonly T[]
  keyOf: (item: T) => string
  /** Pixels; usually that of an Entry.vue. */
  heightOf?: (item: T, index: number) => number
  /** Pixels kept beyond the edges. */
  margin?: number
  /** Free space under the last line, px. */
  foot?: number
  /** All of it shows: nothing scrolls, and what reaches beyond a line is not cut off at the edge of the list. */
  whole?: boolean
}>(), { heightOf: () => 24, margin: 160, foot: 16 })

const box = ref<HTMLElement | null>(null)
const top = ref(0)
const height = ref(600)

/** Where each line begins, and at the end how high they all are. */
const starts = computed(() => {
  const list = [0]
  for (let i = 0; i < props.items.length; i++) list.push(list[i]! + props.heightOf(props.items[i]!, i))
  return list
})
/** The line at a height of the list; the last one below them all. */
function indexAt(y: number): number {
  const at = starts.value
  let [low, high] = [0, at.length - 1]
  while (low < high) {
    const middle = (low + high) >> 1
    if (at[middle + 1]! > y) high = middle
    else low = middle + 1
  }
  return low
}
const visible = computed(() => {
  const from = Math.min(props.items.length, indexAt(Math.max(0, top.value - props.margin)))
  const to = Math.min(props.items.length, indexAt(top.value + height.value + props.margin) + 1)
  return props.items.slice(from, to).map((item, i) => {
    const index = from + i, y = starts.value[index]!
    return { item, index, y, height: starts.value[index + 1]! - y }
  })
})

let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(() => requestAnimationFrame(() => { if (box.value) height.value = box.value.clientHeight }))
  observer.observe(box.value!)
})
onBeforeUnmount(() => observer?.disconnect())

/** Brings a line into view by as little scrolling as it takes, with its neighbour (`under`: what shows below it, px). */
function show(index: number, under = 24): void {
  const el = box.value
  if (!el || index < 0 || index >= props.items.length) return
  const [y, end] = [starts.value[index]!, starts.value[index + 1]!]
  if (y - 24 < el.scrollTop) el.scrollTop = Math.max(0, y - 24)
  else if (end + under > el.scrollTop + el.clientHeight) el.scrollTop = end + under - el.clientHeight
}
/** The line at a height of the window and how far down in it; -1 above the first, items.length below the last. */
function lineAt(clientY: number): { line: number, part: number } {
  const y = clientY - box.value!.getBoundingClientRect().top + box.value!.scrollTop
  const at = starts.value, n = props.items.length
  if (y < 0 || !n) return { line: -1, part: 0 }
  if (y >= at[n]!) return { line: n, part: 0 }
  const line = indexAt(y)
  return { line, part: (y - at[line]!) / (at[line + 1]! - at[line]!) }
}

// ---- the scroll bar ----
const all = computed(() => starts.value.at(-1)! + props.foot)
/** How long the thumb is, and how far the list goes with each pixel of its way. */
const long = computed(() => Math.max(28, height.value * height.value / all.value))
const ratio = computed(() => (all.value - height.value) / (height.value - long.value))
const thumb = computed(() => all.value <= height.value + 1 ? null
  : { height: `${long.value}px`, transform: `translateY(${top.value / ratio.value}px)` })
let held = { y: 0, top: 0 }
const { isHeld, hold } = useDrag({
  move(event) { if (box.value) box.value.scrollTop = held.top + (event.clientY - held.y) * ratio.value },
  end: () => {},
  cancel() { if (box.value) box.value.scrollTop = held.top },
})
function pull(event: PointerEvent): void {
  held = { y: event.clientY, top: top.value }
  hold(event)
}

const startOf = (index: number): number => starts.value[Math.max(0, Math.min(index, props.items.length))]!
defineExpose({ show, lineAt, startOf, element: box })
</script>

<template>
  <div class="lines" :class="{ 'is-scrolled': top > 0 }">
    <div ref="box" class="lines__box" :class="{ 'is-whole': whole }" v-bind="$attrs" @scroll.passive="top = box!.scrollTop">
      <div class="lines__all" role="presentation" :style="{ height: `${all}px` }">
        <div
          v-for="line in visible" :key="keyOf(line.item)" class="lines__row" role="presentation"
          :style="{ transform: `translateY(${line.y}px)`, height: `${line.height}px` }"
        >
          <slot :item="line.item" :index="line.index" />
        </div>
        <slot name="over" />
      </div>
      <slot name="foot" />
    </div>
    <div
      v-if="thumb" class="lines__thumb" :class="{ 'is-pulled': isHeld }" :style="thumb" aria-hidden="true" @pointerdown="pull"
    />
  </div>
</template>

<style scoped>
.lines { position: relative; display: flex; min-height: 0; flex: 1; }
/* Its first line in view is not the next one after what stands above the list */
.lines.is-scrolled::before {
  content: ''; position: absolute; z-index: 2; left: 0; right: 0; top: 0; height: 1px; background: var(--rule-firm); pointer-events: none;
}
.lines__box { flex: 1; min-width: 0; overflow: hidden auto; outline: none; }
.lines__box.is-whole { overflow: visible; }
.lines__box:focus-visible { outline: none; } /* the line the keyboard is on shows it */
.lines__box::-webkit-scrollbar { width: 0; }
.lines__all { position: relative; }
.lines__thumb {
  position: absolute; right: 0; top: 0; width: 10px; opacity: 0; transition: opacity var(--quick) var(--ease); touch-action: none;
}
.lines__thumb::after {
  content: ''; position: absolute; right: 2px; top: 2px; bottom: 2px; width: 4px; border-radius: 2px; background: var(--rule-firm);
}
.lines:hover .lines__thumb, .lines__thumb.is-pulled { opacity: 1; }
.lines__thumb:hover::after, .lines__thumb.is-pulled::after { background: var(--ink-4); }
.lines__row { position: absolute; left: 0; right: 0; top: 0; }
/* A line with a field in it: the reason a name cannot be taken lies over the lines below */
.lines__row:focus-within { z-index: 1; }
</style>
