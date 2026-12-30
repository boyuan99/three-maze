<script setup lang="ts">
// How a trial has ended, as a small shape (src/console/outcomes.ts): full if it had water.
import { shapeAt } from '../../console/outcomes.ts'
import type { Shape } from '../../console/outcomes.ts'

withDefaults(defineProps<{ shape: Shape, full?: boolean, size?: number }>(), { size: 9 })
</script>

<template>
  <svg class="mark" :class="{ 'is-full': full }" :width="size" :height="size" aria-hidden="true"><path :d="shapeAt(shape, size / 2, size / 2, size * 0.32)" /></svg>
</template>

<style scoped>
.mark { display: block; flex: none; overflow: visible; }
.mark path { fill: var(--page); stroke: currentColor; stroke-width: 1.1px; }
.mark.is-full path { fill: currentColor; }
</style>
