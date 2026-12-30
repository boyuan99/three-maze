<script setup lang="ts">
// The page of the experiments: one order in every state, at rest, while a session runs and at its end. How it stands and the one thing to
// do next; a picture beside four cells; one ruled line; and below it a list, or the modules of the session. Who draws what:
//
//   at rest        rest/RestHead.vue, rest/RestPlate.vue, for an experiment of v1 rest/AnimalLine.vue and rest/StartLine.vue, also after a start
//                  that has failed, and of the lower part the experiments, the sessions, the problems
//   a session      session/SessionHead.vue, session/SessionPlate.vue, from the press on Run to the summary, also of an earlier one;
//                  session/StepsLine.vue while it goes on, session/FileLine.vue after its end
import { ref, watch } from 'vue'
import { useControl } from './control.ts'
import LowerPart from './LowerPart.vue'
import AnimalLine from './rest/AnimalLine.vue'
import EmptyPage from './rest/EmptyPage.vue'
import RestHead from './rest/RestHead.vue'
import RestPlate from './rest/RestPlate.vue'
import StartLine from './rest/StartLine.vue'
import FileLine from './session/FileLine.vue'
import SessionHead from './session/SessionHead.vue'
import SessionPlate from './session/SessionPlate.vue'
import StepsLine from './session/StepsLine.vue'

const { session, isOn, rest } = useControl(), { isEmpty } = rest
// In a low window the page may lie further down, where somebody has chosen what to run: a session is seen from its top
const page = ref<HTMLElement | null>(null)
watch(isOn, (is) => { if (is) page.value?.scrollTo(0, 0) }, { flush: 'post' })
</script>

<template>
  <main ref="page" class="page">
    <EmptyPage v-if="!session && isEmpty" />
    <template v-else>
      <component :is="session ? SessionHead : RestHead" />
      <component :is="session ? SessionPlate : RestPlate" />
      <StepsLine v-if="isOn" />
      <FileLine v-else-if="session?.state === 'ended'" />
      <template v-else-if="rest.entry.value?.design && !rest.chosen.value?.problem">
        <AnimalLine />
        <StartLine v-if="rest.start.fields.value.length" />
      </template>
      <LowerPart />
    </template>
  </main>
</template>
