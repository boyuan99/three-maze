<script setup lang="ts">
// A transition on a data sheet, as a sentence in lines: when, under which condition, what is done and
// where the task goes. Every part of it can be changed in place.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { nameCondition, namesOf, setCondition } from '../../../task/edit.ts'
import { placeKey } from '../../../task/parts.ts'
import type { Flow } from '../../../task/parts.ts'
import { foundPhrase } from '../../../task/rules.ts'
import { flowSentence, textOf } from '../../../task/words.ts'
import { useDesigner } from '../../context.ts'
import { useEdit } from '../../edit.ts'
import AddLine from '../../../../ui/parts/AddLine.vue'
import Icon from '../../../../ui/parts/Icon.vue'
import MenuButton from '../../../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../../../ui/parts/menu.ts'
import Picker from '../../../../ui/parts/Picker.vue'
import { useTaskActions } from '../actions.ts'
import ActionList from '../fields/ActionList.vue'
import AddAction from '../fields/AddAction.vue'
import { useCondition } from '../fields/condition.ts'
import ConditionPart from '../fields/ConditionPart.vue'
import NewName from '../fields/NewName.vue'
import { useSorting } from '../fields/sorting.ts'
import { useGoTo } from '../goto.ts'
import Phrase from '../Phrase.vue'
import { useTask } from '../store.ts'
import { vTip } from '../../../../ui/tip.ts'

const props = defineProps<{
  flow: Flow
  /** Its number among those of the same event, if there are several: they are tried in this order. */
  number?: number
  /** Stands on its own sheet. */
  alone?: boolean
}>()
const ui = useDesigner()
const store = useTask()
const edit = useEdit()
const actions = useTaskActions()
const sorting = useSorting()
const { goToPick } = useGoTo()
const at = computed(() => props.flow.at)
const list = computed(() => `${at.value.state}/${at.value.event}`)

const targets = computed(() => {
  const names = namesOf(ui.file.value, 'state')
  const { goto } = props.flow.transition
  return [
    ...[...new Set([...names, ...goto === undefined ? [] : [goto]])].map(id => ({
      value: id as string | null, label: id, hint: id === at.value.state ? 'leaves and enters it again'
        : names.includes(id) ? undefined : 'is not there', group: 'Go to',
    })),
    { value: null, label: 'stay in the state', hint: 'without leaving it', group: 'Or' },
  ]
})
const condition = useCondition(() => props.flow.transition.if, (draft, guard) => setCondition(draft, at.value, guard))
const { root, canGrow } = condition
/** The rule for the worlds that this transition carries out, if it does. */
const rule = computed(() => store.rules.value.find(
  found => found.rule !== null && found.places.some(place => placeKey(place) === placeKey(at.value))
))
const menu = computed((): MenuItem[] => {
  const { if: guard } = props.flow.transition
  return [
    ...props.alone ? []
      : [{ label: 'Show it alone', icon: 'arrow-square-in', run: () => goToPick({ kind: 'transition', at: at.value }) }],
    {
      label: 'Wait for something else', icon: 'lightning',
      items: actions.eventMenu(at.value.state, event => actions.changeEvent(at.value, event), at.value.event),
    },
    ...guard !== undefined && typeof guard !== 'string'
      ? [{ label: 'Give the condition a name', icon: 'git-branch', run: nameIt }]
      : [],
    { label: 'Duplicate', icon: 'copy-simple', run: () => actions.duplicateTransition(at.value) },
    'rule', { label: 'Delete', icon: 'trash', danger: true, run: () => actions.removeTransition(at.value) },
  ]
})
function nameIt(): void {
  let id: Id | null = null
  edit.apply('Name a condition', (draft) => { id = nameCondition(draft, at.value, 'condition') })
  if (id) {
    goToPick({ kind: 'guard', id })
    actions.startRenaming('guard', id)
  }
}
</script>

<template>
  <article
    class="flow" :class="{ 'is-moved': sorting.isDragged(list, at.index) }"
    :aria-label="textOf(flowSentence(store.file.value, flow))" data-sort-item :data-place="placeKey(at)"
  >
    <span
      v-if="number !== undefined" v-tip="'They are tried in this order. To change it, drag, or press Alt and an arrow key in one of them'"
      class="flow__number" @pointerdown="sorting.down($event, 'flow', list, at.index)"
    >
      <span class="flow__digit">{{ number }}</span>
      <Icon name="dots-six-vertical" :size="13" class="flow__grip" />
    </span>
    <p v-if="flow.rank === 'never'" class="flow__never">
      <Icon name="warning" :size="13" />Never taken: the one before it has no condition, so that is taken every time.</p>
    <button v-if="rule" v-tip="'Change this rule'" type="button" class="flow__rule" @click="actions.editRule(rule)">
      <Icon name="globe-simple" :size="14" />
      <Phrase :words="foundPhrase(ui.file.value, rule)" />
    </button>
    <div v-if="root" class="flow__if">
      <span class="flow__word">{{ flow.rank === 'next' ? 'else if' : 'if' }}</span>
      <ConditionPart :part="root" :path="[]" :condition="condition" />
    </div>
    <p v-else-if="flow.rank === 'otherwise'" class="flow__else">otherwise</p>
    <ActionList :actions="flow.transition.do ?? []" :at="at" bare />
    <div class="flow__goto">
      <Icon name="arrow-right" :size="15" />
      <span class="flow__verb">{{ flow.transition.goto === undefined ? 'then' : 'go to' }}</span>
      <Picker
        :value="flow.transition.goto ?? null" :options="targets" label="Where it goes" :mono="flow.transition.goto !== undefined"
        class="flow__target" @change="to => actions.setTarget(at, to ?? undefined)"
      >
        <template #foot="{ close }"><NewName add="New state" @take="name => { close(); actions.leadTo(at, name) }" /></template>
      </Picker>
    </div>
    <div class="flow__foot">
      <AddAction :at="at" />
      <AddLine v-if="canGrow" what="Condition" label="Add a condition" :items="condition.toAdd([])" />
      <MenuButton :items="menu" label="More about this transition" class="flow__more" />
    </div>
  </article>
</template>

<style scoped>
.flow { position: relative; padding-bottom: 10px; }
.flow.is-moved { opacity: 0.4; }
.flow__number {
  position: absolute; left: -17px; top: 0; display: grid; place-items: center; width: 16px; height: 27px;
  font: var(--regular) var(--text-key)/16px var(--mono); color: var(--ink-3); cursor: grab; touch-action: none;
}
.flow__number > * { grid-area: 1 / 1; }
.flow__grip { opacity: 0; }
.flow__number:hover .flow__grip { opacity: 1; }
.flow__number:hover .flow__digit { opacity: 0; }
.flow__foot :deep(.flow__more) { min-width: 22px; height: 22px; margin: 0 -4px 0 auto; color: var(--ink-3); }
.flow__if { display: flow-root; }
.flow__rule {
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; width: 100%; padding: 6px 0;
  border-bottom: 1px solid var(--rule); font-size: var(--text-label); line-height: 17px; color: var(--blue);
}
.flow__rule .icon { margin-top: 1px; }
.flow__rule :deep(.phrase) { display: block; }
.flow__rule :deep(.phrase)::first-letter { text-transform: uppercase; }
.flow__rule:hover { background: var(--blue-wash); }
.flow__never {
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; padding: 6px 0; font-size: var(--text-label);
  line-height: 17px; color: var(--ink-2);
}
.flow__never .icon { margin-top: 2px; color: var(--yellow); }
/* Beside the first line only: the parts of a group have the width of the sheet */
.flow__word { float: left; margin-right: 6px; line-height: 27px; color: var(--ink-3); }
.flow__else { min-height: var(--rule-row); line-height: 26px; border-bottom: 1px solid var(--rule); color: var(--ink-3); }
.flow__goto { display: flex; align-items: center; min-height: var(--rule-row); border-bottom: 1px solid var(--rule); }
.flow__goto > .icon { margin-right: 8px; color: var(--ink-3); }
.flow__verb { flex: none; margin-right: auto; padding-right: 10px; }
.flow__goto :deep(.flow__target .picker__value) { color: var(--blue); }
.flow__foot { display: flex; align-items: center; gap: 14px; margin-top: 2px; }
</style>
