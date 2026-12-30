<script setup lang="ts">
// The speed of the last minute with every reward and, where the rig records them, the licks: drawn four times a second, as often as there is a new
// value, and once a second while the stimulus has late frames. The pointer tells the figures.
import { computed, ref, shallowRef } from 'vue'
import { speedAt, speedOf } from '../../console/charts.ts'
import type { SpeedChart } from '../../console/charts.ts'
import { useControl } from '../control.ts'
import Axes from './Axes.vue'
import './charts.css'
import { useDrawing } from './drawing.ts'
import PointTip from './PointTip.vue'
import { useSize } from './size.ts'
import { isSparing } from './sparing.ts'

const { session, store, now, view } = useControl()
const place = ref<HTMLElement | null>(null), size = useSize(place), chart = shallowRef<SpeedChart | null>(null)
let drawn: unknown[] = []
function draw(): void {
  const its = session.value, at = view.closing?.since ?? Date.now()
  if (!its || !size.value.width) return
  const wanted = [Math.floor(at / (isSparing(its, at) ? 1000 : 250)), size.value, its.state]
  if (wanted.every((value, i) => value === drawn[i])) return
  drawn = wanted
  chart.value = speedOf(its, at, size.value)
}
useDrawing(draw, () => store.trackChanges, size, () => session.value?.state, now)

/** The pointer, px of the chart */
const pointer = ref<number | null>(null), pointed = computed(() => pointer.value === null || !chart.value ? null : speedAt(chart.value, pointer.value))
const tipAt = computed(() => {
  const { left = 0, top = 0 } = place.value?.getBoundingClientRect() ?? {}
  return { left: left + (pointed.value?.x ?? 0), top, height: 7 }
})
</script>

<template>
  <div ref="place" class="chart" @pointermove="pointer = $event.offsetX" @pointerleave="pointer = null">
    <svg v-if="chart" class="chart__drawing" :width="chart.width" :height="chart.height" role="img" aria-label="Speed of the animal in the last minute">
      <template v-for="({ x, y, width, height, isBad, word, fits, wordX, wordY }, i) in chart.spans" :key="i">
        <rect class="span" :class="{ 'is-bad': isBad }" :x="x" :y="y" :width="width" :height="height" /><text v-if="fits" class="chart__word span__word" :x="wordX" :y="wordY">{{ word }}</text>
      </template>
      <Axes :chart="chart" />
      <path class="gift" :d="chart.gifts" /><path class="gift is-by-hand" :d="chart.byHand" /><path class="lick" :d="chart.licks" /><path class="speed" :d="chart.line" />
      <text v-if="chart.handKey" class="chart__word is-by-hand" :x="chart.handKey.x" :y="chart.handKey.y" :text-anchor="chart.handKey.anchor">by hand</text>
      <path v-if="pointed" class="hair" :d="pointed.hair" />
      <circle v-if="chart.end" class="end" r="3.5" :cx="chart.end.x" :cy="chart.end.y" />
    </svg>
    <PointTip v-if="pointed" :text="pointed.text" :at="tipAt" />
  </div>
</template>

<style scoped>
.span { fill: var(--wash); }
.span.is-bad { fill: var(--red-wash); }
.span__word { stroke: none; }
.gift { fill: none; stroke: var(--green); stroke-width: 2; opacity: 0.8; }
.gift.is-by-hand { stroke: var(--ink); stroke-dasharray: 2 1.5; opacity: 1; }
.lick { fill: none; stroke: var(--ink-3); }
.speed { fill: none; stroke: var(--ink-2); stroke-width: 1.5; stroke-linejoin: round; stroke-linecap: round; }
.end { fill: var(--ink); stroke: var(--page); stroke-width: 2; }
.hair { stroke: var(--ink-4); }
</style>
