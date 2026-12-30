<script setup lang="ts">
// What the checks found, worst first: the number that stands at the thing in the view and in the
// lists, the remark in full, what it is about, and the repair under the name of its result. Arrow keys
// go along the list, Enter shows the place, Shift+Enter repairs. At the left the kinds, and one button
// for everything whose repair is certain.
import { computed, nextTick, ref } from 'vue'
import type { Problem } from '../../app/model.ts'
import { describe } from '../../app/describe.ts'
import { scopeOf } from '../../core/tree.ts'
import { useDesigner } from '../context.ts'
import { settledProblems } from '../file/settled.ts'
import Button from '../../../ui/parts/Button.vue'
import Icon from '../../../ui/parts/Icon.vue'
import MarkTag from '../../../ui/parts/MarkTag.vue'
import { vWhole } from '../../../ui/whole.ts'
import { vTip } from '../../../ui/tip.ts'
import { useProblemActions } from './actions.ts'
import { FILTERS, filtered, isSure, repairAll } from './repairs.ts'
import type { Filter } from './repairs.ts'

const ui = useDesigner()
const { show, repair, repairOf } = useProblemActions()
const problems = settledProblems(ui)
const filter = ref<Filter>('all')
const counts = computed(() => new Map(FILTERS.map(({ value }) => [value, filtered(problems.value, value).length])))
/** A filter whose last problem is gone gives way to all of them. */
const shown = computed((): Filter => counts.value.get(filter.value) ? filter.value : 'all')
const several = computed(() => Object.keys(ui.file.value.worlds).length > 1)
const lines = computed(() => filtered(problems.value, shown.value).map(({ problem, number }) => {
  const { ref: target } = problem
  /** The checks may still speak of a world that is gone. */
  const world = problem.world !== null && Object.hasOwn(ui.file.value.worlds, problem.world) ? problem.world : null
  const isKnown = target !== null && (world !== null || problem.world === null)
  return {
    problem, number, way: repairOf(problem)?.label, thing: isKnown ? describe(scopeOf(ui.file.value, world ?? ui.worldId.value), target) : null,
    world: several.value && world !== null && !target?.startsWith('world:') ? world : '',
    isSelected: !!target && ui.selection.value.includes(target) && (world === null || world === ui.worldId.value),
  }
}))
const sure = computed(() => problems.value.filter(isSure))

const list = ref<HTMLElement | null>(null)
const active = ref(0)
const at = computed(() => Math.min(active.value, lines.value.length - 1))
function onKey(event: KeyboardEvent): void {
  const last = lines.value.length - 1, line = lines.value[at.value]
  if (event.key === 'ArrowDown') active.value = Math.min(last, at.value + 1)
  else if (event.key === 'ArrowUp') active.value = Math.max(0, at.value - 1)
  else if (event.key === 'Home') active.value = 0
  else if (event.key === 'End') active.value = last
  else if (event.key === 'Enter' && line) event.shiftKey ? repair(line.problem) : show(line.problem)
  else return
  event.preventDefault()
  event.stopPropagation()
  void nextTick(() => list.value?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' }))
}
function go(index: number, problem: Problem): void {
  active.value = index
  show(problem)
}
function repairSure(): void {
  const { file, done } = repairAll(ui.file.value, problems.value), only = done.length === 1 ? done[0]!.fix!.label : null
  if (!done.length || !ui.model.doc.replace(only ?? `Repair ${done.length} problems`, file)) return
  ui.notify(only ?? `${done.length} problems repaired`, { undo: true, tone: 'good' })
}
const ALL_TIP = { text: 'Everything whose repair is certain, as one step to undo', side: 'right' } as const
</script>

<template>
  <div v-if="problems.length" class="problems">
    <aside class="problems__side">
      <button
        v-for="{ value, label } in FILTERS" :key="value" type="button" class="filter" :class="{ 'is-on': value === shown }"
        :aria-pressed="value === shown" :disabled="!counts.get(value)" @click="filter = value; active = 0"
      >
        {{ label }}<span class="filter__count">{{ counts.get(value) || '' }}</span>
      </button>
      <Button v-if="sure.length > 1" icon="magic-wand" class="problems__all" :tip="ALL_TIP" @click="repairSure">
        Repair {{ sure.length }}
      </Button>
    </aside>
    <ol ref="list" class="problems__list scroll" tabindex="0" role="listbox" aria-label="Problems" @keydown="onKey">
      <li
        v-for="({ problem, number, way, thing, world, isSelected }, index) in lines"
        :key="`${number} ${problem.code} ${problem.pointer}`" role="option" :aria-selected="index === at"
        class="problem" :class="{ 'is-active': index === at, 'is-selected': isSelected }" @click="go(index, problem)"
      >
        <MarkTag :number="number" :severity="problem.severity" class="problem__mark" />
        <p class="problem__words">{{ problem.message }}</p>
        <span class="problem__thing">
          <template v-if="thing">
            <Icon :name="thing.icon" :size="13" /><span v-whole class="clip">{{ thing.name }}</span>
          </template>
          <span v-if="world" v-whole class="problem__world clip">{{ thing ? 'in ' : '' }}{{ world }}</span>
        </span>
        <span class="problem__do">
          <button
            v-if="way" v-tip="{ text: way, keys: 'Shift+Enter' }" type="button" class="link clip" tabindex="-1"
            @click.stop="active = index; repair(problem)"
          >
            {{ way }}
          </button>
          <button
            v-tip="{ text: 'Go to the place', keys: 'Enter' }" type="button" class="problem__show" tabindex="-1"
            @click.stop="go(index, problem)"
          >
            Show
          </button>
        </span>
      </li>
    </ol>
  </div>
  <div v-else class="none">
    <Icon name="check-circle" :size="18" class="none__icon" />
    <div>
      <p class="none__title">No problems</p>
      <p class="none__words">
        After every change the checks look for spawn points in walls, zones that a fast run can miss, places the animal
        cannot get to, faces that flicker, and slips in the task.
      </p>
    </div>
  </div>
</template>

<style scoped>
.problems {
  container-type: inline-size; flex: 1; display: grid; grid-template-columns: 132px minmax(0, 1fr); min-width: 0;
  min-height: 0; border-top: 1px solid var(--rule);
}
.problems__side { display: flex; flex-direction: column; padding: 6px 8px 8px 12px; border-right: 1px solid var(--rule); }
.filter {
  display: flex; align-items: center; justify-content: space-between; height: 24px; padding: 0 8px;
  border-radius: var(--radius-s); font-size: var(--text-label); color: var(--ink-3);
}
.filter:hover { background: var(--wash); color: var(--ink); }
.filter.is-on { color: var(--ink); font-weight: var(--medium); }
.filter:disabled { background: none; color: var(--tick); }
.filter__count { font: var(--regular) var(--text-note)/20px var(--mono); }
.problems__all { justify-content: flex-start; margin-top: auto; }
.problems__list { min-height: 0; }
/* The line one is at shows the focus */
.problems__list:focus-visible { outline: none; }
.problem {
  display: grid; grid-template-columns: 24px minmax(0, 1fr) 200px minmax(0, 236px); column-gap: 12px; align-items: baseline;
  padding: 6px 16px 6px 12px; border-bottom: 1px solid var(--rule); font-size: var(--text-label); line-height: 18px;
}
.problem:hover { background: var(--wash); }
.problem.is-selected { background: var(--blue-wash); }
.problems__list:focus-visible .problem.is-active { box-shadow: inset 3px 0 0 var(--blue); }
.problems__list:focus-visible .problem.is-active:not(.is-selected) { background: var(--wash); }
.problem__mark { justify-self: end; }
.problem__words { max-width: 92ch; overflow-wrap: anywhere; color: var(--ink-2); }
.problem__thing {
  display: flex; align-items: center; gap: 6px; min-width: 0; font: var(--regular) var(--text-note)/18px var(--mono);
  color: var(--ink-2);
}
.problem__thing .icon { color: var(--ink-3); }
/* The name stands on the line of the repair beside it, not the icon */
.problem__thing .clip { align-self: baseline; }
.problem__world { flex: 0 1 auto; color: var(--ink-3); }
.problem__do { display: flex; justify-content: flex-end; gap: 14px; min-width: 0; }
.problem__do .link { min-width: 0; font-weight: var(--medium); }
.problem__show { flex: none; color: var(--ink-3); }
.problem__show:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
/* Less room for the words than a line of a book has: the thing and the repair go under them */
@container (max-width: 1180px) {
  .problem { grid-template-columns: 24px minmax(0, 1fr) auto; }
  .problem__words { grid-column: 2 / -1; }
  .problem__thing { grid-column: 2; }
}
.none { display: flex; gap: 12px; flex: 1; overflow: auto; padding: 20px 24px; border-top: 1px solid var(--rule); }
.none__icon { color: var(--green); }
.none__title { font-weight: var(--medium); color: var(--ink); }
.none__words { max-width: 72ch; margin-top: 2px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
</style>
