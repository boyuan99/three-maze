<script setup lang="ts">
// The values that the seed has drawn for a factor, one mark for each trial from left to right: at the
// height of its value for a number, in the row of its value for anything else.
import { computed } from 'vue'
import type { Factor, Scalar } from '../../../../experiment/types.ts'
import { valueText } from '../../../task/words.ts'

const props = defineProps<{ values: readonly Scalar[], factor: Factor }>()
const MOST = 400
const shown = computed(() => props.values.slice(0, MOST))
const rows = computed(
  (): readonly Scalar[] | null => 'uniform' in props.factor ? null
    : [...new Set('choice' in props.factor ? props.factor.choice : props.factor.balancedShuffle)].slice(0, 8)
)
const height = computed(() => rows.value ? rows.value.length * 15 : 48)
const width = 200
const x = (i: number) => (i + 0.5) * width / shown.value.length
const y = (value: Scalar) => {
  if (rows.value) return (Math.max(0, rows.value.indexOf(value)) + 0.5) * 15
  const [low, high] = (props.factor as { uniform: [number, number] }).uniform
  return 3 + (height.value - 6) * (1 - (high === low ? 0.5 : (Number(value) - low) / (high - low)))
}
const marks = computed(
  () => shown.value.map(
    (value, i) => rows.value ? `M${x(i).toFixed(2)} ${y(value) - 4}v8` : `M${x(i).toFixed(2)} ${(y(value) - 1).toFixed(2)}v2`
  ).join('')
)
</script>

<template>
  <div class="drawn" :style="{ height: `${height}px` }">
    <div class="drawn__names">
      <span v-for="value in rows ?? []" :key="String(value)" class="clip">{{ valueText(value) }}</span>
      <template v-if="!rows">
        <span>{{ valueText((factor as { uniform: [number, number] }).uniform[1]) }}</span>
        <span>{{ valueText((factor as { uniform: [number, number] }).uniform[0]) }}</span>
      </template>
    </div>
    <svg :viewBox="`0 0 ${width} ${height}`" preserveAspectRatio="none" aria-hidden="true">
      <path :d="marks" :class="{ 'is-dot': !rows }" />
    </svg>
  </div>
  <p v-if="values.length > MOST" class="drawn__note">The first {{ MOST }} of {{ values.length }} trials</p>
</template>

<style scoped>
.drawn { display: grid; grid-template-columns: minmax(14px, auto) minmax(0, 1fr); gap: 10px; margin-top: 8px; }
.drawn__names {
  max-width: 88px; display: flex; flex-direction: column; justify-content: space-between;
  font: var(--regular) var(--text-key)/15px var(--mono); color: var(--ink-3);
}
.drawn svg { width: 100%; height: 100%; }
.drawn path { stroke: var(--ink-2); stroke-width: 1; vector-effect: non-scaling-stroke; }
.drawn path.is-dot { stroke-width: 2; }
.drawn__note { margin-top: 4px; font-size: var(--text-note); color: var(--ink-3); }
</style>
