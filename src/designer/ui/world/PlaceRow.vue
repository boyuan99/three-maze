<script setup lang="ts">
// Where the middle of the things is on the floor plan, x and z; a field moves them there as one.
import { computed } from 'vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import { lengthsIn } from '../../core/numbers.ts'
import PairRow from './PairRow.vue'
import type { Sheet } from './sheet.ts'
import { middleOf, moveMiddle, stepOf } from './things.ts'

const props = withDefaults(defineProps<{ sheet: Sheet, label?: string, tip?: string, /** Axes along which it cannot be moved: 0 x, 2 z. */ held?: readonly number[] }>(), {
  label: 'Position', tip: undefined, held: () => [],
})
const { edit, refs, things, unit, locked, named } = props.sheet
const middle = computed(() => middleOf(things.value))
const step = computed(() => stepOf(unit.value, 0.5))
const field = (axis: 0 | 2) => edit.field<number>(`Move ${named.value}`, (draft, value) => moveMiddle(draft, refs.value, axis, value))
</script>

<template>
  <PairRow :label="label" :tip="tip">
    <NumberInput
      :value="middle?.[0] ?? null" axis="x" :label="`${label} x`" :units="lengthsIn(unit)" :step="step" :disabled="locked || held.includes(0)"
      v-on="field(0)"
    />
    <NumberInput
      :value="middle?.[1] ?? null" axis="z" :label="`${label} z`" :units="lengthsIn(unit)" :unit="unit" :step="step"
      :disabled="locked || held.includes(2)" v-on="field(2)"
    />
  </PairRow>
</template>
