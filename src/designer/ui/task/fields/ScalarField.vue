<script setup lang="ts">
// A plain value: a number, true or false, a word, or one of a list. A word that conditions ask for is
// chosen rather than typed: a slip of the finger would make a rule that never holds.
import type { Operand, Scalar } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { useEdit } from '../../edit.ts'
import NamePicker from './NamePicker.vue'
import OperandField from './OperandField.vue'

defineProps<{
  value: Scalar
  write: (draft: Scope, value: Scalar) => void
  label: string
  step: string
  values?: readonly Scalar[]
  /** The words it is likely to be; another can be typed. */
  words?: readonly string[]
}>()
const edit = useEdit()
</script>

<template>
  <NamePicker
    v-if="words?.length && typeof value === 'string'" :value="value" :names="words" :label="label" add="Another word"
    @change="word => edit.apply(step, draft => write(draft, word))"
  />
  <OperandField
    v-else :value="value" :write="write as (draft: Scope, value: Operand) => void" :label="label" :step="step"
    :values="values" fixed
  />
</template>
