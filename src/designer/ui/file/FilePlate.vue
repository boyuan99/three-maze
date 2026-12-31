<script setup lang="ts">
// The experiment as text, to read and to write. What one writes in is an ordinary text area without a
// colour of its own, so that the caret, the selection, input methods and the clipboard are the
// system's; the printed text lies exactly over it, only as many lines of it as the window shows, and
// what marks whole lines lies under it. All three scroll as one page.
//
// What the text means for the experiment, undo included, is in ./writing.ts and ./session.ts.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useDesigner } from '../context.ts'
import Icon from '../../../ui/parts/Icon.vue'
import MarkTag from '../../../ui/parts/MarkTag.vue'
import { vWhole } from '../../../ui/whole.ts'
import { vTip } from '../../../ui/tip.ts'
import { editShown, toShown, toWhole } from './folded.ts'
import type { Change } from './folded.ts'
import { SINCE } from '../../app/savedVersion.ts'
import { lineAt, lineText } from './scan.ts'
import { useFileSession } from './session.ts'
import type { TextMark } from './session.ts'
import { decorate, tokensOf } from './tokens.ts'
import type { Stretch } from './tokens.ts'
import { COMPOSING } from './writing.ts'

const LINE = 20
const ABOVE = 12
/** Lines drawn beyond the edges of the window. */
const SPARE = 8

const ui = useDesigner()
const session = useFileSession()
const {
  shown, scan, caret, marks, firstError, diff, since, folds, folded, selected, found, foundAt, broken, foreign, setAside, place,
} = session

const scroller = ref<HTMLElement | null>(null)
const area = ref<HTMLTextAreaElement | null>(null)
const view = ref({ top: 0, height: 800 })
let composing = false

// ---- the lines that show ----
const count = computed(() => shown.value.starts.length)
const pageHeight = computed(() => `${count.value * LINE + 2 * ABOVE}px`)
/** Width of the longest line, in characters; a sign of a wide script counts as two. */
const columns = computed(() => {
  const { text, starts } = shown.value
  let most = 0
  for (let i = 0; i < starts.length; i++) most = Math.max(most, (starts[i + 1] ?? text.length + 1) - starts[i]! - 1)
  // eslint-disable-next-line no-control-regex
  return /[^\u0000-\u024f]/.test(text) ? 2 * most : most
})
const caretLine = computed(() => lineAt(scan.value, caret.value.to))
const markAt = computed(() => {
  const byLine = new Map<number, TextMark[]>()
  for (const mark of marks.value) {
    const line = lineAt(scan.value, mark.from)
    byLine.set(line, [...byLine.get(line) ?? [], mark])
  }
  return byLine
})
const isSelected = (line: number) => selected.value.some(([first, last]) => first <= line && line <= last)
/** What is wrong in the line that begins at `start`: from where the value begins, on its first line. */
const wrongIn = (remarks: readonly TextMark[], start: number, length: number): Stretch[] =>
  remarks.filter(mark => mark.severity === 'error').map(({ from, to }) => {
    const first = Math.min(from - start, Math.max(0, length - 1))
    return { from: first, to: Math.max(first + 1, Math.min(to - start, length)) }
  })
/** Everything there is to show of one line, by its place among those that are not folded away. */
function rowAt(index: number) {
  const s = scan.value, line = shown.value.lines?.[index] ?? index, start = s.starts[line]!, { length } = lineText(s, line)
  const matches = found.value.flatMap(({ from, to }, n) =>
    from < start + length && to > start ? [{ from: from - start, to: to - start, here: n === foundAt.value }] : [])
  const until = folds.value.get(line), remarks = markAt.value.get(line) ?? []
  return {
    line, top: `${ABOVE + index * LINE}px`, until, isFolded: until !== undefined && folded.value.has(line),
    pieces: decorate(tokensOf(s, line), wrongIn(remarks, start, length), matches),
    isSelected: isSelected(line), isChanged: diff.value.changed.has(line), isShort: diff.value.removed.has(line),
    mark: remarks[0] ?? null, remarks: remarks.map(remark => remark.message).join('\n'),
    // While the text cannot be read, what is wrong stands behind the line itself
    lens: broken.value ? remarks[0]?.message.replace(/^Line \d+(, column \d+)?: /, '') ?? '' : '',
  }
}
const rows = computed(() => {
  const { top, height } = view.value
  const first = Math.max(0, Math.floor((top - ABOVE) / LINE) - SPARE)
  const last = Math.min(count.value, Math.ceil((top + height) / LINE) + SPARE)
  return Array.from({ length: Math.max(0, last - first) }, (_, i) => rowAt(first + i))
})
/** What a fold hides, in a few words. */
function hidden(line: number, until: number): string {
  const { text, starts } = scan.value
  const id = /"id": "([^"]+)"/.exec(text.slice(starts[line], starts[until]))?.[1]
  return `${id ? `${id}, ` : ''}${until - line - 1} lines`
}

// ---- writing ----
const whole = (offset: number) => toWhole(shown.value, offset)
/** What is selected, in the order of the text, whichever way it was. */
function selection(): { from: number, to: number } {
  const { from, to } = caret.value
  return { from: Math.min(from, to), to: Math.max(from, to) }
}
const indentOf = (line: number) => /^ */.exec(lineText(scan.value, line))![0]
/** The text area shows what the session says; it is touched only where the two differ. */
function lay(): void {
  const el = area.value
  if (!el || composing) return
  if (el.value !== shown.value.text) el.value = shown.value.text
  const [from, to] = [toShown(shown.value, selection().from), toShown(shown.value, selection().to)]
  if (el.selectionStart === from && el.selectionEnd === to) return
  el.setSelectionRange(from, to, caret.value.from > caret.value.to ? 'backward' : 'forward')
}
function onInput(event: Event): void {
  const el = area.value!, { inputType = 'other' } = event as InputEvent
  const change = editShown(shown.value, el.value, el.selectionStart)
  if (!change) {
    // Only the line end in front of a fold was deleted: open it instead of deleting what it hides
    const line = lineAt(scan.value, whole(Math.min(el.selectionStart, shown.value.text.length)))
    session.toggleFold(line)
    void nextTick(lay)
    return
  }
  const isTyped = /^insert(Text|CompositionText)$/.test(inputType), typed = /\s$/.test(change.by) ? 'space' : 'insert'
  write(change, composing ? COMPOSING : isTyped ? typed : inputType)
}
function onCompose(): void {
  composing = true
}
/** An input method has put in what was chosen: only now it is read. */
function onComposed(event: CompositionEvent): void {
  composing = false
  onInput(event)
  session.writing.settle()
}
function write(change: Change, burst: string, at = change.from + change.by.length): void {
  session.type(change, { from: at, to: at }, burst)
}
/** Puts text in place of the selection, as if it had been typed. */
function insert(text: string, burst: string, back = 0): void {
  const { from, to } = selection()
  write({ from, to, by: text }, burst, from + text.length - back)
  void nextTick(() => bringIntoView(caret.value.to))
}
/** A new line begins where the one before did, one step further in after an open bracket. */
function newLine(): void {
  const { text, starts } = scan.value, { from, to } = selection()
  const before = text.slice(starts[lineAt(scan.value, from)], from)
  const after = text.slice(to, starts[lineAt(scan.value, to) + 1] ?? text.length)
  const indent = /^ */.exec(before)![0], opens = /[{[]\s*$/.test(before), closes = /^\s*[}\]]/.test(after)
  if (opens && closes) insert(`\n${indent}  \n${indent}`, 'line', indent.length + 1)
  else insert(`\n${indent}${opens ? '  ' : ''}`, 'line')
}

/** A closing bracket that begins a line goes under the line that opened it. */
function closeLine(bracket: string): boolean {
  const { text, starts, inside, containers } = scan.value, { from, to } = caret.value
  const line = lineAt(scan.value, from), around = inside[line]!
  if (from !== to || around < 0 || text.slice(starts[line], from).trim() !== '') return false
  const indent = indentOf(lineAt(scan.value, containers[around]!.open))
  write({ from: starts[line]!, to, by: indent + bracket }, 'insert')
  return true
}

function onSelect(): void {
  const el = area.value
  if (!el || composing || document.activeElement !== el || el.value !== shown.value.text) return
  const [from, to] = [whole(el.selectionStart), whole(el.selectionEnd)]
  session.setCaret(el.selectionDirection === 'backward' ? { from: to, to: from } : { from, to })
}
/** What was selected across a fold is copied with what the fold hides. */
function onCopy(event: ClipboardEvent, cut: boolean): void {
  const { from, to } = selection()
  if (!shown.value.lines || from === to) return
  event.preventDefault()
  event.clipboardData?.setData('text/plain', scan.value.text.slice(from, to))
  if (cut) write({ from, to, by: '' }, 'cut')
}
/** A page of lines up or down: the text area itself has no window to turn pages by. */
function turnPage(by: 1 | -1, extend: boolean): void {
  const at = toShown(shown.value, caret.value.to), line = lineAt(shown.value, at)
  const page = Math.max(1, Math.floor(view.value.height / LINE) - 2)
  const next = Math.max(0, Math.min(count.value - 1, line + by * page)), { starts, text } = shown.value
  const offset = whole(Math.min(starts[next]! + at - starts[line]!, (starts[next + 1] ?? text.length + 1) - 1))
  session.setCaret({ from: extend ? caret.value.from : offset, to: offset })
  scroller.value!.scrollTop += by * page * LINE
}

const find = () => {
  ui.bench.panels.tree = true
  void nextTick(() => {
    const field = document.querySelector<HTMLInputElement>('[data-find-in-file]')
    field?.focus()
    field?.select()
  })
}
function undo(again: boolean): void {
  if (again) session.writing.redo()
  else session.writing.undo()
  void nextTick(() => bringIntoView(caret.value.to))
}
function onKey(event: KeyboardEvent): void {
  if (event.isComposing) return
  const control = event.ctrlKey || event.metaKey, key = event.key.toLowerCase()
  if (control && !event.altKey && (key === 'z' || key === 'y')) undo(key === 'y' || event.shiftKey)
  else if (event.key === 'Enter' && !control && !event.altKey) newLine()
  else if ((event.key === '}' || event.key === ']') && !control && closeLine(event.key)) void nextTick(lay)
  else if (event.key === 'F12') session.follow()
  else if (event.key === 'PageDown' && !control) turnPage(1, event.shiftKey)
  else if (event.key === 'PageUp' && !control) turnPage(-1, event.shiftKey)
  else if (control && event.shiftKey && event.code === 'BracketLeft') foldHere(true)
  else if (control && event.shiftKey && event.code === 'BracketRight') foldHere(false)
  else {
    // A shortcut of the page (saving, walking) must find what was typed a moment ago
    if (control || event.altKey) session.writing.settle()
    return
  }
  event.preventDefault()
  event.stopPropagation()
}
/**
 * Finding works wherever the focus is, as long as nothing lies over the page, and so does undo in its
 * way: heard before the shortcuts of the page, which know nothing of text that cannot be read yet.
 */
function onPageKey(event: KeyboardEvent): void {
  if (ui.bench.dialog || ui.bench.palette || ui.question.value) return
  const control = (event.ctrlKey || event.metaKey) && !event.altKey, key = event.key.toLowerCase()
  const isUndo = control && (key === 'z' || key === 'y')
  if (control && !event.shiftKey && key === 'f') find()
  else if (event.key === 'F3') session.findNext(event.shiftKey ? -1 : 1)
  else if (isUndo && event.target !== area.value && session.pending.value) undo(key === 'y' || event.shiftKey)
  else return
  event.preventDefault()
  event.stopPropagation()
}
/** Folds the innermost object the caret is in, or opens the fold it stands at. */
function foldHere(on: boolean): void {
  const line = caretLine.value
  if (!on) {
    if (folded.value.has(line)) session.toggleFold(line)
    return
  }
  const around = [...folds.value].filter(([first, last]) => !folded.value.has(first) && first <= line && line <= last).at(-1)
  if (!around) return
  const [first, last] = around, end = scan.value.starts[first + 1]! - 1
  session.toggleFold(first)
  if (line > first && line < last) session.setCaret({ from: end, to: end })
}

// ---- the window on the text ----
function onScroll(): void {
  const el = scroller.value
  if (el) view.value = { top: el.scrollTop, height: el.clientHeight }
}
const topOf = (offset: number) => ABOVE + lineAt(shown.value, toShown(shown.value, offset)) * LINE
/** Scrolls as little as it takes, or brings the line to the middle if it was far away. */
function bringIntoView(offset: number, middle = false): void {
  const el = scroller.value
  if (!el) return
  const y = topOf(offset)
  if (y < el.scrollTop + LINE || y + 2 * LINE > el.scrollTop + el.clientHeight) {
    el.scrollTop = middle ? y - el.clientHeight / 3 : y < el.scrollTop + LINE ? y - LINE : y + 2 * LINE - el.clientHeight
  }
  onScroll()
}
watch(session.reveal, async ({ offset, focus }) => {
  await nextTick()
  lay()
  bringIntoView(offset, true)
  if (focus) area.value?.focus({ preventScroll: true })
})
watch([shown, caret], lay, { flush: 'post' })

const observer = new ResizeObserver(() => requestAnimationFrame(() => {
  if (!scroller.value) return
  const { top, height } = view.value, y = topOf(caret.value.to), wasSeen = y >= top && y < top + height
  onScroll()
  // A remark that appears under the text does not cover the line being written
  if (wasSeen && document.activeElement === area.value) bringIntoView(caret.value.to)
}))
onMounted(() => {
  lay()
  observer.observe(scroller.value!)
  // Where one was, or at what was chosen meanwhile in another workspace
  const [chosen] = selected.value
  if (chosen && !isSelected(caretLine.value)) session.goToOffset(scan.value.starts[chosen[0]]! + indentOf(chosen[0]).length)
  if (firstError.value) session.goToOffset(firstError.value.from)
  bringIntoView(caret.value.to, true)
  area.value!.focus({ preventScroll: true })
  document.addEventListener('selectionchange', onSelect)
  addEventListener('keydown', onPageKey, true)
})
onBeforeUnmount(() => {
  observer.disconnect()
  document.removeEventListener('selectionchange', onSelect)
  removeEventListener('keydown', onPageKey, true)
})

// ---- what the foot says ----
const at = computed(() => {
  const line = caretLine.value, { from, to } = caret.value
  return { line: line + 1, column: to - scan.value.starts[line]! + 1, chosen: Math.abs(to - from) }
})
/** For a button that goes with the error it is about: the keyboard goes on in the text, and Ctrl+Z takes back what was done. */
function act(work: () => void): void {
  work()
  area.value!.focus({ preventScroll: true })
}
</script>

<template>
  <section class="text" aria-label="The experiment as text">
    <div v-if="setAside !== null" class="notice">
      <span class="notice__said">
        The experiment was changed while this text could not be read. What you had typed is kept.
      </span>
      <span class="notice__does">
        <button type="button" class="link" @click="session.writing.bringBack()">Bring it back</button>
        <button type="button" class="notice__quiet" @click="session.writing.dropSetAside()">Drop it</button>
      </span>
    </div>
    <div ref="scroller" class="text__window" @scroll.passive="onScroll">
      <div class="text__page" :style="{ height: pageHeight, '--columns': columns }">
        <div class="text__under" aria-hidden="true">
          <i v-for="row in rows.filter(r => r.isSelected)" :key="row.line" :style="{ top: row.top }" />
        </div>
        <textarea
          ref="area" class="text__area" :style="{ height: pageHeight }" aria-label="The experiment as text"
          wrap="off" spellcheck="false" autocomplete="off" autocapitalize="off"
          @input="onInput" @keydown="onKey" @blur="session.writing.settle()" @compositionstart="onCompose" @compositionend="onComposed"
          @click="$event.ctrlKey || $event.metaKey ? session.follow() : undefined"
          @copy="onCopy($event, false)" @cut="onCopy($event, true)"
        />
        <div class="text__over" aria-hidden="true">
          <div v-for="row in rows" :key="row.line" class="line" :class="{ 'is-selected': row.isSelected }" :style="{ top: row.top }">
            <span
              v-for="piece in row.pieces" :key="piece.at"
              :class="[`j-${piece.kind}`, piece.match && `is-${piece.match}`, { 'is-wrong': piece.wrong }]"
            >{{ piece.text }}</span>
            <button
              v-if="row.isFolded" type="button" class="line__hidden" tabindex="-1" @click="session.toggleFold(row.line)"
            >{{ hidden(row.line, row.until!) }}</button>
            <span v-if="row.lens" class="line__lens">{{ row.lens }}</span>
          </div>
        </div>
        <div class="gutter">
          <div
            v-for="row in rows" :key="row.line" class="gutter__row" :style="{ top: row.top }"
            :class="{ 'is-selected': row.isSelected, 'is-here': row.line === caretLine }"
          >
            <button
              v-if="row.mark" v-tip="{ text: row.remarks, side: 'right' }" type="button" class="gutter__mark" tabindex="-1"
              :aria-label="row.remarks" @click="session.goToOffset(row.mark.from, { focus: true })"
            >
              <MarkTag :severity="row.mark.severity" :number="row.mark.number" />
            </button>
            <span class="gutter__number">{{ row.line + 1 }}</span>
            <button
              v-if="row.until !== undefined" type="button" class="gutter__fold" :class="{ 'is-folded': row.isFolded }"
              tabindex="-1" :aria-label="row.isFolded ? 'Open' : 'Fold'" @click="session.toggleFold(row.line)"
            >
              <Icon :name="row.isFolded ? 'caret-right' : 'caret-down'" :size="10" />
            </button>
            <i v-if="row.isChanged" v-tip="{ text: `Changed ${SINCE[since]}`, side: 'right' }" class="gutter__changed" />
            <i
              v-else-if="row.isShort" v-tip="{ text: `Something was taken out here ${SINCE[since]}`, side: 'right' }"
              class="gutter__taken"
            />
          </div>
        </div>
      </div>
    </div>
    <footer class="text__foot">
      <div v-if="firstError" class="notice is-bad" role="status">
        <span class="notice__said">
          <MarkTag severity="error" :number="firstError.number" />
          <span v-whole class="notice__words clip">{{ firstError.message }}</span>
        </span>
        <span class="notice__does">
          <button v-if="firstError.repair" type="button" class="link" @click="act(firstError.repair.run)">
            {{ firstError.repair.label }}
          </button>
          <button
            v-if="foreign?.kind !== 'other'" type="button" class="notice__quiet"
            @click="session.goToOffset(firstError.from, { focus: true })"
          >
            Show
          </button>
          <button
            v-if="!foreign" v-tip="'The other workspaces show it, and it is what is saved'" type="button" class="notice__quiet"
            @click="act(session.writing.revert)"
          >
            Back to the readable version
          </button>
        </span>
      </div>
      <div class="caption">
        <span>Line <b>{{ at.line }}</b></span><span class="caption__column">Column <b>{{ at.column }}</b></span>
        <span v-if="at.chosen"><b>{{ at.chosen }}</b> {{ at.chosen === 1 ? 'character' : 'characters' }}</span>
        <span v-else-if="place" v-whole class="caption__place clip"><b>{{ place }}</b></span>
        <span class="caption__push" />
        <button
          v-if="session.untidy.value" v-tip="'Writes the text as it will be saved'" type="button" class="caption__button"
          @click="session.writing.tidy()"
        >
          Tidy the text
        </button>
        <button type="button" class="caption__button" @click="session.foldAll(!folded.size)">
          {{ folded.size ? 'Open all' : 'Fold all' }}
        </button>
        <span class="caption__lines"><b>{{ scan.starts.length }}</b> {{ scan.starts.length === 1 ? 'line' : 'lines' }}</span>
        <template v-if="!foreign">
          <span class="caption__more">Format <b>{{ ui.file.value.version }}</b></span>
          <span class="caption__more">Unit <b>{{ ui.file.value.units.length }}</b></span>
        </template>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.text {
  --gutter-width: 92px; --letters: var(--regular) var(--text-figure)/20px var(--mono); container-type: inline-size; display: flex;
  flex-direction: column; flex: 1; min-width: 0; min-height: 0; background: var(--plate);
}
.text__window { flex: 1; min-height: 0; overflow: auto; scroll-padding: 20px 24px 20px calc(var(--gutter-width) + 16px); }
.text__window::-webkit-scrollbar { width: 6px; height: 6px; }
.text__window::-webkit-scrollbar-thumb { border-radius: 3px; background: transparent; }
.text__window:hover::-webkit-scrollbar-thumb { background: var(--rule-firm); }
.text__window::-webkit-scrollbar-corner { background: none; }
.text__page { position: relative; min-width: calc(100%); width: max-content; font: var(--letters); }
.text__page::before { content: ''; display: block; height: 0; width: calc(var(--gutter-width) + var(--columns) * 1ch + 48px); }
.text__area, .line {
  font: var(--letters); font-variant-ligatures: none; font-feature-settings: 'liga' 0, 'calt' 0; letter-spacing: 0;
  tab-size: 2; white-space: pre; text-rendering: auto;
}
.text__area {
  position: absolute; z-index: 1; left: var(--gutter-width); top: 0; right: 0; overflow: hidden; resize: none;
  padding: 12px 24px 12px 0; color: transparent; caret-color: var(--ink); outline: none; background: none;
}
.text__area:focus-visible { outline: none; }
.text__area::selection { background: color-mix(in srgb, var(--blue) 26%, transparent); color: transparent; }
.text__under i { position: absolute; left: 0; right: 0; height: 20px; background: var(--blue-wash); }
.text__over { position: absolute; z-index: 2; left: var(--gutter-width); top: 0; pointer-events: none; }
.line { position: absolute; left: 0; height: 20px; }
.j-key, .j-mark { color: var(--ink-3); }
.j-name { font-weight: var(--semibold); color: var(--ink); }
.j-text, .j-number, .j-word, .j-other { color: var(--ink); }
.line.is-selected .j-name { color: var(--blue); }
.is-wrong { text-decoration: underline wavy var(--red) 1px; text-underline-offset: 3px; text-decoration-skip-ink: none; }
.is-match { border-radius: 2px; box-shadow: 0 0 0 1px var(--tick); }
.is-found { border-radius: 2px; box-shadow: 0 0 0 1.5px var(--blue); background: var(--blue-wash); color: var(--blue); }
.line__hidden {
  margin-left: 8px; padding: 0 6px; border-radius: var(--radius-s); background: var(--wash);
  font: var(--regular) var(--text-note)/16px var(--sans); color: var(--ink-3); pointer-events: auto;
}
.line__hidden:hover { background: var(--press); color: var(--ink); }
.line__lens { padding-left: 24px; font: var(--regular) var(--text-label)/20px var(--sans); color: var(--red); }

/* Stays at the left while long lines scroll sideways */
.gutter { position: sticky; z-index: 3; left: 0; width: var(--gutter-width); height: 0; }
.gutter__row { position: absolute; left: 0; width: var(--gutter-width); height: 20px; background: var(--plate); }
.gutter__row.is-selected { background: var(--blue-wash); }
.gutter__mark { position: absolute; left: 12px; top: 2px; }
.gutter__number { position: absolute; right: 32px; font: var(--regular) 11px/20px var(--mono); color: var(--ink-3); }
.gutter__row.is-here .gutter__number { color: var(--ink); font-weight: var(--medium); }
.gutter__row.is-selected .gutter__number { color: var(--blue); }
.gutter__fold {
  position: absolute; right: 12px; top: 0; display: grid; place-items: center; width: 18px; height: 20px;
  border-radius: var(--radius-s); color: var(--ink-3); opacity: 0;
}
.gutter:hover .gutter__fold, .gutter__fold.is-folded { opacity: 1; }
.gutter__fold:hover { background: var(--wash); color: var(--ink); }
.gutter__changed { position: absolute; left: 0; top: 0; width: 3px; height: 20px; background: var(--ink); }
.gutter__taken { position: absolute; left: 0; top: -2px; width: 8px; height: 3px; background: var(--ink); }

/* Messages stand above it */
.text__foot { anchor-name: --foot; flex: none; }
/* What there is to do about it goes under the words where the line is too short for both */
.notice {
  display: flex; flex-wrap: wrap; align-items: center; gap: 2px 14px; flex: none; min-height: 34px; padding: 6px 20px;
  border-bottom: 1px solid var(--rule); background: var(--page); font-size: var(--text-label); color: var(--ink-2);
}
.notice.is-bad { border-top: 1px solid var(--rule); border-bottom: 0; }
.notice__said { display: flex; align-items: center; gap: 14px; min-width: 0; max-width: 100%; margin-right: auto; text-wrap: pretty; }
.notice__words { min-width: 0; }
.notice__does { display: flex; flex-wrap: wrap; gap: 2px 14px; max-width: 100%; }
/* As far in as the words */
.is-bad .notice__does { padding-left: 30px; }
.notice .link { flex: none; font-weight: var(--medium); }
.notice__quiet { flex: none; color: var(--ink-3); }
.notice__quiet:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
.caption {
  display: flex; align-items: center; gap: 20px; flex: none; height: var(--caption); padding: 0 20px;
  border-top: 1px solid var(--rule); font-size: var(--text-label); color: var(--ink-3); white-space: nowrap;
}
.caption b { font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-2); }
.caption__push { flex: 1; }
.caption__button { height: 22px; padding: 0 6px; margin: 0 -6px; border-radius: var(--radius-s); color: var(--ink-3); }
.caption__button:hover { background: var(--wash); color: var(--ink); }
/* What gives way first in a narrow plate stands in the text, too */
@container (max-width: 640px) { .caption__more { display: none; } }
@container (max-width: 440px) { .caption__lines, .caption__place { display: none; } }
@container (max-width: 250px) { .caption__column { display: none; } }
</style>
