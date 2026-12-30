<script setup lang="ts">
// A state in the drawing: a rule, its name, what the animal sees there, and what the state does when it
// is entered, while it lasts and when it is left. The sizes are those of BLOCK in
// src/designer/task/drawing.ts, which has to know them to lay the drawing out.
import { computed } from 'vue'
import { enumerated } from '../../../experiment/words.ts'
import type { Mark } from '../../app/marks.ts'
import type { StateDrawing } from '../../task/drawing.ts'
import { placeKey } from '../../task/parts.ts'
import type { Flow } from '../../task/parts.ts'
import { situationIn } from '../../task/situation.ts'
import { textOf, whereText } from '../../task/words.ts'
import { useDesigner } from '../context.ts'
import Icon from '../../../ui/parts/Icon.vue'
import MarkTag from '../../../ui/parts/MarkTag.vue'
import TextInput from '../../../ui/parts/TextInput.vue'
import { vTip } from '../../../ui/tip.ts'
import { vWhole } from '../../../ui/whole.ts'
import { useTaskActions } from './actions.ts'
import AnimalView from './AnimalView.vue'
import DrawnWords from './DrawnWords.vue'
import Phrase from './Phrase.vue'
import { actionKey, pickKey, useTask } from './store.ts'

const props = defineProps<{
  state: StateDrawing
  mark?: Mark
  /** Only the name, large: the drawing is small. */
  map: boolean
  /** A line is being drawn to it. */
  target: boolean
  /** The Tab key stops here. */
  tabStop: boolean
  /** Its name is a field. */
  naming: boolean
}>()
const emit = defineEmits<{ named: [] }>()
const ui = useDesigner()
const store = useTask()
const actions = useTaskActions()

const isSelected = computed(() => store.states.value.includes(props.state.id))
const isPointedAt = computed(() => pickKey(store.hover.value) === `state:${props.state.id}`)
const situation = computed(() => situationIn(store.situations.value, props.state.id, ui.worldId.value))
/** Whether an action or a transition in it uses what is picked in the list. */
const isUsed = (flow: Flow) => store.marked.value.flows.has(placeKey(flow.at))
const isActionUsed = (list: 'entry' | 'exit', index: number) =>
  store.marked.value.actions.has(actionKey({ state: props.state.id, list }, index))
const spoken = computed(() => {
  const { id, rows, first } = props.state
  const does = rows.flatMap(
    row => row.kind === 'action' ? [textOf([...row.words, ...row.figure])] : row.kind === 'note' ? [row.text] : []
  )
  return `State ${id}${first ? ', the first' : ''}: ${does.join(', ')}`
})
</script>

<template>
  <article
    class="state" :class="{ 'is-selected': isSelected, 'is-marked': isPointedAt, 'is-target': target, 'is-map': map }"
    :data-state="state.id" :tabindex="tabStop ? 0 : -1" role="button" :aria-pressed="isSelected" :aria-label="spoken"
    :style="{
      'transform': `translate(${state.x}px, ${state.y}px)`, 'width': `${state.width}px`, 'height': `${state.height}px`,
      '--picture': `${state.picture}px`,
    }"
  >
    <header class="state__head">
      <TextInput
        v-if="naming" class="state__input" :value="state.id" label="Name of the state" autofocus
        :check="actions.nameCheck('state', state.id)" @pointerdown.stop @dblclick.stop
        @change="text => actions.rename('state', state.id, text)" @done="emit('named')"
      />
      <h3 v-else v-whole class="state__name clip">{{ state.id }}</h3>
      <MarkTag
        v-if="mark" v-tip="mark.problems.map(problem => problem.message).join(' ')" :number="mark.number"
        :severity="mark.severity"
      />
    </header>
    <p
      v-if="state.worlds && !map" v-tip="state.worlds.length > 1 ? enumerated(state.worlds) : null" class="state__worlds clip"
      :class="{ 'is-none': !state.worlds.length }"
    >{{ whereText(state.worlds, Object.keys(ui.file.value.worlds).length) }}</p>
    <AnimalView v-if="state.picture" class="state__picture" :situation="situation" />
    <ul v-if="!map" class="state__rows">
      <template v-for="(row, i) in state.rows" :key="i">
        <li
          v-if="row.kind === 'action'" class="does"
          :class="{ 'is-good': row.good, 'has-more': row.more, 'is-used': isActionUsed(row.list, row.index) }"
        >
          <Icon :name="row.icon" :size="14" />
          <Phrase class="does__words clip" :words="row.words" />
          <Phrase v-if="row.figure.length" class="does__figure clip" :words="row.figure" />
          <Phrase v-if="row.more" class="does__more clip" :words="row.more" />
        </li>
        <li
          v-else-if="row.kind === 'flow'" v-tip="store.sentence(row.flow)" class="does is-flow"
          :class="{ 'is-used': isUsed(row.flow) }" :data-flow="placeKey(row.flow.at)"
        >
          <Icon :name="row.again ? 'arrow-clockwise' : 'arrow-elbow-down-right'" :size="14" />
          <DrawnWords :lines="row.lines" />
        </li>
        <li
          v-else-if="row.kind === 'switch'" v-tip="store.sentence(row.flow)" class="does is-switch"
          :class="{ 'is-used': isUsed(row.flow) }" :data-flow="placeKey(row.flow.at)"
        >
          <span class="does__worlds">
            <Icon name="globe-simple" :size="14" />
            <span v-if="row.from" class="clip">{{ row.from }}</span>
            <Icon name="arrow-right" :size="11" />
            <span class="clip">{{ row.to }}</span>
            <Icon v-if="store.unseen.value.has(placeKey(row.flow.at))" name="eye-slash" :size="13" class="does__unseen" />
          </span>
          <DrawnWords :lines="row.lines" />
        </li>
        <li v-else-if="row.kind === 'heading'" class="does is-heading">{{ row.text }}</li>
        <li v-else class="does is-note" :class="{ 'is-used': row.flows?.some(isUsed) }">{{ row.text }}</li>
      </template>
    </ul>
  </article>
</template>

<style scoped>
.state {
  position: absolute; left: 0; top: 0; border-top: 1px solid var(--ink); background: var(--plate); color: var(--ink-2);
  outline-offset: 3px;
}
.state__head { display: flex; align-items: center; gap: 8px; height: 35px; padding: 6px 12px 0; }
.state__name {
  font-size: var(--text-state); font-weight: var(--semibold); line-height: 26px; letter-spacing: -0.012em; color: var(--ink);
}
.state__input { margin-left: -5px; }
.state__input :deep(.text-input__field) {
  font-size: var(--text-state); font-weight: var(--semibold); letter-spacing: -0.012em; height: 26px;
}
.state__worlds {
  height: 18px; padding: 0 12px; margin-top: -4px; font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-3);
}
.state__worlds.is-none { font-family: var(--sans); }
.state__picture { width: 100%; height: var(--picture); margin-bottom: 8px; }
.state__rows { padding: 0 12px; }
.does { display: flex; align-items: center; gap: 8px; height: 21px; line-height: 21px; white-space: nowrap; }
.does .icon { color: var(--ink-3); }
.does__words { flex: 1 1 auto; }
.does__figure { flex: none; max-width: 60%; font-size: var(--text-note); color: var(--ink-2); }
.does.has-more { flex-wrap: wrap; height: 38px; row-gap: 0; }
.does__more {
  flex: 0 0 100%; height: 17px; margin-top: -4px; padding-left: 22px; font-size: var(--text-note); line-height: 17px;
  color: var(--ink-3);
}
.does.is-good, .does.is-good .icon, .does.is-good .does__figure { color: var(--green); }
.does.is-flow { align-items: flex-start; height: auto; padding: 2px 0 4px; }
.does.is-flow .icon { margin-top: 1px; }
.does.is-switch { display: block; height: auto; margin-top: 4px; padding: 2px 0 2px; border-top: 1px dashed var(--tick); }
.does__worlds {
  display: flex; align-items: center; gap: 6px; height: 21px; font: var(--medium) var(--text-note)/21px var(--mono);
  color: var(--ink);
}
.does__worlds .icon:first-child { margin-right: 2px; }
.does__unseen { margin-left: auto; }
.does.is-switch :deep(.words) { padding-left: 22px; }
.does.is-switch:hover { background: var(--press); }
.does.is-heading { height: 20px; padding-top: 3px; font-size: var(--text-note); color: var(--ink-3); }
.does.is-note { color: var(--ink-3); }

.state:hover { background: var(--wash); }
.state.is-marked .state__name { color: var(--blue); }
.does.is-used {
  margin-inline: -6px; padding-left: 6px; padding-right: 6px; border-radius: var(--radius-s); background: var(--blue-wash);
}
.does.is-used, .does.is-used .icon, .does.is-used .does__figure { color: var(--blue); }
.does.is-flow:hover {
  margin-inline: -6px; padding-left: 6px; padding-right: 6px; border-radius: var(--radius-s); background: var(--press);
}
.state.is-target { background: var(--blue-wash); }
.state.is-selected { border-top-color: var(--blue); background: var(--blue-wash); }
.state.is-selected::before { content: ''; position: absolute; left: 0; right: 0; top: -2px; height: 2px; background: var(--blue); }
.state.is-selected .state__name { color: var(--blue); }

.state.is-map { border-top-width: calc(1px / var(--zoom)); background: var(--wash); }
.state.is-map .state__head { height: calc(20px / var(--zoom)); padding: 0 calc(5px / var(--zoom)); gap: calc(5px / var(--zoom)); }
.state.is-map .state__name { font-size: calc(12px / var(--zoom)); line-height: calc(20px / var(--zoom)); letter-spacing: 0; }
.state.is-map .mark { transform: scale(calc(0.9 / var(--zoom))); transform-origin: 0 50%; }
.state.is-map.is-selected { background: var(--blue-wash); }
</style>
