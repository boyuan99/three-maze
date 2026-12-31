<script setup lang="ts">
// The results of a session (ResultsWindow.vue): how it has ended, its picture beside four figures, where its data are and what somebody has written of it, and below that
// how its trials ended, each of them, and what happened. How they have ended decides whether it was a good one: that comes first.
import { computed, h, provide, ref, shallowRef } from 'vue'
import type { Component } from 'vue'
import type { Told } from '../../console/results.ts'
import { sumFacts, voiceOf } from '../../console/voice.ts'
import Fact from '../parts/Fact.vue'
import Headline from '../parts/Headline.vue'
import Middle from '../parts/Middle.vue'
import Plate from '../parts/Plate.vue'
import { TAB_TOOLS } from '../parts/tabTools.ts'
import Tabs from '../parts/Tabs.vue'
import Voice from '../parts/Voice.vue'
import MazePicture from '../rest/MazePicture.vue'
import { createPictures, drawableOf, drawableOfWorld } from '../rest/pictures.ts'
import { sumCells } from '../session/cells.ts'
import OutcomeTable from '../session/OutcomeTable.vue'
import { useOutcomes } from '../session/outcomes.ts'
import SessionCells from '../session/SessionCells.vue'
import { useShown } from '../session/shown.ts'
import EventLog from './EventLog.vue'
import FileLine from './FileLine.vue'
import type { Results } from './given.ts'
import NoteLine from './NoteLine.vue'
import SumPicture from './SumPicture.vue'
import TrialSheet from './TrialSheet.vue'

const props = defineProps<{ given: Results, told: Told, /** As somebody may have corrected it since */ animal: string }>()
const { session, scene, now } = useShown(), { isTelling } = useOutcomes()
const its = computed(() => session.value!), voice = computed(() => voiceOf({ session: its.value, waterShutAt: props.told.waterShutAt }, [], now.value))
const facts = computed(() => sumFacts({ ...its.value, status: { ...its.value.status, maze: props.given.maze } }, voice.value, now.value)), cells = computed(() => sumCells(its.value))

/** The still picture of the maze, where nobody has its ways */
const pictures = createPictures(), still = computed(() => props.given.still ?? { maze: null, design: null, world: '', eyeHeight: undefined })
const drawable = computed(() => { const { maze, design, world, eyeHeight } = still.value; return design ? drawableOfWorld(design, world, eyeHeight) : maze && drawableOf(maze) })

/** Somebody writes the first note. As long as there is none, and no other name of the animal, no line stands for them */
const isWriting = ref(false), hasNote = computed(() => { const { note, animalAtStart } = props.told.record ?? {}; return !!note || animalAtStart !== undefined })

type TabId = 'outcomes' | 'trials' | 'events'
const PARTS: Record<TabId, Component> = { outcomes: () => h(OutcomeTable, { all: true }), trials: TrialSheet, events: EventLog }
const tabs = computed((): Array<{ id: TabId, label: string, count?: number }> => [
  ...isTelling.value ? [{ id: 'outcomes', label: 'Outcomes' } as const] : [], { id: 'trials', label: 'Trials', count: its.value.status.trials ?? undefined },
  // Of an earlier session only its record is kept, without what happened in it
  ...its.value.isRecord ? [] : [{ id: 'events', label: 'Events' } as const]
])
const chosen = ref<TabId | null>(null)
/** One that there is not falls back to the first */
const open = computed<TabId>({
  get: () => tabs.value.find(({ id }) => id === chosen.value)?.id ?? tabs.value[0]!.id,
  set: (id) => { chosen.value = id },
})
const tools = shallowRef<HTMLElement | null>(null)
provide(TAB_TOOLS, tools)
</script>

<template>
  <main class="page">
    <Voice :tone="voice.tone" :sign="voice.sign" :text="voice.text" :why="voice.why" label="How it ended">
      <template #name><Headline :name="given.name" /><p v-if="animal" class="animal" data-key="animal"><Middle :text="animal" /></p></template>
      <template #facts>
        <template v-if="voice.why"><Fact kind="name"><Middle :text="given.name" /></Fact><Fact v-if="animal" kind="name" :text="animal" /></template>
        <Fact v-for="one in facts" :key="one.text" v-bind="one" />
      </template>
    </Voice>
    <Plate>
      <template #picture>
        <SumPicture v-if="scene" />
        <MazePicture v-else v-bind="still" :drawable="drawable" :pictures="pictures" :settings="its.status.settings">
          <template #missing><p>{{ given.maze ? `${given.maze} is not on the list any more` : 'Nobody knows how it looked' }}</p></template>
        </MazePicture>
      </template>
      <SessionCells :cells="cells" />
    </Plate>
    <FileLine :asks-note="told.record !== null && !hasNote && !isWriting" @write="isWriting = true" />
    <NoteLine v-if="told.record && (hasNote || isWriting)" :record="told.record" :begins="isWriting" @nothing="isWriting = false" />
    <section class="lower">
      <Tabs v-model="open" :tabs="tabs"><div ref="tools" class="tools" /></Tabs>
      <component :is="PARTS[open]" />
    </section>
  </main>
</template>

<style scoped>
.animal { display: flex; flex: 0 1e4 auto; min-width: 5ch; font: var(--text-lead)/20px var(--mono); color: var(--ink-2); }
.lower { display: flex; flex-direction: column; flex: 1 0 240px; height: 0; overflow-x: clip; }
.tools { display: contents; }
</style>
