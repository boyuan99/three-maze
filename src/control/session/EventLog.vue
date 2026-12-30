<script setup lang="ts">
// What happened in a session that is over.
import { EVENT_WORDS } from '../../console/events.ts'
import Words from '../../ui/parts/Words.vue'
import { useControl } from '../control.ts'
import TabTools from '../parts/TabTools.vue'
import EventList from './EventList.vue'

const { view } = useControl()
</script>

<template>
  <TabTools><Words :value="view.eventsAs" :options="EVENT_WORDS" label="Which events" @change="view.eventsAs = $event" /></TabTools>
  <div class="log"><EventList /></div>
</template>

<style scoped>
.log { flex: 1; display: flex; min-height: 0; padding: 0 var(--edge); }
.log :deep(.events) { max-width: 780px; }
</style>
