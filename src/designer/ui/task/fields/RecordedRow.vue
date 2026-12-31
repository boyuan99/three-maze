<script setup lang="ts">
// Whether a value is written into the trials table at the end of every trial.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import OnOff from '../../../../ui/parts/OnOff.vue'
import Row from '../../../../ui/parts/Row.vue'
import { useTaskActions } from '../actions.ts'
import { useTask } from '../store.ts'

const props = defineProps<{ id: Id }>()
const store = useTask()
const actions = useTaskActions()
const recorded = computed(() => store.task.value?.record?.perTrial?.includes(props.id) ?? false)
</script>

<template>
  <Row label="Recorded" tip="Written into the trials table at the end of every trial">
    <OnOff :value="recorded" label="Recorded with every trial" @change="on => actions.setRecorded(id, on)" />
  </Row>
</template>
