<script setup lang="ts">
// On or off, in words. null: the selected things differ.
import Words from './Words.vue'

defineProps<{ value: boolean | null, label: string, disabled?: boolean }>()
const emit = defineEmits<{ change: [value: boolean] }>()
const OPTIONS = [{ value: true, label: 'On' }, { value: false, label: 'Off' }]
</script>

<template>
  <Words :value="value" :options="OPTIONS" :label="label" :disabled="disabled" @change="value => emit('change', value)" />
</template>
