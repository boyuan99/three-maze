<script setup lang="ts">
// A menu at an anchor. The keys of every list go along it (./listKeys.ts), Enter chooses, Right opens a
// menu inside it, Left closes that one again, Escape and Tab close it.
import { computed, ref, useId } from 'vue'
import type { Align, Side } from '../place.ts'
import Icon from './Icon.vue'
import Keys from './Keys.vue'
import { createListKeys } from './listKeys.ts'
import { isAction } from './menu.ts'
import type { MenuAction, MenuItem } from './menu.ts'
import Popover from './Popover.vue'

const props = withDefaults(defineProps<{
  items: readonly MenuItem[]
  anchor: HTMLElement | { x: number, y: number } | null
  label?: string
  side?: Side
  align?: Align
  /** A key has opened it: its first line is marked. */
  byKey?: boolean
}>(), { label: 'Menu', side: 'bottom', align: 'start' })
const emit = defineEmits<{ close: [], done: [] }>()

const id = useId()
const isUsable = (index: number) => { const item = actionAt(index); return !!item && !item.disabled }
const active = ref(props.byKey ? props.items.findIndex((_, index) => isUsable(index)) : -1)
const rows = ref<HTMLElement[]>([])
const inner = ref<{ index: number, anchor: HTMLElement, byKey: boolean } | null>(null)
const hasIcons = computed(() => props.items.some(item => isAction(item) && (item.icon || item.on !== undefined)))
const listKey = createListKeys()
function actionAt(index: number): MenuAction | null {
  const item = props.items[index]
  return item !== undefined && isAction(item) ? item : null
}
const rowOf = (index: number) => rows.value.find(row => Number(row.dataset.index) === index) ?? null

function choose(index: number, byKey = false): void {
  const item = actionAt(index)
  if (!item || item.disabled) return
  if (item.items) {
    inner.value = { index, anchor: rowOf(index)!, byKey }
    return
  }
  done(item)
}
function done(item?: MenuAction): void {
  emit('close')
  emit('done')
  // After the menu is gone and the focus is back, so that what runs can move it
  if (item?.run) setTimeout(() => item.run!(), 0)
}
function onKey(event: KeyboardEvent): void {
  // The key that has opened it can still be down, and is not to choose its first line
  if (event.key === 'Enter' || event.key === ' ') { if (!event.repeat) choose(active.value, true) }
  else if (event.key === 'Tab') done()
  else if (event.key === 'ArrowRight' && actionAt(active.value)?.items) choose(active.value, true)
  else if (event.key === 'ArrowLeft' && props.side === 'right') emit('close')
  else {
    const to = listKey(event, { count: props.items.length, active: active.value, isUsable, labelOf: index => actionAt(index)?.label ?? '' })
    if (to === null) return
    active.value = to
    rowOf(to)?.scrollIntoView({ block: 'nearest' })
  }
  event.preventDefault()
  event.stopPropagation()
}
function point(index: number): void {
  active.value = index
  if (inner.value && inner.value.index !== index) inner.value = null
}
</script>

<template>
  <Popover :anchor="anchor" :side="side" :align="align" @close="emit('close')">
    <div class="menu" role="menu" :aria-label="label" :aria-activedescendant="active < 0 ? undefined : `${id}-${active}`" tabindex="-1" data-first @keydown="onKey">
      <template v-for="(item, index) in items" :key="index">
        <div v-if="item === 'rule'" class="menu__rule" role="separator" />
        <div v-else-if="!isAction(item)" class="menu__title">{{ item.title }}</div>
        <div
          v-else :id="`${id}-${index}`" ref="rows" :data-index="index" class="menu__item" :class="{ 'is-active': index === active, 'is-disabled': item.disabled, 'is-danger': item.danger }"
          :role="item.on === undefined ? 'menuitem' : 'menuitemradio'" :aria-checked="item.on" :aria-disabled="item.disabled" :aria-haspopup="item.items ? 'menu' : undefined"
          @pointermove="point(index)" @click="choose(index)"
        >
          <span v-if="hasIcons" class="menu__icon"><Icon v-if="item.on" name="check" :size="14" /><Icon v-else-if="item.icon && item.on === undefined" :name="item.icon" /></span>
          <span class="menu__label">{{ item.label }}</span>
          <span v-if="item.hint" class="menu__hint">{{ item.hint }}</span>
          <Keys v-if="item.keys" :keys="item.keys" class="menu__keys" />
          <Icon v-if="item.items" name="caret-right" :size="12" class="menu__more" />
        </div>
      </template>
    </div>
    <Menu
      v-if="inner" :items="actionAt(inner.index)!.items!" :anchor="inner.anchor" side="right" :label="actionAt(inner.index)!.label" :by-key="inner.byKey"
      @close="inner = null" @done="done()"
    />
  </Popover>
</template>

<style scoped>
.menu { min-width: 184px; outline: none; }
.menu__item { display: flex; align-items: center; gap: 10px; height: 28px; padding: 0 8px; border-radius: var(--radius-m); color: var(--ink-2); white-space: nowrap; }
.menu__item.is-active { background: var(--wash); color: var(--ink); }
.menu__item.is-danger { color: var(--red); }
.menu__item.is-danger.is-active { background: var(--red-wash); }
.menu__item.is-disabled, .menu__item.is-disabled :deep(kbd) { color: var(--tick); background: none; }
.menu__icon { display: grid; place-items: center; width: 16px; flex: none; color: var(--ink-3); }
.is-active .menu__icon, .is-disabled .menu__icon { color: inherit; }
.menu__label { flex: 1; overflow: hidden; text-overflow: ellipsis; }
.menu__hint { font-size: var(--text-note); color: var(--ink-3); }
.menu__keys { margin-left: 16px; }
.menu__more { color: var(--ink-3); }
.menu__rule { height: 1px; margin: 4px 8px; background: var(--rule); }
.menu__title { padding: 6px 8px 2px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
</style>
