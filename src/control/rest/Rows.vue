<script setup lang="ts">
// A list across the window whose lines have columns: the experiments, the sessions. Its caption stays in sight, and so do groups at its foot; a list
// that goes on below shows its thumb, and can say how many lines there still are. Each line has role="option". One stop for the Tab key: the arrow
// keys go from line to line, and Enter does what a press does.
import { computed, nextTick, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue'
import Icon from '../../ui/parts/Icon.vue'

const props = defineProps<{
  /** What the list is, for those who cannot see it */
  label: string
  /** To go along the lines chooses them: else only a press or Enter does something */
  chooses?: boolean
  /** How many lines it has before its groups, if it is to say how many there still are below; and how many groups */
  count?: number
  groups?: number
}>()
defineSlots<{ caption(): unknown, default(): unknown, groups?(): unknown }>()

/** The sizes of the style below, px */
const LINE = 30, CAPTION = 26, MORE = 26
/** So low a list has room for a few lines only: they get all of it, and the groups come after them */
const LOW = 230
const box = ref<HTMLElement | null>(null), top = ref(0), height = ref(0), isLong = ref(false)
const isLow = computed(() => height.value < LOW), foot = computed(() => isLow.value ? 0 : LINE * (props.groups ?? 0))
/** What tells of the rest takes the room of a line, and of what is left of one: the last line above it is whole */
const room = computed(() => MORE + Math.max(0, (height.value - CAPTION - foot.value - MORE) % LINE))
const below = computed(() => {
  /** Lines that reach below this height of the list */
  const under = (y: number) => Math.max(0, (props.count ?? 0) - Math.max(0, Math.floor((y + top.value - CAPTION + 1) / LINE)))
  return under(height.value - foot.value) && under(height.value - foot.value - room.value)
})
/** So much of the list lies under both now: a line that is brought into sight stops above it */
const covered = computed(() => foot.value + (below.value ? room.value : 0))
function look(): void {
  const { scrollTop = 0, clientHeight = 0, scrollHeight = 0 } = box.value ?? {}
  top.value = scrollTop
  height.value = clientHeight
  isLong.value = scrollHeight > clientHeight + 1
}
let observer: ResizeObserver | undefined
onMounted(() => {
  look()
  observer = new ResizeObserver(() => requestAnimationFrame(look)) // what it finds can change the list itself, and with that its size
  observer.observe(box.value!)
  void nextTick(reveal)
})
onUpdated(look)
onBeforeUnmount(() => observer?.disconnect())

/** Brings what is chosen into sight, by as little as it takes; a list in which it is seen stays as it is */
function reveal(): void {
  box.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
}

function onKey(event: KeyboardEvent): void {
  const { key, target } = event, all = [...box.value!.querySelectorAll<HTMLElement>('[role="option"]')], at = all.indexOf(target as HTMLElement)
  if (at < 0 || event.ctrlKey || event.altKey || event.metaKey) return
  if (key === 'Enter' || key === ' ') all[at]!.click()
  else {
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 8, PageUp: at - 8, Home: 0, End: all.length - 1 }[key]
    if (to === undefined) return
    const next = all[Math.max(0, Math.min(to, all.length - 1))]!
    if (props.chooses && next !== target) next.click()
    next.focus({ preventScroll: true })
    next.scrollIntoView({ block: 'nearest' })
  }
  event.preventDefault()
}
defineExpose({ reveal, box })
</script>

<template>
  <div ref="box" class="rows scroll" :class="{ 'is-long': isLong, 'is-low': isLow }" :style="{ scrollPaddingBottom: `${covered}px` }" role="listbox" :aria-label="label" @scroll.passive="look" @keydown="onKey">
    <slot name="caption" />
    <slot />
    <button v-if="below" type="button" class="rows__more" :style="{ height: `${room}px`, bottom: `${foot}px` }" tabindex="-1" data-keeps-focus data-key="rows-more" @click="box!.scrollBy({ top: height - CAPTION - covered })">
      {{ below }} more below<Icon name="arrow-down" :size="11" />
    </button>
    <slot name="groups" />
  </div>
</template>

<style scoped>
/* It goes across the window, and its columns stay where they are, whatever room the scroll bar takes (100vw - 100%). The bar is there only under
   the pointer; else the wash of the chosen line reaches the edge. A list that goes on below shows its thumb always: it must not look finished.
   Whatever there is to say over it (ListNews.vue), three lines have room: then the page scrolls */
.rows { --right: calc(var(--edge) - (100vw - 100%)); flex: 1; min-height: 116px; scroll-padding-top: 26px; }
.rows:not(:hover, :focus-within, .is-long)::-webkit-scrollbar { width: 0; }
.rows.is-long::-webkit-scrollbar-thumb { background: var(--ink-4); }
.rows :deep(.row) { position: relative; display: grid; align-items: center; column-gap: 16px; height: 30px; padding: 0 var(--right) 0 var(--edge); color: var(--ink-2); }
.rows :deep(.row)::after, .rows :deep(.group)::after { content: ''; position: absolute; left: var(--edge); right: var(--right); bottom: 0; height: 1px; background: var(--rule); }
/* It scrolls with the lines, so that its columns are theirs, but stays in view */
.rows :deep(.row.is-caption) { position: sticky; top: 0; z-index: 2; height: 26px; background: var(--page); font-size: var(--text-label); color: var(--ink-3); }
.rows :deep(.row:hover:not(.is-caption, .is-chosen)) { background: var(--wash); }
.rows :deep(.row:focus-visible) { outline-offset: -2px; }
.rows :deep(.is-right) { text-align: right; justify-content: flex-end; }
.rows :deep(.row__name) { display: flex; gap: 8px; min-width: 0; font-weight: var(--medium); color: var(--ink); }
.rows :deep(.row__name i) { flex: 0 1 auto; font-weight: var(--regular); }
.rows :deep(:is(.row__figure, .row__file)) { min-width: 0; font: var(--regular) var(--text-note)/20px var(--mono); letter-spacing: -0.02em; color: var(--ink-3); white-space: nowrap; }
.rows :deep(.row__figure.is-word) { font: var(--regular) var(--text-label)/20px var(--sans); letter-spacing: 0; }
.rows :deep(.row .icon-button) { color: var(--ink-3); }
.rows :deep(.row.is-chosen) { background: var(--blue-wash); }
.rows :deep(.row.is-chosen :is(.row__name, .row__maze, .row__words:not(.is-bad, .is-warned), .row__figure, .row__file)) { color: var(--blue); }
.rows :deep(.rows__none) { padding: 12px var(--edge); color: var(--ink-3); }
.rows__more { position: sticky; z-index: 1; display: flex; align-items: center; gap: 6px; width: 100%; padding: 0 var(--edge); background: var(--page); color: var(--blue); }
.rows__more:hover { text-decoration: underline; text-underline-offset: 3px; }
/* Folded, and at the foot of a long list always in sight, there with a rule over them */
.rows :deep(.group) { position: sticky; bottom: 0; z-index: 1; display: flex; align-items: center; gap: 6px; width: 100%; height: 30px; padding: 0 var(--edge); background: var(--page); font-weight: var(--medium); color: var(--ink); }
.rows :deep(.group:not(:last-of-type)) { bottom: 30px; }
.rows.is-low :deep(.group) { position: relative; bottom: auto; }
.rows.is-long :deep(.group)::before { content: ''; position: absolute; left: var(--edge); right: var(--right); top: 0; height: 1px; background: var(--rule-firm); }
.rows :deep(.group:hover) { background: var(--wash); }
.rows :deep(.group:focus-visible) { outline-offset: -2px; }
.rows :deep(.group .icon) { color: var(--ink-3); }
</style>
