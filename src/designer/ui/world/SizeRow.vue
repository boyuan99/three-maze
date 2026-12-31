<script setup lang="ts">
// Two extents side by side, across and deep, along the thing's own axes.
import { computed } from 'vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import { lengthsIn } from '../../core/numbers.ts'
import PairRow from './PairRow.vue'
import type { Sheet } from './sheet.ts'
import { leastExtent, stepOf } from './things.ts'

const props = defineProps<{ sheet: Sheet, /** The extent something is wrong with. */ mark?: 'width' | 'depth' | null }>()
const { unit, locked } = props.sheet
const step = computed(() => stepOf(unit.value))
const least = computed(() => leastExtent(unit.value))
</script>

<template>
  <PairRow label="Size">
    <NumberInput
      :value="sheet.figure('width')" axis="x" label="Size along x" :units="lengthsIn(unit)" :min="least" :step="step" :disabled="locked"
      :mark="mark === 'width' ? 'warning' : null" v-on="sheet.field('Size', 'width')"
    />
    <NumberInput
      :value="sheet.figure('depth')" axis="z" label="Size along z" :units="lengthsIn(unit)" :unit="unit" :min="least" :step="step" :disabled="locked"
      :mark="mark === 'depth' ? 'warning' : null" v-on="sheet.field('Size', 'depth')"
    />
  </PairRow>
</template>
