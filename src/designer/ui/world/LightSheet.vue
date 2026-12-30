<script setup lang="ts">
// The data sheet of a light. Lights shine on lit materials only; a cue is unlit, so that its
// brightness is what the experiment says.
import { computed } from 'vue'
import { DEFAULTS } from '../../../compiler/compileExperiment.ts'
import type { Light, Vec3 } from '../../../experiment/types.ts'
import { lengthsIn } from '../../core/numbers.ts'
import type { Ref } from '../../core/refs.ts'
import ColorInput from '../parts/ColorInput.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import OnOff from '../../../ui/parts/OnOff.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import Words from '../../../ui/parts/Words.vue'
import { intensityStep, intensityWords, LIGHT_KINDS, lightAs, ofKind, writeLight } from './lights.ts'
import { lightName } from './lines.ts'
import MeasureRow from './MeasureRow.vue'
import PairRow from './PairRow.vue'
import PlaceRow from './PlaceRow.vue'
import Remarks from './Remarks.vue'
import { useSheet } from './sheet.ts'
import SheetHead from './SheetHead.vue'
import { stepOf } from './things.ts'

const props = defineProps<{ target: Ref, width: number }>()
const sheet = useSheet(() => [props.target])
const { ui, edit, things, unit, locked } = sheet
const light = computed(() => things.value[0]?.light ?? null)
const name = computed(() => lightName(ui.world.value, Number(things.value[0]!.id)))
// What the checks say about the lights as a whole is said here too
const remarks = computed(() => [
  ...sheet.remarks.value,
  ...ui.problems.value.flatMap((problem, i) => problem.code === 'TM502' && problem.world === ui.worldId.value ? [{ number: i + 1, problem }] : []),
])
const colours = computed(() => (ui.world.value.lights ?? []).flatMap(l => l.color ?? []))
const step = computed(() => stepOf(unit.value))
/** It should throw shadows, but the picture is drawn without any. */
const noShadows = computed(() =>
  light.value?.type === 'directional' && light.value.castShadow === true && !ui.file.value.renderer?.shadows)

// ---- changes ----
const field = <T,>(what: string, change: (light: Light, value: T) => void) =>
  edit.field<T>(`${what} of the light`, (draft, value) => writeLight(draft, props.target, l => change(l, value)))
const become = (type: Light['type']) => edit.apply('Kind of light', draft => writeLight(draft, props.target, l => lightAs(l, type, draft.unit)))
const setColor = field<string>('Colour', (l, value) => { l.color = value })
const setIntensity = field<number>('Intensity', (l, value) => { l.intensity = value })
const setReach = field<number>('Reach', ofKind('point', (l, value) => {
  if (value) l.distance = value
  else delete l.distance
}))
const setDecay = field<number>('Decay', ofKind('point', (l, value) => { l.decay = value }))
const setShadow = field<boolean>('Shadows', ofKind('directional', (l, on) => {
  if (on) l.castShadow = true
  else delete l.castShadow
}))
const allowShadows = () => edit.apply('Shadows', ({ file }) => { file.renderer = { ...file.renderer, shadows: true } })
const aimed = computed<Vec3>(() => light.value?.type === 'directional' ? light.value.target ?? [0, 0, 0] : [0, 0, 0])
const aim = (axis: 0 | 1 | 2) => field<number>('Direction', ofKind('directional', (l, value) => {
  const next: Vec3 = [...(l.target ?? [0, 0, 0] as Vec3)]
  next[axis] = value
  l.target = next
}))
</script>

<template>
  <template v-if="light">
    <SheetHead :refs="[target]" kind="Light" :title="name" />
    <Remarks :remarks="remarks" />
    <Section title="Light">
      <Row label="Kind"><Words :value="light.type" :options="LIGHT_KINDS" label="Kind of light" @change="become" /></Row>
      <Row label="Colour"><ColorInput :value="light.color ?? DEFAULTS.lightColor" label="Colour" :used="colours" v-on="setColor" /></Row>
      <!-- A blank for a unit keeps the figures under each other -->
      <Row label="Intensity" :tip="intensityWords(light, unit)">
        <NumberInput
          :value="light.intensity ?? DEFAULTS.intensity" label="Intensity" unit="&nbsp;" :min="0" :step="intensityStep(light, unit)"
          v-on="setIntensity"
        />
      </Row>
      <template v-if="light.type === 'point'">
        <Row label="Reach" tip="Beyond this it gives no light; 0: without end">
          <NumberInput
            :value="light.distance || null" label="Reach" placeholder="unlimited" :unit="light.distance ? unit : '\u00a0'" :units="lengthsIn(unit)"
            :min="0" :step="step"
            v-on="setReach"
          />
        </Row>
        <Row label="Decay" tip="How fast it grows weaker with distance; 2 is a real lamp, 0 not at all">
          <NumberInput :value="light.decay ?? DEFAULTS.decay" label="Decay" unit="&nbsp;" :min="0" :step="0.1" v-on="setDecay" />
        </Row>
      </template>
      <Row v-else-if="light.type === 'directional'" label="Shadows" tip="Things throw shadows in this light">
        <OnOff :value="light.castShadow ?? false" label="Shadows" @change="setShadow.change" />
      </Row>
      <p v-if="noShadows" class="note">
        Shadows are off for the whole experiment. <button type="button" class="link" @click="allowShadows">Switch them on</button>
      </p>
    </Section>
    <Section v-if="light.type !== 'ambient'" :title="light.type === 'point' ? 'Place' : 'Direction'">
      <PlaceRow :sheet="sheet" :label="light.type === 'point' ? 'Position' : 'From'" />
      <MeasureRow :sheet="sheet" measure="base" label="Height" />
      <template v-if="light.type === 'directional'">
        <PairRow label="Points at" tip="Where the light goes to; only the direction counts">
          <NumberInput :value="aimed[0]" axis="x" label="Points at x" :units="lengthsIn(unit)" :step="step" :disabled="locked" v-on="aim(0)" />
          <NumberInput :value="aimed[2]" axis="z" label="Points at z" :units="lengthsIn(unit)" :unit="unit" :step="step" :disabled="locked" v-on="aim(2)" />
        </PairRow>
        <Row label="At height">
          <NumberInput :value="aimed[1]" label="Points at height" :units="lengthsIn(unit)" :unit="unit" :step="step" :disabled="locked" v-on="aim(1)" />
        </Row>
      </template>
    </Section>
  </template>
</template>

<style scoped>
.note { padding: 7px 0; font-size: var(--text-label); line-height: 17px; color: var(--yellow); border-bottom: 1px solid var(--rule); }
</style>
