<script setup lang="ts">
// The menu of all actions, each with a line on what it does; what is chosen is added to a list.
import { computed, nextTick, ref } from 'vue'
import { isButtonAt } from '../../../task/parts.ts'
import type { ListAt } from '../../../task/parts.ts'
import { ACTION_KINDS, addActionOf, likelyKind } from '../../../task/catalogue.ts'
import type { ActionKind } from '../../../task/catalogue.ts'
import { useDesigner } from '../../context.ts'
import { useEdit } from '../../edit.ts'
import AddLine from '../../../../ui/parts/AddLine.vue'
import Icon from '../../../../ui/parts/Icon.vue'
import { createListKeys } from '../../../../ui/parts/listKeys.ts'
import Popover from '../../../../ui/parts/Popover.vue'
import { spawnsEverywhere } from '../menus.ts'

const props = defineProps<{ at: ListAt }>()
const ui = useDesigner()
const edit = useEdit()
const line = ref<InstanceType<typeof AddLine> | null>(null)
const list = ref<HTMLElement | null>(null)
const open = ref(false)
const active = ref(0)
const query = ref('')
const found = computed(() => {
  const words = query.value.trim().toLowerCase()
  return ACTION_KINDS.filter(kind => `${kind.title} ${kind.help} ${kind.group}`.toLowerCase().includes(words))
})
function show(): void {
  open.value = !open.value
  query.value = ''
  active.value = 0
}
function add(kind: ActionKind | undefined): void {
  if (!kind) return
  open.value = false
  const spawns = isButtonAt(props.at) ? spawnsEverywhere(ui.file.value) : Object.keys(ui.world.value.spawns)
  edit.apply(kind.title, (draft) => { addActionOf(draft, props.at, kind, spawns) })
}
const listKey = createListKeys()
function onKey(event: KeyboardEvent): void {
  if (event.key === 'Enter') add(found.value[active.value])
  else if (event.key === 'Tab') open.value = false
  else {
    const to = listKey(event, { count: found.value.length, active: active.value, isUsable: () => true, labelOf: index => found.value[index]!.title }, true)
    if (to === null) return
    active.value = to
    void nextTick(() => list.value?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' }))
  }
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <AddLine ref="line" what="Action" label="Add an action" aria-haspopup="menu" :aria-expanded="open" @click="show" />
  <Popover v-if="open" :anchor="line!.$el" label="Add an action" @close="open = false">
    <div class="kinds" @keydown="onKey">
      <input
        v-model="query" data-first class="kinds__search" placeholder="What should happen?" aria-label="Find an action"
        spellcheck="false" autocomplete="off" @input="active = likelyKind(found, query)"
      >
      <div ref="list" class="kinds__list scroll" role="menu">
        <template v-for="(kind, i) in found" :key="kind.id">
          <div v-if="kind.group !== found[i - 1]?.group" class="kinds__group">{{ kind.group }}</div>
          <div class="kind" :class="{ 'is-active': i === active }" role="menuitem" @pointermove="active = i" @click="add(kind)">
            <Icon :name="kind.icon" />
            <span class="kind__title">{{ kind.title }}</span>
            <span class="kind__help">{{ kind.help }}</span>
          </div>
        </template>
        <div v-if="!found.length" class="kinds__group">Nothing matches</div>
      </div>
    </div>
  </Popover>
</template>

<style scoped>
.kinds { width: 372px; }
.kinds__search { width: 100%; height: 28px; padding: 0 8px; margin-bottom: 4px; border-bottom: 1px solid var(--rule); }
.kinds__search:focus-visible { outline: none; border-radius: 0; border-color: var(--blue); }
.kinds__list { max-height: 460px; }
.kinds__group { padding: 7px 8px 1px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.kind {
  display: flex; align-items: center; gap: 10px; height: 27px; padding: 0 8px; border-radius: var(--radius-m);
  color: var(--ink-2); white-space: nowrap;
}
.kind.is-active { background: var(--wash); color: var(--ink); }
.kind .icon { color: var(--ink-3); }
.kind.is-active .icon { color: inherit; }
.kind__title { flex: none; }
.kind__help { margin-left: auto; font-size: var(--text-label); color: var(--ink-3); }
</style>
