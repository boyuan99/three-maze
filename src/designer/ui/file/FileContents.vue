<script setup lang="ts">
// The contents of the file, as of a book: its worlds with what is in them, and its task, each with the
// line it begins in. A press goes there and selects the thing. Over the list one searches the text.
import { computed, nextTick, ref, watch } from 'vue'
import { useDesigner } from '../context.ts'
import Empty from '../../../ui/parts/Empty.vue'
import Entry from '../../../ui/parts/Entry.vue'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import LineList from '../../../ui/parts/LineList.vue'
import { entryAt, openEntries, outlineOf } from './outline.ts'
import type { OutlineEntry } from './outline.ts'
import { MOST_FOUND } from './search.ts'
import { useFileSession } from './session.ts'
import type { TextMark } from './session.ts'

const ui = useDesigner()
const session = useFileSession()
const { query, found, foundAt, place, reading, broken, foreign, marks } = session

const all = computed(() => outlineOf(ui.file.value))
const closed = ref<ReadonlySet<string>>(new Set())
const entries = computed(() => openEntries(all.value, closed.value))
const here = computed(() => place.value === null ? -1 : entryAt(entries.value, place.value))
/** The worst remark about each entry or something in it that has no line of its own. */
const markOf = computed(() => {
  const byEntry = new Map<string, TextMark>()
  for (const mark of marks.value) {
    const entry = mark.pointer === null ? undefined : entries.value[entryAt(entries.value, mark.pointer)]
    if (entry && entry.pointer !== '' && !byEntry.has(entry.pointer)) byEntry.set(entry.pointer, mark)
  }
  return byEntry
})
/** The line it begins in, from 1. */
const line = (entry: OutlineEntry) => broken.value ? '' : String(reading.value.positions.rangeOf(entry.pointer)?.line ?? '')

const list = ref<{ show(index: number): void } | null>(null)
watch(here, index => { void nextTick(() => list.value?.show(index)) }, { immediate: true })
function toggle(entry: OutlineEntry): void {
  const next = new Set(closed.value)
  if (!next.delete(entry.pointer)) next.add(entry.pointer)
  closed.value = next
}
const isOpen = (entry: OutlineEntry) => entry.children > 0 ? !closed.value.has(entry.pointer) : null
const go = (entry: OutlineEntry | undefined, focus = false) => { if (entry) session.goTo(entry.pointer, { focus }) }
function onKey(event: KeyboardEvent): void {
  const at = here.value, entry = entries.value[at]
  if (event.key === 'ArrowDown') go(entries.value.slice(at + 1).find(one => one.kind !== 'gap'))
  else if (event.key === 'ArrowUp') go(entries.value.slice(0, Math.max(0, at)).reverse().find(one => one.kind !== 'gap'))
  else if (event.key === 'ArrowLeft' && entry && isOpen(entry)) toggle(entry)
  else if (event.key === 'ArrowRight' && entry && isOpen(entry) === false) toggle(entry)
  else if (event.key === 'Enter' && entry) go(entry, true)
  else return
  event.preventDefault()
  event.stopPropagation()
}

const number = computed(() => {
  const n = found.value.length
  if (!query.value) return ''
  if (!n) return 'none'
  return foundAt.value >= 0 ? `${foundAt.value + 1}/${n}` : `${n}${n === MOST_FOUND ? '+' : ''}`
})
function searchKey(event: KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === 'F3') session.findNext(event.shiftKey ? -1 : 1)
  else if (event.key === 'ArrowDown') session.findNext(1)
  else if (event.key === 'ArrowUp') session.findNext(-1)
  else if (event.key === 'Escape') {
    query.value = ''
    session.goToOffset(session.caret.value.from, { to: session.caret.value.to, focus: true })
  } else return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <div class="contents">
    <div class="find" :class="{ 'is-empty': query && !found.length }">
      <Icon name="magnifying-glass" :size="14" />
      <input
        v-model="query" data-find-in-file class="find__field" placeholder="Find in the file" aria-label="Find in the file"
        spellcheck="false" autocomplete="off" @keydown="searchKey"
      >
      <span v-if="query" class="find__number" role="status">{{ number }}</span>
      <template v-if="query">
        <IconButton
          icon="caret-up" label="The one before" keys="Shift+Enter" :size="20" :icon-size="11" :disabled="!found.length"
          @click="session.findNext(-1)"
        />
        <IconButton
          icon="caret-down" label="The next one" keys="Enter" :size="20" :icon-size="11" :disabled="!found.length"
          @click="session.findNext(1)"
        />
      </template>
      <kbd v-else>Ctrl F</kbd>
    </div>
    <Empty v-if="foreign" :title="foreign.title" class="contents__none">
      {{ foreign.kind === 'slips' ? 'The contents are listed here as soon as the text can be read.' : 'There are no contents to list.' }}
    </Empty>
    <div v-else class="contents__tree" role="tree" tabindex="0" aria-label="Contents of the file" @keydown="onKey">
      <LineList ref="list" :items="entries" :key-of="entry => entry.pointer || 'file'">
        <template #default="{ item, index }">
          <Entry
            v-if="item.kind !== 'gap'" :name="item.name" :depth="item.depth" :kind="item.kind" :icon="item.icon"
            :figure="line(item)" :open="isOpen(item)" :mark="markOf.get(item.pointer) ?? null"
            :selected="index === here && item.kind !== 'world'" role="treeitem" :aria-selected="index === here"
            class="contents__entry" @click="go(item)" @dblclick="go(item, true)" @fold="toggle(item)"
          />
        </template>
      </LineList>
    </div>
  </div>
</template>

<style scoped>
.contents { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.find { display: flex; align-items: center; gap: 8px; flex: none; height: 40px; margin: 0 var(--gutter); color: var(--ink-3); }
.find__field { flex: 1; min-width: 0; height: 28px; line-height: 28px; color: var(--ink); outline: none; }
.find__field:focus { outline: none; border-radius: 0; box-shadow: inset 0 -1px var(--blue); }
.find:focus-within .icon { color: var(--blue); }
.find__number { flex: none; font: var(--regular) var(--text-note)/20px var(--mono); }
.find.is-empty .find__number { color: var(--red); }
.find .icon-button { margin: 0 -4px; }
.contents__tree { flex: 1; display: flex; min-height: 0; outline-offset: -2px; }
.contents__entry.is-world { height: 24px; }
.contents__entry.is-world :deep(.entry__name) { font-size: var(--text-body); letter-spacing: 0; }
.contents__entry.is-group :deep(.entry__name) { font-weight: var(--regular); color: var(--ink-2); }
/* The number of a line is short and always whole: the name gives way */
.contents__entry :deep(.entry__figure) { flex: none; max-width: none; }
.contents__none { padding: 12px var(--gutter); }
</style>
