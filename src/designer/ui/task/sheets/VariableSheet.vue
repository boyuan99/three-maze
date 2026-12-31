<script setup lang="ts">
// The data sheet of a variable: what it can hold, what it starts with, whether the operator can change it, and who
// sets and asks for it. For one that counts over the last trials by itself: what it counts, in how many trials, and
// which of them count.
import { computed } from 'vue'
import { MOST_IN_LAST } from '../../../../experiment/types.ts'
import type { Id, PlainVariable, Scalar, Setting, TrialCount } from '../../../../experiment/types.ts'
import { followedBy, placeText } from '../../../core/edges.ts'
import type { Scope } from '../../../core/tree.ts'
import { renameValue, setCount, setVariable } from '../../../task/edit.ts'
import { outcomesOf, settingOf, trialCount, typeOfValue } from '../../../task/parts.ts'
import { likelyCount } from '../../../task/rules.ts'
import { labelProblem, likelySetting, stepOf, unitProblem } from '../../../task/settings.ts'
import { countPhrase } from '../../../task/words.ts'
import { useEdit } from '../../edit.ts'
import NumberInput from '../../../../ui/parts/NumberInput.vue'
import Picker from '../../../../ui/parts/Picker.vue'
import type { PickerOption } from '../../../../ui/parts/Picker.vue'
import Row from '../../../../ui/parts/Row.vue'
import Section from '../../../../ui/parts/Section.vue'
import TextInput from '../../../../ui/parts/TextInput.vue'
import Words from '../../../../ui/parts/Words.vue'
import OutcomeChoice from '../fields/OutcomeChoice.vue'
import RecordedRow from '../fields/RecordedRow.vue'
import ScalarField from '../fields/ScalarField.vue'
import ValueList from '../fields/ValueList.vue'
import Phrase from '../Phrase.vue'
import { useTask } from '../store.ts'
import SheetHead from './SheetHead.vue'
import Uses from './Uses.vue'

const props = defineProps<{ id: Id }>()
const store = useTask()
const edit = useEdit()
/** What it keeps, or what it counts: one of the two is null. */
const count = computed(() => trialCount(store.task.value!, props.id))
const variable = computed(() => count.value ? null : store.task.value!.variables![props.id] as PlainVariable)
type Kept = 'number' | 'truth' | 'one' | 'text'
type Holds = Kept | 'count'
const holds = computed((): Holds => !variable.value ? 'count' : variable.value.enum ? 'one' : typeOfValue(variable.value.initial))
const outcomes = computed(() => outcomesOf(store.task.value!))
const HOLDS = computed((): Array<PickerOption<Holds>> => [
  { value: 'number', label: 'a number', hint: 'a count, an amount' },
  { value: 'truth', label: 'true or false', hint: 'done, visited' },
  { value: 'one', label: 'one of these', hint: 'left, right' }, { value: 'text', label: 'any text', hint: '' },
  {
    value: 'count', label: 'a count of trials', hint: outcomes.value.length ? '8 of the last 10' : 'no trial ends yet',
    disabled: !outcomes.value.length,
  },
])
const STARTS: Record<Kept, Pick<PlainVariable, 'initial'> & { enum: Scalar[] | undefined }> = {
  number: { initial: 0, enum: undefined }, truth: { initial: false, enum: undefined },
  one: { initial: 'none', enum: ['none', 'left', 'right'] }, text: { initial: '', enum: undefined },
}
const setHolds = (next: Holds) => edit.apply(`Change what ${props.id} holds`, (draft) => {
  if (next === 'count') setCount(draft, props.id, likelyCount(draft.file.task!))
  else setVariable(draft, props.id, STARTS[next])
})

// ---- a count over the last trials ----

const counted = computed(() => [count.value?.countOf ?? []].flat())
const writeCount = (draft: Scope, change: Partial<TrialCount>) => setCount(draft, props.id, { ...count.value!, ...change })
const changeCount = (step: string, change: Partial<TrialCount>) => edit.apply(step, draft => writeCount(draft, change))
/** All trials count, or, to begin with, those that end as trials do now: what is not to count is taken out of them. */
const setAmong = (some: boolean) =>
  changeCount('Change which trials count', { among: some ? [...new Set([...outcomes.value, ...counted.value])] : undefined })

// ---- a value that it keeps ----

const setInitial = (draft: Scope, initial: Scalar) => setVariable(draft, props.id, { initial })
const setValues = (draft: Scope, values: Scalar[]) => setVariable(draft, props.id, { enum: values })
const replaceValue = (draft: Scope, index: number, value: Scalar) =>
  renameValue(draft, props.id, variable.value!.enum![index]!, value)

// ---- as a setting ----

const setting = computed(() => variable.value?.setting)
const start = computed(() => Number(variable.value?.initial))
const step = computed(() => setting.value ? stepOf(setting.value, start.value) : 1)
/** One of the two excludes the other, and says why. */
const OFFERED = computed(() => [
  {
    value: true, label: 'Yes', disabled: variable.value?.resetEachTrial,
    tip: variable.value?.resetEachTrial ? 'It starts anew with every trial, so a change would be gone with the next one' : undefined,
  },
  { value: false, label: 'No' },
])
const RENEWED = computed(() => [
  { value: false, label: 'Kept' },
  {
    value: true, label: 'Starts anew', disabled: !!setting.value,
    tip: setting.value ? 'The operator can change it, and the next trial would undo that' : undefined,
  },
])
const offer = (isOffered: boolean) => edit.apply(
  isOffered ? `Let the operator change ${props.id}` : `Keep ${props.id} from the operator`,
  draft => setVariable(draft, props.id, { setting: isOffered ? likelySetting(draft.file.task!, props.id) : undefined })
)
/** Writes one part of the setting; a unit of no letters is left out. */
const setPart = (draft: Scope, part: Partial<Setting>) => {
  const { label, unit, min, max, applies } = { ...settingOf(draft.file.task!, props.id)!, ...part }
  setVariable(draft, props.id, { setting: { label, ...unit ? { unit } : {}, min, max, ...applies === 'nextTrial' ? { applies } : {} } })
}
/** From when on a change counts that is made while a session runs. */
const APPLIES = [
  { value: 'atOnce', label: 'At once' }, { value: 'nextTrial', label: 'Next trial', tip: 'From the next trial on, so that no trial has two values of it' },
] as const
const setApplies = (applies: Setting['applies']) => edit.apply(`Change when a new ${props.id} counts`, draft => setPart(draft, { applies }))
/** The sides of zones that stand where it says. */
const sides = computed(() => followedBy(store.file.value, props.id))
const setText = (part: 'label' | 'unit', text: string) =>
  edit.apply(`Change the ${part} of ${props.id}`, draft => setPart(draft, { [part]: text.trim() }))
const lowest = edit.field<number>('Change the lowest value', (draft, min) => setPart(draft, { min }))
const highest = edit.field<number>('Change the highest value', (draft, max) => setPart(draft, { max }))
</script>

<template>
  <SheetHead kind="Variable" :name="id" named="variable" copies removes />
  <Section title="Value">
    <Row label="Holds"><Picker :value="holds" :options="HOLDS" label="What it holds" @change="setHolds" /></Row>
    <template v-if="variable">
      <Row v-if="variable.enum" label="These are" stack open>
        <ValueList :values="variable.enum" :write="setValues" :replace="replaceValue" />
      </Row>
      <Row label="Starts as">
        <NumberInput
          v-if="setting" :value="start" label="Start value" :unit="setting.unit" :min="setting.min" :max="setting.max" :step="step"
          v-on="edit.field(`Start value of ${id}`, setInitial)"
        />
        <ScalarField
          v-else :value="variable.initial" :write="setInitial" :values="variable.enum" label="Start value"
          :step="`Start value of ${id}`"
        />
      </Row>
      <Row label="In a new trial" tip="Whether it goes back to its start value when a trial starts">
        <Words
          :value="variable.resetEachTrial ?? false" :options="RENEWED" label="In a new trial"
          @change="
            reset => edit.apply(reset ? `Start ${id} anew with every trial` : `Keep ${id} between trials`, draft => setVariable(
              draft, id, { resetEachTrial: reset }
            ))
          "
        />
      </Row>
    </template>
    <template v-else-if="count">
      <p class="says"><Phrase :words="countPhrase(count)" />.</p>
      <Row label="Ended with" tip="The outcomes it counts">
        <span class="outcomes"><OutcomeChoice
          :chosen="counted" :fixed="counted.length === 1 ? counted : []"
          @change="next => changeCount('Change what is counted', { countOf: next })"
        /></span>
      </Row>
      <Row label="Of the last" tip="While there are fewer trials, it counts those there are">
        <NumberInput
          :value="count.inLast" label="Of the last" unit="trials" :min="1" :max="MOST_IN_LAST" whole
          v-on="edit.field('Change over how many trials', (draft, inLast) => writeCount(draft, { inLast }))"
        />
      </Row>
      <Row label="Trials that count" tip="So that one in which the animal gave no answer need not count">
        <Words
          :value="count.among !== undefined" :options="[{ value: false, label: 'All' }, { value: true, label: 'Only some' }]"
          label="Trials that count" @change="setAmong"
        />
      </Row>
      <Row v-if="count.among" label="Those that end" tip="What it counts is always among them">
        <span class="outcomes"><OutcomeChoice
          :chosen="count.among" :fixed="counted" @change="among => changeCount('Change which trials count', { among })"
        /></span>
      </Row>
    </template>
    <RecordedRow :id="id" />
  </Section>
  <Section v-if="typeof variable?.initial === 'number'" title="For the operator">
    <Row label="Can change it" tip="Before a session starts and while it runs. The limits are for the operator, not for the task">
      <Words :value="!!setting" :options="OFFERED" label="Whether the operator can change it" @change="offer" />
    </Row>
    <template v-if="setting">
      <Row label="Called" class="called">
        <TextInput
          :value="setting.label" label="What the operator reads" align="right" :check="labelProblem"
          @change="text => setText('label', text)"
        />
      </Row>
      <Row label="Unit">
        <TextInput
          :value="setting.unit ?? ''" label="Unit" placeholder="none" align="right" :check="unitProblem"
          @change="text => setText('unit', text)"
        />
      </Row>
      <Row label="Lowest">
        <NumberInput
          :value="setting.min" label="Lowest value" :unit="setting.unit" :max="Math.min(start, setting.max - step)" :step="step"
          v-on="lowest"
        />
      </Row>
      <Row label="Highest">
        <NumberInput
          :value="setting.max" label="Highest value" :unit="setting.unit" :min="Math.max(start, setting.min + step)" :step="step"
          v-on="highest"
        />
      </Row>
      <Row label="A change counts" tip="One that the operator makes while a session runs">
        <Words :value="setting.applies ?? 'atOnce'" :options="APPLIES" label="When a change counts" @change="setApplies" />
      </Row>
    </template>
  </Section>
  <Section v-if="sides.length" title="Moves" :aside="sides.length > 1 ? `${sides.length} sides of zones` : 'one side of a zone'">
    <Row v-for="{ world, zone, side, place } in sides" :key="`${world} ${zone} ${side}`" :label="zone" :tip="sides.some(one => one.world !== world) ? `In world ${world}` : undefined">
      <span class="side">{{ side[1] }} = {{ placeText(place) }}</span>
    </Row>
  </Section>
  <Uses kind="variable" :id="id" :none="sides.length ? 'Nothing in the task sets it or asks for it.' : 'Nothing sets it or asks for it yet.'" />
</template>

<style scoped>
.says { padding: 5px 0; border-bottom: 1px solid var(--rule); font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
/* A label is long: the word before it takes no more room than it needs */
.called :deep(.row__label) { width: auto; margin-right: 8px; }
.side { font: var(--regular) var(--text-figure)/20px var(--mono); }
.outcomes { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 2px 4px; min-width: 0; padding: 2px 0; }
</style>
