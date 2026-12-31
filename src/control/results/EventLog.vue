<script setup lang="ts">
// What happened in a session that is over.
import { EVENT_WORDS } from '../../console/events.ts'
import Words from '../../ui/parts/Words.vue'
import TabTools from '../parts/TabTools.vue'
import EventList from '../session/EventList.vue'
import { useShown } from '../session/shown.ts'

const { view } = useShown()
</script>

<template>
  <TabTools><Words :value="view.eventsAs" :options="EVENT_WORDS" label="Which events" @change="view.eventsAs = $event" /></TabTools>
  <div class="log"><EventList /></div>
</template>

<style scoped>
.log { flex: 1; display: flex; min-height: 0; padding: 0 var(--edge); }
.log :deep(.events) { max-width: 780px; }
</style>
