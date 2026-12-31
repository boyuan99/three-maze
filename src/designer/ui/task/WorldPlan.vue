<script setup lang="ts">
// The plan of a world, small, in the colours of the page: to tell one world from another at a glance.
import { computed } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { planDrawing, planSvg } from '../../analysis/index.ts'
import { useDesigner } from '../context.ts'
import { PLAN_INK } from '../start/plans.ts'

const props = defineProps<{ world: Id, height: number }>()
const WIDTH = 168
const ui = useDesigner()
const svg = computed(() => {
  const ir = ui.result.value.worlds[props.world]?.ir
  return ir ? planSvg(planDrawing(ir), { style: 'thumbnail', width: WIDTH, height: props.height, colors: PLAN_INK }) : ''
})
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html : drawn by planSvg() from numbers and the colours above -->
  <span class="plan" :style="{ width: `${WIDTH}px`, height: `${height}px` }" aria-hidden="true" v-html="svg" />
</template>

<style scoped>
.plan { display: block; overflow: hidden; }
.plan :deep(svg) { display: block; width: 100%; height: 100%; }
</style>
