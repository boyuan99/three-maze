<script setup lang="ts">
// How fast the animal runs, how far it has run, and how often it has licked.
import { computed } from 'vue'
import { metres, signed, thousands } from '../../console/words.ts'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import Module from '../parts/Module.vue'
import { isCutOff } from './over.ts'
import SpeedChart from './SpeedChart.vue'

const { session, alarms } = useControl()
/** Nobody knows how fast it is now. Between two trials v0.3 has no positions; the runtime of v1 has them all the time */
const isOld = computed(() => isCutOff(alarms.value)), status = computed(() => session.value!.status)
const speed = computed(() => isOld.value || !(status.value.isV1 || session.value!.trial) ? '\u2013' : signed(status.value.position.speed)), distance = computed(() => session.value!.distance)
const licks = computed(() => status.value.licks?.count)
</script>

<template>
  <Module title="Speed" room="chart" data-key="module speed" :class="{ 'has-licks': licks !== undefined }">
    <template #aside>
      <span class="now" :class="{ 'is-old': isOld }"><b>{{ speed }}</b> cm/s</span>
      <span v-if="distance !== null" v-tip="'Its way through the maze since the start, without what puts it back there. On the ball it has run further where a wall held it'" class="now is-way"><b>{{ metres(distance) }}</b> run</span>
      <span class="key is-reward"><i />reward</span>
      <span v-if="licks !== undefined" v-tip="'So often it has touched the spout since the start. A tick in the chart is one touch, or several at once'" class="key" data-key="licks">
        <i class="is-lick" /><b>{{ thousands(licks) }}</b> {{ licks === 1 ? 'lick' : 'licks' }}
      </span>
    </template>
    <SpeedChart />
  </Module>
</template>

<style scoped>
.now b { font-weight: var(--medium); color: var(--ink); }
.now.is-old b { color: var(--red); }
.key { display: inline-flex; align-items: center; gap: 5px; }
.key b { font-weight: var(--medium); color: var(--ink); }
.key i { width: 2px; height: 10px; background: var(--green); }
.key i.is-lick { width: 1px; height: 6px; background: var(--ink-3); }
@container module (max-width: 330px) { .has-licks .is-reward { display: none; } }
@container module (max-width: 270px) { .has-licks .is-way { display: none; } }
</style>
