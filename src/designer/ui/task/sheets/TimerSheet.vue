<script setup lang="ts">
// The data sheet of a timer: where it is started and for how long, and what happens when it runs out.
import { computed } from 'vue'
import type { Id, NumberOperand, Operand } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { setAction } from '../../../task/edit.ts'
import { actionLists, placeKey } from '../../../task/parts.ts'
import type { ListAt } from '../../../task/parts.ts'
import Section from '../../../../ui/parts/Section.vue'
import { vWhole } from '../../../../ui/whole.ts'
import OperandField from '../fields/OperandField.vue'
import { useGoTo } from '../goto.ts'
import { pickAt, placeTitle, useTask } from '../store.ts'
import SheetHead from './SheetHead.vue'
import Uses from './Uses.vue'

const props = defineProps<{ id: Id }>()
const store = useTask()
const { goToPick } = useGoTo()
const starts = computed(() => [...actionLists(store.task.value!)].flatMap(({ at, actions }) => actions.flatMap((action, index) =>
  'timer' in action && 'start' in action.timer && action.timer.start === props.id
    ? [{ at, index, duration: action.timer.duration }]
    : [])))
const writer = (at: ListAt, index: number) => (draft: Scope, duration: Operand) =>
  setAction(draft, at, index, { timer: { start: props.id, duration: duration as NumberOperand } })
</script>

<template>
  <SheetHead kind="Timer" :name="id" named="timer" removes />
  <Section title="Started" :aside="starts.length > 1 ? `in ${starts.length} places` : ''">
    <div v-for="start in starts" :key="`${placeKey(start.at)} ${start.index}`" class="start">
      <button v-whole type="button" class="start__where clip" @click="goToPick(pickAt(start.at))">
        {{ placeTitle(store.task.value!, start.at) }}</button>
      <OperandField
        :value="start.duration" :write="writer(start.at, start.index)" label="Time" step="Change the time" type="number" unit="s"
        :min="0" :by="0.5" :wanted="`${id}Time`" :plain="2"
      />
    </div>
    <p v-if="!starts.length" class="none">Nothing starts it, so it never runs out.</p>
  </Section>
  <Uses kind="timer" :id="id" title="Waited for" none="No state waits for it: nothing happens when it runs out." except="starts" />
</template>

<style scoped>
.start {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: var(--rule-row);
  border-bottom: 1px solid var(--rule);
}
.start__where { color: var(--blue); }
.start__where:hover { text-decoration: underline; text-underline-offset: 3px; }
.none { line-height: 27px; color: var(--ink-3); }
</style>
