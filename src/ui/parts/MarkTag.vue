<script setup lang="ts">
// The number that ties a remark to its place, coloured by how bad it is.
defineProps<{ number?: number | string, severity: 'error' | 'warning' | 'info' }>()
/** Its colour, for those who do not see it. */
const WORDS = { error: 'Error', warning: 'Warning', info: 'Remark' }
</script>

<template>
  <span class="mark" :class="`is-${severity}`" role="img" :aria-label="`${WORDS[severity]} ${number ?? ''}`.trim()"><slot>{{ number }}</slot></span>
</template>

<style scoped>
.mark {
  display: inline-grid; place-items: center; flex: none; min-width: 16px; height: 16px; padding: 0 4px; border-radius: var(--radius-s);
  font: var(--medium) var(--text-key)/16px var(--mono); background: var(--wash); color: var(--ink-3);
}
.mark.is-warning { background: var(--yellow-wash); color: var(--yellow); }
.mark.is-error { background: var(--red-wash); color: var(--red); }
</style>
