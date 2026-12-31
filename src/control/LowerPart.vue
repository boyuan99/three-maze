<script setup lang="ts">
// The lower part of the page of the experiments. At rest its two lists, whose titles are the switch between them. While a session runs it belongs to that alone, with its
// modules, and nothing stands on a level with it: to choose what comes next the list takes their place for a while. What belongs to what is open at the right end
// of the titles its component puts there with <TabTools>.
import { computed, provide, shallowRef } from 'vue'
import type { Component } from 'vue'
import Button from '../ui/parts/Button.vue'
import Icon from '../ui/parts/Icon.vue'
import { useControl } from './control.ts'
import { useKeys } from './keyboard.ts'
import { TAB_TOOLS } from './parts/tabTools.ts'
import Tabs from './parts/Tabs.vue'
import ExperimentList from './rest/ExperimentList.vue'
import SessionList from './rest/SessionList.vue'
import Modules from './session/Modules.vue'
import type { ListId, View } from './view.ts'

const PARTS: Record<View['lower'], Component> = { console: Modules, experiments: ExperimentList, sessions: SessionList }

const { isOn, isRunning, isRehearsal, view, rest, focus, openList } = useControl(), { counts } = rest
const own = computed(() => isRehearsal.value ? 'rehearsal' : 'session')
const tabs = computed((): Array<{ id: ListId | 'console', label: string, count?: number }> => {
  const experiments = { id: 'experiments', label: 'All experiments', count: counts.value.experiments } as const
  if (!isOn.value) return [experiments, { id: 'sessions', label: 'Sessions', count: counts.value.sessions }]
  return [view.lower === 'experiments' ? experiments : { id: 'console', label: `This ${own.value}` }]
})
/** What there is not now falls back to the first */
const open = computed<View['lower']>({
  get: () => tabs.value.some(({ id }) => id === view.lower) ? view.lower : tabs.value[0]!.id,
  set: openList,
})
/** Each of the lists has a field over it, with this data-key */
useKeys({
  find() {
    if (open.value === 'console') open.value = 'experiments'
    void focus('find')
  },
})
const isDeaf = computed(() => isRunning.value && !view.hasKeyboard)
const tools = shallowRef<HTMLElement | null>(null)
provide(TAB_TOOLS, tools)
</script>

<template>
  <section class="lower">
    <Tabs v-model="open" :tabs="tabs" :fixed="isOn">
      <span v-if="isDeaf" class="deaf"><Icon name="keyboard" :size="15" />Keys work after a click here</span>
      <div ref="tools" class="tools" />
      <Button v-if="isOn && open === 'console'" icon="list" data-key="what-comes-next" data-keeps-focus @click="openList('experiments')">What comes next</Button>
      <Button v-else-if="isOn" icon="arrow-u-up-left" data-key="back-to-session" data-keeps-focus @click="openList('console')">Back to the {{ own }}</Button>
    </Tabs>
    <component :is="PARTS[open]" />
  </section>
</template>

<style scoped>
.lower { display: flex; flex-direction: column; flex: 1 0 271px; height: 0; overflow-x: clip; }
.deaf { display: inline-flex; align-items: center; gap: 6px; flex: none; font-size: var(--text-label); color: var(--ink); }
.tools { display: contents; }
</style>
