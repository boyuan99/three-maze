<script setup lang="ts">
// The data sheet of what is picked in the Task workspace, in the list or in the drawing; of the task as
// a whole if nothing is.
import { computed } from 'vue'
import { useDesigner } from '../context.ts'
import { provideSorting } from './fields/sorting.ts'
import BlockSheet from './sheets/BlockSheet.vue'
import ButtonSheet from './sheets/ButtonSheet.vue'
import ConditionSheet from './sheets/ConditionSheet.vue'
import EventSheet from './sheets/EventSheet.vue'
import FactorSheet from './sheets/FactorSheet.vue'
import ParameterSheet from './sheets/ParameterSheet.vue'
import SeveralSheet from './sheets/SeveralSheet.vue'
import SheetHead from './sheets/SheetHead.vue'
import SortLine from './sheets/SortLine.vue'
import StateSheet from './sheets/StateSheet.vue'
import TimerSheet from './sheets/TimerSheet.vue'
import TransitionSheet from './sheets/TransitionSheet.vue'
import TrialsSheet from './sheets/TrialsSheet.vue'
import VariableSheet from './sheets/VariableSheet.vue'
import { useTask } from './store.ts'

const { bench } = useDesigner()
const store = useTask()
const pick = computed(() => store.pick.value)
provideSorting()
</script>

<template>
  <div class="task-sheet">
    <template v-if="!store.task.value">
      <SheetHead kind="Task" :name="bench.unreadable ? 'Not readable' : 'None yet'" fixed="" />
      <p v-if="bench.unreadable" class="none">The text of the file cannot be read.</p>
      <p v-else class="none">Without a task the world is only shown: nothing is counted or rewarded, and a session ends when
        somebody stops it.</p>
    </template>
    <SeveralSheet v-else-if="store.states.value.length > 1" :ids="store.states.value" />
    <TrialsSheet v-else-if="!pick || pick.kind === 'trials'" />
    <StateSheet v-else-if="pick.kind === 'state'" :id="pick.id" :key="`state ${pick.id}`" />
    <TransitionSheet v-else-if="pick.kind === 'transition'" :at="pick.at" />
    <EventSheet v-else-if="pick.kind === 'event'" :event="pick.event" />
    <TimerSheet v-else-if="pick.kind === 'timer'" :id="pick.id" />
    <VariableSheet v-else-if="pick.kind === 'variable'" :id="pick.id" />
    <ButtonSheet v-else-if="pick.kind === 'button'" :id="pick.id" />
    <ConditionSheet v-else-if="pick.kind === 'guard'" :id="pick.id" />
    <BlockSheet v-else-if="pick.kind === 'block'" :id="pick.id" />
    <ParameterSheet v-else-if="pick.kind === 'parameter'" :id="pick.id" />
    <FactorSheet v-else-if="pick.kind === 'factor'" :id="pick.id" />
    <SortLine />
  </div>
</template>

<style scoped>
/* A long name in a picker ends in an ellipsis: the pickers here hold nothing but words */
.task-sheet :deep(.picker__value) { display: block; }
.none { margin-top: 4px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
</style>
