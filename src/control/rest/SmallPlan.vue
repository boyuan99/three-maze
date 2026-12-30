<script setup lang="ts">
// A maze or a world from above in a line of a list, a few px high.
import { computed } from 'vue'
import { layOut } from '../../console/map.ts'
import type { MapPlan } from '../../console/map.ts'
import MazeShapes from '../parts/MazeShapes.vue'

const props = defineProps<{ plan: MapPlan }>()
/** So small, the walls of a maze with some thousand objects are a grey spot, and they are painted anew whenever the pointer passes over the line, by the
 *  process that draws the stimulus as well. Letters of path data */
const MOST = 100_000
const its = computed(() => props.plan.walls.length + props.plan.blocks.length > MOST ? { ...props.plan, walls: '', blocks: '' } : props.plan)
/** Drawn a little wider than it is, if it has to be: a thin track would be a line */
const laid = computed(() => layOut(its.value, 48, 24, { least: 5 }))
</script>

<template>
  <svg class="plan" :width="Math.ceil(laid.width)" :height="Math.ceil(laid.height)" aria-hidden="true"><g :transform="laid.transform"><MazeShapes :plan="its" small /></g></svg>
</template>

<style scoped>
.plan { display: block; overflow: visible; }
</style>
