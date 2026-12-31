<script setup lang="ts">
// The data sheet of a block parameter: its value in every block and in every world, and who reads it.
import { computed } from 'vue'
import type { Id, Scalar } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { clearParameter, setParameter, setWorldParameter } from '../../../task/edit.ts'
import { likelyValue } from '../../../task/guards.ts'
import { wordsOf } from '../../../task/parts.ts'
import { useDesigner } from '../../context.ts'
import { useEdit } from '../../edit.ts'
import Section from '../../../../ui/parts/Section.vue'
import { useTaskActions } from '../actions.ts'
import RecordedRow from '../fields/RecordedRow.vue'
import RemoveCross from '../fields/RemoveCross.vue'
import ScalarField from '../fields/ScalarField.vue'
import { useGoTo } from '../goto.ts'
import { useTask } from '../store.ts'
import SheetHead from './SheetHead.vue'
import Uses from './Uses.vue'
import { vWhole } from '../../../../ui/whole.ts'

const props = defineProps<{ id: Id }>()
const ui = useDesigner()
const store = useTask()
const edit = useEdit()
const actions = useTaskActions()
const { goToPick } = useGoTo()
const blocks = computed(() => store.task.value!.trials?.blocks ?? [])
const worlds = computed(() => Object.entries(ui.file.value.worlds).map(
  ([world, { taskParams }]) => ({ id: world, value: taskParams?.[props.id] })
))
const ofBlocks = computed(() => blocks.value.some(block => block.params?.[props.id] !== undefined))
const ofWorlds = computed(() => worlds.value.some(world => world.value !== undefined))
const words = computed(() => wordsOf(store.file.value, props.id))
const writeInBlock = (block: Id) => (draft: Scope, value: Scalar) => setParameter(draft, block, props.id, value)
const writeInWorld = (world: Id) => (draft: Scope, value: Scalar) => setWorldParameter(draft, world, props.id, value)
const clearInBlock = (block: Id) => edit.apply(`Leave ${props.id} to the worlds`, draft => clearParameter(draft, block, props.id))
const giveInWorld = (world: Id) => edit.apply(`Change ${props.id}`, draft =>
  writeInWorld(world)(draft, likelyValue(store.file.value, { kind: 'param', id: props.id }) as Scalar))
</script>

<template>
  <SheetHead :kind="ofWorlds && !ofBlocks ? 'Parameter of the worlds' : 'Parameter'" :name="id" named="parameter" removes />
  <Section v-if="ofBlocks || !ofWorlds" title="Its value in each block">
    <div v-for="block in blocks" :key="block.id" class="in">
      <button v-whole type="button" class="in__block clip" @click="goToPick({ kind: 'block', id: block.id })">
        {{ block.id }}</button>
      <ScalarField
        v-if="block.params?.[id] !== undefined" :value="block.params[id]" :words="words" :write="writeInBlock(block.id)"
        :label="`${id} in ${block.id}`" :step="`Change ${id}`"
      />
      <button v-else type="button" class="link is-value" @click="actions.giveValue(block.id, id)">
        {{ ofWorlds ? 'that of the world' : 'Give it a value' }}</button>
      <RemoveCross
        v-if="ofWorlds && block.params?.[id] !== undefined" :label="`Remove ${id} from ${block.id}`"
        @click="clearInBlock(block.id)"
      />
    </div>
    <p v-if="!blocks.length" class="none">There are no blocks yet.</p>
  </Section>
  <Section v-if="worlds.length > 1 || ofWorlds" title="Its value in each world" :aside="ofBlocks ? 'the blocks go first' : ''">
    <div v-for="world in worlds" :key="world.id" class="in">
      <span v-whole class="in__world clip">{{ world.id }}</span>
      <ScalarField
        v-if="world.value !== undefined" :value="world.value" :words="words" :write="writeInWorld(world.id)"
        :label="`${id} in ${world.id}`" :step="`Change ${id}`"
      />
      <button v-else type="button" class="link is-value" @click="giveInWorld(world.id)">Give it a value</button>
    </div>
  </Section>
  <Section title="In the record"><RecordedRow :id="id" /></Section>
  <Uses kind="parameter" :id="id" />
</template>

<style scoped>
.in {
  position: relative; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: var(--rule-row);
  border-bottom: 1px solid var(--rule);
}
.in > :deep(.picker), .in > :deep(.operand) { flex: none; max-width: 62%; }
.in__block, .in__world { font: var(--regular) var(--text-figure)/26px var(--mono); }
.in__block { color: var(--blue); }
.in__world { color: var(--ink); }
.none { line-height: 27px; color: var(--ink-3); }
.in__block:hover { text-decoration: underline; text-underline-offset: 3px; }
</style>
