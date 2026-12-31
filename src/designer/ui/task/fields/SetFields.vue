<script setup lang="ts">
// The action that sets variables, in fields: each variable with what it is set to, or what is added to it. One that counts
// over the last trials by itself can only begin anew.
import { computed } from 'vue'
import type { Action, Id, NumberOperand, Operand } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { likelyAssignment } from '../../../task/guards.ts'
import { assignment, rangeOf, trialCount } from '../../../task/parts.ts'
import { useEdit } from '../../edit.ts'
import Picker from '../../../../ui/parts/Picker.vue'
import { vTip } from '../../../../ui/tip.ts'
import { useTask } from '../store.ts'
import OperandField from './OperandField.vue'

type Values = Extract<Action, { set: unknown }>['set']
const props = defineProps<{ values: Values, write: (draft: Scope, action: Action) => void }>()
const store = useTask()
const edit = useEdit()
const sets = computed(() => Object.entries(props.values).map(([id, value]) => ({
  id, ...assignment(value), range: rangeOf(store.file.value, { kind: 'var', id }),
  beginsAnew: value === 0 && trialCount(store.task.value!, id) !== null,
})))
const variables = computed(() => {
  const names = Object.keys(store.task.value!.variables ?? {})
  return [...new Set([...names, ...Object.keys(props.values)])]
    .map(id => ({ value: id, label: id, hint: names.includes(id) ? undefined : 'is not there' }))
})

/** The action with another variable, or another value, in the place of one. */
const exchanged = (which: Id, id: Id, value: Values[Id]): Action =>
  ({ set: Object.fromEntries(Object.entries(props.values).map(entry => entry[0] === which ? [id, value] : entry)) })
const put = (step: string, action: Action) => edit.apply(step, draft => props.write(draft, action))
/** '= 5' and '+ 5' are two things one can do to a number. */
const written = (how: 'be' | 'add', operand: Operand): Values[Id] => how === 'add' ? { add: operand as NumberOperand } : operand
</script>

<template>
  <span class="sets">
    <span v-for="{ id, how, operand, range, beginsAnew } in sets" :key="id" class="set">
      <Picker
        :value="id" :options="variables" label="Variable" mono align="left"
        @change="to => put('Set another variable', exchanged(id, to, likelyAssignment(store.file.value, to, values[id]!)))"
      />
      <span v-if="beginsAnew" v-tip="'It forgets all trials so far'" class="set__anew">begins anew</span>
      <button
        v-else-if="range.type === 'number'"
        v-tip="how === 'add' ? 'Adds to it. Press to set it instead' : 'Sets it. Press to add to it instead'"
        type="button" class="set__is" :aria-label="how === 'add' ? 'Adds' : 'Sets'"
        @click="put('Set or add', exchanged(id, id, written(how === 'add' ? 'be' : 'add', operand)))"
      >{{ how === 'add' ? '+' : '=' }}</button>
      <span v-else class="set__is">=</span>
      <OperandField
        v-if="!beginsAnew" :value="operand" :write="(draft, value) => write(draft, exchanged(id, id, written(how, value)))"
        :label="`Value of ${id}`" :step="`Set ${id}`" :type="range.type" :values="how === 'add' ? null : range.values"
        :wanted="id" :plain="range.values?.[0]" class="set__value"
      />
    </span>
  </span>
</template>

<style scoped>
.set { display: flex; align-items: center; min-width: 0; height: 26px; }
.set__is {
  flex: none; min-width: 18px; height: 20px; padding: 0 4px; border-radius: var(--radius-s); line-height: 20px;
  text-align: center; color: var(--ink-3);
}
button.set__is:hover { background: var(--wash); color: var(--ink); }
.set__value { flex: 1 1 auto; }
.set__anew { padding: 0 4px; white-space: nowrap; }
.set :deep(.picker.is-left) { margin-left: -5px; }
</style>
