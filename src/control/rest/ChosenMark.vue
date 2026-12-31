<script setup lang="ts">
// The mark beside what is chosen for this PC (PcChoice.vue): the file has something else, which its tooltip names.
import { vTip } from '../../ui/tip.ts'

defineProps<{
  /** null if nobody can say it */
  inFile: string | null
}>()
</script>

<template>
  <small v-tip="inFile === null ? 'The file decides it in its code' : `The file has ${inFile}`" class="mark">chosen here</small>
</template>

<style scoped>
.mark { flex: none; font: var(--regular) var(--text-label) var(--sans); letter-spacing: 0; white-space: nowrap; color: var(--ink-3); }
</style>
