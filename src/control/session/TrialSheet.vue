<script setup lang="ts">
// All trials of a session that is over.
import { computed } from 'vue'
import { isLong } from '../../console/map.ts'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import TabTools from '../parts/TabTools.vue'
import { usePlans } from './plans.ts'
import TrialFrames from './TrialFrames.vue'

const { session } = useControl(), { plainOf } = usePlans()
const plan = computed(() => plainOf()), trials = computed(() => session.value!.trials)
/** Where all of it is, whatever this window knows */
const data = computed(() => session.value!.status.isV1 ? 'folder of the session' : 'data file')
const why = computed(() => session.value!.status.trials === null ? `This experiment does not count trials. The ${data.value} has every position.`
  : session.value!.isRecord || (trials.value.length > 0 && !plan.value) ? `The paths and times of the trials are kept as long as this window is open. The ${data.value} has all of them.`
    : trials.value.length ? '' : 'No trial ended')
</script>

<template>
  <p v-if="why || !plan" class="none">{{ why }}</p>
  <template v-else>
    <TabTools><span v-whole class="clip hint">Each with its path, the rewarded end in green{{ isLong(plan) ? ', drawn wider than it is' : '' }}. Point at one for its time</span></TabTools>
    <TrialFrames all data-key="sheet" />
  </template>
</template>

<style scoped>
.hint { font-size: var(--text-label); color: var(--ink-3); }
</style>
