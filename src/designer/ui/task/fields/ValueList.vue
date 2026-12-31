<script setup lang="ts">
// The values something can have, one under the other: those of a variable, those a factor is drawn
// from, with their weights.
import { computed, nextTick, ref } from 'vue'
import type { Scalar } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { typedValue } from '../../../task/words.ts'
import { formatNumber } from '../../../../ui/numbers.ts'
import { useEdit } from '../../edit.ts'
import AddLine from '../../../../ui/parts/AddLine.vue'
import NumberInput from '../../../../ui/parts/NumberInput.vue'
import RemoveCross from './RemoveCross.vue'
import ScalarField from './ScalarField.vue'

const props = defineProps<{
  values: readonly Scalar[]
  weights?: readonly number[] | null
  /** Writes the list, and the weights if there are any. */
  write: (draft: Scope, values: Scalar[], weights: number[] | null) => void
  /** Writes one value in the place of another; without it the list is written. */
  replace?: (draft: Scope, index: number, value: Scalar) => void
}>()
const edit = useEdit()
const total = computed(() => (props.weights ?? []).reduce((sum, weight) => sum + weight, 0))
const share = (i: number) => total.value ? `${formatNumber(100 * props.weights![i]! / total.value, 0)} %` : ''
const setValue = (index: number) => (draft: Scope, typed: Scalar): void => {
  const value = typeof typed === 'string' ? typedValue(typed) : typed
  if (props.replace) props.replace(draft, index, value)
  else props.write(draft, props.values.map((old, i) => i === index ? value : old), props.weights ? [...props.weights] : null)
}
const setWeight = (index: number) => edit.field<number>('Change a weight', (draft, weight) => props.write(
  draft, [...props.values], props.weights!.map((old, i) => i === index ? weight : old)
))
const remove = (index: number) => edit.apply('Remove a value', draft => props.write(
  draft, props.values.filter((_, i) => i !== index), props.weights?.filter((_, i) => i !== index) ?? null
))
const list = ref<HTMLElement | null>(null)
/** A value to begin with, and the field to say which one it is. */
async function add(): Promise<void> {
  const last = props.values.at(-1)
  const next: Scalar = typeof last === 'number' ? last + 1 : typeof last === 'boolean' ? !last : freeWord()
  edit.apply('Add a value', draft => props.write(draft, [...props.values, next], props.weights ? [...props.weights, 1] : null))
  await nextTick()
  const field = [...list.value?.querySelectorAll<HTMLElement>('.value__field :is(input, button, [role="spinbutton"])') ?? []].at(-1)
  field?.focus()
  if (field instanceof HTMLInputElement) field.select()
}
function freeWord(): string {
  for (let i = props.values.length + 1; ; i++) if (!props.values.includes(`value${i}`)) return `value${i}`
}
</script>

<template>
  <div ref="list" class="values">
    <div v-for="(value, i) in values" :key="i" class="value">
      <ScalarField :value="value" :write="setValue(i)" :label="`Value ${i + 1}`" step="Change a value" class="value__field" />
      <span v-if="weights" class="value__weight">
        <NumberInput :value="weights[i] ?? 1" :label="`Weight of ${value}`" :min="0" :step="1" v-on="setWeight(i)" />
        <span class="value__share">{{ share(i) }}</span>
      </span>
      <RemoveCross v-if="values.length > 1" :label="`Remove ${value}`" @click="remove(i)" />
    </div>
    <AddLine what="Value" label="Add a value" @click="add" />
  </div>
</template>

<style scoped>
.values { width: 100%; }
.value {
  position: relative; display: flex; align-items: center; min-height: var(--rule-row); border-bottom: 1px solid var(--rule);
}
.value__field { flex: 1 1 0; justify-content: flex-start; margin-left: -5px; }
.value__field :deep(.text-input__field) { text-align: left; }
.value__weight { display: flex; align-items: center; flex: none; }
.value__share { width: 40px; text-align: right; font-size: var(--text-note); color: var(--ink-3); }
</style>
