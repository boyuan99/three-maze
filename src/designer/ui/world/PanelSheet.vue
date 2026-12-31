<script setup lang="ts">
// The data sheet of a cue panel: a picture without thickness that the animal sees from one side.
import { computed } from 'vue'
import type { Ref } from '../../core/refs.ts'
import { panelDrawing } from './drawing.ts'
import MeasureRow from './MeasureRow.vue'
import PlaceRow from './PlaceRow.vue'
import ShapeSheet from './ShapeSheet.vue'
import { useSheet } from './sheet.ts'
import TurnRows from './TurnRows.vue'

const props = defineProps<{ target: Ref, width: number }>()
const sheet = useSheet(() => [props.target])
const { unit, drawn } = sheet
const drawing = computed(() => panelDrawing([drawn('width'), drawn('height')], props.width, unit.value))
</script>

<template>
  <ShapeSheet :sheet="sheet" :drawing="drawing">
    <MeasureRow :sheet="sheet" measure="width" label="Width" />
    <MeasureRow :sheet="sheet" measure="height" label="Height" />
    <PlaceRow :sheet="sheet" />
    <MeasureRow :sheet="sheet" measure="base" label="Base" tip="The height of its lower edge" />
    <TurnRows :sheet="sheet" />
  </ShapeSheet>
</template>
