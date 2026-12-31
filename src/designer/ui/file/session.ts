// The File workspace's text as its three parts share it (list, plate, data sheet): the reactive side
// of ./writing.ts, with what follows from the text: lines, folds, marks, the thing the caret is in,
// what is searched for, and what has changed since the last save. One per designer; it keeps the text,
// the folds and the place while another workspace is open.
import { computed, effectScope, onBeforeUnmount, shallowRef, watch } from 'vue'
import type { ComputedRef, ShallowRef } from 'vue'
import { applyPatch, formatExperiment, parseExperimentText } from '../../../experiment/index.ts'
import type { PatchOperation } from '../../../experiment/diagnostics.ts'
import type { Diagnostic, ExperimentFile } from '../../../experiment/index.ts'
import { pointerOf, refAtPointer } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { useDesigner } from '../context.ts'
import type { DesignerUi } from '../context.ts'
import { useProblemActions } from '../problems/actions.ts'
import type { Repair } from '../world/repairs.ts'
import { changesBetween } from './changes.ts'
import type { Difference } from './changes.ts'
import { diffLines } from './diff.ts'
import { foreignText } from './foreign.ts'
import type { Foreign } from './foreign.ts'
import { referenceAt } from './meaning.ts'
import type { Reference } from './meaning.ts'
import { fold, movedBy, moveFolds } from './folded.ts'
import type { Change, Shown } from './folded.ts'
import type { SavedVersion } from '../../app/savedVersion.ts'
import { foldsOf, lineAt, lineText, scan, unclosed } from './scan.ts'
import type { Scan } from './scan.ts'
import { findAll, nextFound } from './search.ts'
import type { Found } from './search.ts'
import { settledProblems } from './settled.ts'
import { createWriting } from './writing.ts'
import type { Caret, Reading, Writing } from './writing.ts'

/** A remark about a place in the text. */
export interface TextMark {
  /** Its number in the list of problems, or among the errors of the text being written. */
  number: number
  severity: Diagnostic['severity']
  message: string
  repair: Repair | null
  /** What it is about, as a JSON Pointer; null in text that cannot be read. */
  pointer: string | null
  /** Offsets in the text. */
  from: number
  to: number
}

export interface FileSession {
  writing: Writing
  caret: ComputedRef<Caret>
  reading: ComputedRef<Reading>
  /** The text cannot be read as an experiment; everything else shows the last one that could. */
  broken: ComputedRef<boolean>
  pending: ComputedRef<boolean>
  setAside: ComputedRef<string | null>
  untidy: ComputedRef<boolean>
  scan: ComputedRef<Scan>
  /** Lines that can be folded, with the line each fold ends at; the ones that are. */
  folds: ComputedRef<Map<number, number>>
  folded: ShallowRef<ReadonlySet<number>>
  shown: ComputedRef<Shown>
  /** Lines that are new or changed since the last save, and those before which something was taken out. */
  diff: ComputedRef<{ changed: ReadonlySet<number>, removed: ReadonlySet<number> }>
  changes: ComputedRef<Difference[]>
  /** What it is compared with (src/designer/app/savedVersion.ts). */
  since: ShallowRef<SavedVersion['how']>
  /**
   * What the file is that was opened, as long as it could not be read once: there is no experiment to compare it with or
   * to list. Else null.
   */
  foreign: ComputedRef<Foreign | null>
  marks: ComputedRef<TextMark[]>
  /** The first error of text that cannot be read. */
  firstError: ComputedRef<TextMark | null>
  /** JSON Pointer of the value the caret is in; null while the text cannot be read. */
  place: ComputedRef<string | null>
  /** First and last line (from 0) of everything that is selected. */
  selected: ComputedRef<Array<[number, number]>>
  query: ShallowRef<string>
  found: ComputedRef<Found[]>
  /** Which of the places found the caret is at; -1 for none. */
  foundAt: ComputedRef<number>
  /** Set anew when a place should come into view; the plate watches it. */
  reveal: ShallowRef<{ offset: number, focus: boolean }>
  goTo(pointer: string, options?: { focus?: boolean }): void
  goToOffset(offset: number, options?: { to?: number, focus?: boolean }): void
  /** What the value at the caret names, if that is defined elsewhere in the file. */
  reference: ComputedRef<Reference | null>
  /** Goes there. */
  follow(): void
  findNext(by: 1 | -1): void
  type(change: Change, caret: Caret, burst: string): void
  setCaret(caret: Caret): void
  toggleFold(line: number): void
  foldAll(fold: boolean): void
  /** Back to the version that was opened or saved, as one step. */
  restore(): void
}

/** A key that is written twice, and one that nobody knows: the key is wrong, not its value. */
const ABOUT_KEYS = /^TM10[23]$/
const KEY_BEFORE = /("(?:[^"\\]|\\.)*")\s*:\s*$/

const sessions = new WeakMap<DesignerUi, { session: FileSession, users: number }>()

export function useFileSession(): FileSession {
  const ui = useDesigner()
  const known = sessions.get(ui) ?? { session: effectScope(true).run(() => createSession(ui))!, users: 0 }
  sessions.set(ui, known)
  const { session } = known
  if (known.users++ === 0) session.writing.wake()
  onBeforeUnmount(() => { if (--known.users === 0) session.writing.rest() })
  return session
}

function createSession(ui: DesignerUi): FileSession {
  const { model } = ui, { repair: solve } = useProblemActions()
  const writing = createWriting({ model })
  const text = shallowRef(writing.text)
  /** Goes up whenever the writing has something new to tell; what is taken from it follows. */
  const told = shallowRef(0)
  const follow = <T>(value: () => T) => computed(() => {
    void told.value
    return value()
  })
  const caret = follow(() => writing.caret), reading = follow(() => writing.reading), pending = follow(() => writing.pending)
  const setAside = follow(() => writing.setAside), untidy = follow(() => writing.untidy)
  const isForeign = follow(() => model.brokenText !== null)
  writing.subscribe((step) => {
    if (writing.text !== text.value) take(writing.text)
    told.value++
    if (step) choose()
  })

  // ---- lines and folds ----
  const scanned = computed(() => scan(text.value))
  const folds = computed(() => foldsOf(scanned.value))
  const folded = shallowRef<ReadonlySet<number>>(new Set())
  const shown = computed(() => fold(scanned.value, folds.value, folded.value))
  /** A text that was not typed here: folds stay with the lines they were at. */
  function take(next: string): void {
    if (folded.value.size) {
      const { from } = diffLines(text.value.split('\n'), next.split('\n'))
      const moved = new Map([...from].flatMap((old, line) => old >= 0 ? [[old, line] as const] : []))
      folded.value = new Set([...folded.value].flatMap(line => moved.has(line) ? [moved.get(line)!] : []))
    }
    text.value = next
  }

  // ---- since the last save ----
  const savedFile = shallowRef(model.since.file), since = shallowRef(model.since.how)
  model.subscribe(() => {
    savedFile.value = model.since.file
    since.value = model.since.how
  })
  const savedLines = computed(() => formatExperiment(savedFile.value).split('\n'))
  const compared = computed(() => diffLines(savedLines.value, reading.value.text.split('\n')))
  /** From the text that was read last to the one that stands there while somebody types. */
  const moved = computed(() => movedBy(reading.value.text, text.value))
  const readStarts = computed(() => scan(reading.value.text).starts)
  const foreign = computed(() => isForeign.value ? foreignText(reading.value.text, reading.value.diagnostics) : null)
  const diff = computed(() => {
    if (foreign.value) return { changed: new Set<number>(), removed: new Set<number>() }
    const { changed, removed } = compared.value
    if (reading.value.text === text.value) return { changed, removed }
    const { forward } = moved.value
    const lineNow = (line: number) => lineAt(scanned.value, forward(readStarts.value[line]!))
    const now = (lines: ReadonlySet<number>) => new Set([...lines].map(lineNow))
    return { changed: now(changed), removed: now(removed) }
  })
  const changes = computed(() => foreign.value ? [] : changesBetween(savedFile.value, ui.file.value))

  // ---- marks ----
  const broken = computed(() => reading.value.file === null)
  // The bar above says so, and holds back walking through what nobody sees here
  watch(broken, (is) => { ui.bench.unreadable = is }, { immediate: true, flush: 'sync' })
  /** Where a value stands in the text as it is now; `ofKey`: where the key in front of it does. */
  function rangeAt(at: string, ofKey = false): { from: number, to: number } | null {
    const range = reading.value.positions.rangeOf(at)
    if (!range) return null
    let { start, end } = range
    const from = Math.max(0, start - 200), key = ofKey ? KEY_BEFORE.exec(reading.value.text.slice(from, start)) : null
    if (key) [start, end] = [from + key.index, from + key.index + key[1]!.length]
    return { from: moved.value.forward(start), to: moved.value.forward(Math.max(end, start + 1)) }
  }
  const problems = settledProblems(ui)
  const marks = computed((): TextMark[] => {
    const whole = { from: 0, to: 1 }
    if (!broken.value) {
      return problems.value.map((problem, index) => {
        const { severity, message, fix, pointer: at } = problem
        const repair = fix ? { label: fix.label, run: () => solve(problem) } : null
        return { number: index + 1, severity, message, repair, pointer: at, ...rangeAt(at) ?? whole }
      })
    }
    const error = { severity: 'error', pointer: null } as const
    if (foreign.value?.message) return [{ ...error, number: 1, message: foreign.value.message, repair: null, ...whole }]
    return reading.value.diagnostics.filter(d => d.severity === 'error').map((d, index) => {
      const there = rangeAt(d.pointer, ABOUT_KEYS.test(d.code)) ?? whole
      const slip = slipOf(d, scanned.value, there.from), { fix } = d
      const repair = slip ? { label: slip.label, run: () => mend(slip.change) }
        : fix ? { label: fix.label, run: () => patch(fix.patch, there.from) } : null
      return { ...error, number: index + 1, message: slip?.message ?? d.message, repair, ...slip?.place ?? there }
    })
  })
  const firstError = computed(() => broken.value ? marks.value[0] ?? null : null)
  /** Puts text that cannot be read right, reads it and shows the place. */
  function mend(change: Change, at = change.from + change.by.length): void {
    api.type(change, { from: at, to: at }, 'repair')
    writing.settle()
    show(caret.value.from)
  }
  /** The same with a patch for what the text says; the caret stays where the remark is. */
  function patch(steps: readonly PatchOperation[], from: number): void {
    let next: string
    try {
      next = formatExperiment(applyPatch(parseExperimentText(text.value).value, steps) as ExperimentFile)
    } catch {
      ui.notify('This repair no longer fits the text', { tone: 'bad' })
      return
    }
    mend({ from: 0, to: text.value.length, by: next }, Math.min(from, next.length))
  }

  // ---- the caret and the selection ----
  const place = computed(() => broken.value ? null : reading.value.positions.pointerAt(moved.value.back(caret.value.from)))
  const rangeOf = (target: Ref) => {
    const at = pointerOf(ui.scope.value, target)
    return at === null ? null : rangeAt(at)
  }
  const selected = computed((): Array<[number, number]> => {
    if (broken.value) return []
    return ui.selection.value.filter(target => !target.startsWith('world:')).flatMap((target) => {
      const range = rangeOf(target)
      return range ? [[lineAt(scanned.value, range.from), lineAt(scanned.value, range.to)] as [number, number]] : []
    })
  })
  const reveal = shallowRef({ offset: 0, focus: false })
  const show = (offset: number, focus = false) => { reveal.value = { offset, focus } }
  /** Set while the caret chooses, so that the choice does not move the caret. */
  let choosing = false
  function choose(): void {
    if (writing.pending) return
    const { world, ref: target } = refAtPointer(ui.file.value, writing.reading.positions.pointerAt(writing.caret.from))
    choosing = true
    try {
      if (world !== null && world !== model.doc.worldId) model.doc.enter(world)
      const refs = target && !target.startsWith('world:') ? [target] : []
      if (refs.length !== ui.selection.value.length || refs[0] !== ui.selection.value[0]) model.doc.select(refs)
    } finally {
      choosing = false
    }
  }
  watch(ui.selection, (refs) => {
    if (choosing || broken.value || pending.value || !refs.length) return
    const range = rangeOf(refs[0]!)
    if (range) goToOffset(range.from)
  }, { flush: 'sync' })

  /** Opens the folds that hide a place. */
  function unfold(offset: number): void {
    const line = lineAt(scanned.value, offset)
    const hides = (first: number) => first < line && line < (folds.value.get(first) ?? -1)
    if ([...folded.value].some(hides)) folded.value = new Set([...folded.value].filter(first => !hides(first)))
  }
  function goToOffset(offset: number, { to = offset, focus = false }: { to?: number, focus?: boolean } = {}): void {
    unfold(offset)
    writing.moveCaret({ from: offset, to })
    show(offset, focus)
  }
  // Another file, also while this one is on the page: it begins with nothing folded, at the first thing to
  // repair or at its top (after ./writing.ts, which was told first and has read it)
  model.subscribe(({ topic }) => {
    if (topic !== 'opened') return
    folded.value = new Set()
    goToOffset(firstError.value?.from ?? 0)
  })
  function goTo(at: string, options?: { focus?: boolean }): void {
    const range = rangeAt(at)
    if (!range) return
    goToOffset(range.from, options)
    choose()
  }

  const reference = computed(() => place.value === null ? null : referenceAt(ui.file.value, place.value, ui.worldId.value))

  // ---- finding ----
  const query = shallowRef('')
  const found = computed(() => findAll(text.value, query.value))
  const foundAt = computed(() => found.value.findIndex(({ from, to }) => from === caret.value.from && to === caret.value.to))
  watch(query, () => {
    // The first place at or after the caret, as one types
    goToFound(nextFound(found.value, Math.min(caret.value.from, caret.value.to), 1))
  })
  function goToFound(index: number): void {
    const next = found.value[index]
    if (!next) return
    goToOffset(next.from, { to: next.to })
    choose()
  }

  const api: FileSession = {
    writing, caret, reading, broken, pending, setAside, untidy, scan: scanned, folds, folded, shown,
    diff, changes, since, foreign, marks, firstError, place, selected, query, found, foundAt, reveal, goTo, goToOffset,
    reference,
    follow() { if (reference.value) goTo(reference.value.pointer, { focus: true }) },
    findNext(by) {
      goToFound(nextFound(found.value, by > 0 ? caret.value.to : caret.value.from, by))
    },
    type(change, at, burst) {
      const next = text.value.slice(0, change.from) + change.by + text.value.slice(change.to)
      folded.value = moveFolds(folded.value, scanned.value, change)
      text.value = next
      writing.type(next, at, burst)
    },
    setCaret(at) {
      if (at.from === caret.value.from && at.to === caret.value.to) return
      writing.moveCaret(at)
      choose()
    },
    toggleFold(line) {
      const next = new Set(folded.value)
      if (!next.delete(line)) next.add(line)
      folded.value = next
    },
    foldAll(on) {
      // The things of the worlds and the states: a fold with another one in it stays open
      const all = [...folds.value], innermost = all.filter(([, last], i) => i === all.length - 1 || all[i + 1]![0] >= last)
      folded.value = new Set(on ? innermost.map(([first]) => first) : [])
    },
    restore() {
      writing.settle()
      const isSaved = since.value === 'saved'
      if (!model.doc.replace(isSaved ? 'Go back to the saved version' : 'Go back to the beginning', savedFile.value)) return
      ui.notify(isSaved ? 'This is the saved version again' : 'This is the experiment as it was at first', { undo: true })
    },
  }
  return api
}

interface Slip {
  label: string
  change: Change
  /** Where it was made and what to say about it, if the parser met it only later. */
  place?: { from: number, to: number }
  message?: string
}

/** The slips everyone makes, a comma missing, one too many, a bracket left open: how the text would be right. */
function slipOf({ code, message }: Diagnostic, s: Scan, at: number): Slip | null {
  if (code !== 'TM101') return null
  if (/: a comma is missing here/.test(message)) return { label: 'Put the comma', change: { from: at, to: at, by: ',' } }
  if (/a comma too many|an entry is missing before this comma/.test(message) && s.text[at] === ',') {
    return { label: 'Take the comma out', change: { from: at, to: at + 1, by: '' } }
  }
  if (!/the file ends before the/.test(message)) return null
  const open = unclosed(s)
  if (!open) return null
  const start = s.starts[open.line]!, line = lineText(s, open.line), bracket = open.by.includes('}') ? '{' : '['
  return {
    label: 'Close it', change: { from: open.at, to: open.at, by: open.by },
    place: { from: start + line.length - line.trimStart().length, to: start + line.trimEnd().length },
    message: `Line ${open.line + 1}: the ${bracket} that opens here is not closed.`,
  }
}
