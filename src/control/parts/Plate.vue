<script setup lang="ts">
// A picture beside four cells: before a session what a start will open, while it runs the figures that one reads from across the
// room, and at the end its sum. As high in every state, so that what stands below never moves.
defineSlots<{ picture?(): unknown, default(): unknown }>()
</script>

<template>
  <section class="plate" :class="{ 'has-picture': $slots.picture }"><slot name="picture" /><slot /></section>
</template>

<style scoped>
.plate { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gap); flex: none; padding: 9px var(--edge) 0; }
.plate.has-picture { grid-template: minmax(calc(var(--picture) * 0.5625 + 24px), auto) / var(--picture) minmax(0, 1fr); }
.plate:not(.has-picture) :deep(.cells) { grid-template: auto / repeat(4, minmax(0, 1fr)); }
</style>
