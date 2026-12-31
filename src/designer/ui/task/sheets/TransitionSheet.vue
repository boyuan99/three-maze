<script setup lang="ts">
// The data sheet of one transition: the same sentence as on its state's sheet, with where it starts.
import { computed } from 'vue'
import { namesOf } from '../../../task/edit.ts'
import { flowAt, transitionList } from '../../../task/parts.ts'
import type { TransitionAt } from '../../../task/parts.ts'
import { useDesigner } from '../../context.ts'
import Picker from '../../../../ui/parts/Picker.vue'
import Section from '../../../../ui/parts/Section.vue'
import { useTaskActions } from '../actions.ts'
import { useTask } from '../store.ts'
import { flowTitle } from '../../../task/words.ts'
import EventButton from './EventButton.vue'
import SheetHead from './SheetHead.vue'
import TransitionPart from './TransitionPart.vue'

const props = defineProps<{ at: TransitionAt }>()
const ui = useDesigner()
const store = useTask()
const actions = useTaskActions()
const flow = computed(() => flowAt(store.task.value!, props.at)!)
const NUMBERS = ['first', 'second', 'third', 'fourth', 'fifth']
/** Which of the transitions for the same event it is; empty for the only one. */
const order = computed(() => {
  const { state, event, index } = props.at
  const { length } = transitionList(store.task.value!.stateMachine.states[state], event)
  return length < 2 ? '' : `the ${NUMBERS[index] ?? `${index + 1}th`} of ${length} that are tried`
})
const states = computed(() => namesOf(ui.file.value, 'state').map(id => ({ value: id, label: id })))
</script>

<template>
  <SheetHead kind="Transition" :name="flowTitle(flow)" fixed="A transition is named by where it goes" copies removes />
  <Section title="From the state">
    <template #aside>
      <Picker :value="at.state" :options="states" label="Where it starts" mono @change="id => actions.changeFrom(at, id)" />
    </template>
    <EventButton :state="at.state" :event="at.event" @change="event => actions.changeEvent(at, event)" />
    <TransitionPart :flow="flow" alone />
    <p v-if="order" class="order">It is {{ order }}.</p>
  </Section>
</template>

<style scoped>
.order { font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
</style>
