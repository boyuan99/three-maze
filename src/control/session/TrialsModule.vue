<script setup lang="ts">
// The trials of a running session: how long each took, where each went, or in v1 with what they have ended.
import { computed } from 'vue'
import { recentMedian } from '../../console/charts.ts'
import Words from '../../ui/parts/Words.vue'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import Module from '../parts/Module.vue'
import OutcomeTable from './OutcomeTable.vue'
import { useOutcomes } from './outcomes.ts'
import { usePlans } from './plans.ts'
import TimesChart from './TimesChart.vue'
import TrialFrames from './TrialFrames.vue'

const { session, view } = useControl(), { planOf } = usePlans(), hasPlan = computed(() => planOf() !== null)
const { isTelling } = useOutcomes()
const AS = [{ value: 'times', label: 'Times', tip: 'How long each took' }, { value: 'paths', label: 'Paths', tip: 'Where each went' }] as const
const options = computed(() => isTelling.value ? [...AS, { value: 'outcomes', label: 'Outcomes', tip: 'How they ended, block by block' } as const] : AS)
/** One that is not there falls back to the first */
const as = computed(() => options.value.some(({ value }) => value === view.trialsAs) ? view.trialsAs : 'times')
const isCounted = computed(() => session.value!.status.trials !== null), isPaths = computed(() => as.value === 'paths')
const trials = computed(() => session.value!.trials), median = computed(() => isCounted.value && as.value === 'times' ? recentMedian(trials.value) : null)
</script>

<template>
  <Module title="Trials" room="chart" :ruled="isCounted && isPaths" class="trials" :class="{ 'has-paths': as !== 'times', 'has-outcomes': isTelling }" data-key="module trials">
    <template #aside>
      <span v-if="median !== null" v-tip="'The line: the median of each trial and the 14 before it. This is where it ends'" class="key"><i />median {{ median.toFixed(1) }} s</span>
      <Words v-if="isCounted" :value="as" :options="options" label="The trials as" @change="view.trialsAs = $event" />
    </template>
    <p v-if="!isCounted" class="nothing">This experiment does not count them</p>
    <OutcomeTable v-else-if="as === 'outcomes'" />
    <TrialFrames v-else-if="isPaths && hasPlan" />
    <p v-else-if="isPaths" class="nothing">Which maze the stimulus shows is not known here</p>
    <TimesChart v-else />
  </Module>
</template>

<style scoped>
.trials.has-paths { max-height: none; }
.key { display: inline-flex; align-items: center; gap: 5px; }
.key i { width: 14px; height: 2px; border-radius: 1px; background: var(--ink); }
@container module (max-width: 350px) { .has-outcomes .key { display: none; } }
</style>
