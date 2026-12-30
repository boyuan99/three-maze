<script setup lang="ts">
// One figure of the things on a data sheet as a ruled row: its name, its number, its unit.
import { computed } from 'vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Row from '../../../ui/parts/Row.vue'
import { lengthsIn } from '../../core/numbers.ts'
import type { Sheet } from './sheet.ts'
import { leastExtent, stepOf } from './things.ts'
import type { Measure } from './things.ts'

const props = defineProps<{ sheet: Sheet, measure: Measure, label: string, tip?: string }>()
const { unit, locked } = props.sheet
/** How the field steps, what it takes at least, and what stands behind the number. */
const limits = computed(() => {
  const length = { unit: unit.value, units: lengthsIn(unit.value) }
  switch (props.measure) {
    case 'turned': return { step: 1, unit: '°' }
    case 'base': case 'top': return { ...length, step: stepOf(unit.value, 0.5) }
    case 'thickness': return { ...length, step: stepOf(unit.value, 0.1), min: leastExtent(unit.value) }
    default: return { ...length, step: stepOf(unit.value), min: leastExtent(unit.value) }
  }
})
</script>

<template>
  <Row :label="label" :tip="tip">
    <NumberInput :value="sheet.figure(measure)" :label="label" v-bind="limits" :disabled="locked" v-on="sheet.field(label, measure)" />
  </Row>
</template>
