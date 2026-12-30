// What every drawing tool needs at hand: what it has begun, the ghost of the shape, the figures, the mark
// where the next point lands, the hint, and the end: one change of the document, the new thing selected,
// and back to the select tool. The tools only say what is drawn; nothing is in the experiment before that
// end, so a tool can be left at any moment.
import type { Vec3 } from '../../../experiment/types.ts'
import { fromCm } from '../../../compiler/units.ts'
import type { Change } from '../../core/document.ts'
import { tidy } from '../../../ui/numbers.ts'
import type { Ref } from '../../core/refs.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import type { Hint } from '../types.ts'
import { createFigures } from './figures.ts'
import type { Figures } from './figures.ts'
import { createGhost } from './ghost.ts'
import type { Ghost } from './ghost.ts'
import { createHints } from './hints.ts'
import { createSigns } from './signs.ts'
import type { Signs } from './signs.ts'

export interface Pen<Begun = unknown> extends Figures {
  readonly ghost: Ghost
  readonly signs: Signs
  /** What has been begun and is not in the experiment yet, or null. */
  readonly begun: Begun | null
  /**
   * Begins something, or goes on to its next step. What is selected steps aside meanwhile: its lengths
   * would lie over those of the new shape, and the new thing is selected in the end anyway.
   */
  begin(what: Begun): void
  /** Nothing is begun any more, and what was selected comes back. */
  end(): void
  /** What was selected is not to come back: in another world the same names mean other things. */
  forget(): void
  /** Marks where the next point lands: on the grid or a face, or on the end of something. */
  mark(at: Vec3 | null, kind?: 'point' | 'end'): void
  hint(hint: Hint | null): void
  /** Takes away what follows the pointer, and marks this place in its stead. */
  rest(at: Vec3 | null): void
  /** Takes away everything drawn so far; the tool stays ready. */
  wipe(): void
  /**
   * Puts the thing into the experiment, then goes back to the select tool unless Shift is held. Says so
   * if things of its layer are not shown at the moment: it would seem that nothing had happened.
   */
  finish(label: string, change: Change, pointer: ToolPointer, layer?: 'zones' | 'spawns' | 'lights'): void
  /** The tool is left. */
  put(): void
}

/** What works in every drawing tool before anything is begun. */
export const BACK: Hint['keys'] = [
  { key: 'Shift', does: 'draws another' },
  { key: 'Alt', does: 'no snapping' },
  { key: 'Esc', does: 'back to Select' },
]

export interface PenOptions {
  /** How many numbers can be typed at a time, and what they are: one length unless this says otherwise. */
  fields?: number
  numbers?: 'length' | 'angle'
  /** The tool keeps going after each thing. */
  stays?: boolean
  /** The tool changes nothing, and what is selected stays so. */
  looks?: boolean
}

export function createPen<Begun>(
  stage: Stage,
  { fields = 1, numbers = 'length', stays = false, looks = false }: PenOptions,
): Pen<Begun> {
  const { doc } = stage.model
  const figures = createFigures(stage, fields, numbers)
  const ghost = createGhost(stage)
  const signs = createSigns(stage)
  const marks = { point: signs.sign('dot'), end: signs.sign('ring') }
  const tell = createHints(stage)
  let begun: Begun | null = null
  /** What was selected before something was begun. */
  let aside: readonly Ref[] = []

  const pen: Pen<Begun> = {
    ...figures,
    ghost,
    signs,
    get begun() {
      return begun
    },
    begin(what) {
      if (!begun && !looks && doc.selection.length) {
        aside = doc.selection
        doc.select([])
      }
      begun = what
    },
    end() {
      begun = null
      const before = aside
      aside = []
      if (before.length) doc.select(before)
    },
    forget() {
      aside = []
    },
    mark(at, kind = 'point') {
      for (const [name, sign] of Object.entries(marks)) {
        if (at && name === kind) sign.show(at)
        else sign.hide()
      }
      stage.request()
    },
    hint: tell,
    rest(at) {
      pen.hush()
      stage.setGuides([])
      pen.mark(at)
    },
    wipe() {
      pen.entry.clear()
      pen.hush()
      pen.measure([])
      ghost.show([])
      signs.hide()
      stage.setGuides([])
    },
    finish(label, change, pointer, layer) {
      pen.wipe()
      // Before the change, so that undo brings the selection back, too
      pen.end()
      doc.edit(label, change)
      if (layer && !stage.state.overlays[layer])
        stage.events.onNotify(`It is there, but ${layer} are not shown at the moment`)
      // Last: the shell answers by making another tool active
      if (!stays && !pointer.shift) stage.events.onTool('select')
    },
    put() {
      pen.end()
      pen.wipe()
      ghost.clear()
      signs.clear()
      tell(null)
    },
  }
  return pen
}

/** A length in cm as the file writes it. */
export const fileLength = (stage: Stage, cm: number): number => tidy(fromCm(cm, stage.model.doc.scope.unit))
