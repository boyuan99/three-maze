<script setup lang="ts">
// The state machine line by line: for each state what it does, when it is left, under which condition
// and where to. The same things can be picked here as in the graph.
import { computed, nextTick, ref } from 'vue'
import type { Action, Id } from '../../../experiment/types.ts'
import { enumerated } from '../../../experiment/words.ts'
import { marksOf } from '../../app/marks.ts'
import { flowsOf, placeKey } from '../../task/parts.ts'
import type { Flow } from '../../task/parts.ts'
import { actionsPhrase, conditionWords, eventWords, say, word, zoneWords } from '../../task/words.ts'
import type { Phrase as Words } from '../../task/words.ts'
import { useDesigner } from '../context.ts'
import MarkTag from '../../../ui/parts/MarkTag.vue'
import Phrase from './Phrase.vue'
import { useTaskActions } from './actions.ts'
import { pickAt, pickKey, useTask } from './store.ts'
import type { Pick } from './store.ts'
import { vWhole } from '../../../ui/whole.ts'

const ui = useDesigner()
const store = useTask()
const actions = useTaskActions()
/** `flow`: the transition it is about; null for what a state does by itself. */
interface Row { key: string, when: Words, condition: Words, does: Words, flow: Flow | null }
const still = (key: string, when: string, actions: readonly Action[] = []): Row =>
  ({ key, when: say(when), condition: [], does: actionsPhrase(store.file.value, actions), flow: null })
const marks = computed(() => marksOf(ui.problems.value, ui.worldId.value))
const states = computed(() => {
  const { value: file } = store.file
  if (!store.task.value) return []
  return Object.entries(file.task.stateMachine.states).map(([id, { entry, exit }]) => {
    const worlds = store.worldsOf(id)
    const rows: Row[] = [
      ...entry?.length ? [still('entry', 'on entry', entry)] : [],
      ...flowsOf(file.task, id).map((flow): Row => ({
        key: placeKey(flow.at), flow,
        // Those for the same event stand together, and it is written beside the first
        when: flow.at.index > 0 ? [] : [...eventWords(flow.at.event), ...zoneWords(file, flow.at.event, worlds)],
        condition: conditionWords(flow) ?? [], does: actionsPhrase(file, flow.transition.do ?? []),
      })),
      ...exit?.length ? [still('exit', 'on exit', exit)] : [],
    ]
    return {
      id, rows: rows.length ? rows : [still('none', 'nothing happens here yet')], worlds, mark: marks.value.get(`state:${id}`),
      first: file.task.stateMachine.initial === id,
    }
  })
})
const pickedFlow = computed(() => store.pick.value?.kind === 'transition' ? placeKey(store.pick.value.at) : null)
const isPicked = (id: Id) => store.states.value.includes(id)
const isMarked = (row: Row) => row.flow !== null && store.marked.value.flows.has(row.key)
const choose = (pick: Pick, event: MouseEvent) => store.choose(pick, event.ctrlKey || event.shiftKey ? 'toggle' : 'set')

const table = ref<HTMLElement | null>(null)
/** The arrow keys go from line to line: a state, then its transitions. */
function onKey(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey) return false
  if (event.key === 'F2' && store.states.value.length === 1) {
    actions.startRenaming('state', store.states.value[0]!)
    return true
  }
  const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (!by) return false
  const lines = states.value.flatMap(({ id, rows }): Pick[] =>
    [{ kind: 'state', id }, ...rows.flatMap(({ flow }) => flow ? [pickAt(flow.at)] : [])])
  const at = lines.findIndex(line => pickKey(line) === pickKey(store.pick.value))
  const next = lines[at < 0 ? (by > 0 ? 0 : lines.length - 1) : at + by]
  if (next) {
    store.choose(next)
    void nextTick(() => table.value?.querySelector('tr.is-picked, tbody.is-picked')?.scrollIntoView({ block: 'nearest' }))
  }
  return true
}
defineExpose({ onKey })
</script>

<template>
  <div ref="table" data-view class="table-view scroll" tabindex="-1" aria-label="The states of the task, line by line">
    <table class="states">
      <thead>
        <tr>
          <th scope="col">State</th>
          <th scope="col">When</th>
          <th scope="col">If</th>
          <th scope="col">What is done</th>
          <th scope="col">Goes to</th>
        </tr>
      </thead>
      <tbody v-for="state in states" :key="state.id" :class="{ 'is-picked': isPicked(state.id) }">
        <tr
          v-for="(row, i) in state.rows" :key="row.key"
          :class="{ 'is-picked': row.key === pickedFlow, 'is-marked': isMarked(row) }"
          @click="choose(row.flow ? pickAt(row.flow.at) : { kind: 'state', id: state.id }, $event)"
        >
          <th
            v-if="i === 0" scope="rowgroup" :rowspan="state.rows.length" class="state-cell"
            @click.stop="choose({ kind: 'state', id: state.id }, $event)"
          >
            <button v-whole type="button" class="state-cell__name clip">{{ state.id }}</button>
            <MarkTag v-if="state.mark" :number="state.mark.number" :severity="state.mark.severity" />
            <span v-if="state.first" class="state-cell__note">sessions start here</span>
            <span v-if="state.worlds" class="state-cell__note">
              {{ state.worlds.length ? `in ${enumerated(state.worlds)}` : 'never reached' }}</span>
          </th>
          <td :class="{ 'is-quiet': !row.flow }"><Phrase :words="row.when" /></td>
          <td class="is-condition"><Phrase :words="row.condition" links /></td>
          <td class="is-done"><Phrase :words="row.does" /></td>
          <td>
            <Phrase v-if="row.flow?.transition.goto" :words="[word(row.flow.transition.goto, 'state')]" links />
            <span v-else-if="row.flow" class="is-quiet">stays</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.table-view { position: absolute; inset: 0; padding: 60px 40px 24px; overflow: auto; outline: none; container-type: inline-size; }
.table-view:focus-visible { outline: none; }
.states { width: 100%; min-width: 620px; border-collapse: collapse; table-layout: fixed; }
.states thead th {
  position: sticky; top: -60px; z-index: 1; height: 27px; padding: 0 16px 0 0; text-align: left; font-size: var(--text-label);
  font-weight: var(--regular); color: var(--ink-3); background: var(--plate);
}
.states thead th:nth-child(1) { width: 19%; }
.states thead th:nth-child(2) { width: 20%; }
.states thead th:nth-child(3) { width: 18%; }
.states thead th:nth-child(5) { width: 17%; }
.states tbody { border-top: 1px solid var(--ink); }
.states tbody:last-child { border-bottom: 1px solid var(--ink); }
.states td { padding: 5px 16px 5px 0; vertical-align: top; line-height: 19px; color: var(--ink-2); overflow-wrap: anywhere; }
.states tr + tr td { border-top: 1px solid var(--rule); }
.states tbody tr:hover td { background: var(--wash); }
.states .is-quiet { color: var(--ink-3); }
.is-condition, .is-done { font-size: var(--text-label); }
.state-cell { padding: 5px 16px 8px 0; vertical-align: top; text-align: left; }
.state-cell__name {
  max-width: 100%; font-size: var(--text-state); font-weight: var(--semibold); line-height: 24px; letter-spacing: -0.012em;
  color: var(--ink);
}
/* A name is never broken in two */
.states td:last-child { padding-right: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@container (max-width: 760px) { .state-cell__name { font-size: var(--text-lead); letter-spacing: -0.01em; } }
.state-cell__note {
  display: block; font-size: var(--text-note); font-weight: var(--regular); line-height: 16px; color: var(--ink-3);
}
.state-cell .mark { margin-left: 6px; }
tbody.is-picked { background: var(--blue-wash); }
tbody.is-picked .state-cell__name { color: var(--blue); }
/* The wash begins a little before the words */
.state-cell, .states td:first-of-type { position: relative; }
.is-picked .state-cell::before, .is-picked td:first-of-type::before {
  content: ''; position: absolute; inset: 0 100% 0 -8px; background: var(--blue-wash);
}
.states tr.is-picked td { background: var(--blue-wash); }
.states tr.is-marked td:first-of-type { color: var(--blue); }
</style>
