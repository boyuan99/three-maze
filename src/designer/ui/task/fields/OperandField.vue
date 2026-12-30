<script setup lang="ts">
// A value of the task: a number to drag or type, one of a list, true or false, a word, or the name of
// where it is read. The small arrow behind it switches between them (./operands.ts).
import { computed, ref } from 'vue'
import type { Operand, Scalar } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { blockParametersOf, SOURCE_PARTS, sourceOf, typeOfValue } from '../../../task/parts.ts'
import type { Source, ValueType } from '../../../task/parts.ts'
import { valueText } from '../../../task/words.ts'
import { useEdit } from '../../edit.ts'
import Icon from '../../../../ui/parts/Icon.vue'
import Menu from '../../../../ui/parts/Menu.vue'
import NumberInput from '../../../../ui/parts/NumberInput.vue'
import Picker from '../../../../ui/parts/Picker.vue'
import TextInput from '../../../../ui/parts/TextInput.vue'
import { vTip } from '../../../../ui/tip.ts'
import { useGoTo } from '../goto.ts'
import { useTask } from '../store.ts'
import { operandItems } from './operands.ts'

const props = withDefaults(defineProps<{
  value: Operand
  /** Writes the value into a draft. */
  write: (draft: Scope, value: Operand) => void
  /** What it is, for those who cannot see it, and the name of the undo step: 'Change the reward'. */
  label: string
  step: string
  type?: ValueType | null
  /** The values it can have, if they are listed. */
  values?: readonly Scalar[] | null
  unit?: string
  min?: number
  by?: number
  /** A name for a parameter or factor made of it. */
  wanted?: string
  /** What is written there when it is not read any more. */
  plain?: Scalar
  /** A source that makes no sense here: the one a value is compared with. */
  except?: Source | null
  /** It can only be written there: no switch. */
  fixed?: boolean
}>(), { type: null, values: null, unit: '', min: undefined, by: 1, wanted: 'value', plain: undefined, except: null })

const edit = useEdit()
const store = useTask()
const { goToPick } = useGoTo()
const button = ref<HTMLElement | null>(null)
const open = ref(false)
const source = computed(() => sourceOf(props.value))
const scalar = computed(() => source.value ? null : props.value as Scalar)
/** Which field a value that is written there gets; 'one': of those that are listed. */
const kind = computed(() => scalar.value === null ? null : props.values?.length ? 'one' : typeOfValue(scalar.value))
const options = computed(() => {
  const values = [...props.values ?? (kind.value === 'truth' ? [true, false] : [])]
  // A value that is not on the list stands there all the same: the checks say what is wrong
  if (scalar.value !== null && !values.includes(scalar.value)) values.push(scalar.value)
  return values.map(value => ({ value, label: valueText(value) }))
})
const listeners = computed(() => edit.field<Operand>(props.step, props.write))
const plainValue = computed((): Scalar => props.plain ?? props.values?.[0] ?? (
  props.type === 'number' ? 1 : props.type === 'truth' ? true : 'value'
))
const items = computed(() => operandItems({
  file: store.file.value, value: props.value, type: props.type, plain: plainValue.value, wanted: props.wanted, except: props.except,
  choose: operand => edit.apply(props.step, draft => props.write(draft, operand)),
  make: (label, write, then) => edit.apply(label, (draft) => {
    props.write(draft, write(draft))
    then?.(draft)
  }),
}))
const sourceTip = computed(() => {
  switch (source.value?.kind) {
    case 'var': return 'What this variable holds then'
    case 'factor': return 'The value drawn for the trial'
    case 'param': return blockParametersOf(store.file.value).includes(source.value.id) ? 'The value of the block'
      : 'The value of the world the animal is in'
    default: return null
  }
})
const show = () => { if (source.value) goToPick({ kind: SOURCE_PARTS[source.value.kind], id: source.value.id }) }
</script>

<template>
  <span class="operand">
    <button
      v-if="source" v-tip="sourceTip" type="button" class="operand__source" :aria-label="`${label}: ${source.id}`"
      @click="show"
    >
      <span class="clip">{{ source.id }}</span>
    </button>
    <NumberInput
      v-else-if="kind === 'number'" class="operand__number" :value="scalar as number" :label="label" :min="min" :step="by"
      :digits="3" v-on="listeners"
    />
    <Picker
      v-else-if="kind === 'one' || kind === 'truth'" :value="scalar ?? undefined" :options="options" :label="label" mono
      @change="listeners.change"
    />
    <TextInput v-else :value="String(scalar)" :label="label" mono align="right" class="operand__text" @change="listeners.change" />
    <span v-if="unit" class="operand__unit" :class="{ 'is-apart': source }">{{ source ? `(${unit})` : unit }}</span>
    <button
      v-if="!fixed" ref="button" v-tip="open ? null : 'Where the value comes from'" type="button" class="operand__switch"
      :class="{ 'is-on': source || open }" :aria-label="`${label}: where the value comes from`" aria-haspopup="menu"
      :aria-expanded="open" @click="open = !open"
    >
      <Icon name="caret-down" :size="10" />
    </button>
    <Menu
      v-if="open" :items="items" :anchor="button" align="end" :label="`${label}: where the value comes from`"
      @close="open = false"
    />
  </span>
</template>

<style scoped>
.operand { display: inline-flex; align-items: center; justify-content: flex-end; min-width: 0; flex: 0 1 auto; }
.operand__number { flex: 0 1 auto; }
.operand__number :deep(.number__field) { min-width: 34px; padding: 0 4px; }
.operand__text { flex: 0 1 auto; }
/* As wide as its text, as far as there is room */
.operand__text :deep(.text-input__field) { field-sizing: content; min-width: 36px; max-width: 100%; }
.operand__source {
  display: inline-flex; align-items: center; gap: 5px; min-width: 0; height: 23px; padding: 0 5px; border-radius: var(--radius-s);
  font: var(--regular) var(--text-figure)/26px var(--mono); color: var(--blue);
}
.operand__source:hover { background: var(--blue-wash); }
.operand__unit { flex: none; padding-left: 1px; font-size: var(--text-note); color: var(--ink-3); }
.operand__unit.is-apart { padding-left: 0; }
.operand__switch {
  display: grid; place-items: center; flex: none; width: 15px; height: 23px; margin-left: 1px; border-radius: var(--radius-s);
  color: var(--tick);
}
.operand__switch:hover, .operand__switch.is-on, .operand__switch:focus-visible { color: var(--ink-2); }
.operand__switch:hover { background: var(--wash); }
</style>
