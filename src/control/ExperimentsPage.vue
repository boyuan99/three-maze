<script setup lang="ts">
// The page of the experiments: one order in every state, at rest and while a session runs. How it stands and the one thing to do next; a picture beside four
// cells; one ruled line; and below it the lists, or the modules of the session. Who draws what:
//
//   at rest        rest/RestHead.vue, rest/RestPlate.vue, rest/AnimalLine.vue and rest/StartLine.vue, also after a start that has failed, and of
//                  the lower part the experiments and the sessions. All of them are there whatever is chosen: the list must not move with the choice of a line
//                  Valve test, which stands among them, has valve/ValveTest.vue in the place of the first four
//                  Above them stands rest/EndedLine.vue once a session has ended, whose results have a window of their own
//   a session      session/SessionHead.vue, session/SessionPlate.vue, session/StepsLine.vue and session/Modules.vue, from the press on Run to its end
import { ref, watch } from 'vue'
import { useControl } from './control.ts'
import LowerPart from './LowerPart.vue'
import AnimalLine from './rest/AnimalLine.vue'
import EmptyPage from './rest/EmptyPage.vue'
import EndedLine from './rest/EndedLine.vue'
import RestHead from './rest/RestHead.vue'
import RestPlate from './rest/RestPlate.vue'
import StartLine from './rest/StartLine.vue'
import SessionHead from './session/SessionHead.vue'
import SessionPlate from './session/SessionPlate.vue'
import StepsLine from './session/StepsLine.vue'
import ValveTest from './valve/ValveTest.vue'

const { session, last, isOn, rest } = useControl(), { isEmpty } = rest
// In a low window the page may lie further down, where somebody has chosen what to run: a session is seen from its top, and so is how it has ended
const page = ref<HTMLElement | null>(null)
watch([isOn, last], ([is, ended]) => { if (is || ended) page.value?.scrollTo(0, 0) }, { flush: 'post' })
</script>

<template>
  <main ref="page" class="page">
    <SessionHead v-if="session" />
    <!-- In a low window, whose page scrolls, both stay in sight -->
    <div v-else class="heads"><EndedLine v-if="last" /><RestHead v-if="!isEmpty && rest.chosen.value?.kind !== 'tool'" /></div>
    <EmptyPage v-if="!session && isEmpty" />
    <template v-else>
      <ValveTest v-if="!session && rest.chosen.value?.kind === 'tool'" />
      <template v-else>
        <component :is="session ? SessionPlate : RestPlate" />
        <StepsLine v-if="isOn" />
        <template v-else>
          <AnimalLine />
          <StartLine />
        </template>
      </template>
      <LowerPart />
    </template>
  </main>
</template>

<style scoped>
.heads { position: sticky; top: 0; z-index: 4; flex: none; background: var(--page); }
/* In a window of the usual size the page does not scroll for what went wrong */
.heads:has(.is-large) ~ :deep(.lower) { flex-basis: 250px; }
</style>
