<script setup lang="ts">
// The shapes of a maze from above (src/console/map.ts), in cm, for the group of an <svg> that lays them out; the lines have their width in px.
import type { MapPlan } from '../../console/map.ts'

defineProps<{
  plan: MapPlan
  /** In a line of a list: thin walls, and nothing that stands in no way */
  small?: boolean
  /** Without the places where water is given */
  isBare?: boolean
}>()
</script>

<template>
  <g class="shapes" :class="{ 'is-small': small }">
    <path v-for="(floor, i) in plan.floors" :key="i" class="floor" :d="floor" />
    <template v-if="!isBare"><path v-if="plan.rewards" class="reward" :d="plan.rewards" /><path v-if="plan.ends" class="end" :d="plan.ends" /></template>
    <path v-if="plan.scenery && !small" class="scenery" :d="plan.scenery" />
    <path v-if="plan.blocks" class="wall" :d="plan.blocks" /><path v-if="plan.walls" class="wall" :d="plan.walls" />
    <path v-if="plan.above && !small" class="scenery" :d="plan.above" />
  </g>
</template>

<style scoped>
.shapes path { vector-effect: non-scaling-stroke; }
/* Its line lies under the fill: a floor of three boxes shows no seams, and an open edge is seen */
.floor { fill: var(--wash); stroke: var(--rule-firm); stroke-width: 2px; paint-order: stroke; }
.reward { fill: var(--green-wash); }
.end { fill: none; stroke: var(--green); stroke-width: 1px; }
.wall { fill: var(--ink-2); stroke: var(--ink-2); stroke-width: 1px; stroke-linejoin: miter; }
.scenery { fill: none; stroke: var(--ink-3); stroke-width: 1px; stroke-dasharray: 3 2; }
.is-small .wall { fill: none; }
.is-small .end { stroke-width: 0.75px; }
</style>
