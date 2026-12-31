<script setup lang="ts">
// A floor plan with its lengths, as large as the place it is put in, drawn again as soon as the maze
// changes. The plan keeps its size on the page while the numbers change little, so one sees what a
// number does. A page of another colour than the plate names it in --paper: names and figures clear
// the lines behind them with it.
import { computed, ref } from 'vue'
import type { PlanDrawing } from '../../analysis/index.ts'
import { figureHeight, planFigure } from './figure.ts'
import { PLAN_INK } from './plans.ts'
import { useSize } from '../size.ts'

const props = withDefaults(defineProps<{
  drawing: PlanDrawing | null
  /** As high as the plan needs, at most this share of its width; without it the parent gives the height. */
  most?: number
  /** With a scale bar under it. */
  bar?: boolean
}>(), { most: 0, bar: true })

const box = ref<HTMLElement | null>(null)
const size = useSize(box)
const height = computed(() => {
  const { width, height: given } = size.value
  if (!props.most || !props.drawing || width <= 40) return given
  return figureHeight(props.drawing, width, Math.round(props.most * width), { bar: props.bar })
})
const picture = computed(() => {
  const { width } = size.value
  if (!props.drawing || width <= 40 || height.value <= 40) return ''
  return planFigure(props.drawing, width, height.value, PLAN_INK, { bar: props.bar })
})
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html : planSvg() escapes the names in it -->
  <div ref="box" class="plan" :style="most ? { height: `${height}px` } : {}" v-html="picture" />
</template>

<style scoped>
.plan { min-width: 0; min-height: 0; overflow: hidden; }
.plan :deep(svg) { display: block; }
</style>
