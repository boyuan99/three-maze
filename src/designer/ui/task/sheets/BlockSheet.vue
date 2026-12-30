<script setup lang="ts">
// The data sheet of a block: how many trials it has and what its parameters are in it.
import { computed } from 'vue'
import type { Id, Scalar } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { moveBlock, setBlockTrials, setParameter } from '../../../task/edit.ts'
import { blockParametersOf, wordsOf } from '../../../task/parts.ts'
import { useEdit } from '../../edit.ts'
import AddLine from '../../../../ui/parts/AddLine.vue'
import IconButton from '../../../../ui/parts/IconButton.vue'
import NumberInput from '../../../../ui/parts/NumberInput.vue'
import Row from '../../../../ui/parts/Row.vue'
import Section from '../../../../ui/parts/Section.vue'
import { useTaskActions } from '../actions.ts'
import { parameterItems } from '../addMenus.ts'
import ScalarField from '../fields/ScalarField.vue'
import { useGoTo } from '../goto.ts'
import { useTask } from '../store.ts'
import SheetHead from './SheetHead.vue'
import { vWhole } from '../../../../ui/whole.ts'

const props = defineProps<{ id: Id }>()
const store = useTask()
const edit = useEdit()
const actions = useTaskActions()
const { goToPick } = useGoTo()
const blocks = computed(() => store.task.value!.trials!.blocks!)
const index = computed(() => blocks.value.findIndex(block => block.id === props.id))
const block = computed(() => blocks.value[index.value]!)
const from = computed(() => blocks.value.slice(0, index.value).reduce((sum, one) => sum + one.trials, 0) + 1)
const parameters = computed(() => blockParametersOf(store.file.value)
  .map(id => ({ id, value: block.value.params?.[id], words: wordsOf(store.file.value, id) })))
const writer = (id: Id) => (draft: Scope, value: Scalar) => setParameter(draft, props.id, id, value)
const move = (by: number) => edit.apply('Move a block', draft => moveBlock(draft, props.id, index.value + by))
const trials = edit.field<number>('Change the trials of a block', (draft, value) => setBlockTrials(draft, props.id, value))
</script>

<template>
  <SheetHead kind="Block" :name="id" named="block" copies removes>
    <template #kind>Block {{ index + 1 }} of {{ blocks.length }}</template>
    <template #actions>
      <IconButton icon="arrow-up" label="Earlier" :disabled="index === 0" @click="move(-1)" />
      <IconButton icon="arrow-down" label="Later" :disabled="index === blocks.length - 1" @click="move(1)" />
    </template>
  </SheetHead>
  <Section title="Trials" :aside="`${from} to ${from + block.trials - 1}`">
    <Row label="How many"><NumberInput :value="block.trials" label="Trials" unit="&nbsp;" :min="1" :max="100000" whole v-on="trials" /></Row>
  </Section>
  <Section title="Parameters" aside="read by actions and conditions">
    <div v-for="{ id: name, value, words } in parameters" :key="name" class="parameter">
      <button v-whole type="button" class="parameter__name clip" @click="goToPick({ kind: 'parameter', id: name })">
        {{ name }}</button>
      <ScalarField
        v-if="value !== undefined" :value="value" :words="words" :write="writer(name)" :label="name" :step="`Change ${name}`"
      />
      <button v-else type="button" class="link is-value" @click="actions.giveValue(id, name)">Give it a value</button>
    </div>
    <p v-if="!parameters.length" class="none">What differs between blocks: a rule, a reward, a waiting time.</p>
    <AddLine what="Parameter" label="Add a parameter" :items="parameterItems(actions)" />
  </Section>
</template>

<style scoped>
.parameter {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: var(--rule-row);
  border-bottom: 1px solid var(--rule);
}
.parameter > :deep(.picker), .parameter > :deep(.operand) { flex: none; max-width: 62%; }
.parameter__name { flex: 0 1 auto; font: var(--regular) var(--text-figure)/26px var(--mono); color: var(--blue); }
.parameter__name:hover { text-decoration: underline; text-underline-offset: 3px; }
.none { padding: 4px 0; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
</style>
