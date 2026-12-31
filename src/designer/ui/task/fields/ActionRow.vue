<script setup lang="ts">
// One action on a data sheet, as a line one can read and change: 'reward 70 ms', 'timer iti 2 s'. On
// the left, in the margin, the grip that moves it, on the right the cross that takes it away; both
// come with the pointer or the keyboard.
import { computed } from 'vue'
import { lengthOf, startFor, TIMER_UNITS } from '../../../../experiment/timers.ts'
import type { Action, Id, NumberOperand, Operand, TimerStart } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { removeAction, setAction } from '../../../task/edit.ts'
import { outcomesOf, placeKey, timersOf } from '../../../task/parts.ts'
import type { ListAt } from '../../../task/parts.ts'
import { actionWords, textOf } from '../../../task/words.ts'
import { useDesigner } from '../../context.ts'
import { useEdit } from '../../edit.ts'
import Icon from '../../../../ui/parts/Icon.vue'
import Picker from '../../../../ui/parts/Picker.vue'
import Words from '../../../../ui/parts/Words.vue'
import { vTip } from '../../../../ui/tip.ts'
import { namesIn, whereOf } from '../menus.ts'
import { useTask } from '../store.ts'
import NamePicker from './NamePicker.vue'
import OperandField from './OperandField.vue'
import RemoveCross from './RemoveCross.vue'
import SetFields from './SetFields.vue'
import { useSorting } from './sorting.ts'
import SwitchFields from './SwitchFields.vue'

const props = defineProps<{ action: Action, at: ListAt, index: number }>()
const ui = useDesigner()
const store = useTask()
const edit = useEdit()
const sorting = useSorting()
const list = computed(() => placeKey(props.at))
const words = computed(() => actionWords(store.file.value, props.action))

const write = (draft: Scope, action: Action) => setAction(draft, props.at, props.index, action)
const put = (step: string, action: Action) => edit.apply(step, draft => write(draft, action))

const reward = computed(() => {
  if (!('reward' in props.action)) return null
  const [unit, amount] = Object.entries(props.action.reward)[0] as ['durationMs' | 'volumeUl', Operand]
  return { unit, amount }
})
const UNITS = [{ value: 'durationMs', label: 'ms' }, { value: 'volumeUl', label: '\u00b5L', hint: 'needs a calibrated rig' }]
const USUAL: Record<string, number> = { durationMs: 70, volumeUl: 4 }
const rewardOf = (unit: string, amount: Operand) => ({ reward: { [unit]: amount } }) as unknown as Action
const RUNNING = [
  { value: false, label: 'Moves it', tip: 'Unfreeze: the animal can move' },
  { value: true, label: 'Frozen', tip: 'Freeze: running has no effect' },
]
const DISPLAY = [
  { value: 'on', label: 'World', tip: 'Show the world' }, { value: 'blank', label: 'Black', tip: 'Blank the display' },
] as const
/** The spawn points of all worlds; the one that is chosen stands there, too, if it is gone. */
function spawnsFor(chosen: Id) {
  const all = Object.keys(ui.file.value.worlds).length
  const there = namesIn(ui.file.value, 'spawns').map(({ id, worlds }) => ({ value: id, label: id, hint: whereOf(worlds, all) }))
  return there.some(one => one.value === chosen) ? there : [...there, { value: chosen, label: chosen, hint: 'is not there' }]
}
const timer = computed(() => 'timer' in props.action ? props.action.timer : null)
const timers = computed(() => timersOf(store.task.value!).map(one => one.id))
function useTimer(name: Id): void {
  const now = timer.value!
  put('Use another timer', { timer: 'start' in now ? { ...now, start: name } : { cancel: name } })
}
const length = computed(() => timer.value && 'start' in timer.value ? lengthOf(timer.value) : null)
const writeTime = (draft: Scope, value: Operand) => {
  const { start } = timer.value as TimerStart
  write(draft, { timer: startFor(start, { key: length.value!.key, value: value as NumberOperand }) })
}
const outcomes = computed(() => outcomesOf(store.task.value!))
</script>

<template>
  <li
    class="action"
    :class="{
      'is-good': words.good, 'is-tall': 'switchWorld' in action || ('set' in action && Object.keys(action.set).length > 1),
      'is-moved': sorting.isDragged(list, index),
    }"
    data-sort-item
  >
    <span
      v-tip="'Drag to another place, or press Alt and an arrow key on the line'" class="action__grip" aria-hidden="true"
      @pointerdown="sorting.down($event, 'action', list, index)"
    >
      <Icon name="dots-six-vertical" :size="13" />
    </span>
    <Icon :name="words.icon" :size="15" class="action__icon" />
    <template v-if="reward">
      <span class="action__verb">reward</span>
      <OperandField
        :value="reward.amount" :write="(draft, amount) => write(draft, rewardOf(reward!.unit, amount))" label="Reward"
        step="Change the reward" type="number" :min="0" :by="reward.unit === 'durationMs' ? 5 : 0.5" wanted="reward"
        :plain="USUAL[reward.unit]"
      />
      <Picker
        :value="reward.unit" :options="UNITS" label="Unit of the reward" class="action__unit"
        @change="unit => put('Give rewards in another unit', rewardOf(unit, USUAL[unit]!))"
      />
    </template>
    <template v-else-if="'teleport' in action">
      <span class="action__verb">teleport to</span>
      <Picker
        :value="action.teleport" :options="spawnsFor(action.teleport)" label="Spawn point" mono
        @change="spawn => put('Teleport somewhere else', { teleport: spawn })"
      />
    </template>
    <template v-else-if="'freeze' in action">
      <span class="action__verb">running</span>
      <Words
        :value="action.freeze" :options="RUNNING" label="Running"
        @change="freeze => put(freeze ? 'Freeze' : 'Unfreeze', { freeze })"
      />
    </template>
    <template v-else-if="'display' in action">
      <span class="action__verb">display</span>
      <Words
        :value="action.display" :options="DISPLAY" label="Display" @change="display => put('Change the display', { display })"
      />
    </template>
    <template v-else-if="timer">
      <span class="action__verb">{{ 'start' in timer ? 'timer' : 'stop timer' }}</span>
      <NamePicker
        :value="'start' in timer ? timer.start : timer.cancel" :names="timers" label="Timer" add="New timer"
        @change="useTimer"
      />
      <OperandField
        v-if="length && 'start' in timer" :value="length.value" :write="writeTime" label="Time" step="Change the time" type="number"
        :unit="TIMER_UNITS[length.key].unit" :min="0" :by="length.key === 'duration' ? 0.5 : 5" :wanted="`${timer.start}Time`"
        :plain="length.key === 'duration' ? 2 : 70"
      />
    </template>
    <template v-else-if="'trial' in action">
      <span class="action__verb">{{ action.trial === 'start' ? 'start a trial' : 'end the trial' }}</span>
      <NamePicker
        v-if="action.trial !== 'start'" :value="action.trial.end" :names="outcomes" label="Outcome" add="New outcome"
        @change="end => put('Change the outcome', { trial: { end } })"
      />
    </template>
    <SetFields v-else-if="'set' in action" class="action__fields" :values="action.set" :write="write" />
    <SwitchFields
      v-else-if="'switchWorld' in action" class="action__fields" :action="action" :write="write"
      :unseen="store.unseen.value.get(list)"
    />
    <span v-else class="action__verb">{{ textOf(words.words) }}</span>
    <RemoveCross
      :label="`Remove: ${textOf([...words.words, ...words.figure])}`"
      @click="edit.apply('Remove an action', draft => removeAction(draft, at, index))"
    />
  </li>
</template>

<style scoped>
.action {
  position: relative; display: flex; align-items: center; min-height: var(--rule-row); border-bottom: 1px solid var(--rule);
  color: var(--ink);
}
.action.is-moved { opacity: 0.4; }
.action__icon { margin-right: 8px; color: var(--ink-3); }
.action.is-tall { align-items: flex-start; }
.action.is-tall .action__icon { margin-top: 6px; }
.action__verb { flex: 1 1 auto; margin-right: auto; white-space: nowrap; }
.action.is-good .action__icon, .action.is-good .action__verb { color: var(--green); }
.action__unit { margin-right: -2px; color: var(--ink-3); }
.action__unit :deep(.picker__value) { font-size: var(--text-note); }
.action__grip {
  position: absolute; left: -17px; top: 0; bottom: 0; display: grid; place-items: center; width: 16px; color: var(--ink-3);
  opacity: 0; cursor: grab; touch-action: none;
}
.action:hover .action__grip { opacity: 1; }
.action__fields { flex: 1; min-width: 0; }
</style>
