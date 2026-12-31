<script setup lang="ts">
// One of the fields that ask for something before a start: for the animal (AnimalLine.vue), of whatever kind the list of them says
// (subjectFields.ts), or for a setting (StartLine.vue). Beside it stands what helps to answer. That something is wrong is said when the field is left, or with Enter, and goes as soon as it is right.
import { computed, ref } from 'vue'
import Icon from '../../ui/parts/Icon.vue'
import Picker from '../../ui/parts/Picker.vue'
import type { Field } from './subjectFields.ts'

const props = defineProps<{
  field: Pick<Field, 'name' | 'label' | 'unit' | 'hint' | 'kind' | 'options' | 'isRequired'>
  text: string
  /** Quiet, behind a number; and before a text is written, in its field */
  aside?: string
  before?: string
  /** Far from the last answer: it may be a slip of the hand */
  isOdd?: boolean
  /** Not as it would be if nobody had said anything */
  isOther?: boolean
  why: string
}>()
const emit = defineEmits<{ type: [text: string], leave: [], enter: [] }>()

const NOT_SAID = { value: '', label: 'not said' }
/** Whoever is typing knows that it is not whole yet */
const isLeft = ref(false), says = computed(() => isLeft.value ? props.why : '')
const isNumber = computed(() => props.field.kind === 'number')
/** Letters of the longest that is usual */
const WIDE = { number: 6, date: 10, text: 0, choice: 0 }
function onEnter(event: KeyboardEvent): void {
  if (event.isComposing) return // it ends a word of an input method
  event.preventDefault() // the button to which the keyboard goes would be pressed by the same key
  isLeft.value = true
  emit('leave')
  if (!props.why) emit('enter')
}
function onLeave(): void {
  isLeft.value = true
  emit('leave')
}
</script>

<template>
  <label class="field" :class="[`is-${field.kind}`, { 'is-bad': says, 'is-other': isOther }]">
    <span class="field__label">{{ field.label }}</span>
    <Picker
      v-if="field.kind === 'choice'" :value="text" :options="[...field.isRequired ? [] : [NOT_SAID], ...field.options.map(value => ({ value, label: value }))]" :label="field.label" align="left" data-keeps-focus
      @change="emit('type', $event)"
    />
    <input
      v-else class="field__input" :value="text" :size="WIDE[field.kind] || undefined" :placeholder="field.kind === 'date' ? 'YYYY-MM-DD' : isNumber ? '' : before" :aria-label="field.label"
      :aria-invalid="!!says" :title="field.hint" :inputmode="isNumber ? 'decimal' : undefined" spellcheck="false" autocomplete="off"
      @input="emit('type', ($event.target as HTMLInputElement).value)" @keydown.enter="onEnter" @blur="onLeave"
    >
    <span v-if="field.unit" class="field__unit">{{ field.unit }}</span>
    <small v-if="field.kind !== 'text' && aside" class="field__aside" :class="{ 'is-warned': isOdd }"><Icon v-if="isOdd" name="warning" :size="13" />{{ aside }}</small>
    <span v-if="says" class="field__why" role="alert">{{ says }}</span>
  </label>
</template>

<style scoped>
.field { position: relative; display: flex; align-items: center; gap: 6px; flex: none; min-width: 0; color: var(--ink-3); }
.field.is-text { flex: 1 1 130px; max-width: 420px; }
.field__label { flex: none; font-size: var(--text-label); white-space: nowrap; }
.field__input { min-width: 0; height: 25px; padding: 0 7px; border-radius: var(--radius-s); background: var(--wash); color: var(--ink); text-overflow: ellipsis; }
.field.is-text .field__input { flex: 1; width: 0; }
.field:is(.is-number, .is-date) .field__input { box-sizing: content-box; font: var(--regular) var(--text-figure)/25px var(--mono); }
.field__input:hover { background: var(--press); }
.field__input:focus { background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); outline: none; }
.field.is-bad .field__input { box-shadow: inset 0 0 0 1px var(--red); }
.field__input::placeholder { color: var(--ink-3); }
.field.is-other .field__input { font-weight: var(--semibold); }
.field__aside { display: inline-flex; align-items: center; gap: 4px; font-size: var(--text-label); white-space: nowrap; }
.field__why { position: absolute; z-index: 5; left: 0; top: calc(100% + 4px); width: max-content; max-width: 320px; padding: 4px 8px; border-radius: var(--radius-s); font-size: var(--text-label); line-height: 16px; background: var(--red-wash); color: var(--red); }
</style>
