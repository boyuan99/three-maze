<script setup lang="ts">
// The outline of a landmark's shape, small, for lists and menus.
import type { CueShape } from '../../skies/index.ts'

defineProps<{ shape: CueShape | 'skyline' | 'stars' }>()
const DISC = 'M7 1.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11z'
const PATHS: Record<CueShape | 'skyline' | 'stars', string> = {
  card: 'M1 3h12v8H1z',
  disc: DISC,
  ring: `${DISC}M7 4.4a2.6 2.6 0 1 1 0 5.2a2.6 2.6 0 1 1 0-5.2z`,
  cross: 'M5 1.5h4V5h3.5v4H9v3.5H5V9H1.5V5H5z',
  triangle: 'M7 1.5l6 11H1z',
  bars: 'M1 1.5h2.4v11H1zM5.8 1.5h2.4v11H5.8zM10.6 1.5H13v11h-2.4z',
  steps: 'M1 9.5h3V7h3V4.5h3V2h3v10.5H1z',
  skyline: 'M0 12.5V9l3-4 2.5 3L9 2.5 11.5 7 14 5v7.5z',
  stars: 'M2.5 3.5H4V5H2.5zM8 1.5h1.5V3H8zM11 6h1.5v1.5H11zM5.5 7H7v1.5H5.5zM2 10.5h1.5V12H2zM9 10.5h1.5V12H9z',
}
</script>

<template>
  <svg class="glyph" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path :d="PATHS[shape]" fill-rule="evenodd" /></svg>
</template>

<style scoped>
.glyph { display: block; flex: none; fill: currentColor; }
</style>
