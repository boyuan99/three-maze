<script setup lang="ts">
// Some of the outcomes that trials end with, each switched on or off by a press: those that a rule or a variable counts.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { outcomesOf } from '../../../task/parts.ts'
import Icon from '../../../../ui/parts/Icon.vue'
import { vTip } from '../../../../ui/tip.ts'
import { useTask } from '../store.ts'

const props = defineProps<{
  chosen: readonly Id[]
  /** Chosen ones that have to stay. */
  fixed?: readonly Id[]
}>()
const emit = defineEmits<{ change: [outcomes: Id[]] }>()
const store = useTask()
const there = computed(() => store.task.value ? outcomesOf(store.task.value) : [])
/** One that is chosen stands here also if no trial ends with it. */
const all = computed(() => [...new Set([...there.value, ...props.chosen])])
const toggle = (id: Id) =>
  emit('change', props.chosen.includes(id) ? props.chosen.filter(one => one !== id) : [...props.chosen, id])
</script>

<template>
  <button
    v-for="id in all" :key="id" v-tip="there.includes(id) ? null : 'No trial ends with it'" type="button" class="outcome"
    :class="{ 'is-gone': !there.includes(id) }" role="checkbox" :aria-checked="chosen.includes(id)" :disabled="fixed?.includes(id)"
    @click="toggle(id)"
  ><Icon :name="chosen.includes(id) ? 'check' : 'plus'" :size="11" />{{ id }}</button>
</template>

<style scoped>
.outcome {
  display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 7px; border-radius: var(--radius-s);
  font: var(--regular) var(--text-note)/22px var(--mono); color: var(--ink-3);
}
.outcome:hover:not(:disabled) { background: var(--wash); color: var(--ink); }
.outcome[aria-checked="true"] { background: var(--wash); color: var(--ink); }
.outcome.is-gone { color: var(--yellow); }
</style>
