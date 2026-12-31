<script setup lang="ts">
// The data sheet of a cylinder or a ball. Its size is the diameter, as one measures a pillar; the file
// holds the radius.
import { computed } from 'vue'
import type { Ref } from '../../core/refs.ts'
import { ballDrawing, cylinderDrawing } from './drawing.ts'
import MeasureRow from './MeasureRow.vue'
import PlaceRow from './PlaceRow.vue'
import ShapeSheet from './ShapeSheet.vue'
import { useSheet } from './sheet.ts'
import TurnRows from './TurnRows.vue'

const props = defineProps<{ target: Ref, width: number }>()
const sheet = useSheet(() => [props.target])
const { things, unit, drawn } = sheet
const ball = computed(() => things.value[0]?.kind === 'ball')
const drawing = computed(() => ball.value ? ballDrawing(drawn('diameter'), props.width, unit.value)
  : cylinderDrawing(drawn('diameter'), drawn('height'), props.width, unit.value))
</script>

<template>
  <ShapeSheet :sheet="sheet" :drawing="drawing">
    <MeasureRow :sheet="sheet" measure="diameter" label="Diameter" />
    <MeasureRow v-if="!ball" :sheet="sheet" measure="height" label="Height" />
    <PlaceRow :sheet="sheet" />
    <MeasureRow :sheet="sheet" measure="base" label="Base" tip="The height of its lowest point" />
    <TurnRows :sheet="sheet" />
  </ShapeSheet>
</template>
