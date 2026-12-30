<script setup lang="ts">
// A name that exists only where it is used: a timer, the outcome of a trial. One picks one that is
// there or types another at the foot of the list, which makes it.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import Picker from '../../../../ui/parts/Picker.vue'
import NewName from './NewName.vue'

const props = defineProps<{
  value: Id
  names: readonly Id[]
  label: string
  /** What a new one is called: 'New outcome'. */
  add: string
}>()
const emit = defineEmits<{ change: [name: Id] }>()
const options = computed(() => [...new Set([...props.names, props.value])].map(name => ({ value: name, label: name })))
function take(name: Id, close: () => void): void {
  close()
  if (name !== props.value) emit('change', name)
}
</script>

<template>
  <Picker :value="value" :options="options" :label="label" mono @change="next => emit('change', next)">
    <template #foot="{ close }"><NewName :add="add" @take="name => take(name, close)" /></template>
  </Picker>
</template>
