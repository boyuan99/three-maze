<script setup lang="ts">
// The page of the serial monitor while a session runs, which has the port itself: how its samples come. A rehearsal opens no port.
import { computed } from 'vue'
import { lasting, thousands, timeOf } from '../../console/words.ts'
import { useControl } from '../control.ts'
import Cell from '../parts/Cell.vue'
import Cells from '../parts/Cells.vue'
import Fact from '../parts/Fact.vue'
import Plate from '../parts/Plate.vue'
import Voice from '../parts/Voice.vue'

/** Twenty samples come in a second: after so long without one something is wrong, ms */
const OLD_MS = 1000

const { session, now, view } = useControl()
const status = computed(() => session.value!.status), samples = computed(() => status.value.samples), isLost = computed(() => session.value!.state === 'lost')
/** When the last sample came: so long before the status that has told it */
const lastAt = computed(() => samples.value.ageMs === null ? null : session.value!.heardAt - samples.value.ageMs)
/** How long ago that was: as the backend has told it, and longer once nothing is heard of that */
const age = computed(() => lastAt.value === null ? null : isLost.value ? now.value - lastAt.value : samples.value.ageMs)
const isOld = computed(() => age.value !== null && age.value > OLD_MS), tone = computed(() => isOld.value ? 'bad' as const : '')
const rate = computed(() => age.value === null ? null : Math.round(samples.value.perSecond))
</script>

<template>
  <main class="page">
    <Voice heading :text="status.rehearsal ? 'No port is open' : `The session has ${status.port ?? 'the port'}`" label="The port">
      <template #facts><Fact :text="status.rehearsal ? 'A rehearsal opens none: a walker or the arrow keys are in the place of the ball.' : 'It reads the ball itself; a port can have only one reader.'" gives="way" /></template>
    </Voice>
    <Plate>
      <Cells v-if="!status.rehearsal" kind="figures" :old="isLost">
        <Cell label="Samples a second" :value="rate" :more="status.isV1 ? '' : 'usually 20'" :tone="tone" sign="" data-key="cell Samples a second" />
        <Cell
          label="Last sample" :value="age === null ? null : isOld ? lasting(age) : 'now'" :more="age === null ? 'none yet' : isOld ? `ago, at ${timeOf(lastAt!)}` : `less than ${age < 100 ? '0.1' : '1'} s ago`"
          :tone="tone" sign="" data-key="cell Last sample"
        />
        <Cell label="Samples" :value="thousands(samples.count)" :more="`since ${timeOf(status.startedAt)}`" data-key="cell Samples" />
      </Cells>
    </Plate>
    <p class="none">
      <template v-if="status.rehearsal">Lines come here again when the rehearsal has ended.</template>
      <template v-else>The lines themselves come here again when the session has ended. The keys of the steps work here, too{{ view.hasKeyboard ? '.' : ', after a click.' }}</template>
    </p>
  </main>
</template>
