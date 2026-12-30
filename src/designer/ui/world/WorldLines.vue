<script setup lang="ts">
// The head of the contents list: the world by its name and size or, with several, all of them. The one
// being edited is set strong with a bar at the edge, as the current workspace is in the bar above; the
// flag is on the one sessions start in. This part stays when the list scrolls.
import { computed, nextTick, ref, watch } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { useDesigner } from '../context.ts'
import Entry from '../../../ui/parts/Entry.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import LineList from '../../../ui/parts/LineList.vue'
import Menu from '../../../ui/parts/Menu.vue'
import { worldMenu } from './menus.ts'
import WorldLine from './WorldLine.vue'

const ui = useDesigner()
const ids = computed(() => Object.keys(ui.file.value.worlds))
const menu = ref<{ id: Id, at: { x: number, y: number } } | null>(null)
const openMenu = (event: MouseEvent, id: Id) => { menu.value = { id, at: { x: event.clientX, y: event.clientY } } }
const onTitle = ref(false)

const list = ref<InstanceType<typeof LineList<Id>> | null>(null)
/** So many worlds show at once; of more, the half line at the edge says that there are others. */
const MOST = 8
const ROW = 24
const whole = computed(() => ids.value.length <= MOST)
const height = computed(() => ROW * (whole.value ? ids.value.length : MOST + 0.5))
/** Under a world whose name is typed there may stand why it cannot be taken. */
const REASON = 44
const naming = computed(() => ui.bench.renaming?.startsWith('world:') ? ui.bench.renaming.slice(6) : null)
watch([ui.worldId, naming], async ([id, name]) => {
  await nextTick()
  list.value?.show(ids.value.indexOf(name ?? id), name === null ? undefined : REASON)
})
</script>

<template>
  <WorldLine v-if="ids.length === 1" :id="ids[0]!" alone @contextmenu.prevent="openMenu($event, ids[0]!)" />
  <div v-else class="worlds">
    <Entry
      kind="section" name="Worlds" :figure="onTitle ? '' : String(ids.length)" class="worlds__title" @pointerenter="onTitle = true"
      @pointerleave="onTitle = false"
    >
      <template v-if="onTitle" #actions>
        <IconButton icon="plus" label="Add an empty world" :size="20" :icon-size="12" @click="ui.run('world-add')" />
      </template>
    </Entry>
    <div class="worlds__list" :style="{ height: `${height}px` }">
      <LineList
        ref="list" :items="ids" :key-of="id => id" :height-of="() => ROW" :whole="whole" :foot="!whole && naming ? REASON : 0" role="listbox"
        aria-label="Worlds"
      >
        <template #default="{ item: id }"><WorldLine :id="id" @contextmenu.prevent="openMenu($event, id)" /></template>
      </LineList>
    </div>
  </div>
  <Menu v-if="menu" :items="worldMenu(ui, menu.id)" :anchor="menu.at" :label="`World ${menu.id}`" @close="menu = null" />
</template>

<style scoped>
.worlds { flex: none; padding-bottom: 6px; }
.worlds__list { display: flex; flex-direction: column; }
.worlds__title :deep(.entry__actions) { margin-right: -4px; }
</style>
