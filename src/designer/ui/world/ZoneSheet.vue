<script setup lang="ts">
// The data sheet of a zone: where it is, from which height to which, and whether an animal at full
// speed can miss it. The rig's figures (src/designer/analysis/rig.ts) say how fast that is and how
// often the animal is looked at.
import { computed } from 'vue'
import { toCm } from '../../../compiler/units.ts'
import { formatNumber } from '../../../ui/numbers.ts'
import { lengthsIn } from '../../core/numbers.ts'
import type { Ref } from '../../core/refs.ts'
import Figure from '../../../ui/parts/Figure.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import UsedBy from '../task/UsedBy.vue'
import Drawing from './Drawing.vue'
import { boxDrawing } from './drawing.ts'
import MeasureRow from './MeasureRow.vue'
import PairRow from './PairRow.vue'
import PlaceRow from './PlaceRow.vue'
import Remarks from './Remarks.vue'
import { thinSide } from './repairs.ts'
import { useSheet } from './sheet.ts'
import SheetHead from './SheetHead.vue'
import SizeRow from './SizeRow.vue'
import { leastExtent, spreadTo, stepOf } from './things.ts'

const props = defineProps<{ target: Ref, width: number }>()
const sheet = useSheet(() => [props.target])
const { ui, edit, things, unit, locked, named, remarks, figure, drawn } = sheet
const drawing = computed(() => boxDrawing([drawn('width'), drawn('height'), drawn('depth')], props.width, unit.value, 'zone'))

// ---- how long the animal is in it ----
const rig = computed(() => {
  void ui.problems.value // comes after every change of the rig
  return ui.model.rig
})
const thin = computed(() => thinSide(figure('width') ?? 0, figure('depth') ?? 0))
const seconds = computed(() => toCm(figure(thin.value) ?? 0, unit.value) / rig.value.maxSpeed)
const samples = computed(() => seconds.value / rig.value.samplePeriodS)
const seenTip = computed(() => `The animal's place is read every ${formatNumber(1000 * rig.value.samplePeriodS, 0)} ms; `
  + 'with less than one sample a fast run can go unnoticed')
const missed = computed(() => remarks.value.some(({ problem }) => problem.code === 'TM412'))

const step = computed(() => stepOf(unit.value, 0.5))
const least = computed(() => leastExtent(unit.value))
const reach = (side: 'base' | 'top') =>
  edit.field<number>(`Height of ${named.value}`, (draft, value) => spreadTo(draft, props.target, side, value))
</script>

<template>
  <template v-if="things.length">
    <SheetHead :refs="[target]" kind="Zone" />
    <Remarks :remarks="remarks" />
    <Drawing :drawing="drawing" class="sheet__drawing" />
    <Section title="Geometry">
      <SizeRow :sheet="sheet" :mark="missed ? thin : null" />
      <PairRow label="Height" tip="The animal is in the zone while a point 1.15 cm above its feet is">
        <NumberInput
          :value="figure('base')" axis="from" label="Lower side" :units="lengthsIn(unit)" :max="(figure('top') ?? 0) - least" :step="step"
          :disabled="locked" v-on="reach('base')"
        />
        <NumberInput
          :value="figure('top')" axis="to" label="Upper side" :units="lengthsIn(unit)" :unit="unit" :min="(figure('base') ?? 0) + least" :step="step"
          :disabled="locked" v-on="reach('top')"
        />
      </PairRow>
      <PlaceRow :sheet="sheet" />
      <MeasureRow :sheet="sheet" measure="turned" label="Turned" />
    </Section>
    <Section title="Crossing it" :aside="`at ${formatNumber(rig.maxSpeed, 0)} cm/s, top speed`">
      <Row label="Takes">
        <Figure :value="formatNumber(1000 * seconds, 0)" unit="ms" :warned="missed" />
      </Row>
      <Row label="Is seen in" :tip="seenTip">
        <Figure :value="formatNumber(samples, 1)" :unit="formatNumber(samples, 1) === '1' ? 'sample' : 'samples'" :warned="missed" />
      </Row>
    </Section>
    <UsedBy :target="target" />
  </template>
</template>
