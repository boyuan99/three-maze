<script setup lang="ts">
// A maze or a world from above with its lengths, as the scene designer draws it on a data sheet: where the animal starts and where water is given,
// and the numbers of the problems at their objects. In the place of the picture (../parts/Picture.vue).
import { computed } from 'vue'
import { ARROW, measuredPlan } from '../../console/map.ts'
import type { Laid, MapPlan } from '../../console/map.ts'
import type { PositionRow } from '../../console/plan.ts'
import MazeShapes from '../parts/MazeShapes.vue'
import { useShown } from '../session/shown.ts'

const props = defineProps<{
  name: string
  plan: MapPlan
  /** How large the page says that it is, across and along, cm */
  floor: readonly [across: number, along: number]
  /** Where the animal stands at first, if that is not the middle of all lengths */
  from?: PositionRow
  /** The places of numbers on it */
  marks?: (laid: Laid) => ReadonlyArray<{ number: number, place: readonly [number, number] }>
}>()
const { size } = useShown()
const measured = computed(() => {
  // The place of the picture: --picture in ../window.css
  const wide = Math.max(340, Math.min(0.39 * size.value.width, 0.78 * size.value.height - 180, 640))
  return measuredPlan(props.plan, props.floor, wide, wide * 9 / 16, props.from)
})
</script>

<template>
  <svg class="plan" :width="measured.width" :height="measured.height" :viewBox="measured.viewBox" role="img" :aria-label="`${name} from above, ${floor[0]} by ${floor[1]} cm`">
    <g :transform="measured.laid.transform"><MazeShapes :plan="plan" /></g>
    <g :transform="measured.start"><path class="plan__start" :d="ARROW" /></g>
    <path class="plan__line" :d="measured.lines" /><path class="plan__tick" :d="measured.ticks" />
    <text v-for="{ x, y, turn, text } in measured.figures" :key="text + turn" class="plan__length" :transform="`translate(${x} ${y}) rotate(${turn})`" text-anchor="middle">{{ text }}</text>
    <g v-for="{ number, place } in marks?.(measured.laid)" :key="number" class="plan__mark" :transform="`translate(${place})`"><rect x="-9" y="-9" width="18" height="18" rx="3" /><text y="4" text-anchor="middle">{{ number }}</text></g>
  </svg>
</template>

<style scoped>
.plan { display: block; overflow: visible; }
.plan path { vector-effect: non-scaling-stroke; }
.plan__start { fill: var(--yellow-wash); stroke: var(--yellow); stroke-width: 1.2px; }
.plan__line { fill: none; stroke: var(--tick); }
.plan__tick { fill: none; stroke: var(--ink-2); }
.plan__length { font: var(--regular) 12px var(--mono); fill: var(--ink-2); paint-order: stroke; stroke: var(--page); stroke-width: 10px; }
.plan__mark rect { fill: var(--yellow-wash); stroke: var(--yellow); }
.plan__mark text { font: var(--medium) 11px var(--mono); fill: var(--yellow); }
</style>
