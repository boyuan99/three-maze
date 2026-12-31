<script setup lang="ts">
// The line that shows where what is dragged on a data sheet will go.
import { useSorting } from '../fields/sorting.ts'

const { line } = useSorting()
</script>

<template>
  <Teleport to=".designer">
    <div
      v-if="line" class="sort-line" :style="{ left: `${line.left}px`, top: `${line.top - 1}px`, width: `${line.width}px` }"
    />
  </Teleport>
</template>

<style scoped>
.sort-line { position: fixed; z-index: 70; height: 2px; background: var(--blue); pointer-events: none; }
.sort-line::before {
  content: ''; position: absolute; left: -5px; top: -2px; width: 6px; height: 6px; border-radius: 3px; background: var(--page);
  box-shadow: inset 0 0 0 1.5px var(--blue);
}
</style>
