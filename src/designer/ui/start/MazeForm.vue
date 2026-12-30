<script setup lang="ts">
// The parameters of a maze or a maze part, under their headings, one ruled row each: the form of the
// start screen's panel and of the maze dialog. What it is about stands in ./form.ts. A number that had
// to be corrected keeps what was typed and says what is used instead; pulling and stepping end at the
// limits.
import type {
  AngleParameter, ChoiceParameter, IntegerParameter, LengthParameter, ParameterSpec, ParameterValue, ParameterValues,
} from '../../generators/index.ts'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import OnOff from '../../../ui/parts/OnOff.vue'
import Picker from '../../../ui/parts/Picker.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import Words from '../../../ui/parts/Words.vue'
import { lengthsIn } from '../../core/numbers.ts'
import CellsField from './CellsField.vue'
import { isTall, unitOf } from './form.ts'
import type { MazeForm } from './form.ts'
import PatternField from './PatternField.vue'
import SegmentsField from './SegmentsField.vue'

const props = defineProps<{ form: MazeForm, values: ParameterValues }>()
const emit = defineEmits<{ change: [key: string, value: ParameterValue] }>()

const set = (spec: ParameterSpec, value: ParameterValue) => emit('change', spec.key, value)
/** The values when a number was taken hold of. */
let before = props.values
/** A number that is dragged is followed at once, and goes back if the drag is broken off. */
function dragged(spec: LengthParameter | AngleParameter | IntegerParameter) {
  const within = (value: number) => Math.max(spec.min, Math.min(spec.max, value))
  return {
    change: (value: number, step?: boolean) => set(spec, step ? within(value) : value), move: (value: number) => set(spec, within(value)),
    start: () => { before = props.values }, cancel: () => set(spec, before[spec.key]!),
  }
}
/** Few short words stand side by side; more go into a list. */
const inWords = ({ label, options }: ChoiceParameter) =>
  options.length <= 4 && options.reduce((sum, option) => sum + option.label.length + 3, label.length) < 44
const digits = (step: number) => step < 0.1 ? 3 : 2
</script>

<template>
  <div class="form">
    <Section v-for="section in form.sections" :key="section.title" :title="section.title">
      <template v-for="spec in section.fields" :key="spec.key">
        <Row
          :label="isTall(spec) && section.title === spec.label ? undefined : spec.label" :tip="spec.help"
          :stack="isTall(spec)" :open="isTall(spec)" class="field" :class="{ 'is-corrected': form.messages[spec.key] }"
        >
          <NumberInput
            v-if="spec.type === 'length' || spec.type === 'angle' || spec.type === 'integer'"
            :value="values[spec.key] as number" :label="spec.label" :unit="unitOf(spec)"
            :units="lengthsIn(spec.type === 'length' ? 'cm' : undefined)" :whole="spec.type === 'integer'"
            :step="spec.step" :digits="digits(spec.step)"
            :mark="form.messages[spec.key] ? 'warning' : null" v-on="dragged(spec)"
          />
          <OnOff
            v-else-if="spec.type === 'toggle'" :value="values[spec.key] as boolean" :label="spec.label"
            @change="value => set(spec, value)"
          />
          <Words
            v-else-if="spec.type === 'choice' && inWords(spec)"
            :value="values[spec.key] as string" :options="spec.options" :label="spec.label" @change="value => set(spec, value)"
          />
          <Picker
            v-else-if="spec.type === 'choice'"
            :value="values[spec.key] as string" :options="spec.options" :label="spec.label" @change="value => set(spec, value)"
          />
          <PatternField
            v-else-if="spec.type === 'pattern'" :value="values[spec.key] as never" :label="spec.label"
            @change="value => set(spec, value)"
          />
          <SegmentsField
            v-else-if="spec.type === 'segments'" :spec="spec" :value="values[spec.key] as never"
            @change="value => set(spec, value)"
          />
          <CellsField v-else :spec="spec" :value="values[spec.key] as never" @change="value => set(spec, value)" />
        </Row>
        <p v-for="message in form.messages[spec.key] ?? []" :key="message" class="field__message" role="status">{{ message }}</p>
      </template>
    </Section>
  </div>
</template>

<style scoped>
.form > :first-child { margin-top: 0; }
.field { gap: 12px; }
/* The words of a parameter are longer than a name: they get what the value leaves */
.field:not(.is-stacked) :deep(.row__label) { flex: 1 1 0; width: auto; min-width: 72px; }
.field:not(.is-stacked) :deep(.row__value) { flex: 0 1 auto; max-width: 68%; }
.field.is-stacked :deep(.row__value) { display: block; }
.field.is-corrected:not(.is-stacked) { border-bottom-color: transparent; }
.field__message {
  padding: 0 0 6px; border-bottom: 1px solid var(--rule); font-size: var(--text-label); line-height: 17px;
  color: var(--yellow);
}
</style>
