<script setup lang="ts">
// In which world each trial of a rehearsed session is, or the parts of it: a row for each world, with a bar for every
// while there, from left to right. On the scale of the trials, or of the time where there are none.
import { computed } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import type { Rehearsal } from '../../task/rehearse.ts'
import { worldBars } from '../../task/session.ts'

const props = defineProps<{
  rehearsal: Rehearsal
  worlds: readonly Id[]
  width: number
  /** The number of trials the width stands for: those planned, or those rehearsed. */
  total?: number
}>()
const ROW = 13
/** A gap between two bars, and never less than a hair of one. */
const runs = computed(() => worldBars(props.rehearsal, props.total ?? 0, props.width)
  .map(({ world, from, to }) => ({ world, x: from, width: Math.max(1, to - from - 0.75) })))
</script>

<template>
  <svg class="run" :width="width" :height="worlds.length * ROW" role="img" aria-label="The world of each trial, as rehearsed">
    <g v-for="(world, i) in worlds" :key="world" :transform="`translate(0 ${i * ROW})`">
      <path class="run__line" :d="`M0 ${ROW - 4.5}H${width}`" />
      <rect
        v-for="(run, k) in runs.filter(one => one.world === world)" :key="k" class="run__bar" :x="run.x" y="3" :width="run.width"
        height="6"
      />
    </g>
  </svg>
</template>

<style scoped>
.run { display: block; overflow: visible; }
.run__line { stroke: var(--rule); }
.run__bar { fill: var(--ink-2); }
</style>
