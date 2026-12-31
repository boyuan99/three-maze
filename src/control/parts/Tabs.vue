<script setup lang="ts" generic="T extends string">
// The titles of the lower part, which are the switch between its lists; at the right end what belongs to the open one. One stop for
// the Tab key: the arrow keys go along them. Without `open` it is one title that switches nothing.
//
//   <Tabs v-model="view.lower" :tabs="[{ id: 'experiments', label: 'All experiments', count: 7 }]"> what belongs to it </Tabs>
import { nextTick, ref } from 'vue'

const props = defineProps<{
  tabs: ReadonlyArray<{ id: T, label: string, count?: number }>
  modelValue: T
  /** Only a title */
  fixed?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [id: T] }>()
const names = ref<HTMLElement | null>(null)

async function go(event: KeyboardEvent, at: number): Promise<void> {
  const last = props.tabs.length - 1, to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: last }[event.key]
  if (to === undefined || event.ctrlKey || event.altKey) return
  event.preventDefault()
  event.stopPropagation()
  const next = Math.max(0, Math.min(to, last))
  emit('update:modelValue', props.tabs[next]!.id)
  await nextTick()
  names.value?.querySelectorAll<HTMLElement>('.tab')[next]?.focus({ preventScroll: true })
}
</script>

<template>
  <header class="tabs">
    <h2 v-if="fixed" class="tab is-on">{{ tabs[0]?.label }}<i v-if="tabs[0]?.count !== undefined" class="count">{{ tabs[0].count }}</i></h2>
    <div v-else ref="names" class="tabs__names" role="tablist">
      <button
        v-for="({ id, label, count }, at) in tabs" :key="id" type="button" role="tab" class="tab" :class="{ 'is-on': id === modelValue }" :aria-selected="id === modelValue"
        :tabindex="id === modelValue ? 0 : -1" :data-key="`tab ${id}`" data-keeps-focus @click="emit('update:modelValue', id)" @keydown="go($event, at)"
      >
        {{ label }}<i v-if="count !== undefined" class="count">{{ count }}</i>
      </button>
    </div>
    <span class="push" />
    <slot />
  </header>
</template>

<style scoped>
.tabs { display: flex; align-items: center; gap: 16px; flex: none; height: 42px; margin: 0 var(--edge); border-bottom: 1px solid var(--rule-firm); }
.tabs__names { display: flex; gap: 20px; }
.tab { position: relative; line-height: 42px; font-size: var(--text-lead); color: var(--ink-3); white-space: nowrap; }
button.tab:hover { color: var(--ink); }
.tab.is-on { font-weight: var(--semibold); color: var(--ink); }
button.tab.is-on::after { content: ''; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; background: var(--ink); }
.count { padding-left: 7px; font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-3); }
.tabs :deep(.find) { width: 208px; height: 40px; padding: 0; }
.tabs :deep(.find .find__key:last-child) { margin-right: 0; }
.tabs :deep(.words), .tabs :deep(.menu-button:last-child) { margin-right: -8px; }
.tabs :deep(.button:last-child) { margin-right: -12px; }
</style>
