<script setup lang="ts">
// What the checks say about a state, or about the rest of the task, in full words with their repairs.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { useDesigner } from '../../context.ts'
import MarkTag from '../../../../ui/parts/MarkTag.vue'
import { useProblemActions } from '../../problems/actions.ts'

/** `state`: none for what is about the task as a whole. */
const props = defineProps<{ state?: Id }>()
const ui = useDesigner()
const { repair } = useProblemActions()
const remarks = computed(() => ui.problems.value.map((problem, i) => ({ problem, number: i + 1 })).filter(({ problem }) =>
  props.state !== undefined ? problem.ref === `state:${props.state}` : problem.ref === null && problem.pointer.startsWith('/task')
).slice(0, 6))
</script>

<template>
  <ul v-if="remarks.length" class="remarks" aria-label="What the checks found">
    <li v-for="{ number, problem } in remarks" :key="number" class="remark">
      <MarkTag :number="number" :severity="problem.severity" />
      <p>
        {{ problem.message }}
        <button v-if="problem.fix" type="button" class="link remark__repair" @click="repair(problem)">
          {{ problem.fix.label }}
        </button>
      </p>
    </li>
  </ul>
</template>

<style scoped>
.remarks { margin-top: 12px; }
.remark {
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 8px; font-size: var(--text-label); line-height: 17px;
  color: var(--ink-2); user-select: text;
}
.remark + .remark { margin-top: 8px; }
.remark p { overflow-wrap: anywhere; }
.remark__repair { font-weight: var(--medium); }
</style>
