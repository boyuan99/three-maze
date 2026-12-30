<script setup lang="ts">
// What happened in the running session.
import { EVENT_WORDS } from '../../console/events.ts'
import Words from '../../ui/parts/Words.vue'
import { useControl } from '../control.ts'
import Module from '../parts/Module.vue'
import EventList from './EventList.vue'

const { view } = useControl()
defineSlots<{ title?(): unknown }>()
</script>

<template>
  <Module title="Events" room="list" ruled data-key="module events">
    <template v-if="$slots.title" #title><slot name="title" /></template>
    <template #aside><Words :value="view.eventsAs" :options="EVENT_WORDS" label="Which events" @change="view.eventsAs = $event" /></template>
    <EventList />
  </Module>
</template>
