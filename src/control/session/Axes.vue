<script setup lang="ts">
// The lines and figures of a chart (src/console/charts.ts), for its <svg>.
import type { Foot, Side } from '../../console/charts.ts'

defineProps<{ chart: { height: number, grid: string, axis: string, sides: Side[], feet: Foot[] } }>()
const isWord = (text: string) => /[a-z]/.test(text)
</script>

<template>
  <path class="chart__grid" :d="chart.grid" />
  <text v-for="{ text, x, y, isTight } in chart.sides" :key="y" class="chart__figure" :class="{ 'is-tight': isTight }" :x="x" :y="y" text-anchor="end">{{ text }}</text>
  <path class="chart__axis" :d="chart.axis" />
  <text v-for="{ text, x, anchor } in chart.feet" :key="`${text} ${x}`" :class="isWord(text) ? 'chart__word' : 'chart__figure'" :x="x" :y="chart.height - 3" :text-anchor="anchor">{{ text }}</text>
</template>
