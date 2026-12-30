<script setup lang="ts">
// The middle of the Task workspace: the state machine as a graph or as a table, and the trials under
// it. The keys are heard here, for both views and for the list beside them: they come before those of the
// shell, whose Delete knows nothing of the transitions that lead to a state.
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useDesigner } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import Words from '../../../ui/parts/Words.vue'
import { useTaskActions } from './actions.ts'
import { useTask } from './store.ts'
import TaskGraph from './TaskGraph.vue'
import TaskStart from './TaskStart.vue'
import TaskTable from './TaskTable.vue'
import TrialsPart from './TrialsPart.vue'

const ui = useDesigner()
const store = useTask()
const actions = useTaskActions()
const graph = ref<InstanceType<typeof TaskGraph> | null>(null)
const table = ref<InstanceType<typeof TaskTable> | null>(null)
const VIEWS = [
  { value: 'graph', label: 'Graph', tip: 'The states and the ways between them' },
  { value: 'table', label: 'Table', tip: 'The same, line by line' },
] as const
const middle = ref<HTMLElement | null>(null)
/** Once a view is chosen with the mouse the arrow keys belong to it, not to the words that chose it. */
const focusView = () => void nextTick(() => middle.value?.querySelector<HTMLElement>('[data-view]')?.focus({ preventScroll: true }))
const zoom = computed(() => graph.value?.zoom ?? 1)
const zoomMenu = computed(() => [
  { label: 'Show everything', icon: 'arrows-out', keys: 'Home', run: () => graph.value?.fitAll() },
  'rule' as const,
  ...[0.5, 1, 1.5].map(to => ({ label: `${to * 100} %`, run: () => graph.value?.zoomBy(to / zoom.value) })),
])

/** What a key does wherever the focus is, a field that takes text excepted; true if it did something. */
function common(event: KeyboardEvent, inSheet: boolean): boolean {
  const { value: pick } = store.pick
  const { value: ids } = store.states
  if (event.ctrlKey || event.metaKey) {
    switch (event.key.toLowerCase()) {
      case 'z': return event.shiftKey ? store.redoPlacing() : store.undoPlacing()
      case 'y': return store.redoPlacing()
      case 'd':
        if (ids.length) actions.duplicateStates(ids)
        else if (pick) actions.duplicate(pick)
        return true
    }
    return false
  }
  if ((event.key !== 'Delete' && event.key !== 'Backspace') || (!ids.length && !pick)) return false
  // On a line of the sheet the key could mean the line: then it does nothing, rather than take the whole thing away
  if (inSheet && (event.target as HTMLElement).closest('[data-sort-item], .part, .value')) return true
  if (ids.length) actions.removeStates(ids)
  else actions.remove(pick!)
  return true
}
/** What a key does when the focus is nowhere else. */
function onPlate(event: KeyboardEvent): boolean {
  if ((graph.value ?? table.value)?.onKey(event)) return true
  if (event.key === 'Escape') {
    store.choose(null)
    return true
  }
  if (event.key === 'Home' && graph.value) {
    graph.value.fitAll()
    return true
  }
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'a') return false
  store.selectAll()
  return true
}
function onKey(event: KeyboardEvent): void {
  const target = event.target as HTMLElement
  if (event.defaultPrevented || !store.task.value || /^(INPUT|TEXTAREA)$/.test(target.tagName)) return
  if (ui.bench.dialog || ui.bench.palette || ui.question.value) return
  // What a focused button or number does with its keys comes first
  if (/^(Enter| )$/.test(event.key) && target.closest('button, a')) return
  if (/^(Delete|Backspace)$/.test(event.key) && target.closest('[role="spinbutton"]')) return
  const inSheet = !!target.closest('.page__sheet')
  if (!common(event, inSheet) && (inSheet || target.closest('.page__contents') || !onPlate(event))) return
  event.preventDefault()
  event.stopPropagation()
}

let detach = () => {}
onMounted(() => {
  detach = store.attach()
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  detach()
  document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div class="plate">
    <div ref="middle" class="plate__graph">
      <TaskStart v-if="!store.task.value" />
      <template v-else>
        <TaskGraph v-if="store.view.value === 'graph'" ref="graph" />
        <TaskTable v-else ref="table" />
        <div class="head">
          <Words
            class="head__group" :value="store.view.value" :options="VIEWS" label="View"
            @change="view => { store.view.value = view }" @click="event => { if (event.detail) focusView() }"
          />
          <div class="head__group">
            <Button icon="plus" @click="actions.addState()">State</Button>
            <template v-if="store.view.value === 'graph'">
              <IconButton icon="magic-wand" label="Tidy up: lay the states out anew" @click="graph?.tidyUp()" />
              <MenuButton
                :items="zoomMenu" label="How large the graph is drawn" words class="head__zoom"
              >{{ Math.round(zoom * 100) }} %</MenuButton>
            </template>
          </div>
        </div>
      </template>
    </div>
    <TrialsPart v-if="store.task.value" />
  </div>
</template>

<style scoped>
.plate { flex: 1; display: flex; flex-direction: column; min-height: 0; background: var(--plate); }
.plate__graph { position: relative; flex: 1; min-height: 0; }
.head {
  position: absolute; left: 32px; right: 32px; top: 12px; display: flex; justify-content: space-between; pointer-events: none;
}
.head__group { display: flex; align-items: center; pointer-events: auto; background: var(--plate); border-radius: var(--radius-m); }
.head :deep(.head__zoom) { justify-content: flex-end; min-width: 58px; font: var(--regular) var(--text-note)/20px var(--mono); }
</style>
