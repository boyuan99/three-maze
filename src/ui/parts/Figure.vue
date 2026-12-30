<script setup lang="ts">
// A figure that is worked out and can only be read, set as the number fields are (NumberInput.vue), so that
// figures and units stand under each other whether they can be changed or not.
defineProps<{ value: string, unit?: string, warned?: boolean }>()
</script>

<template>
  <span class="figure" :class="{ 'is-warned': warned }">
    <span class="figure__value">{{ value }}</span><span class="figure__unit">{{ unit }}</span>
  </span>
</template>

<style scoped>
.figure { display: inline-flex; align-items: center; min-width: 0; }
.figure__value { display: inline-flex; align-items: center; height: 23px; padding: 0 5px; font: var(--regular) var(--text-figure)/26px var(--mono); color: var(--ink-2); white-space: nowrap; }
.figure__unit { min-width: 22px; padding-left: 3px; font-size: var(--text-note); color: var(--ink-3); white-space: nowrap; }
.is-warned .figure__value { border-radius: var(--radius-s); background: var(--yellow-wash); color: var(--yellow); }
</style>
