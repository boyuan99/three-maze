<script setup lang="ts">
// Where a state stands in the task: the states that lead to it on the left, those it leads to on the
// right, with the number of ways where there are several. Each name leads to its state.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { allFlows } from '../../../task/parts.ts'
import { useGoTo } from '../goto.ts'
import { useTask } from '../store.ts'
import { vWhole } from '../../../../ui/whole.ts'

const props = defineProps<{ state: Id }>()
const store = useTask()
const { goToPick } = useGoTo()
/** So many rows on a side at most, and their height, px. */
const MOST = 5, ROW = 22
/** The width of the drawing between the names, and where the circle of the state stands in it, px. */
const MIDDLE = 76, CENTRE = MIDDLE / 2, RADIUS = 6
const SIDES = ['before', 'after'] as const

interface Row {
  text: string
  /** The state it names; null for a row of words. */
  id: Id | null
  ways: number
  /** The line between it and the state in the middle. */
  line: 'solid' | 'dashed' | 'none'
}
const words = (text: string, line: Row['line']): Row => ({ text, id: null, ways: 1, line })
/** A row for each state that is there, or what is said if there is none; the last of too many says how many more there are. */
function rowsOf(states: readonly Id[], none: Row): Row[] {
  const ways = new Map<Id, number>()
  for (const id of states) ways.set(id, (ways.get(id) ?? 0) + 1)
  const all = [...ways].map(([id, count]): Row => ({ text: id, id, ways: count, line: 'solid' }))
  if (!all.length) return [none]
  return all.length > MOST ? [...all.slice(0, MOST - 1), words(`${all.length - MOST + 1} more`, 'dashed')] : all
}
const sides = computed(() => {
  const task = store.task.value!, flows = allFlows(task).filter(flow => flow.transition.goto !== undefined)
  const isFirst = task.stateMachine.initial === props.state
  return {
    before: rowsOf(
      flows.filter(flow => flow.transition.goto === props.state).map(flow => flow.at.state),
      isFirst ? words('session starts', 'solid') : words('nothing leads here', 'none')
    ),
    after: rowsOf(
      flows.filter(flow => flow.at.state === props.state).map(flow => flow.transition.goto!), words('never left', 'none')
    ),
  }
})
const height = computed(() => Math.max(sides.value.before.length, sides.value.after.length) * ROW + 4)
const middle = computed(() => height.value / 2)
/** All rows with the height at which they stand: those of a side around the middle. */
const rows = computed(() => SIDES.flatMap(side => sides.value[side].map(
  (row, i, { length }) => ({ ...row, side, y: middle.value + (i - (length - 1) / 2) * ROW })
)))
const lines = computed(() => rows.value.filter(row => row.line !== 'none').map(({ side, y, line }) => {
  const mid = middle.value, into = CENTRE - RADIUS - 1, end = MIDDLE - 4
  return side === 'before' ? {
    line, path: `M4 ${y}C${CENTRE - 14} ${y} ${CENTRE - 34} ${mid} ${into - 5} ${mid}`,
    head: `M${into} ${mid}l-7 -3v6z`,
  } : {
    line, path: `M${CENTRE + RADIUS + 1} ${mid}C${CENTRE + 34} ${mid} ${CENTRE + 14} ${y} ${end - 5} ${y}`,
    head: `M${end} ${y}l-7 -3v6z`,
  }
}))
</script>

<template>
  <div class="near" :style="{ height: `${height}px` }">
    <div v-for="side in SIDES" :key="side" class="near__side" :class="`is-${side}`">
      <template v-for="row in rows.filter(one => one.side === side)" :key="row.text">
        <button
          v-if="row.id" v-whole type="button" class="near__name clip" :style="{ top: `${row.y - ROW / 2}px` }"
          @click="goToPick({ kind: 'state', id: row.id })"
        >{{ row.text }}</button>
        <span v-else class="near__name is-more" :style="{ top: `${row.y - ROW / 2}px` }">{{ row.text }}</span>
      </template>
    </div>
    <svg class="near__lines" :width="MIDDLE" :height="height" aria-hidden="true">
      <path v-for="({ path, line }, i) in lines" :key="i" :d="path" :class="{ 'is-more': line === 'dashed' }" />
      <path v-for="({ head }, i) in lines" :key="`head ${i}`" class="near__head" :d="head" />
    </svg>
    <span class="near__self" />
    <template v-for="{ id, ways, side, y } in rows" :key="`${side} ${id}`">
      <span
        v-if="ways > 1" class="near__ways" :class="`is-${side}`" :style="{ top: `${(y + middle) / 2 - 8}px` }"
      >{{ ways }}</span>
    </template>
  </div>
</template>

<style scoped>
.near { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 76px minmax(0, 1fr); margin-top: 14px; }
.near__side { position: relative; grid-row: 1; min-width: 0; }
.near__side.is-after { grid-column: 3; }
.near__name {
  position: absolute; max-width: 100%; height: 22px; padding: 0 3px; border-radius: var(--radius-s);
  font: var(--regular) var(--text-key)/22px var(--mono); color: var(--blue);
}
.near__name.is-more { font: var(--regular) var(--text-note)/22px var(--sans); color: var(--ink-3); white-space: nowrap; }
button.near__name:hover { background: var(--blue-wash); }
.is-before .near__name { right: 2px; text-align: right; }
.is-after .near__name { left: 2px; }
.near__lines { display: block; grid-area: 1 / 2; overflow: visible; }
.near__lines path { fill: none; stroke: var(--ink-3); stroke-width: 1; }
.near__lines .is-more { stroke-dasharray: 2 3; }
.near__lines .near__head { fill: var(--ink-3); stroke: none; }
.near__self {
  position: absolute; left: 50%; top: 50%; width: 12px; height: 12px; margin: -6px; border: 1.5px solid var(--blue);
  border-radius: 50%; background: var(--blue-wash);
}
.near__ways {
  position: absolute; padding: 0 2px; background: var(--page); font: var(--regular) var(--text-key)/16px var(--mono);
  color: var(--ink-3);
}
.near__ways.is-before { left: calc(50% - 32px); }
.near__ways.is-after { right: calc(50% - 30px); }
</style>
