<script setup lang="ts">
// A material large on its data sheet, with the scale it is drawn at: a dimension over one period, or
// over a round length where a period does not lie across.
import { computed, useTemplateRef } from 'vue'
import type { Color, LengthUnit } from '../../../experiment/types.ts'
import { fromCm } from '../../../compiler/units.ts'
import { formatNumber } from '../../../ui/numbers.ts'
import { useSize } from '../size.ts'
import type { Look } from './patternEdit.ts'
import { scaleOf } from './scales.ts'
import SurfacePicture from './SurfacePicture.vue'

const props = withDefaults(defineProps<{
  look: Look
  tint?: Color
  opacity?: number
  unit: LengthUnit
  height?: number
}>(), { tint: '#ffffff', opacity: 1, height: 88 })

const size = useSize(useTemplateRef<HTMLElement>('box'))
const width = computed(() => Math.max(160, size.value.width))
const scale = computed(() => scaleOf(props.look, width.value))
const words = computed(() => `${formatNumber(fromCm(scale.value.length, props.unit), 3)} ${props.unit}`)
const line = computed(() => {
  const end = Math.round(scale.value.length * scale.value.perCm) + 0.5, middle = (end + 0.5) / 2
  const half = words.value.length * 3.5 + 5
  // The words stand in the line where it is long enough, else behind it
  return end > 2 * half + 14 ? { end, text: middle, anchor: 'middle', path: `M0.5 7H${middle - half}M${middle + half} 7H${end}` }
    : { end, text: end + 10, anchor: 'start', path: `M0.5 7H${end}` }
})
</script>

<template>
  <figure ref="box" class="large">
    <svg v-if="look.kind !== 'plain' && look.kind !== 'missing' && scale.length" :width="width" height="18" aria-hidden="true">
      <path :d="`M0.5 3V16M${line.end} 3V16`" class="reach" />
      <path :d="line.path" class="dimension" />
      <path :d="`M-2.5 10l6-6M${line.end - 3} 10l6-6`" class="tick" />
      <text :x="line.text" y="11" :text-anchor="line.anchor">{{ words }}</text>
    </svg>
    <SurfacePicture :look="look" :tint="tint" :opacity="opacity" :width="width" :height="height" :per-cm="scale.perCm" />
  </figure>
</template>

<style scoped>
.large { margin: 14px 0 0; }
.large svg { display: block; overflow: visible; }
path { fill: none; stroke: var(--ink-3); }
.reach { stroke: var(--rule-firm); }
.tick { stroke: var(--ink); stroke-width: 1.25; }
text { font: var(--regular) var(--text-note)/1 var(--mono); fill: var(--ink-2); }
</style>
