<script setup lang="ts">
// The lower part of the page of the experiments: its lists, whose titles are the switch between them. What belongs to the open one at the
// right end of the titles its component puts there with <TabTools>.
import { computed, h, provide, shallowRef } from 'vue'
import type { Component } from 'vue'
import Icon from '../ui/parts/Icon.vue'
import { useControl } from './control.ts'
import { useKeys } from './keyboard.ts'
import { TAB_TOOLS } from './parts/tabTools.ts'
import Tabs from './parts/Tabs.vue'
import ExperimentList from './rest/ExperimentList.vue'
import ProblemList from './rest/ProblemList.vue'
import SessionList from './rest/SessionList.vue'
import EventLog from './session/EventLog.vue'
import Modules from './session/Modules.vue'
import OutcomeTable from './session/OutcomeTable.vue'
import { useOutcomes } from './session/outcomes.ts'
import TrialSheet from './session/TrialSheet.vue'
import type { ListId } from './view.ts'

const LISTS: Record<ListId, Component> = {
  console: Modules, outcomes: () => h(OutcomeTable, { all: true }), trials: TrialSheet, events: EventLog, experiments: ExperimentList, sessions: SessionList, problems: ProblemList
}

const { session, isOn, isRunning, isRehearsal, view, rest, focus, openList } = useControl(), { counts } = rest, { isTelling } = useOutcomes()
const tabs = computed(() => {
  const experiments = { id: 'experiments', label: 'All experiments', count: counts.value.experiments } as const, sessions = { id: 'sessions', label: 'Sessions', count: counts.value.sessions } as const
  if (isOn.value) return [{ id: 'console', label: isRehearsal.value ? 'This rehearsal' : 'This session' } as const, experiments]
  if (session.value?.state === 'ended') {
    const trials = { id: 'trials', label: 'Trials', count: session.value.status.trials ?? undefined } as const
    // How they have ended decides whether it was a good one: that comes first. Of an earlier session only its record is kept, without what happened in it
    return [
      ...isTelling.value ? [{ id: 'outcomes', label: 'Outcomes' } as const] : [], trials, ...session.value.isRecord ? [] : [{ id: 'events', label: 'Events' } as const], experiments, sessions
    ]
  }
  return [experiments, sessions, ...counts.value.problems ? [{ id: 'problems', label: 'Problems', count: counts.value.problems } as const] : []]
})
/** A list that there is not now falls back to the first */
const open = computed<ListId>({
  get: () => tabs.value.some(({ id }) => id === view.lower) ? view.lower : tabs.value[0]!.id,
  set: openList,
})
/** The two lists of which there can be many lines have a field over them, with this data-key */
useKeys({
  find() {
    if (open.value !== 'sessions' && open.value !== 'experiments') open.value = 'experiments'
    void focus('find')
  },
})
const isDeaf = computed(() => isRunning.value && !view.hasKeyboard && (open.value === 'console' || open.value === 'experiments'))
const tools = shallowRef<HTMLElement | null>(null)
provide(TAB_TOOLS, tools)
</script>

<template>
  <section class="lower">
    <Tabs v-model="open" :tabs="tabs">
      <span v-if="isDeaf" class="deaf"><Icon name="keyboard" :size="15" />Keys work after a click here</span>
      <div ref="tools" class="tools" />
    </Tabs>
    <component :is="LISTS[open]" />
  </section>
</template>

<style scoped>
.lower { display: flex; flex-direction: column; flex: 1 0 271px; height: 0; overflow-x: clip; }
.deaf { display: inline-flex; align-items: center; gap: 6px; flex: none; font-size: var(--text-label); color: var(--ink); }
.tools { display: contents; }
</style>
