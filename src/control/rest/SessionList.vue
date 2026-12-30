<script setup lang="ts">
// The kept record of what has run here, with what went wrong and the way to each data file. A press on a line, or Enter, opens its summary again.
import { computed } from 'vue'
import type { SessionRecord } from '../../console/records.ts'
import { fileOf, minutes, whenExactly } from '../../console/words.ts'
import { useLibraryStore } from '../../stores/library.ts'
import FindField from '../../ui/parts/FindField.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import Middle from '../parts/Middle.vue'
import TabTools from '../parts/TabTools.vue'
import { markOf, otherMazeOf, sessionsFound, waterIn, withMark } from './list.ts'
import ListNews from './ListNews.vue'
import Rows from './Rows.vue'
import { useShelf } from './shelf.ts'

const control = useControl(), { view, now, session, rest: { nameOf } } = control, library = useLibraryStore(), { showFile } = useShelf()
const found = computed(() => sessionsFound(library.records, view.query, nameOf)), today = computed(() => new Date(now.value).setHours(0, 0, 0, 0))
const isOpen = ({ sessionId }: SessionRecord) => sessionId === session.value?.status.sessionId
const stop = computed(() => found.value.find(isOpen) ?? found.value[0])
const nameOfFile = ({ isRehearsal, dataFile }: SessionRecord) => dataFile ? `${isRehearsal ? 'rehearsals\\' : ''}${fileOf(dataFile)}` : ''
/** Only sessions of v1 know which one it was */
const hasAnimals = computed(() => library.records.some(({ animal }) => animal))
</script>

<template>
  <TabTools><FindField v-model="view.query" label="Find" data-key="find" :found="found.length" @go="stop && control.focus(`session ${stop.sessionId}`)" /></TabTools>
  <ListNews warnings-only />
  <Rows label="Sessions" :class="{ 'has-animals': hasAnimals }">
    <template #caption>
      <div class="row is-session is-caption">
        <span>Began</span><span>Experiment</span><span v-if="hasAnimals">Animal</span><span class="is-right">Lasted</span><span class="is-right">Trials</span><span class="is-right">Rewards</span><span class="is-right">By hand</span><span class="is-right">Water</span><span>Data file</span><span />
      </div>
    </template>
    <div
      v-for="one in found" :key="one.sessionId" class="row is-session" :class="{ 'is-chosen': isOpen(one) }" role="option" :aria-selected="isOpen(one)" :tabindex="one === stop ? 0 : -1" :data-key="`session ${one.sessionId}`"
      @click="control.openPast(withMark(one))"
    >
      <span class="row__figure">{{ whenExactly(one.startedAt, today) }}</span>
      <span class="row__name">
        <Middle :text="nameOf(one)" /><i v-if="otherMazeOf(one)" v-whole class="clip quiet">in {{ otherMazeOf(one) }}</i><i v-if="one.isRehearsal" class="is-warned is-whole">rehearsal</i>
        <i v-if="markOf(one)" v-whole class="clip" :class="`is-${markOf(one)!.tone}`">{{ markOf(one)!.text }}</i>
      </span>
      <span v-if="hasAnimals" v-whole class="clip">{{ one.animal }}</span>
      <span class="row__figure is-right">{{ minutes(one.endedAt - one.startedAt) }}</span><span class="row__figure is-right">{{ one.trials ?? '\u2013' }}</span>
      <span class="row__figure is-right">{{ one.rewards ?? '\u2013' }}</span><span class="row__figure is-right">{{ one.manualRewards || '' }}</span><span class="row__figure is-right">{{ waterIn(one) }}</span><span class="row__file"><Middle :text="nameOfFile(one)" /></span>
      <IconButton v-if="one.dataFile" icon="folder-open" label="Show the data file in its folder" :size="24" :icon-size="15" tabindex="-1" @click.stop="showFile(one.dataFile)" />
    </div>
    <p v-if="library.isLoaded && !found.length" class="rows__none">{{ library.records.length ? `No session of \u201c${view.query}\u201d is kept here.` : 'What runs or is rehearsed from now on is listed here, with the way to its data file.' }}</p>
  </Rows>
</template>

<style scoped>
.row { grid-template-columns: 118px minmax(220px, 1.2fr) 56px 44px 56px 56px 72px minmax(0, 1.2fr) 24px; }
.has-animals .row { grid-template-columns: 118px minmax(220px, 1.2fr) 100px 56px 44px 56px 56px 72px minmax(0, 1.2fr) 24px; }
.row__name .is-whole { flex: none; }
/* The end of a name, by which it is told from others, stays whole. What went wrong gives way first, and has a tooltip */
.row__name :deep(.middle) { min-width: 112px; }
</style>
