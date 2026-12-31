// The text being written, and how it and the experiment follow each other. Plain TypeScript: tests
// drive it in Node, ./session.ts makes it reactive.
//
// - What is typed is read after a short pause. If it is an experiment, it becomes one step of the
//   document ("Edit the text"; steps in quick succession join), and everything else in the designer
//   shows it. If it is not, the experiment stays as it last was, and the text says what is wrong.
// - A change made anywhere else (in the 3D view, by a repair, by undo) writes the text anew.
// - There is one history, the document's. Undo in the text takes back the last step of the experiment
//   as it does everywhere. Only while the text cannot be read, and so is no step yet, it takes back
//   what was typed since, piece by piece, until the text is the experiment again. The browser's own
//   undo is never used: it knows nothing of the other workspaces.
// - The text stays as it was typed as long as one works on it; formatExperiment() gives it its usual
//   form when it is saved or shown anew.
import { formatExperiment, readExperiment } from '../../../experiment/index.ts'
import type { Diagnostic, ExperimentFile, TextPositions } from '../../../experiment/index.ts'
import type { DesignerModel } from '../../app/model.ts'

export interface Caret { from: number, to: number }

/** What the last reading of the text found. */
export interface Reading {
  text: string
  /** Null if the text cannot be read as an experiment. */
  file: ExperimentFile | null
  /** What the text itself is reproached with: errors of form, of names, of the task. */
  diagnostics: Diagnostic[]
  positions: TextPositions
}

export interface Writing {
  readonly text: string
  readonly caret: Caret
  /** The last reading; it may be about an earlier text while one types. */
  readonly reading: Reading
  /** The text says something that is not in the experiment: it cannot be read, or was not read yet. */
  readonly pending: boolean
  /** Differs from the usual form of the experiment it says. */
  readonly untidy: boolean
  /** Text that was left unfinished when the experiment was changed elsewhere, to be brought back or dropped; the latest of several. */
  readonly setAside: string | null
  /** A person changed the text. `burst`: pieces with the same name in quick succession are undone together. */
  type(text: string, caret: Caret, burst: string): void
  moveCaret(caret: Caret): void
  /** Reads what was typed now, without waiting for a pause. */
  settle(): void
  undo(): void
  redo(): void
  /** Puts the text into its usual form; the caret stays at its value. */
  tidy(): void
  /** Gives up what cannot be read and shows the experiment; undo() right after it brings that back. */
  revert(): void
  bringBack(): void
  dropSetAside(): void
  /** Nobody looks at the text: changes made elsewhere are taken over only when somebody does again. */
  rest(): void
  wake(): void
  /** `step`: what was typed has just become a step of the experiment. */
  subscribe(listener: (step: boolean) => void): () => void
}

export interface WritingOptions {
  model: DesignerModel
  after?: (ms: number, work: () => void) => () => void
  now?: () => number
}

/** ms without a key press after which the text is read; longer if reading and compiling take long. */
export const PAUSE_MS = 140
const LONGEST_PAUSE_MS = 1500
/** Typing with longer breaks is undone in several pieces. */
export const BURST_MS = 900

/** The burst of text that an input method still composes: it is shown, but not read before it is there. */
export const COMPOSING = 'composing'

/** The text after something was typed; `at`: when, ms. */
interface Piece { text: string, caret: Caret, burst: string, at: number }

const waitFor = (ms: number, work: () => void) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}

export function createWriting({ model, after = waitFor, now = () => performance.now() }: WritingOptions): Writing {
  const listeners = new Set<(step: boolean) => void>()
  /** The version of the experiment the text stands for, and what was typed for a version. */
  let version = model.doc.file
  let typed = new WeakMap<ExperimentFile, string>()
  let text = model.text()
  let reading = read(text)
  let caret: Caret = { from: 0, to: 0 }
  let pending = model.brokenText !== null
  /** Unfinished texts that were set aside, the latest last. */
  let aside: string[] = []
  /** The text as the experiment has it, before anything is typed. */
  const start = (): Piece => ({ text, caret, burst: '', at: -Infinity })
  /** That, and piece by piece what was typed since. */
  let pieces = [start()]
  /** What of that was undone, and what was given up just now. */
  let undone: Piece[] = [], given: Piece[] = []
  /** Ends the pause after which the text is read. */
  let cancel = () => {}
  let pause = PAUSE_MS
  let own = false
  let resting = false

  /** Changes the model from here: that is not to be heard as a change made elsewhere. */
  function quietly(change: () => void): void {
    const before = own
    own = true
    try {
      change()
    } finally {
      own = before
    }
  }
  function tell(step = false): void {
    // Text that is not in the experiment counts as unsaved work: the model asks about it and backs it up
    quietly(() => model.keepTyped(pending ? text : aside.at(-1) ?? null))
    for (const listener of [...listeners]) listener(step)
  }

  function read(source: string): Reading {
    const { file, diagnostics, positions } = readExperiment(source)
    return { text: source, file, diagnostics, positions }
  }

  function show(next: string, at: Caret): void {
    text = next
    caret = { from: Math.min(at.from, next.length), to: Math.min(at.to, next.length) }
  }

  /** The text of the document's version now, after a change that was not typed here. */
  function follow(): void {
    const before = text
    version = model.doc.file
    const next = typed.get(version) ?? model.text()
    if (next !== text) {
      // The caret goes to where the two texts differ, unless it stands in what is the same
      let same = 0
      while (same < before.length && same < next.length && before.charCodeAt(same) === next.charCodeAt(same)) same++
      const moved = caret.from <= same ? caret : { from: same, to: same }
      show(next, moved)
    }
    if (reading.text !== text) reading = read(text)
    pending = model.brokenText !== null
    pieces = [start()]
    undone = []
    given = []
  }

  function settle(): void {
    cancel()
    if (reading.text === text && !(pending && reading.file)) return
    const began = now()
    reading = read(text)
    const { file } = reading
    if (!file) {
      pending = true
      tell()
      return
    }
    quietly(() => {
      if (model.brokenText !== null) model.applyText(text)
      else model.doc.replace('Edit the text', file, { coalesce: 'text' })
    })
    version = model.doc.file
    typed.set(version, text)
    pending = false
    pieces = [start()]
    undone = []
    pause = Math.min(LONGEST_PAUSE_MS, Math.max(PAUSE_MS, 2.5 * (now() - began)))
    tell(true)
  }

  /** Shows the last of the pieces, without making it a step. */
  function put(): void {
    const last = pieces.at(-1)!
    show(last.text, last.caret)
    reading = read(text)
    pending = pieces.length > 1 || !reading.file || model.brokenText !== null
    tell()
  }

  /** Takes over the document's version if it is not the one the text stands for. */
  function catchUp(): void {
    if (model.doc.file === version) return
    // What cannot be read yet belongs to the version before; it is kept, but does not hold up the change
    if (pending && model.brokenText === null) aside.push(text)
    cancel()
    follow()
    tell()
  }

  /** Shows the text of an experiment that was opened, or what a backup has brought back of the text typed in it. */
  function begin(): void {
    const kept = model.typed
    follow()
    tell()
    if (kept !== null) api.type(kept, caret, 'back')
  }

  model.subscribe(({ topic }) => {
    if (own) return
    if (topic === 'opened') {
      cancel()
      typed = new WeakMap()
      aside = []
      caret = { from: 0, to: 0 }
      begin()
    } else if (topic === 'file') {
      if (!resting) catchUp()
    } else if (topic === 'origin' && !model.doc.dirty && !pending && typed.has(version)) {
      // Saved: the file has the usual form, and so has the text from now on
      api.tidy()
    }
  })

  const api: Writing = {
    get text() { return text },
    get caret() { return caret },
    get reading() { return reading },
    get pending() { return pending },
    get untidy() { return !pending && typed.has(version) && text !== formatExperiment(version) },
    get setAside() { return aside.at(-1) ?? null },
    type(next, at, burst) {
      if (next === text) {
        api.moveCaret(at)
        return
      }
      const last = pieces.at(-1)!, time = now()
      if (last.burst === burst && time - last.at <= BURST_MS) Object.assign(last, { text: next, caret: at, at: time })
      else {
        // When all of it is undone the caret is where it was before the first key
        if (pieces.length === 1) last.caret = caret
        pieces.push({ text: next, caret: at, burst, at: time })
      }
      undone = []
      given = []
      show(next, at)
      pending = true
      cancel()
      if (burst !== COMPOSING) cancel = after(pause, settle)
      tell()
    },
    moveCaret(at) {
      if (at.from === caret.from && at.to === caret.to) return
      caret = at
      tell()
    },
    settle,
    undo() {
      // What was typed a moment ago is either a step by now, or not readable
      settle()
      if (given.length) {
        pieces.push(...given)
        given = []
      } else if (pieces.length > 1) undone.push(pieces.pop()!)
      else {
        model.doc.undo()
        return
      }
      put()
    },
    redo() {
      const next = undone.pop()
      if (next) {
        pieces.push(next)
        put()
        if (reading.file) settle()
      } else if (!pending) model.doc.redo()
    },
    tidy() {
      settle()
      if (pending) return
      const { positions } = reading, place = positions.pointerAt(caret.from), was = positions.rangeOf(place)?.start ?? 0
      typed.delete(version)
      const next = formatExperiment(version)
      reading = read(next)
      const at = Math.max(0, (reading.positions.rangeOf(place)?.start ?? 0) + Math.min(caret.from - was, 0))
      show(next, { from: at, to: at })
      pieces = [start()]
      tell()
    },
    revert() {
      cancel()
      if (model.brokenText !== null) return
      const last = pieces.slice(1)
      typed.delete(version)
      follow()
      given = last
      tell()
    },
    bringBack() {
      const kept = aside.pop()
      if (kept === undefined) return
      const at = Math.min(caret.from, kept.length)
      api.type(kept, { from: at, to: at }, 'back')
    },
    dropSetAside() {
      aside.pop()
      tell()
    },
    rest() {
      // Read now what was typed last: nobody would see the pause end
      settle()
      resting = true
    },
    wake() {
      resting = false
      catchUp()
      if (!pending && typed.has(version)) api.tidy()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  begin()
  return api
}
