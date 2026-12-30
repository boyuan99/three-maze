<script setup lang="ts">
// The data sheet of a box, and of a floor, which is a box that lies flat: what counts of a floor is
// its top, and it keeps that when its thickness changes. The rows are the same ones in both, so that
// a floor pulled thick until it is a box does not lose the field that is pulling.
import { computed } from 'vue'
import type { Ref } from '../../core/refs.ts'
import { boxDrawing } from './drawing.ts'
import MeasureRow from './MeasureRow.vue'
import PlaceRow from './PlaceRow.vue'
import ShapeSheet from './ShapeSheet.vue'
import { useSheet } from './sheet.ts'
import SizeRow from './SizeRow.vue'
import TurnRows from './TurnRows.vue'

const props = defineProps<{ target: Ref, width: number }>()
const sheet = useSheet(() => [props.target])
const { things, unit, drawn } = sheet
const floor = computed(() => things.value[0]?.kind === 'floor')
const drawing = computed(() =>
  boxDrawing([drawn('width'), drawn(floor.value ? 'thickness' : 'height'), drawn('depth')], props.width, unit.value))
</script>

<template>
  <ShapeSheet :sheet="sheet" :drawing="drawing">
    <SizeRow :sheet="sheet" />
    <MeasureRow :sheet="sheet" :measure="floor ? 'thickness' : 'height'" :label="floor ? 'Thickness' : 'Height'" />
    <PlaceRow :sheet="sheet" />
    <MeasureRow
      :sheet="sheet" :measure="floor ? 'top' : 'base'" :label="floor ? 'Top at' : 'Base'"
      :tip="floor ? undefined : 'The height of its lowest point'"
    />
    <TurnRows :sheet="sheet" />
  </ShapeSheet>
</template>
