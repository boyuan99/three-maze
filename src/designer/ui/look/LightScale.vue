<script setup lang="ts">
// How bright a pattern is beside the other materials of the world: each stands on a scale of light
// from black to white, in even steps of light. Cues that are meant to differ in their pattern only
// should stand at the same place; a press on one makes this pattern as bright as that one.
import { computed } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { vTip } from '../../../ui/tip.ts'
import type { Look } from './patternEdit.ts'
import { percent } from './patternValues.ts'
import { marksOn } from './scales.ts'
import SurfacePicture from './SurfacePicture.vue'

const props = defineProps<{
  /** Mean light, a share of white's. */
  value: number
  others: ReadonlyArray<{ id: Id, look: Look, light: number }>
  width: number
}>()
const emit = defineEmits<{ match: [light: number] }>()
const SIZE = 14
const marks = computed(() => {
  const places = marksOn(props.others.map(other => other.light), props.width, SIZE + 3, 3)
  // A mark is too small for a true size: it shows the whole of an image
  const whole = (look: Look) => ({ ...look, period: null, stretched: null }) as Look
  return props.others.map((other, i) => ({ ...other, look: whole(other.look), ...places[i]! })).filter(mark => mark.row >= 0)
})
const rows = computed(() => Math.max(1, ...marks.value.map(m => m.row + 1)))
const x = computed(() => Math.max(4, Math.min(props.width - 4, props.value * props.width)))
const ticks = computed(() => [0, 0.25, 0.5, 0.75, 1]
  .map(share => `M${Math.min(props.width - 0.5, Math.round(share * props.width) + 0.5)} 1.5v4`).join(''))
</script>

<template>
  <div class="scale" :style="{ width: `${width}px`, height: `${rows * (SIZE + 3) + 24}px` }">
    <button
      v-for="m in marks" :key="m.id" v-tip="`${m.id}: ${percent(m.light)}. Press to make this pattern as bright`" type="button"
      class="mark" :aria-label="`As bright as ${m.id}, ${percent(m.light)}`"
      :style="{ left: `${m.x}px`, bottom: `${26 + m.row * (SIZE + 3)}px` }" @click="emit('match', m.light)"
    >
      <SurfacePicture :look="m.look" :width="SIZE" :height="SIZE" :per-cm="2" />
    </button>
    <svg class="axis" :width="width" height="24" aria-hidden="true">
      <path :d="`M0.5 1.5H${width - 0.5}${ticks}`" class="line" />
      <path :d="`M${x} 1l4.5 8h-9z`" class="here" />
      <text v-if="x >= 34" x="0" y="20">0</text>
      <text v-if="x <= width - 48" :x="width" y="20" text-anchor="end">100&thinsp;%</text>
      <text :x="Math.max(12, Math.min(width - 14, x))" y="20" text-anchor="middle" class="value">{{ percent(value) }}</text>
    </svg>
  </div>
</template>

<style scoped>
.scale { position: relative; }
.mark { position: absolute; transform: translateX(-50%); border-radius: 2px; }
.mark:hover :deep(.surface) { box-shadow: 0 0 0 1px var(--plate), 0 0 0 2.5px var(--blue); }
.axis { position: absolute; left: 0; bottom: 0; display: block; overflow: visible; }
.line { fill: none; stroke: var(--tick); }
.here { fill: var(--ink); }
text { font: var(--regular) var(--text-note)/1 var(--mono); fill: var(--ink-3); }
.value { fill: var(--ink); font-weight: var(--medium); }
</style>
