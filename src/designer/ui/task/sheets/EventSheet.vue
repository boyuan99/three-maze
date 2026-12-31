<script setup lang="ts">
// The data sheet of an event: which states wait for it and what they do then.
import { computed } from 'vue'
import { allFlows, parseEvent, placeKey } from '../../../task/parts.ts'
import { eventWords, flowTitle, flowWords, textOf } from '../../../task/words.ts'
import Section from '../../../../ui/parts/Section.vue'
import { useGoTo } from '../goto.ts'
import Phrase from '../Phrase.vue'
import { useTask } from '../store.ts'
import SheetHead from './SheetHead.vue'
import { vWhole } from '../../../../ui/whole.ts'

const props = defineProps<{ event: string }>()
const store = useTask()
const { goToPick, goToPlace } = useGoTo()
const flows = computed(() => allFlows(store.task.value!).filter(flow => flow.at.event === props.event).map(
  flow => ({ flow, ...flowWords(store.file.value, flow) })
))
const kind = computed(() => parseEvent(props.event))
/** It is about a zone or a timer; that the world has changed is an event without a name. */
const isNamed = computed(() => kind.value.kind !== 'world')
</script>

<template>
  <SheetHead
    kind="Event" :name="textOf(eventWords(event))"
    :fixed="isNamed ? 'Rename the zone or the timer it is about' : 'It has no name of its own'"
  >
    <template v-if="isNamed" #kind>
      Event of
      <button v-if="kind.kind === 'timer'" type="button" class="link" @click="goToPick({ kind: 'timer', id: kind.name })">timer
      {{ kind.name }}</button>
      <button v-else type="button" class="link" @click="goToPlace('zone', kind.name)">zone {{ kind.name }}</button>
    </template>
  </SheetHead>
  <Section title="What happens then" :aside="flows.length > 1 ? `in ${flows.length} transitions` : ''">
    <button
      v-for="{ flow, condition, does } in flows" :key="placeKey(flow.at)" type="button" class="then"
      @click="goToPick({ kind: 'transition', at: flow.at })"
      @pointerenter="store.hover.value = { kind: 'transition', at: flow.at }" @pointerleave="store.hover.value = null"
    >
      <span v-whole class="then__where clip">{{ flowTitle(flow) }}</span>
      <Phrase v-if="condition" class="then__words" :words="condition" />
      <Phrase v-if="does.length" class="then__words" :words="does" />
    </button>
    <p v-if="kind.kind === 'enter' || kind.kind === 'exit'" class="counts">
      Only the animal's own steps count: when the task teleports it or changes the world, it neither enters nor leaves a zone.
    </p>
  </Section>
</template>

<style scoped>
.then { display: block; width: 100%; padding: 5px 0; border-bottom: 1px solid var(--rule); }
.then:hover { background: var(--wash); }
.then__where { display: block; color: var(--blue); }
.then__words { display: block; font-size: var(--text-label); line-height: 17px; color: var(--ink-2); overflow-wrap: anywhere; }
.counts { padding-top: 8px; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
</style>
