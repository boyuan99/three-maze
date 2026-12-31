<script setup lang="ts">
// What is said here of the session or the rehearsal that has just ended, above what comes next, until somebody closes it or the next one starts: one quiet line, and
// the way to its results, which have a window of their own (../results/). What went wrong in it is as large as while it ran, with what to do. Of a valve that may
// be open that stands in the head of the page below, before every start (RestHead.vue).
import { computed } from 'vue'
import { countFact, sumFacts, troublesOf, verdictOf } from '../../console/voice.ts'
import { timeOf } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import Fact from '../parts/Fact.vue'
import Middle from '../parts/Middle.vue'
import PressButton from '../parts/PressButton.vue'
import Voice from '../parts/Voice.vue'

const { last, lastEntry, lastVoice, view, now, focus, closeLast, results, rest, again } = useControl()
const its = computed(() => last.value!), status = computed(() => its.value.status), end = computed(() => its.value.endedAt ?? its.value.heardAt)
const name = computed(() => rest.nameOf({ entry: lastEntry.value ?? '', experiment: status.value.experiment }))
/** Somebody may have corrected it since */
const animal = computed(() => (rest.sessions.recordOf(status.value.sessionId) ?? { animal: status.value.animal }).animal ?? '')
const isLarge = computed(() => { const verdict = verdictOf(its.value, view.waterShutAt); return verdict !== null && verdict.id !== 'valve-open' })
const counts = computed(() => countFact(its.value)), facts = computed(() => [...counts.value ? [{ text: counts.value }] : [], ...sumFacts(its.value, lastVoice.value!, now.value)])
/** 'ended 21:33: 112 trials, 112 rewards' */
const ended = computed(() => `ended ${timeOf(end.value, false)}${counts.value && `: ${counts.value}`}`)
/** Something else is chosen by now: else the head of the page has the same */
const more = computed(() => lastEntry.value && lastEntry.value !== rest.chosen.value?.id ? status.value.rehearsal ? { label: 'Rehearse it again', icon: 'person-simple-walk' } : { label: 'Run it again', icon: 'arrow-clockwise' } : null)

function close(): void {
  closeLast()
  void focus('name')
}
</script>

<template>
  <Voice v-if="isLarge" :tone="lastVoice!.tone" :sign="lastVoice!.sign" :text="lastVoice!.text" :why="lastVoice!.why" label="How the last one ended" class="ended is-large" data-key="ended">
    <template #act>
      <PressButton v-if="more" v-bind="more" weight="starts" data-key="run-again" @press="again()" />
      <PressButton label="Open the results" kind="line" icon="chart-line" data-key="open-results" @press="results.open(status.sessionId)" />
      <PressButton label="Close" data-key="close-ended" @press="close" />
    </template>
    <template #facts>
      <Fact kind="name"><Middle :text="name" /></Fact><Fact v-if="animal" kind="name" :text="animal" />
      <Fact v-for="one in facts" :key="one.text" v-bind="one" />
    </template>
  </Voice>
  <div v-else class="ended" role="status" data-key="ended">
    <Icon v-if="status.rehearsal" name="person-simple-walk" :size="15" />
    <p v-whole class="clamp">
      <template v-if="status.rehearsal">The rehearsal of <b>{{ name }}</b> {{ ended }}. {{ lastVoice!.why }}</template>
      <template v-else><b>{{ name }}</b>{{ animal && `, ${animal}` }}, {{ ended }}</template>
    </p>
    <span v-for="text in troublesOf(its, end)" :key="text" class="is-warned">{{ text }}</span>
    <button type="button" class="link" data-key="open-results" data-keeps-focus @click="results.open(status.sessionId)">Open the results</button>
    <PressButton v-if="more" v-bind="more" weight="starts" data-key="run-again" @press="again()" />
    <IconButton icon="x" label="Close" :size="22" :icon-size="12" data-key="close-ended" @click="close" />
  </div>
</template>

<style scoped>
div.ended { display: flex; align-items: center; gap: 12px; flex: none; min-height: 34px; padding: 0 var(--edge); background: var(--wash); color: var(--ink); }
.ended b { font-weight: var(--medium); }
.ended .is-warned { flex: none; }
.ended .icon-button { margin-left: auto; }
</style>
