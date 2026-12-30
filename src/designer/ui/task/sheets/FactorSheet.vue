<script setup lang="ts">
// The data sheet of a factor: how its value is drawn for every trial, what the seed has drawn, and
// who reads it.
import { computed } from 'vue'
import { needsSeed } from '../../../../compiler/trials.ts'
import type { Factor, Id, Scalar } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { setFactor } from '../../../task/edit.ts'
import { valueText } from '../../../task/words.ts'
import { useDesigner } from '../../context.ts'
import { useEdit } from '../../edit.ts'
import NumberInput from '../../../../ui/parts/NumberInput.vue'
import Picker from '../../../../ui/parts/Picker.vue'
import Row from '../../../../ui/parts/Row.vue'
import Section from '../../../../ui/parts/Section.vue'
import { drawSeed } from '../actions.ts'
import MaxRunRow from '../fields/MaxRunRow.vue'
import RecordedRow from '../fields/RecordedRow.vue'
import ValueList from '../fields/ValueList.vue'
import { useTask } from '../store.ts'
import DrawnValues from './DrawnValues.vue'
import SheetHead from './SheetHead.vue'
import Uses from './Uses.vue'

const props = defineProps<{ id: Id }>()
const ui = useDesigner()
const store = useTask()
const edit = useEdit()
const factor = computed(() => store.task.value!.trials!.factors![props.id]!)
type How = 'balancedShuffle' | 'choice' | 'uniform'
const how = computed((): How => 'uniform' in factor.value ? 'uniform' : 'choice' in factor.value ? 'choice' : 'balancedShuffle')
const HOW: Array<{ value: How, label: string, hint: string }> = [
  { value: 'balancedShuffle', label: 'each equally often', hint: 'in random order, in every block' },
  { value: 'choice', label: 'by chance', hint: 'with weights' },
  { value: 'uniform', label: 'from a range', hint: 'any number in it' },
]
const values = computed(
  (): readonly Scalar[] =>
    'choice' in factor.value ? factor.value.choice : 'balancedShuffle' in factor.value ? factor.value.balancedShuffle : []
)
const weights = computed(() => 'choice' in factor.value ? factor.value.weights ?? factor.value.choice.map(() => 1) : null)
const maxRun = computed(() => 'balancedShuffle' in factor.value ? factor.value.maxRun : undefined)
const evenly = (list: readonly Scalar[], most: number | undefined): Factor =>
  ({ balancedShuffle: [...list], ...most === undefined ? {} : { maxRun: most } })
const write = (draft: Scope, next: Factor) => setFactor(draft, props.id, next, drawSeed())

function setHow(next: How): void {
  const numbers = values.value.filter((value): value is number => typeof value === 'number')
  const range: [number, number] = 'uniform' in factor.value ? factor.value.uniform
    : numbers.length > 1 ? [Math.min(...numbers), Math.max(...numbers)] : [numbers[0] ?? 0, (numbers[0] ?? 0) + 1]
  const list = values.value.length ? [...values.value] : [...range]
  edit.apply('Draw it in another way', draft => write(
    draft, next === 'uniform' ? { uniform: range } : next === 'choice' ? { choice: list } : evenly(list, undefined)
  ))
}
const setValues = (draft: Scope, list: Scalar[], next: number[] | null) => write(draft, next === null ? evenly(list, maxRun.value)
  : next.every(weight => weight === next[0]) ? { choice: list } : { choice: list, weights: next })
const mostInARow = edit.field<number>('Change how many come in a row', (draft, value) => write(draft, evenly(values.value, value)))
const limitRuns = (most: number | undefined) => edit.apply(
  most === undefined ? 'No limit on how many come in a row' : 'Limit how many come in a row',
  draft => write(draft, evenly(values.value, most))
)
const end = (which: 0 | 1) => edit.field<number>('Change the range', (draft, value) => {
  const range = [...(factor.value as { uniform: [number, number] }).uniform] as [number, number]
  range[which] = value
  // The other end gives way, so that the range never turns round
  if (range[0] > range[1]) range[1 - which] = value
  write(draft, { uniform: range })
})
const isNewEachTime = computed(() => needsSeed(factor.value) && store.task.value!.trials!.seedPerSession === true)
/** What the seed has drawn, trial by trial. */
const drawn = computed(() => ui.result.value.ir?.task?.trials?.trials.flatMap(trial => trial.factors[props.id] ?? []) ?? [])
const counts = computed(
  () => values.value.length
    // A number beside a number needs something between them: '2: 37', and 'left 55'
    ? [...new Set(values.value)].map(value => `${valueText(value)}${typeof value === 'number' ? ':' : ''} ${
      drawn.value.filter(v => v === value).length}`).join(', ')
    : ''
)
</script>

<template>
  <SheetHead kind="Factor" :name="id" named="factor" copies removes />
  <Section title="Drawn for every trial">
    <Row label="How"><Picker :value="how" :options="HOW" label="How it is drawn" @change="setHow" /></Row>
    <template v-if="'uniform' in factor">
      <Row label="Between">
        <NumberInput :value="factor.uniform[0]" axis="from" label="Lowest" :step="0.5" v-on="end(0)" />
        <NumberInput :value="factor.uniform[1]" axis="to" label="Highest" :step="0.5" v-on="end(1)" />
      </Row>
    </template>
    <Row v-else label="One of" stack open><ValueList :values="values" :weights="weights" :write="setValues" /></Row>
    <MaxRunRow v-if="how === 'balancedShuffle'" :values="values" :max-run="maxRun" :field="mostInARow" @change="limitRuns" />
    <RecordedRow :id="id" />
  </Section>
  <Section v-if="drawn.length" title="As drawn" :aside="counts">
    <DrawnValues :values="drawn" :factor="factor" />
    <p v-if="isNewEachTime" class="note">The order of the seed in the file, for rehearsals. Every session draws another one.</p>
  </Section>
  <Uses kind="factor" :id="id" />
</template>

<style scoped>
.note { padding: 6px 0 2px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
</style>
