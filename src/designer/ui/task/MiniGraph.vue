<script setup lang="ts">
// A task as a small picture without words: its states and the ways between them.
import { computed } from 'vue'
import type { Task } from '../../../experiment/types.ts'
import { drawTask } from '../../task/drawing.ts'
import { headPath, linePath } from '../../task/paths.ts'
import { measure } from './measure.ts'

const props = defineProps<{ task: Task }>()
const WIDTH = 132, HEIGHT = 76
const drawing = computed(() => drawTask({ task: props.task, worlds: {} }, {
  measure: measure.value, picture: () => true, page: { x: 8 * WIDTH, y: 8 * HEIGHT },
}))
const scale = computed(() => Math.min(
  0.15, (WIDTH - 4) / drawing.value.bounds.width, (HEIGHT - 4) / drawing.value.bounds.height
))
const box = computed(() => {
  const { x, y, width, height } = drawing.value.bounds
  const [w, h] = [WIDTH / scale.value, HEIGHT / scale.value]
  return `${x + width / 2 - w / 2} ${y + height / 2 - h / 2} ${w} ${h}`
})
</script>

<template>
  <svg class="mini" :width="WIDTH" :height="HEIGHT" :viewBox="box" aria-hidden="true" :style="{ '--px': `${1 / scale}px` }">
    <g v-for="state in drawing.states" :key="state.id">
      <rect class="mini__body" :x="state.x" :y="state.y" :width="state.width" :height="state.height" />
      <rect class="mini__picture" :x="state.x" :y="state.y + 36" :width="state.width" :height="state.picture" />
      <path class="mini__rule" :d="`M${state.x} ${state.y}h${state.width}`" />
    </g>
    <g v-for="flow in drawing.flows" :key="flow.key">
      <path class="mini__line" :d="linePath(flow.points)" />
      <path class="mini__head" :d="headPath(flow.points)" />
    </g>
  </svg>
</template>

<style scoped>
.mini { display: block; }
.mini__body { fill: var(--wash); }
.mini__picture { fill: var(--rule-firm); }
.mini__rule { stroke: var(--ink); stroke-width: calc(1.25 * var(--px)); }
.mini__line { fill: none; stroke: var(--ink-3); stroke-width: var(--px); }
.mini__head { fill: var(--ink-3); stroke: var(--ink-3); stroke-width: calc(2 * var(--px)); stroke-linejoin: round; }
</style>
