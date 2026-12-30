<script setup lang="ts">
// The data sheet of a state: where it stands, what it does when it is entered and left, and its
// transitions as sentences. The transitions stand in the order of the file, those that are tried at
// once at the end; among those for one event the first that holds is taken, so they can be reordered.
import { computed, nextTick } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { enumerated } from '../../../../experiment/words.ts'
import { ALWAYS, flowsOf, placeKey } from '../../../task/parts.ts'
import AddLine from '../../../../ui/parts/AddLine.vue'
import type { MenuItem } from '../../../../ui/parts/menu.ts'
import Section from '../../../../ui/parts/Section.vue'
import { useTaskActions } from '../actions.ts'
import ActionList from '../fields/ActionList.vue'
import { useTask } from '../store.ts'
import Neighbours from './Neighbours.vue'
import EventButton from './EventButton.vue'
import SheetHead from './SheetHead.vue'
import TaskRemarks from './TaskRemarks.vue'
import TransitionPart from './TransitionPart.vue'

const props = defineProps<{ id: Id }>()
const store = useTask()
const actions = useTaskActions()
const task = computed(() => store.task.value!)
const state = computed(() => task.value.stateMachine.states[props.id]!)
const flows = computed(() => flowsOf(task.value, props.id))
/** The transitions event by event. */
const groups = computed(() => flows.value.filter(({ at }) => at.index === 0)
  .map(({ at: { event } }) => ({ event, flows: flows.value.filter(({ at }) => at.event === event) })))
const isFirst = computed(() => task.value.stateMachine.initial === props.id)
const worlds = computed(() => store.worldsOf(props.id))

const items = computed((): MenuItem[] => [
  { label: 'Start sessions here', icon: 'flag', on: isFirst.value, run: () => actions.setInitial(props.id) },
  'rule', { label: 'Delete', icon: 'trash', keys: 'Delete', danger: true, run: () => actions.removeStates([props.id]) },
])
const more = computed(() => actions.eventMenu(props.id, (event) => {
  const key = placeKey(actions.addTransition(props.id, event))
  void nextTick(() => document.querySelector(`.task-sheet [data-place="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' }))
}))
</script>

<template>
  <SheetHead kind="State" :name="id" named="state" copies :items="items">
    <template #kind>{{ isFirst ? 'First state' : 'State' }}{{
      !worlds ? '' : worlds.length ? ` in ${enumerated(worlds)}` : ', never reached' }}</template>
  </SheetHead>
  <TaskRemarks :state="id" />
  <Neighbours :state="id" />
  <Section title="On entry" aside="in this order">
    <ActionList :actions="state.entry ?? []" :at="{ state: id, list: 'entry' }" none="Nothing" />
  </Section>
  <Section title="Transitions" :aside="groups.some(group => group.flows.length > 1) ? 'the first that holds' : ''">
    <div v-for="group in groups" :key="group.event" class="group">
      <EventButton :state="id" :event="group.event" @change="event => actions.changeEventOfAll(id, group.event, event)" />
      <div data-sort-kind="flow" :data-sort-list="`${id}/${group.event}`">
        <TransitionPart
          v-for="(flow, i) in group.flows" :key="i" :flow="flow" :number="group.flows.length > 1 ? i + 1 : undefined"
        />
      </div>
    </div>
    <p v-if="!flows.length" class="none">Nothing leads out of this state yet.</p>
    <AddLine what="Transition" label="Add a transition" :items="more" />
  </Section>
  <Section title="On exit" :aside="groups.some(group => group.event !== ALWAYS) ? 'before the next state' : ''">
    <ActionList :actions="state.exit ?? []" :at="{ state: id, list: 'exit' }" none="Nothing" />
  </Section>
</template>

<style scoped>
.group + .group { margin-top: 6px; }
.none { line-height: 27px; color: var(--ink-3); }
</style>
