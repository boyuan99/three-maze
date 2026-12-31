<script setup lang="ts">
// The one list: the experiments, each with its maze, and folded at the end the mazes that no experiment uses and the scenes in code (list.ts). A
// press chooses a line, and nothing starts from here. While a session runs it goes on being used to choose what comes next.
import { computed, nextTick, ref, watch } from 'vue'
import { planWith } from '../../console/map.ts'
import type { MapPlan } from '../../console/map.ts'
import { useLibraryStore } from '../../stores/library.ts'
import FindField from '../../ui/parts/FindField.vue'
import Icon from '../../ui/parts/Icon.vue'
import Menu from '../../ui/parts/Menu.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import TabTools from '../parts/TabTools.vue'
import ExperimentRow from './ExperimentRow.vue'
import { animalOf, arrange, beginsDown, linesOf, VALVE_LINE } from './list.ts'
import type { By, Group, Line } from './list.ts'
import ListNews from './ListNews.vue'
import { EXAMPLES } from './rest.ts'
import RigChoice from './RigChoice.vue'
import Rows from './Rows.vue'
import { useShelf } from './shelf.ts'

const control = useControl(), { view, rest, now, isOn, entry: running, next } = control, { chosen, what } = rest
const library = useLibraryStore(), { itemsFor, addItems } = useShelf()

const lines = computed(() => [VALVE_LINE, ...linesOf(library.entries, library.mazes, EXAMPLES, rest.whyNot)]), shown = computed(() => arrange(lines.value, view))
/** Nobody has said it of any before the first one. Where there is little room their column stands in the place of the rehearsals */
const hasAnimals = computed(() => lines.value.some(animalOf))
/** The dates change with the day, and not every second */
const today = computed(() => new Date(now.value).setHours(0, 0, 0, 0))
const keyOf = ({ kind, id }: { kind: string, id: string }) => `row ${kind} ${id}`
const isChosen = ({ kind, id }: Line) => kind === chosen.value?.kind && id === chosen.value.id
/** What the Tab key comes to */
const stop = computed(() => shown.value.visible.find(isChosen) ?? shown.value.visible[0])
const isRunning = ({ kind, id }: Line) => isOn.value && kind === 'experiment' && id === running.value
const isNext = (line: Line) => isOn.value && line.id === next.value?.id
/** Where water is given say the settings with which it starts, or has run last, and in v1 the experiment itself */
function planOf({ entry, maze }: Line): MapPlan | null {
  if (entry?.design) return rest.plans.of(entry.id)
  if (!maze?.config) return null
  const settings = entry ? rest.settingsFor(entry).settings : []
  return planWith(maze.config, settings.length ? settings : (entry?.lastRun ?? entry?.lastRehearsal)?.settings ?? [])
}
watch(() => isOn.value ? [] : library.entries.flatMap(({ id, design }) => design ? [id] : []), (ids) => { void rest.plans.draw(ids) }, { immediate: true })
const choose = ({ kind, id }: Line) => control.choose({ kind, id })
const rowOf = (line: Line) => ({ line, plan: planOf(line), isChosen: isChosen(line), isRunning: isRunning(line), isNext: isNext(line), today: today.value, hasAnimals: hasAnimals.value, tabindex: line === stop.value ? 0 : -1 })

// ---- finding and sorting ----
function goOn(key: 'ArrowDown' | 'Enter'): void {
  const { visible } = shown.value
  if (!visible.length) return
  if (!visible.some(isChosen)) choose(visible[0]!)
  if (key === 'ArrowDown') void control.focus(keyOf(view.chosen.id ? view.chosen : chosen.value!))
}
const heads = computed((): ReadonlyArray<[by: By, label: string]> => [
  ['name', 'Name'], ['maze', 'Maze'], ['about', 'What it does'], ['rehearsed', 'Rehearsed'], ['last', 'Last run'], ...hasAnimals.value ? [['animal', 'Animal'] as const] : [], ['trials', 'Trials']
])
function sort(by: By): void { view.sort = { by, down: view.sort.by === by ? !view.sort.down : beginsDown(by) } }
/** Along the heads: to go there sorts nothing */
function alongHeads(event: KeyboardEvent): void {
  const heads = [...(event.currentTarget as HTMLElement).querySelectorAll('button')], by = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
  if (!by) return
  event.preventDefault()
  event.stopPropagation()
  heads[Math.max(0, Math.min(heads.indexOf(event.target as HTMLButtonElement) + by, heads.length - 1))]!.focus()
}

// ---- the groups at the end ----
const rows = ref<InstanceType<typeof Rows> | null>(null)
async function fold({ kind }: Group): Promise<void> {
  const opens = !view.open.includes(kind)
  view.open = opens ? [...view.open, kind] : view.open.filter(one => one !== kind)
  await nextTick()
  // Of its lines as many as there is room for
  if (opens) [...rows.value!.box!.querySelectorAll(`[data-group="${kind}"]`)].at(-1)?.scrollIntoView({ block: 'nearest' })
}
/** What is chosen by something else than a press on its line, or whose group has opened, is brought into sight; so it is when a search is over */
watch(() => [chosen.value && keyOf(chosen.value), shown.value.visible.some(isChosen), view.query === ''].join(), () => { void nextTick(() => rows.value?.reveal()) })

// ---- the menu at a line ----
const menuAt = ref<{ x: number, y: number } | null>(null)
async function openMenu({ clientX: x, clientY: y, currentTarget }: MouseEvent, line: Line): Promise<void> {
  const place = () => (currentTarget as HTMLElement).getBoundingClientRect().top, before = place()
  menuAt.value = null
  choose(line)
  await nextTick()
  // The line stays under the pointer (Rows.vue), but where the list cannot scroll as far
  if (line.kind !== 'example' && line.kind !== 'tool') menuAt.value = { x, y: y + place() - before }
}
</script>

<template>
  <TabTools>
    <RigChoice of-list />
    <MenuButton :items="addItems()" label="Add" words data-key="add-menu"><Icon name="plus" :size="12" />Add<Icon name="caret-down" :size="10" /></MenuButton>
    <FindField v-model="view.query" label="Find" data-key="find" :found="shown.visible.length" @go="goOn" />
  </TabTools>
  <ListNews />
  <Rows ref="rows" :class="{ 'has-animals': hasAnimals }" :aria-busy="rest.plans.isAtWork.value || undefined" label="Experiments" chooses :count="shown.experiments.length" :groups="shown.groups.length">
    <template #caption>
      <div class="row is-experiment is-caption" @keydown="alongHeads">
        <span />
        <button
          v-for="[by, label] in heads" :key="by" v-tip="`Sort by ${label.toLowerCase()}`" type="button" class="head" :class="[by, { 'is-right': beginsDown(by), 'is-on': view.sort.by === by }]" :tabindex="view.sort.by === by ? 0 : -1"
          data-keeps-focus :data-key="`sort ${by}`" @click="sort(by)"
        >
          {{ label }}<Icon v-if="view.sort.by === by" :name="view.sort.down ? 'arrow-down' : 'arrow-up'" :size="11" />
        </button>
      </div>
    </template>
    <ExperimentRow v-for="line in shown.experiments" :key="line.id" v-bind="rowOf(line)" @click="choose(line)" @contextmenu.prevent="openMenu($event, line)" />
    <p v-if="view.query.trim() && !shown.visible.length" class="rows__none">Nothing has “{{ view.query }}” in its name, its maze, its worlds or its description.</p>
    <template #groups>
      <template v-for="group in shown.groups" :key="group.kind">
        <button type="button" class="group" :aria-expanded="group.isOpen" data-keeps-focus :data-key="`group ${group.kind}`" @click="fold(group)">
          <Icon :name="group.isOpen ? 'caret-down' : 'caret-right'" :size="10" />{{ group.label }}<i class="count">{{ group.lines.length }}</i>
        </button>
        <template v-if="group.isOpen">
          <ExperimentRow v-for="line in group.lines" :key="line.id" v-bind="rowOf(line)" :data-group="group.kind" @click="choose(line)" @contextmenu.prevent="openMenu($event, line)" />
        </template>
      </template>
    </template>
  </Rows>
  <Menu v-if="menuAt" :items="itemsFor(what)" :anchor="menuAt" label="More" @close="menuAt = null" />
</template>

<style scoped>
/* The name has the room to be told from its neighbours */
:deep(.row.is-experiment) { grid-template-columns: 48px minmax(240px, 1.1fr) minmax(100px, 0.6fr) minmax(0, 1.9fr) 96px 112px 44px; }
.has-animals :deep(.row.is-experiment) { grid-template-columns: 48px minmax(240px, 1.1fr) minmax(100px, 0.6fr) minmax(0, 1.9fr) 96px 112px 84px 44px; }
@media (max-width: 1200px) {
  .has-animals :deep(.row.is-experiment) { grid-template-columns: 48px minmax(220px, 1.1fr) minmax(90px, 0.6fr) minmax(0, 1.9fr) 112px 84px 44px; }
  .has-animals :deep(.rehearsed) { display: none; }
}
.head { display: inline-flex; align-items: center; gap: 3px; height: 26px; color: var(--ink-3); white-space: nowrap; }
.head:hover, .head.is-on { color: var(--ink); }
.head.is-right { justify-self: end; }
.count { padding-left: 2px; font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-3); }
</style>
