<script setup lang="ts">
// The data sheet of a wall: its two ends, and what follows from them and can be set as well.
import { computed } from 'vue'
import { lengthsIn } from '../../core/numbers.ts'
import type { Ref } from '../../core/refs.ts'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import { wallDrawing } from './drawing.ts'
import MeasureRow from './MeasureRow.vue'
import PairRow from './PairRow.vue'
import ShapeSheet from './ShapeSheet.vue'
import { useSheet } from './sheet.ts'
import { endsOf, moveEnd, stepOf } from './things.ts'

const props = defineProps<{ target: Ref, width: number }>()
const sheet = useSheet(() => [props.target])
const { edit, things, unit, locked, named, drawn } = sheet
const ends = computed(() => things.value[0] && endsOf(things.value[0]))
const ENDS = [{ id: 'from', label: 'From' }, { id: 'to', label: 'To' }] as const
const field = (end: 'from' | 'to', axis: 0 | 1) =>
  edit.field<number>(`End of ${named.value}`, (draft, value) => moveEnd(draft, props.target, end, axis, value))
const step = computed(() => stepOf(unit.value, 0.5))
const drawing = computed(() =>
  wallDrawing({ length: drawn('length'), height: drawn('height'), thickness: drawn('thickness') }, props.width, unit.value))
</script>

<template>
  <ShapeSheet :sheet="sheet" :drawing="drawing">
    <template v-if="ends">
      <PairRow v-for="{ id, label } in ENDS" :key="id" :label="label">
        <NumberInput
          :value="ends[id][0]" axis="x" :label="`${label} x`" :units="lengthsIn(unit)" :step="step" :disabled="locked" v-on="field(id, 0)"
        />
        <NumberInput
          :value="ends[id][1]" axis="z" :label="`${label} z`" :units="lengthsIn(unit)" :unit="unit" :step="step" :disabled="locked" v-on="field(id, 1)"
        />
      </PairRow>
    </template>
    <MeasureRow :sheet="sheet" measure="length" label="Length" />
    <MeasureRow :sheet="sheet" measure="height" label="Height" />
    <MeasureRow :sheet="sheet" measure="thickness" label="Thickness" />
    <MeasureRow :sheet="sheet" measure="base" label="Base" tip="The height of its lower edge" />
    <MeasureRow
      :sheet="sheet" measure="turned" label="Direction"
      tip="Where it runs to, as a heading: 0° ahead (−z), 90° to the left. It turns about its middle"
    />
  </ShapeSheet>
</template>
