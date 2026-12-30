<script setup lang="ts">
// The list on the left of the Task workspace: the states of the task and everything they use, each with
// its one figure. It is the other way to every part of the drawing: what is picked here is marked
// there, and the other way round.
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { marksOf } from '../../app/marks.ts'
import { outcomesOf } from '../../task/parts.ts'
import { useDesigner } from '../context.ts'
import Empty from '../../../ui/parts/Empty.vue'
import Entry from '../../../ui/parts/Entry.vue'
import FindField from '../../../ui/parts/FindField.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import Menu from '../../../ui/parts/Menu.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import TextInput from '../../../ui/parts/TextInput.vue'
import { vTip } from '../../../ui/tip.ts'
import { vWhole } from '../../../ui/whole.ts'
import { useTaskActions } from './actions.ts'
import { allWays, waysToAdd } from './addMenus.ts'
import { findTaskLines, SECTIONS, sectionLines, trialsFigure } from './lines.ts'
import type { SectionId, TaskLine } from './lines.ts'
import Phrase from './Phrase.vue'
import { pickKey, useTask } from './store.ts'

const ui = useDesigner()
const { bench } = ui
const store = useTask()
const actions = useTaskActions()
const { task } = store

const query = ref('')
const finding = computed(() => query.value.trim() !== '')
interface Part { id: SectionId | null, title: string, add: string, none: string, lines: TaskLine[] }
/** The parts of the list as it stands there: while something is looked for, one without a title. */
const parts = computed((): Part[] => {
  if (!task.value) return []
  const { value: file } = store.file
  if (finding.value) {
    const none = `Nothing in the task has \u201c${query.value.trim()}\u201d in its name.`
    return [{ id: null, title: '', add: '', none, lines: findTaskLines(file, query.value) }]
  }
  return SECTIONS.map(section => ({ ...section, lines: sectionLines(file, section.id) }))
    .filter(({ id, lines }) => id !== 'parameters' || lines.length)
})
const folded = reactive(new Set<SectionId>())
const toggle = (id: SectionId) => { if (!folded.delete(id)) folded.add(id) }
/** What the keys go along: the task itself, the titles of its parts and the lines under them. */
interface Row {
  key: string
  /** The part a line belongs to, or whose title it is. */
  section: SectionId | null
  line: TaskLine | null
}
const WHOLE = 'trials'
const titleOf = (id: SectionId) => `section:${id}`
const rows = computed((): Row[] => [
  ...finding.value ? [] : [{ key: WHOLE, section: null, line: null }],
  ...parts.value.flatMap(({ id, lines }): Row[] => [
    ...id ? [{ key: titleOf(id), section: id, line: null }] : [],
    ...id && folded.has(id) ? [] : lines.map(line => ({ key: line.key, section: id, line })),
  ]),
])
const marks = computed(() => marksOf(ui.problems.value, ui.worldId.value))
const markOf = ({ pick }: TaskLine) => pick.kind === 'state' ? marks.value.get(`state:${pick.id}`) : null
const chosen = computed(() => new Set([...store.states.value.map(id => `state:${id}`), pickKey(store.pick.value)]))

const list = ref<HTMLElement | null>(null)
/** The line the keys start from, and whether it was reached with them: then it is seen. */
const cursor = ref<string | null>(null)
const keyed = ref(false)
const idOf = (key: string) => `task-line-${key}`
const rowOf = (key: string) => list.value?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? null
function choose(line: TaskLine, event?: MouseEvent | KeyboardEvent): void {
  if (!(event instanceof KeyboardEvent)) keyed.value = false
  cursor.value = line.key
  store.choose(line.pick, event && (event.ctrlKey || event.metaKey || event.shiftKey) ? 'toggle' : 'set')
  store.reveal.value = line.pick
}
// An event has no name of its own: it is about a zone or a timer
const startRenaming = ({ pick }: TaskLine) => { if ('id' in pick) actions.startRenaming(pick.kind, pick.id) }
const rename = ({ pick }: TaskLine, text: string) => { if ('id' in pick) actions.rename(pick.kind, pick.id, text) }
const checkOf = ({ pick }: TaskLine) => 'id' in pick ? actions.nameCheck(pick.kind, pick.id) : null
function named(): void {
  bench.renaming = null
  list.value?.focus({ preventScroll: true })
}

/** What needs a state to belong to goes to the selected one or that of the picked transition, else to the first. */
const ways = computed(() => {
  const { value: pick } = store.pick
  const state = store.states.value[0] ?? (pick?.kind === 'transition' ? pick.at.state : task.value!.stateMachine.initial)
  return waysToAdd(actions, state, outcomesOf(task.value!).length > 0)
})
const menu = shallowRef<{ at: HTMLElement | { x: number, y: number }, items: MenuItem[], label: string } | null>(null)
function onAdd(section: SectionId, label: string, event: MouseEvent): void {
  const { items, run } = ways.value[section]
  if (items) menu.value = { at: event.currentTarget as HTMLElement, items, label }
  else run?.()
}
/** The menu key is about the line the keys are on. */
function onMenuKey(): void {
  if (!keyed.value) return
  const line = rows.value.find(row => row.key === cursor.value)?.line, box = line && rowOf(line.key)?.getBoundingClientRect()
  if (line && box) openMenu({ x: box.left + 48, y: box.bottom }, line)
}
function openMenu(at: { x: number, y: number }, line: TaskLine): void {
  const { pick } = line
  cursor.value = line.key
  if (!chosen.value.has(line.key)) store.choose(pick)
  const several = store.states.value.length > 1
  menu.value = {
    at, label: 'What to do with it',
    items: [
      { title: several ? `${store.states.value.length} states` : line.name },
      ...'id' in pick && !several ? [{ label: 'Rename', icon: 'cursor-text', keys: 'F2', run: () => startRenaming(line) }] : [],
      ...pick.kind === 'state' && !several
        ? [{ label: 'Start sessions here', icon: 'flag', on: line.note === 'first', run: () => actions.setInitial(pick.id) }]
        : [],
      ...pick.kind === 'event' || pick.kind === 'timer' || pick.kind === 'parameter' ? [] : [
        {
          label: 'Duplicate', icon: 'copy-simple', keys: 'Ctrl+D',
          run: () => several ? actions.duplicateStates(store.states.value) : actions.duplicate(pick),
        }
      ],
      ...pick.kind === 'event' ? [] : [
        'rule' as const,
        {
          label: 'Delete', icon: 'trash', keys: 'Delete', danger: true,
          run: () => several ? actions.removeStates(store.states.value) : actions.remove(pick),
        },
      ],
    ],
  }
}

/** How many lines Page up and Page down go. */
const PAGE = 12
function onKey(event: KeyboardEvent): void {
  const target = event.target as HTMLElement
  if (target.closest('input') || event.ctrlKey || event.metaKey || event.altKey) return
  // A button in the list, reached with the Tab key, is pressed with these
  if (/^(Enter| )$/.test(event.key) && target.closest('button')) return
  const all = rows.value, last = all.length - 1
  const at = all.findIndex(row => row.key === cursor.value), here = all[at]
  const go = (index: number) => {
    const row = all[Math.max(0, Math.min(last, index))]
    if (!row) return
    cursor.value = row.key
    if (row.line) choose(row.line, event)
    else if (row.key === WHOLE) store.choose({ kind: 'trials' })
    void nextTick(() => rowOf(row.key)?.scrollIntoView({ block: 'nearest' }))
  }
  /** The part whose title the keys are on. */
  const title = here && !here.line ? here.section : null
  switch (event.key) {
    case 'ArrowDown': go(at + 1); break
    case 'ArrowUp': go(at < 0 ? last : at - 1); break
    case 'PageDown': go(at + PAGE); break
    case 'PageUp': go(at - PAGE); break
    case 'Home': go(0); break
    case 'End': go(last); break
    case 'ArrowLeft':
      if (title && !folded.has(title)) toggle(title)
      else if (here?.line && here.section) go(all.findIndex(row => row.key === titleOf(here.section!)))
      break
    case 'ArrowRight':
      if (title && folded.has(title)) toggle(title)
      else if (title && all[at + 1]?.line) go(at + 1)
      break
    case 'Enter': case 'F2':
      if (here?.line) startRenaming(here.line)
      else if (title && event.key === 'Enter') toggle(title)
      break
    default: return
  }
  keyed.value = true
  event.preventDefault()
  event.stopPropagation()
}
/** Coming here with the Tab key one sees where one is. */
function onFocus(event: FocusEvent): void {
  if (event.target !== list.value || !list.value?.matches(':focus-visible')) return
  keyed.value = true
  cursor.value ??= rows.value[0]?.key ?? null
}
// The cursor's line went (deleted, folded away): the next key goes on from the same place
watch(rows, (now, before) => {
  if (cursor.value === null || now.some(row => row.key === cursor.value)) return
  const at = before.findIndex(row => row.key === cursor.value)
  cursor.value = now[Math.min(Math.max(0, at), now.length - 1)]?.key ?? null
})

/** From the field on to what was found. */
function toFirst(): void {
  const first = rows.value.find(row => row.line)?.line
  if (first) choose(first)
  keyed.value = true
  list.value?.focus({ preventScroll: true })
}
onBeforeUnmount(() => {
  store.hover.value = null
  bench.renaming = null
})
// What is picked in the drawing is brought into view here
watch(() => pickKey(store.pick.value), (key) => {
  if (!key) return
  if (rows.value.some(row => row.key === key)) cursor.value = key
  void nextTick(() => rowOf(key)?.scrollIntoView({ block: 'nearest' }))
})
</script>

<template>
  <nav class="contents" aria-label="Contents of the task">
    <FindField v-model="query" label="Find in the task" :found="rows.length" :asked="bench.finding" :disabled="!task" @go="toFirst">
      <MenuButton v-if="task" :items="allWays(ways)" label="Add something" icon="plus" />
    </FindField>
    <div
      v-if="task" ref="list" class="list scroll" tabindex="0" role="tree" aria-label="Contents of the task"
      :aria-activedescendant="keyed && cursor ? idOf(cursor) : undefined" @keydown="onKey" @focus="onFocus" @blur="keyed = false"
      @pointerleave="store.hover.value = null" @contextmenu.self.prevent="onMenuKey"
    >
      <button
        :id="idOf(WHOLE)" type="button" class="list__title" :class="{ 'is-cursor': keyed && cursor === WHOLE }" :data-key="WHOLE"
        tabindex="-1" @click="store.choose({ kind: 'trials' })"
      >
        <Entry kind="world" name="Task" :figure="trialsFigure(task)" :selected="store.pick.value?.kind === 'trials'" />
      </button>
      <section v-for="{ id, title, add, none, lines } in parts" :key="id ?? 'found'" class="section">
        <div
          v-if="id" :id="idOf(titleOf(id))" class="line is-title" :class="{ 'is-cursor': keyed && cursor === titleOf(id) }"
          role="treeitem" :aria-expanded="!folded.has(id)" :data-key="titleOf(id)" @click="toggle(id)"
        >
          <Entry
            kind="section" :name="title" :figure="String(lines.length)" :open="lines.length ? !folded.has(id) : null" @fold="toggle(id)"
          >
            <template #actions>
              <IconButton class="add" icon="plus" :label="add" :size="20" :icon-size="12" @click.stop="onAdd(id, add, $event)" />
            </template>
          </Entry>
        </div>
        <template v-if="!id || !folded.has(id)">
          <div
            v-for="line in lines" :id="idOf(line.key)" :key="line.key" class="line" role="treeitem"
            :class="{ 'is-cursor': keyed && cursor === line.key }" :aria-selected="chosen.has(line.key)" :data-key="line.key"
            @click="choose(line, $event)" @dblclick="startRenaming(line)"
            @contextmenu.prevent="openMenu({ x: $event.clientX, y: $event.clientY }, line)"
            @pointerenter="store.hover.value = line.pick"
          >
            <Entry
              v-tip="line.idle ? { text: 'Nothing uses it yet', side: 'right' } : null" :name="line.name" :icon="line.icon"
              :figure="line.figure" :depth="1" :selected="chosen.has(line.key)" :mark="markOf(line)" :faint="line.idle"
            >
              <template #name>
                <TextInput
                  v-if="bench.renaming === line.key" class="line__input" :value="line.name" :label="`Name of ${line.name}`"
                  autofocus :check="checkOf(line)" @click.stop @dblclick.stop @change="text => rename(line, text)" @done="named"
                />
                <span v-else v-whole:right class="entry__name line__name">
                  <Phrase v-if="line.words" :words="line.words" />
                  <template v-else>{{ line.name }}</template>
                  <span v-if="line.note" class="line__note">{{ line.note }}</span>
                </span>
              </template>
            </Entry>
          </div>
          <p v-if="!lines.length" :class="id ? 'section__none' : 'none'">{{ none }}</p>
        </template>
      </section>
    </div>
    <div v-else class="nothing">
      <Empty v-if="bench.unreadable" title="Nothing to list">The text of the file cannot be read.</Empty>
      <Empty v-else title="No task yet">In the middle of the page are a few to begin with. What a task consists of will be
        listed here.</Empty>
    </div>
    <Menu v-if="menu" :items="menu.items" :anchor="menu.at" :label="menu.label" @close="menu = null" />
  </nav>
</template>

<style scoped>
.contents { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.list { flex: 1; min-height: 0; padding-bottom: 16px; outline: none; }
.list:focus-visible { outline: none; }
/* As wide as the column also beside a scroll bar, so that the figures stay where they are */
.list > * { width: calc(var(--contents) - 1px); }
.list__title { display: block; margin-bottom: 6px; outline-offset: -2px; }
.section { margin-bottom: 12px; }
.section__none {
  padding: 1px var(--gutter) 3px calc(var(--gutter) + 14px); font-size: var(--text-label); line-height: 17px; color: var(--ink-3);
}
.line { outline: none; }
.line.is-cursor, .list__title.is-cursor { box-shadow: inset 0 0 0 1px var(--blue); }
.line__name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.line__name :deep(.w-zone) { color: var(--green); }
.line__note { padding-left: 7px; font-size: var(--text-note); font-weight: var(--regular); color: var(--ink-3); }
.add { opacity: 0; color: var(--ink-3); }
.is-title:hover .add, .add:focus-visible, .section:hover .add { opacity: 1; }
.none { padding: 10px var(--gutter) 8px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); overflow-wrap: anywhere; }
.nothing { padding: 0 var(--gutter); }
</style>
