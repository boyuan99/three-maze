<script setup lang="ts">
// The list on the left of the World workspace: the worlds, and under them everything the one being
// edited holds, as the contents of a book. It is the other way to every thing in the 3D view: a line
// under the pointer lights up there, what is selected there is brought into view here.
//
// The lines are one flat array (./lines.ts); selecting (./picking.ts), dragging (./dragging.ts) and
// the menus (./menus.ts) work on it, and only the lines in view are on the page (src/ui/parts/LineList.vue).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { marksOf } from '../../app/marks.ts'
import { renameThing } from '../../app/names.ts'
import { isPlaced, parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { plural as count } from '../../core/words.ts'
import { useDesigner } from '../context.ts'
import { MATERIAL_DATA, useMaterialActions } from '../look/materialActions.ts'
import { wearersOf } from '../look/surfaces.ts'
import FindField from '../../../ui/parts/FindField.vue'
import LineList from '../../../ui/parts/LineList.vue'
import Menu from '../../../ui/parts/Menu.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import ContentsLine from './ContentsLine.vue'
import { createLineDrag } from './dragging.ts'
import { foldsOf, setOpen } from './folds.ts'
import { contentsLines, findLines, foldedUnder, linesToOpen, markOf } from './lines.ts'
import type { Line } from './lines.ts'
import { addMenu, emptyMenu, SECTION_ADD, startRenaming, thingMenu } from './menus.ts'
import { keyAction, meantBy, pressLine } from './picking.ts'
import WorldLines from './WorldLines.vue'

const ui = useDesigner()
const { bench, model, scope } = ui
const { doc } = model
const materials = useMaterialActions()

// ---- the lines ----

const query = ref('')
const finding = computed(() => query.value.trim() !== '')
const folds = computed(() => foldsOf(model, ui.worldId.value))
const lines = computed(() => finding.value ? findLines(scope.value, query.value) : contentsLines(scope.value, folds.value.value))
const marks = computed(() => marksOf(ui.problems.value, ui.worldId.value))
const chosen = computed(() => new Set(ui.selection.value))
/** Folded lines with something selected under them. */
const holding = computed(() => new Set(
  lines.value.filter(line => foldedUnder(scope.value, line).some(ref => chosen.value.has(ref))).map(line => line.key),
))
const list = ref<InstanceType<typeof LineList<Line>> | null>(null)
const ROW = 24
/** Under a line whose name is typed there may stand why it cannot be taken, in two lines at most. */
const REASON = 44
/** The title of a section stands apart from what is above it; the first, from the name of the world. */
const heightOf = (line: Line, index: number) => line.ref !== null ? ROW : index > 0 ? ROW + 12 : ROW + 6

const idOf = (key: string) => `line-${key.replace(':', '-')}`

// ---- the pointer ----

const over = ref<string | null>(null)
/** The thing under the pointer in the 3D view lights up here too. */
const pointed = computed(() => over.value === null ? ui.pointer.value?.ref ?? null : null)
const lineWith = (key: string | null | undefined) => lines.value.find(line => line.key === key) ?? null
const lineOf = (event: Event) => lineWith((event.target as HTMLElement).closest<HTMLElement>('[data-key]')?.dataset.key)
function onOver(event: PointerEvent): void {
  if (drag.state.value) return
  const line = lineOf(event)
  if (over.value === (line?.key ?? null)) return
  over.value = line?.key ?? null
  ui.viewport.value?.setHover(line?.ref && isPlaced(line.ref) ? line.ref : null)
}
function onLeave(): void {
  over.value = null
  ui.viewport.value?.setHover(null)
}

// ---- selecting ----

const cursor = ref<string | null>(null)
const keyed = ref(false)
let anchor: string | null = null
let own: readonly Ref[] | null = null
function select(refs: readonly Ref[]): void {
  doc.select(refs)
  own = doc.selection
}
function press(line: Line, how: { ctrl: boolean, shift: boolean }): void {
  const next = pressLine(lines.value, doc.selection, anchor, { key: line.key, ...how })
  anchor = next.anchor
  select(next.select)
}

const drag = createLineDrag(ui, () => {
  const element = list.value?.element
  if (!element) return null
  return { element, lines: () => lines.value, lineAt: y => list.value!.lineAt(y), open: key => setOpen(folds.value, [key], true) }
})
function onDown(event: PointerEvent): void {
  const line = lineOf(event)
  if (!line || (event.target as HTMLElement).closest('input')) return
  // What was being typed in a field belongs to the thing that is still selected
  if (document.activeElement instanceof HTMLElement && document.activeElement !== list.value?.element) document.activeElement.blur()
  keyed.value = false
  cursor.value = line.key
  if (event.button !== 0) return // of a right press the menu follows
  if (!line.ref) return toggle(line)
  const how = { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey }
  // One of several selected things: whether it is a press or the beginning of a drag shows later
  const waits = !how.ctrl && !how.shift && chosen.value.has(line.ref) && chosen.value.size > 1
  if (!waits) press(line, how)
  const click = () => { if (waits) press(line, how) }
  const movable = line.section === 'objects' && !finding.value && !how.ctrl && !how.shift
  if (movable) drag.down(event, line, waits ? doc.selection : [line.ref], click)
  else if (waits) click()
}
function toggle(line: Line): void {
  if (line.open !== null) setOpen(folds.value, [line.key], !line.open)
}
function onDouble(event: MouseEvent): void {
  const line = lineOf(event)
  if (line?.ref && !(event.target as HTMLElement).closest('input')) startRenaming(ui, line.ref)
}
function show(line: Line): void {
  if (!line.ref) return toggle(line)
  const { kind, id } = parseRef(line.ref)
  const refs = kind === 'material' ? wearersOf(ui.world.value, id).map(wearer => wearer.ref) : ui.selection.value.filter(isPlaced)
  if (refs.length) ui.viewport.value?.frame(refs)
}
function onKey(event: KeyboardEvent): void {
  if ((event.target as HTMLElement).closest('input')) return
  const page = Math.max(1, Math.floor((list.value?.element?.clientHeight ?? 300) / ROW) - 1)
  const action = keyAction(lines.value, cursor.value, event, page)
  if (!action) return
  event.preventDefault()
  event.stopPropagation()
  keyed.value = true
  switch (action.do) {
    case 'go': go(action.to, action.extend); break
    case 'fold': setOpen(folds.value, [action.key], action.open); break
    case 'all':
      // While finding, what was found; else the same as in the 3D view
      if (finding.value) select(lines.value.flatMap(line => line.ref && isPlaced(line.ref) ? [line.ref] : []))
      else ui.run('select-all')
      break
    case 'show': {
      const here = lineWith(cursor.value)
      if (here) show(here)
    }
  }
}
/** Coming here with the Tab key one sees where one is. */
function onFocus(event: FocusEvent): void {
  if (!(event.target as HTMLElement).matches(':focus-visible')) return
  keyed.value = true
  cursor.value ??= lines.value[0]?.key ?? null
}
function go(key: string, extend: boolean): void {
  const at = lines.value.findIndex(line => line.key === key), line = lines.value[at]
  if (!line) return
  cursor.value = key
  list.value?.show(at)
  if (line.ref) press(line, { ctrl: false, shift: extend })
}
/** The cursor's line went (deleted, folded away): the next key goes on from the same place. */
watch(lines, (now, before) => {
  // The pointer rests on a line that is no longer there
  if (over.value !== null && !lineWith(over.value)) onLeave()
  if (cursor.value === null || lineWith(cursor.value)) return
  const at = before.findIndex(line => line.key === cursor.value)
  cursor.value = now[Math.min(Math.max(0, at), now.length - 1)]?.key ?? null
})

/** Opens the groups a thing is in and scrolls to it. */
function reveal(refs: readonly Ref[]): void {
  if (!refs.length || finding.value) return
  const closed = linesToOpen(scope.value, refs).filter(key => lineWith(key)?.open !== true)
  if (closed.length) setOpen(folds.value, closed, true)
  const places = lines.value.flatMap((line, i) => line.ref && chosen.value.has(line.ref) ? [i] : [])
  if (places.length) void nextTick(() => list.value?.show(places[0]!))
}
watch(ui.selection, (now) => {
  if (now === own) return
  own = null
  anchor = now[0] ?? null
  cursor.value = now[0] ?? cursor.value
  reveal(now)
})
onMounted(() => reveal(ui.selection.value))

// ---- names, hiding, adding ----

watch(() => bench.renaming, async (target) => {
  if (!target || target.startsWith('world:') || target.startsWith('state:')) return
  const ref = target as Ref
  if (!chosen.value.has(ref) || !lineWith(ref)) query.value = ''
  if (!startRenaming(ui, ref)) return
  reveal([ref])
  await nextTick()
  list.value?.show(lines.value.findIndex(line => line.key === ref), REASON)
}, { immediate: true })
function named(): void {
  bench.renaming = null
  list.value?.element?.focus({ preventScroll: true })
}
const hide = (ref: Ref) => model.setHidden(meantBy(ref, doc.selection), !model.isHidden(ref))
const lock = (ref: Ref) => model.setLocked(meantBy(ref, doc.selection), !model.isLocked(ref))
function add(line: Line): void {
  const { tool } = SECTION_ADD[line.section]
  if (tool) ui.run(tool)
  else materials.addColour()
}

const menu = shallowRef<{ at: { x: number, y: number }, items: MenuItem[] } | null>(null)
function onMenu(event: MouseEvent): void {
  let line = lineOf(event), at = { x: event.clientX, y: event.clientY }
  // The menu key: it is about the line the keyboard is on
  const row = line ? null : list.value?.element?.querySelector('.is-cursor')
  if (row) {
    const box = row.getBoundingClientRect()
    line = lineWith(cursor.value)
    at = { x: box.left + 48, y: box.bottom }
  }
  if (!line) { menu.value = { at, items: emptyMenu(ui) }; return }
  if (!line.ref) return
  if (!chosen.value.has(line.ref)) press(line, { ctrl: false, shift: false })
  menu.value = { at, items: line.section === 'materials' ? materials.menu(line.name) : thingMenu(ui) }
}

// ---- a material dropped on a line, or dragged from one ----

const wears = ref<string | null>(null)
function onMaterialStart(event: DragEvent): void {
  const line = lineOf(event)
  if (line?.section !== 'materials' || !line.ref) return
  event.dataTransfer!.setData(MATERIAL_DATA, line.name)
  event.dataTransfer!.effectAllowed = 'copy'
}
function onMaterialOver(event: DragEvent): void {
  if (!event.dataTransfer?.types.includes(MATERIAL_DATA)) return
  const line = lineOf(event)
  wears.value = line?.section === 'objects' && line.ref ? line.key : null
  if (!wears.value) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
}
function onMaterialDrop(event: DragEvent): void {
  const material = event.dataTransfer?.getData(MATERIAL_DATA)
  const target = wears.value as Ref | null
  wears.value = null
  if (!material || !target) return
  event.preventDefault()
  ui.setMaterial(meantBy(target, doc.selection), material)
}

// ---- looking for something ----

/** From the field on to what was found; Enter shows it in the view and stays in the field. */
function toFirst(key: 'ArrowDown' | 'Enter'): void {
  const first = lines.value.find(line => line.ref)
  if (!first) return
  if (key === 'ArrowDown') list.value?.element?.focus({ preventScroll: true })
  go(first.key, false)
  keyed.value = true
  if (key === 'Enter') show(first)
}
watch(query, () => { list.value?.element?.scrollTo({ top: 0 }) })
watch(ui.worldId, () => { query.value = '' })
// The first world of another experiment may have the same name
onBeforeUnmount(model.subscribe(({ topic }) => { if (topic === 'opened') query.value = '' }))
onBeforeUnmount(() => {
  drag.cancel()
  ui.viewport.value?.setHover(null)
})

// ---- while dragging ----

// The view does not light up what the pointer passes then, but the group the things would come into
watch(() => drag.state.value === null, onLeave)
watch(() => {
  const change = drag.state.value?.change
  return change && 'into' in change ? change.into : null
}, group => ui.viewport.value?.setHover(group === null ? null : `object:${group}`))
const dropLine = computed(() => {
  const state = drag.state.value
  if (!state || state.drop?.kind !== 'between' || state.problem) return null
  const first = lines.value.findIndex(line => line.section === 'objects') + 1
  return { top: list.value?.startOf(first + state.drop.gap) ?? 0, depth: state.drop.depth }
})
const dragOf = (line: Line) => {
  if (wears.value !== null) return line.key === wears.value ? 'target' as const : null
  const state = drag.state.value
  if (!state || !line.ref) return null
  if (state.refs.includes(line.ref)) return 'moved' as const
  return state.drop?.kind === 'into' && !state.problem && line.ref === `object:${state.drop.parent}` ? 'target' as const : null
}
const inHand = computed(() => {
  const state = drag.state.value
  if (!state) return null
  const { refs, drop, change, problem, at } = state
  const what = refs.length === 1 ? parseRef(refs[0]!).id : count(refs.length, 'thing')
  const where = problem || (!drop ? '' : !change ? 'here' : 'into' in change ? `into ${change.into}` : `out of ${change.outOf}`)
  // Below the pointer, and above it at the foot of the window
  const top = at.y + 40 < innerHeight ? at.y + 12 : at.y - 34
  return { what, where, bad: problem !== '', style: { left: `${at.x + 14}px`, top: `${top}px` } }
})
</script>

<template>
  <nav class="contents" aria-label="Contents of the world">
    <FindField v-model="query" :label="`Find in ${ui.worldId.value}`" :found="lines.length" :asked="bench.finding" @go="toFirst">
      <MenuButton :items="addMenu(ui, materials)" label="Add something" icon="plus" />
    </FindField>
    <WorldLines />
    <LineList
      ref="list" :items="lines" :key-of="line => line.key" :height-of="heightOf" :foot="bench.renaming ? REASON : 16"
      :class="{ 'is-dragging': inHand }" role="tree" tabindex="0"
      aria-multiselectable="true" :aria-label="`Contents of ${ui.worldId.value}`"
      :aria-activedescendant="keyed && cursor ? idOf(cursor) : undefined"
      @focus="onFocus" @blur="keyed = false" @keydown="onKey"
      @pointerdown="onDown" @pointerover="onOver" @pointerleave="onLeave" @dblclick="onDouble" @contextmenu.prevent="onMenu"
      @dragstart="onMaterialStart" @dragover="onMaterialOver" @dragleave="wears = null" @drop="onMaterialDrop" @dragend="wears = null"
    >
      <template #default="{ item: line }">
        <div
          :id="idOf(line.key)" class="contents__line" :class="{ 'is-title': line.ref === null }" :data-key="line.key"
          :draggable="line.section === 'materials' && line.ref !== null ? true : undefined"
        >
          <ContentsLine
            :line="line" :scope="scope" :selected="line.ref !== null && chosen.has(line.ref)" :holds="holding.has(line.key)"
            :hidden="line.ref !== null && ui.isHidden(line.ref)" :locked="line.ref !== null && ui.isLocked(line.ref)" :mark="markOf(scope, line, marks)"
            :hovered="!inHand && over === line.key" :pointed="!inHand && line.ref !== null && pointed === line.ref"
            :cursor="keyed && cursor === line.key" :renaming="line.ref !== null && bench.renaming === line.ref" :drag="dragOf(line)"
            @fold="toggle(line)" @hide="hide(line.ref!)" @lock="lock(line.ref!)" @add="add(line)" @named="named"
            @rename="text => renameThing(ui, line.ref!, text)"
          />
        </div>
      </template>
      <template #over>
        <div v-if="dropLine" class="drop" :style="{ top: `${dropLine.top}px`, '--depth': dropLine.depth }" />
      </template>
      <template #foot>
        <p v-if="finding && !lines.length" class="contents__none">Nothing here has “{{ query.trim() }}” in its name.</p>
      </template>
    </LineList>
    <div v-if="inHand" class="hand" :class="{ 'is-bad': inHand.bad }" :style="inHand.style">
      <b>{{ inHand.what }}</b><span v-if="inHand.where">{{ ` ${inHand.where}` }}</span>
    </div>
    <Menu v-if="menu" :items="menu.items" :anchor="menu.at" label="What to do with it" @close="menu = null" />
  </nav>
</template>

<style scoped>
.contents { flex: 1; display: flex; flex-direction: column; min-height: 0; }
/* The list puts its classes on the part that scrolls, which is not its root */
.contents :deep(.is-dragging) { cursor: grabbing; }
.contents__line.is-title { height: 100%; display: flex; flex-direction: column; justify-content: flex-end; }
.contents__none {
  padding: 0 var(--gutter) 8px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); overflow-wrap: anywhere;
}
.drop {
  position: absolute; z-index: 2; left: calc(var(--gutter) + var(--depth) * 14px - 4px); right: 8px; height: 2px; margin-top: -1px;
  background: var(--blue); pointer-events: none;
}
.drop::before {
  content: ''; position: absolute; left: -5px; top: -2px; width: 6px; height: 6px; border-radius: 3px; background: var(--page);
  box-shadow: inset 0 0 0 1.5px var(--blue);
}
.hand {
  position: fixed; z-index: 70; display: flex; gap: 6px; max-width: 320px; padding: 4px 8px; border: 1px solid var(--rule-firm);
  border-radius: var(--radius-m); background: var(--plate); box-shadow: var(--shadow);
  font-size: var(--text-label); line-height: 16px; color: var(--ink-3); pointer-events: none;
}
.hand b { font-weight: var(--medium); color: var(--ink); white-space: nowrap; }
.hand.is-bad span { color: var(--red); }
</style>
