<script setup lang="ts">
// How long every trial took: a point for each, filled if it was rewarded and hollow if it gave no water, and through them the line of the
// median. In v1 the shape of a point says how the trial has ended, and lines where a block began. It is drawn when a trial ends or is
// picked; the one that runs grows once a second by itself. The pointer or the arrow keys go from trial to trial.
import { computed, ref, shallowRef, watch } from 'vue'
import { growingOf, timesOf, trialAt, trialWords } from '../../console/charts.ts'
import type { TimesChart } from '../../console/charts.ts'
import { plural } from '../../console/words.ts'
import { useControl } from '../control.ts'
import Axes from './Axes.vue'
import './charts.css'
import OutcomeKey from './OutcomeKey.vue'
import { useOutcomes } from './outcomes.ts'
import { usePicking } from './picking.ts'
import PointTip from './PointTip.vue'
import { useSize } from './size.ts'

/** So many trials the arrow keys up and down go */
const ACROSS = 10
const { session, now } = useControl(), { trials, number, picked, toggle, point, along } = usePicking(), { isTelling, shapeOf } = useOutcomes()
const place = ref<HTMLElement | null>(null), size = useSize(place), chart = shallowRef<TimesChart | null>(null)
watch([trials, () => session.value?.state, number, size, shapeOf], ([, , one, room, shape]) => {
  if (session.value && room.width) chart.value = timesOf(session.value, room, one, chart.value, shape)
}, { immediate: true })
const growing = computed(() => chart.value && session.value && growingOf(chart.value, session.value, now.value))

const under = ({ offsetX }: MouseEvent) => chart.value ? trialAt(chart.value, offsetX) : null
/** The pointer is on the chart, or the keyboard has picked one here */
const isHere = ref(false)
function move(event: PointerEvent): void {
  isHere.value = true
  point(under(event)?.number ?? null)
}
function leave(): void {
  isHere.value = false
  point(null)
}
function press(event: MouseEvent): void {
  const trial = under(event)
  if (trial) toggle(trial.number)
}
function onKey(event: KeyboardEvent): void {
  if (along(event, ACROSS)) isHere.value = picked.value !== null
}
const tip = computed(() => {
  const at = chart.value?.picked, trial = number.value === null ? undefined : chart.value?.known.get(number.value)
  if (!isHere.value || !at || !trial || !place.value) return null
  const { left, top } = place.value.getBoundingClientRect()
  return { text: trialWords(trial), at: { left: left + at.x, top: top + at.y - 5 } }
})
</script>

<template>
  <OutcomeKey v-if="isTelling" />
  <div
    ref="place" class="chart" tabindex="0" role="application" :aria-label="`How long ${plural(trials.length, 'trial')} took. The arrow keys go from trial to trial`"
    @pointermove="move" @pointerleave="leave" @click="press" @keydown="onKey" @blur="isHere = false"
  >
    <svg v-if="chart" class="chart__drawing" :width="chart.width" :height="chart.height" aria-hidden="true">
      <Axes :chart="chart" /><text class="chart__figure" :x="chart.unit.x" :y="chart.unit.y">s</text>
      <template v-for="({ name, line, x, fits }) in chart.blocks" :key="name"><path class="block" :d="line" /><text v-if="fits" class="chart__word" :x="x" y="11">{{ name }}</text></template>
      <path class="dots" :stroke-width="chart.dotWidth" :d="chart.dots" /><path class="full" :d="chart.full" /><path class="dry" :d="chart.dry" /><path class="dry" :d="chart.hollow" /><path class="over" :d="chart.over" />
      <path class="median" :d="chart.median" />
      <template v-if="growing"><path class="stem" :d="growing.stem" /><circle class="growing" r="2.4" :cx="growing.x" :cy="growing.y" /></template>
      <template v-if="chart.picked"><path class="stem is-picked" :d="chart.picked.stem" /><circle class="picked" r="3.4" :cx="chart.picked.x" :cy="chart.picked.y" /></template>
      <template v-if="chart.key"><path class="dry" :d="chart.key.ring" /><text class="chart__word" :x="chart.key.x" :y="chart.key.y">no water</text></template>
    </svg>
    <PointTip v-if="tip" v-bind="tip" />
  </div>
</template>

<style scoped>
.dots { fill: none; stroke: var(--ink-3); stroke-linecap: round; }
.dry { fill: var(--page); stroke: var(--ink-2); stroke-width: 1.1; }
.full { fill: var(--ink-3); }
.over { fill: none; stroke: var(--ink-3); }
.block { fill: none; stroke: var(--rule-firm); }
.median { fill: none; stroke: var(--ink); stroke-width: 1.75; stroke-linejoin: round; stroke-linecap: round; }
.stem { fill: none; stroke: var(--tick); }
.stem.is-picked { stroke: var(--blue); }
.growing { fill: var(--page); stroke: var(--tick); stroke-width: 1.25; }
.picked { fill: var(--blue); stroke: var(--page); stroke-width: 1.5; }
</style>
