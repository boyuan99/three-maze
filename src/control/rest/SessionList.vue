<script setup lang="ts">
// The kept record of what has run here, with what went wrong and the way to each data file. A press on a line, or Enter, opens its results. What else
// can be done with it (sessions.ts) stands in a menu at the line. Several are chosen as in the Explorer of Windows, with Ctrl and Shift, or by the boxes in
// the margin, and then the way to put them away or to delete them stands over the list.
//
// Of thousands of lines only those in view are on the page, each at its place, and the one that has the keyboard, wherever that is.
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { SessionRecord } from '../../console/records.ts'
import { useLibraryStore } from '../../stores/library.ts'
import Button from '../../ui/parts/Button.vue'
import FindField from '../../ui/parts/FindField.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import Menu from '../../ui/parts/Menu.vue'
import type { MenuItem } from '../../ui/parts/menu.ts'
import { useControl } from '../control.ts'
import TabTools from '../parts/TabTools.vue'
import { sessionsFound } from './list.ts'
import ListNews from './ListNews.vue'
import Rows from './Rows.vue'
import SessionFoot from './SessionFoot.vue'
import SessionRow from './SessionRow.vue'
import type { What } from './sessions.ts'
import { useShelf } from './shelf.ts'
import { readField } from './subjectFields.ts'

/** The height of a line, px, and so many are drawn beyond each edge */
const LINE = 30, BEYOND = 12

const control = useControl(), { view, now, last, results, size, rest: { nameOf, sessions, animal } } = control, library = useLibraryStore(), { showFile } = useShelf()
const { state, archived, isArchive, shown } = sessions
const found = computed(() => sessionsFound(shown.value, view.query, nameOf)), today = computed(() => new Date(now.value).setHours(0, 0, 0, 0))
const places = computed(() => new Map(found.value.map(({ sessionId }, i) => [sessionId, i])))
const isOpen = ({ sessionId }: SessionRecord) => sessionId === results.shownId.value
/** What the Tab key comes to: where one was last, or what is open */
const stop = computed(() => places.value.get(state.at) ?? Math.max(0, found.value.findIndex(isOpen)))
const hasAnimals = computed(() => state.typing?.what === 'animal' || shown.value.some(one => one.animal ?? one.animalAtStart)), hasNotes = computed(() => shown.value.some(({ note }) => note))
/** A name that was corrected needs the room for two */
const hasTwoNames = computed(() => shown.value.some(({ animalAtStart }) => animalAtStart !== undefined))
/** What nobody sees any more is not chosen either, nor is it asked whether it is to be deleted */
watch(places, (now) => {
  for (const id of state.chosen) if (!now.has(id)) state.chosen.delete(id)
  if (!state.asked.every(id => now.has(id))) state.asked = []
})

// ---- what is on the page ----
const rows = ref<InstanceType<typeof Rows> | null>(null), top = ref(0), height = ref(0)
function look(): void {
  const { scrollTop = 0, clientHeight = 0 } = rows.value?.box ?? {}
  top.value = scrollTop
  height.value = clientHeight
}
const observer = new ResizeObserver(() => requestAnimationFrame(look))
onMounted(() => {
  look()
  rows.value!.box!.addEventListener('scroll', look, { passive: true })
  observer.observe(rows.value!.box!)
  if (state.at || found.value.some(isOpen)) void nextTick(() => lineAt(stop.value)?.scrollIntoView({ block: 'nearest' }))
})
onActivated(look)
onBeforeUnmount(() => observer.disconnect())
const drawn = computed(() => {
  const from = Math.max(0, Math.floor(top.value / LINE) - BEYOND), to = Math.ceil((top.value + height.value) / LINE) + BEYOND
  const all = found.value.slice(from, to).map((one, i) => ({ one, i: from + i })), its = found.value[stop.value]
  return !its || (stop.value >= from && stop.value < to) ? all : [...all, { one: its, i: stop.value }]
})
const lineAt = (i: number) => rows.value?.box?.querySelector<HTMLElement>(`[data-key="session ${CSS.escape(found.value[i]?.sessionId ?? '')}"]`)
/** The keyboard goes to a line, and what is there comes into sight */
async function go(i: number): Promise<void> {
  state.at = found.value[Math.max(0, Math.min(i, found.value.length - 1))]?.sessionId ?? ''
  await nextTick()
  const line = lineAt(stop.value)
  line?.focus({ preventScroll: true })
  line?.scrollIntoView({ block: 'nearest' })
}

// ---- choosing ----
/** From here to a press with Shift reaches what that chooses */
let from = ''
function toggle(i: number): void {
  from = found.value[i]!.sessionId
  if (!state.chosen.delete(from)) state.chosen.add(from)
}
/** `adds`: to what is chosen already */
function reach(to: number, adds: boolean): void {
  const at = places.value.get(from) ?? stop.value, its = found.value.slice(Math.min(at, to), Math.max(at, to) + 1).map(({ sessionId }) => sessionId)
  from = found.value[at]!.sessionId
  state.chosen = new Set([...adds ? state.chosen : [], ...its])
}
function choose({ shiftKey, ctrlKey }: MouseEvent, i: number): void {
  if (shiftKey) reach(i, ctrlKey)
  else toggle(i)
  state.at = found.value[i]!.sessionId
}
const chooseNone = () => { state.chosen = new Set() }

function onPress(event: MouseEvent, i: number): void {
  if (event.shiftKey || event.ctrlKey) choose(event, i)
  else openResults(found.value[i]!)
}
function openResults({ sessionId }: SessionRecord): void {
  state.at = sessionId
  void results.open(sessionId)
}
function onKey(event: KeyboardEvent, i: number): void {
  const { key, ctrlKey, shiftKey, altKey, metaKey, target, currentTarget } = event, one = found.value[i]!
  if (target !== currentTarget || altKey || metaKey) return // of a field, or a button in the line
  const to = { ArrowDown: i + 1, ArrowUp: i - 1, PageDown: i + 8, PageUp: i - 8, Home: 0, End: found.value.length - 1 }[key]
  if (to !== undefined) {
    const at = Math.max(0, Math.min(to, found.value.length - 1))
    if (shiftKey) reach(at, ctrlKey)
    else if (!ctrlKey) from = found.value[at]!.sessionId
    void go(at)
  } else if (key === ' ') toggle(i)
  else if (key === 'Enter' && !ctrlKey) openResults(one)
  else if (ctrlKey && key.toLowerCase() === 'a') state.chosen = new Set(places.value.keys())
  else if (key === 'Escape' && state.chosen.size) chooseNone()
  // As in the Explorer: what is chosen is deleted, wherever the keyboard is
  else if (key === 'Delete') ask(state.chosen.size ? [...state.chosen] : [one.sessionId])
  else if (key === 'F2') state.typing = { sessionId: one.sessionId, what: 'note' }
  else return
  event.preventDefault()
  event.stopPropagation()
}

// ---- what is done ----
const canDelete = (ids: Iterable<string>) => sessions.recordsOf(ids).every(({ isRehearsal }) => isRehearsal)
const ONLY_REHEARSALS = 'Only a rehearsal can be deleted. A session can be archived'

/** The lines that follow come up to where those were that go. The keyboard stays there, unless somebody has it elsewhere */
async function thenGo(work: () => Promise<unknown>): Promise<void> {
  const at = stop.value, has = () => !document.activeElement || document.activeElement === document.body || !!document.activeElement.closest('.foot, .rows, .tools-of-chosen')
  await work()
  await nextTick()
  if (has()) await go(at)
}
const archive = (ids: string[], is = !isArchive.value) => thenGo(() => sessions.archive(ids, is))
function ask(ids: string[]): void {
  if (!canDelete(ids)) return control.tell(`${ONLY_REHEARSALS}.`)
  state.asked = ids
  void control.focus('keep-rehearsals')
}
async function keep(): Promise<void> {
  state.asked = []
  await go(stop.value)
}
const discard = () => thenGo(async () => {
  const gone = await sessions.discard()
  // The files of the one that has just ended are not there any more
  if (gone.some(({ sessionId, isGone }) => isGone && sessionId === last.value?.status.sessionId)) control.closeLast()
})

const checkName = (text: string): string | null => text.trim() ? readField(animal.name, text, now.value).why ?? null : null
async function type({ sessionId }: SessionRecord, what: What, text: string): Promise<void> {
  const words = await sessions.say(sessionId, what, text)
  if (words) state.news = { words, isWarned: true }
  if (words && !rows.value) control.tell(words) // the list has gone, and what stands below it with it
}
/** Meanwhile another field may be open */
async function typed({ sessionId }: SessionRecord, what: What, i: number): Promise<void> {
  if (state.typing?.sessionId === sessionId && state.typing.what === what) state.typing = null
  await nextTick()
  if (document.activeElement === document.body) await go(i)
}

// ---- the menu at a line ----
const menu = ref<{ one: SessionRecord, anchor: { x: number, y: number }, byKey: boolean } | null>(null)
async function openMenu({ clientX: x, clientY: y, button }: MouseEvent, one: SessionRecord): Promise<void> {
  menu.value = null
  state.at = one.sessionId
  // As in the Explorer: what is done is done to what one points at
  if (!state.chosen.has(one.sessionId)) chooseNone()
  await nextTick()
  menu.value = { one, anchor: { x, y }, byKey: button !== 2 }
}
const archiveItem = (ids: string[]): MenuItem => ({ label: isArchive.value ? 'Bring back to the list' : 'Archive', icon: isArchive.value ? 'arrow-u-up-left' : 'archive', run: () => { void archive(ids) } })
const DELETE = { label: 'Delete', icon: 'trash' }
/** Of all that are chosen: made once, and not for each line */
const itemsForChosen = computed((): MenuItem[] => {
  const ids = [...state.chosen]
  return [
    { title: sessions.those(sessions.recordsOf(ids)) }, archiveItem(ids), canDelete(ids) ? { ...DELETE, keys: 'Delete', danger: true, run: () => ask(ids) } : { ...DELETE, disabled: true, hint: 'sessions can only be archived' },
    'rule', { label: 'Choose none', icon: 'x', keys: 'Escape', run: chooseNone }
  ]
})
function itemsFor(one: SessionRecord): MenuItem[] {
  if (state.chosen.size > 1 && state.chosen.has(one.sessionId)) return itemsForChosen.value
  const ids = [one.sessionId], write = (what: What) => () => { state.typing = { sessionId: one.sessionId, what } }
  return [
    { title: sessions.titleOf(one) },
    { label: 'Open the results', icon: 'chart-line', keys: 'Enter', run: () => openResults(one) },
    { label: one.note ? 'Change the note' : 'Write a note', icon: 'note', keys: 'F2', run: write('note') },
    // Nobody has run in a rehearsal
    ...one.isRehearsal ? [] : [{ label: one.animal === null ? 'Say which animal it was' : 'Correct the name of the animal', icon: 'paw-print', run: write('animal') }],
    'rule',
    { label: 'Choose', icon: 'check', keys: 'Space', hint: 'for several at once', run: () => toggle(places.value.get(one.sessionId)!) },
    archiveItem(ids), ...one.isRehearsal ? [{ ...DELETE, keys: 'Delete', danger: true, run: () => ask(ids) }] : []
  ]
}

/** Why there is no line, in words */
const none = computed(() => {
  if (!library.isLoaded || found.value.length) return ''
  if (!library.records.length) return 'What runs or is rehearsed from now on is listed here, with the way to its data file.'
  if (!shown.value.length) return 'All that ran here is archived.'
  const others = isArchive.value ? 0 : sessionsFound(library.records, view.query, nameOf).length
  return `No session of \u201c${view.query}\u201d is kept here${others ? `, but ${others === 1 ? 'one is' : `${others} are`} archived` : ''}.`
})
</script>

<template>
  <TabTools>
    <div v-if="state.chosen.size" class="tools-of-chosen" data-key="chosen">
      <span class="how-many">{{ state.chosen.size }} chosen</span>
      <template v-if="size.width >= 1200">
        <Button :icon="isArchive ? 'arrow-u-up-left' : 'archive'" data-key="archive-chosen" @click="archive([...state.chosen])">{{ isArchive ? 'Bring back' : 'Archive' }}</Button>
        <Button icon="trash" kind="danger" :disabled="!canDelete(state.chosen)" :tip="canDelete(state.chosen) ? null : ONLY_REHEARSALS" data-key="discard-chosen" @click="ask([...state.chosen])">Delete</Button>
      </template>
      <template v-else>
        <IconButton :icon="isArchive ? 'arrow-u-up-left' : 'archive'" :label="isArchive ? 'Bring back' : 'Archive'" data-key="archive-chosen" @click="archive([...state.chosen])" />
        <IconButton icon="trash" :label="canDelete(state.chosen) ? 'Delete' : ONLY_REHEARSALS" :disabled="!canDelete(state.chosen)" data-key="discard-chosen" @click="ask([...state.chosen])" />
      </template>
      <IconButton icon="x" label="Choose none" keys="Escape" :icon-size="13" data-key="choose-none" @click="chooseNone" />
    </div>
    <button v-else-if="archived" type="button" class="filter" :class="{ 'is-on': isArchive }" :aria-pressed="isArchive" data-key="archived" data-keeps-focus @click="state.wantsArchive = !isArchive">Archived<i class="filter__count">{{ archived }}</i></button>
    <FindField v-model="view.query" label="Find" data-key="find" :found="found.length" @go="go(stop)" />
  </TabTools>
  <ListNews warnings-only />
  <Rows ref="rows" :label="isArchive ? 'Archived sessions' : 'Sessions'" class="sessions" :class="{ 'has-animals': hasAnimals, 'has-two-names': hasTwoNames, 'has-notes': hasNotes, 'is-choosing': state.chosen.size }" aria-multiselectable="true">
    <template #caption>
      <div class="row is-session is-caption">
        <span>Began</span><span>Experiment</span><span v-if="hasAnimals">Animal</span><span class="is-right">Lasted</span><span class="is-right">Trials</span><span class="is-right">Rewards</span><span class="is-right by-hand">By hand</span><span class="is-right">Water</span>
        <span v-if="hasNotes">Note</span><span class="file">Data file</span><span />
      </div>
    </template>
    <div v-if="found.length" class="lines" role="presentation" :style="{ height: `${found.length * LINE}px` }">
      <SessionRow
        v-for="{ one, i } in drawn" :key="one.sessionId" :style="{ transform: `translateY(${i * LINE}px)` }" :one="one" :name="nameOf(one)" :today="today" :is-open="isOpen(one)" :is-chosen="state.chosen.has(one.sessionId)"
        :is-asked="state.asked.includes(one.sessionId)" :has-animals="hasAnimals" :has-notes="hasNotes" :typing="state.typing?.sessionId === one.sessionId ? state.typing.what : null" :check="checkName" :items="itemsFor(one)"
        :tabindex="i === stop ? 0 : -1" :aria-posinset="i + 1" :aria-setsize="found.length"
        @click="onPress($event, i)" @keydown="onKey($event, i)" @focus="state.at = one.sessionId" @contextmenu.prevent="openMenu($event, one)" @tick="choose($event, i)" @show="showFile(one.dataFile!)" @type="(what, text) => type(one, what, text)" @typed="typed(one, $event, i)"
      />
    </div>
    <p v-if="none" class="rows__none">{{ none }}</p>
  </Rows>
  <SessionFoot @discard="discard" @keep="keep" @undo="thenGo(sessions.undo)" />
  <Menu v-if="menu" :items="itemsFor(menu.one)" :anchor="menu.anchor" :by-key="menu.byKey" label="What can be done with it" @close="menu = null" />
</template>

<style scoped>
/* A column that is not there takes no place */
.sessions { --animal: ; --hand: 56px; --note: ; --file: minmax(0, 1.2fr); }
.sessions.has-animals { --animal: 100px; }
.sessions.has-two-names { --animal: 124px; }
.sessions.has-notes { --note: minmax(0, 1fr); --file: minmax(0, 0.9fr); }
.sessions :deep(.row) { grid-template-columns: 118px minmax(220px, 1.2fr) var(--animal) 56px 44px 56px var(--hand) 72px var(--note) var(--file) 48px; }
/* The button at the end of the line has the name of the file, too */
@media (max-width: 1200px) {
  .sessions:is(.has-notes, .has-animals) { --file: ; }
  .sessions:is(.has-notes, .has-animals) :deep(.file) { display: none; }
  .sessions.has-notes { --hand: ; }
  .sessions.has-notes :deep(.by-hand) { display: none; }
}
.lines { position: relative; }
.sessions .lines > :deep(.row) { position: absolute; left: 0; right: 0; top: 0; }
/* Why a name cannot be taken lies over the lines below */
.sessions .lines > :deep(.row.is-typing) { z-index: 1; }
.sessions .lines > :deep(.row.is-session.is-ticked) { background: var(--blue-wash); }
.sessions .lines > :deep(.row.is-session.is-asked) { background: var(--red-wash); }
.sessions.is-choosing :deep(.tick) { opacity: 1; }
.tools-of-chosen { display: flex; align-items: center; gap: 2px; }
.how-many { padding-right: 8px; white-space: nowrap; color: var(--ink); }
.filter { flex: none; height: 24px; padding: 0 8px; border-radius: var(--radius-m); color: var(--ink-3); }
.filter:hover { background: var(--wash); color: var(--ink); }
.filter.is-on { background: var(--blue-wash); color: var(--blue); }
.filter__count { padding-left: 6px; font: var(--regular) var(--text-note)/20px var(--mono); }
</style>
