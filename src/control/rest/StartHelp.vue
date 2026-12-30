<script setup lang="ts">
// What else helps than to try again when a session of v1 could not start (src/console/failures.ts), at the end of the line that says why. What to do
// about the rig file or the experiment is the same as on the page at rest. A frame clock that has failed its check one can only do without: to try
// an experiment out on a PC whose screen keeps no time, which the record says then.
import { computed, ref } from 'vue'
import { failureOf } from '../../console/failures.ts'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import Fact from '../parts/Fact.vue'
import { takesPress, vSettles } from '../press.ts'
import { useShelf } from './shelf.ts'

const props = defineProps<{ error: string }>()
const { entry, start, openDesigner, rest: { rig, entryBy, startOf } } = useControl(), { showFile } = useShelf()
const help = computed(() => failureOf(props.error).help), path = computed(() => entryBy(entry.value ?? '')?.design?.path)

/** It starts something: a press that was meant for what stood here before is none */
const anyway = ref<HTMLButtonElement | null>(null), ANYWAY = 'Run all the same'
function runAnyway({ detail, timeStamp }: MouseEvent): void {
  if (takesPress(anyway.value!, detail > 0, timeStamp)) void start(startOf(entry.value ?? '', false, { allowFailedClock: true }))
}
</script>

<template>
  <template v-if="help === 'rig'">
    <Fact kind="link"><template #whole><button type="button" class="link" data-key="choose rig" data-keeps-focus @click="rig.choose()">Choose another rig file</button></template></Fact>
    <Fact v-if="rig.now.value" kind="link"><template #whole><button type="button" class="link" data-key="show rig" data-keeps-focus @click="showFile(rig.now.value!.path)">Show the rig file</button></template></Fact>
  </template>
  <Fact v-else-if="help === 'design' && path" kind="link"><template #whole><button type="button" class="link" data-key="mend" data-keeps-focus @click="openDesigner(path)">Edit in the designer</button></template></Fact>
  <Fact v-else-if="help === 'clock'" kind="link">
    <template #whole>
      <button
        ref="anyway" v-settles="{ weight: 'starts', words: ANYWAY }" v-tip="'To try the experiment out. Not with an animal: nobody knows when it sees what. The record says so'" type="button" class="link" data-key="run anyway"
        data-keeps-focus @click="runAnyway"
      >
        {{ ANYWAY }}
      </button>
    </template>
  </Fact>
</template>
