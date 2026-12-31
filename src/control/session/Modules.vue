<script setup lang="ts">
// The modules of a running session, each at its place (src/console/modules.ts). Which are shown a person decides with the menu at the right end
// of the titles.
import { computed } from 'vue'
import { KEYS } from '../../console/keys.ts'
import { isLong } from '../../console/map.ts'
import { columnsOf, isShared, isShown, MODULES, toggleModule } from '../../console/modules.ts'
import type { ModuleId } from '../../console/modules.ts'
import Icon from '../../ui/parts/Icon.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import Words from '../../ui/parts/Words.vue'
import { useControl } from '../control.ts'
import Columns from '../parts/Columns.vue'
import TabTools from '../parts/TabTools.vue'
import EventsModule from './EventsModule.vue'
import HealthModule from './HealthModule.vue'
import MapModule from './MapModule.vue'
import { usePlans } from './plans.ts'
import './session.css'
import SettingsModule from './SettingsModule.vue'
import SpeedModule from './SpeedModule.vue'
import TaskModule from './TaskModule.vue'
import TrialsModule from './TrialsModule.vue'

const { view, session, size } = useControl(), { planOf } = usePlans()
/** An experiment of v1 has a task with values, where one of v0.3 has settings */
const isV1 = computed(() => session.value?.status.isV1 === true)
/** That of the start: where the modules stand does not hang on the world that the animal is in */
const isTrack = computed(() => { const plan = planOf(); return !plan || isLong(plan) })
const columns = computed(() => columnsOf(view.modules, view.third, size.value)), isBeside = computed(() => !isTrack.value && isShown(view.modules, 'map') && isShown(view.modules, 'settings'))

function toggle(id: ModuleId): void {
  view.modules = toggleModule(view.modules, id)
  if ((id === 'events' || id === 'health') && isShown(view.modules, id)) view.third = id
}
const items = computed(() => MODULES.map(({ id, label }) => ({ label: id === 'settings' && isV1.value ? 'Task' : label, on: isShown(view.modules, id), keys: id === 'view' ? KEYS.view : undefined, run: () => toggle(id) })))
/** The two that share a place have one title of two words, of which one holds */
const THIRD = [{ value: 'events', label: 'Events', tip: 'What happened, the newest first' }, { value: 'health', label: 'Health', tip: 'Stimulus, ball, water, data, backend' }] as const
const hasTitles = computed(() => isShared(view.modules, size.value))
const COMPONENTS = computed(() => ({
  map: MapModule, settings: isV1.value ? TaskModule : SettingsModule, speed: SpeedModule, trials: TrialsModule, events: EventsModule, health: HealthModule, view: null
}) satisfies Record<ModuleId, unknown>)
const given = (id: ModuleId) => id === 'map' || id === 'settings' ? { isBeside: isBeside.value } : {}
</script>

<template>
  <TabTools><MenuButton :items="items" label="Modules" words data-key="modules-menu">Modules<Icon name="caret-down" :size="10" /></MenuButton></TabTools>
  <Columns v-if="columns.length" v-slot="{ id }" :columns="columns" :beside="isBeside">
    <component :is="COMPONENTS[id]" v-bind="given(id)" :class="{ 'is-between': id === 'events' && !hasTitles }">
      <template v-if="hasTitles && (id === 'events' || id === 'health')" #title><Words :value="view.third" :options="THIRD" label="What stands here" @change="view.third = $event" /></template>
    </component>
  </Columns>
  <p v-else class="none">No module is shown. Modules, above, brings them back.</p>
</template>

<style scoped>
/* One above the other: Health takes what it needs */
.is-between { min-height: 120px; }
.is-between + :deep(.module) { flex: none; }
</style>
