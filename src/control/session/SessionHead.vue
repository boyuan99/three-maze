<script setup lang="ts">
// The line of a session, from the press on Run to its end, or of a start that has failed: how it stands, what one can do, and the facts that this rests on.
import { computed, nextTick } from 'vue'
import { failureOf, oneLine } from '../../console/failures.ts'
import { KEYS } from '../../console/keys.ts'
import { isShown, toggleModule } from '../../console/modules.ts'
import { startFacts } from '../../console/voice.ts'
import Icon from '../../ui/parts/Icon.vue'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import ActButton from '../parts/ActButton.vue'
import EndButtons from '../parts/EndButtons.vue'
import Fact from '../parts/Fact.vue'
import Headline from '../parts/Headline.vue'
import Middle from '../parts/Middle.vue'
import PressButton from '../parts/PressButton.vue'
import Voice from '../parts/Voice.vue'
import StartHelp from '../rest/StartHelp.vue'
import { useMaze } from './maze.ts'

const control = useControl(), { session, voice, view, now, isOn, isRunning, parts, canBeSmall, screens, entry, next, size } = control, { name: maze } = useMaze()
const state = computed(() => session.value!.state), name = computed(() => control.rest.nameOf({ entry: entry.value ?? '', experiment: session.value!.status.experiment }))
const animal = computed(() => session.value!.status.animal ?? ''), isV1 = computed(() => session.value!.status.isV1 === true)
/** The maze is that of the entry which runs, not the one that the experiment names */
const its = computed(() => ({ ...session.value!, status: { ...session.value!.status, maze: maze.value } }))
const facts = computed(() => state.value === 'starting' ? startFacts(its.value, now.value, screens.inWords()) : [])
const error = computed(() => session.value!.error ?? ''), failure = computed(() => failureOf(error.value, session.value!.status.port))
/** With the names of the experiment and of the animal before them there is no room in a narrow window for the one that is right as long as anything is heard at all */
const told = computed(() => isV1.value && voice.value.why && size.value.width < 1100 ? parts.value.filter(({ part, tone }) => part !== 'backend' || tone) : parts.value)

/** Where what is wrong with a part stands in full */
async function openHealth(): Promise<void> {
  if (!isShown(view.modules, 'health')) view.modules = toggleModule(view.modules, 'health')
  view.third = 'health'
  control.openList('console')
  await nextTick()
  document.querySelector('[data-key="module health"]')?.scrollIntoView({ block: 'nearest' })
}
async function showFile(): Promise<void> { if (!await window.electron?.openFolder?.('experiments', session.value!.status.experiment)) control.tell('The folder of the experiments could not be opened.') }
</script>

<template>
  <Voice :tone="voice.tone" :sign="voice.sign" :text="voice.text" :why="voice.why" :asks="voice.asks" label="How it stands">
    <template #name><Headline :name="name" /><p v-if="animal" class="animal" data-key="animal"><Middle :text="animal" /></p></template>
    <template #more>
      <button
        v-if="canBeSmall" v-tip="voice.short ? 'It stays in the line below, and is large again if it gets worse' : 'It stays in the events'" type="button" class="link" data-key="known" data-keeps-focus
        @click="control.seen(voice.id!)"
      >
        Seen, show it small
      </button>
    </template>
    <template #act>
      <template v-if="isOn"><ActButton v-if="!view.asking && !view.closing" /><EndButtons /></template>
      <template v-else>
        <!-- Close comes first: a hand that was cancelling the start must not begin another one -->
        <PressButton label="Close" data-key="close-session" @press="control.close()" />
        <ActButton v-if="voice.act" />
        <PressButton v-else label="Try again" kind="primary" icon="arrow-clockwise" :keys="KEYS.run" weight="starts" data-key="run" @press="control.again()" />
      </template>
    </template>
    <template #facts>
      <Fact v-if="voice.why" kind="name" :text="name" :class="{ 'is-title': isV1 && name.length > 17 }"><Middle :text="name" /></Fact>
      <Fact v-if="voice.why && animal" kind="name" :text="animal" class="is-animal" />
      <template v-if="isRunning">
        <Fact v-for="one in told" :key="one.part" :name="one.name" :text="one.text" :tone="one.tone" opens tip="More about it" :data-key="`fact ${one.part}`" @press="openHealth" />
        <Fact v-if="next" kind="next" name="next" :text="next.name" opens tip="It comes after this one. A press shows the list" data-key="fact next" @press="control.openList('experiments')" />
      </template>
      <Fact v-for="one in facts" :key="one.text" v-bind="one" />
      <template v-if="state === 'failed'">
        <Fact :text="oneLine(error)" gives="way" class="error" />
        <StartHelp v-if="isV1 || failure.help" :error="error" />
        <Fact v-else-if="failure.inFile" kind="link"><template #whole><button type="button" class="link" data-key="failed file" @click="showFile"><Icon name="file" :size="14" />Show the experiment’s file</button></template></Fact>
      </template>
    </template>
  </Voice>
</template>

<style scoped>
/* Which one it is, on the line of the headline. A long name gives way before that of the experiment does */
.animal { display: flex; flex: 0 1e4 auto; min-width: 5ch; font: var(--text-lead)/20px var(--mono); color: var(--ink-2); }
/* An experiment of v1 can have a title: of a long one the end and some letters before it stay */
li.is-title.is-name { min-width: 100px; }
li.is-animal.is-name { flex: 0 1 auto; min-width: 0; }
.error :deep(.fact__words) { font-family: var(--mono); font-size: var(--text-note); }
</style>
