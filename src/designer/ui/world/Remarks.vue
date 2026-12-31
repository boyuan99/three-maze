<script setup lang="ts">
// What the checks say about the thing on a data sheet, in full words, each with the number it has in
// the list, in the drawing and at the thing, and with its repair if there is one.
import { computed } from 'vue'
import { useDesigner } from '../context.ts'
import MarkTag from '../../../ui/parts/MarkTag.vue'
import { useProblemActions } from '../problems/actions.ts'
import type { Remark } from './sheet.ts'

/** So many at most; the others are in the list. */
const MOST = 4
const props = defineProps<{ remarks: readonly Remark[] }>()
const { bench } = useDesigner()
const { repair, repairOf } = useProblemActions()
const shown = computed(() => props.remarks.slice(0, props.remarks.length > MOST ? MOST - 1 : MOST)
  .map(({ number, problem }) => ({ number, problem, way: repairOf(problem)?.label })))
const more = computed(() => props.remarks.length - shown.value.length)
function openList(): void {
  bench.tray = 'problems'
  bench.panels.tray = true
}
</script>

<template>
  <ul v-if="remarks.length" class="remarks" aria-label="What the checks found">
    <li v-for="{ number, problem, way } in shown" :key="number" class="remark">
      <MarkTag :number="number" :severity="problem.severity" />
      <p>
        {{ problem.message }}
        <button v-if="way" type="button" class="link remark__repair" @click="repair(problem)">{{ way }}</button>
      </p>
    </li>
    <li v-if="more" class="remark"><span /><button type="button" class="link" @click="openList">{{ more }} more in the list</button></li>
  </ul>
</template>

<style scoped>
.remarks { margin-top: 12px; }
.remark {
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 8px; font-size: var(--text-label); line-height: 17px;
  color: var(--ink-2); overflow-wrap: anywhere; user-select: text;
}
.remark + .remark { margin-top: 8px; }
.remark__repair { font-weight: var(--medium); }
</style>
