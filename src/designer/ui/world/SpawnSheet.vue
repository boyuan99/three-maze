<script setup lang="ts">
// The data sheet of a spawn point: where the animal is put, and where it looks then.
import { computed } from 'vue'
import { numberText } from '../../../ui/numbers.ts'
import type { Ref } from '../../core/refs.ts'
import Section from '../../../ui/parts/Section.vue'
import UsedBy from '../task/UsedBy.vue'
import HeadingDial from './HeadingDial.vue'
import MeasureRow from './MeasureRow.vue'
import PlaceRow from './PlaceRow.vue'
import Remarks from './Remarks.vue'
import { useSheet } from './sheet.ts'
import SheetHead from './SheetHead.vue'
import { lookWords } from './things.ts'

const props = defineProps<{ target: Ref, width: number }>()
const sheet = useSheet(() => [props.target])
const { ui, things, locked, remarks } = sheet
const heading = computed(() => sheet.figure('turned') ?? 0)
const snap = computed(() => ui.bench.snap.enabled ? ui.bench.snap.angle : 1)
</script>

<template>
  <template v-if="things.length">
    <SheetHead :refs="[target]" kind="Spawn point" />
    <Remarks :remarks="remarks" />
    <div class="look sheet__drawing">
      <HeadingDial :value="heading" label="Heading" :snap="snap" :disabled="locked" v-on="sheet.field('Heading', 'turned')" />
      <p class="look__words">
        <b>{{ numberText(heading, 2) }}°</b>{{ lookWords(heading) }}
      </p>
    </div>
    <Section title="Geometry">
      <PlaceRow :sheet="sheet" />
      <MeasureRow :sheet="sheet" measure="base" label="Feet at" />
      <MeasureRow :sheet="sheet" measure="turned" label="Heading" tip="0° looks ahead (−z), 90° to the left" />
    </Section>
    <UsedBy :target="target" />
  </template>
</template>

<style scoped>
.look { display: flex; align-items: center; gap: 20px; }
.look__words { font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.look__words b { display: block; font: var(--regular) var(--text-lead)/22px var(--mono); color: var(--ink); }
</style>
