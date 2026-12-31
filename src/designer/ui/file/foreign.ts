// What a file is that was opened and cannot be read as an experiment, said plainly. An experiment with
// slips is put right here, slip by slip. A table, a picture or the settings of another program is not:
// a list of its thirteen "unknown keys", each with a repair, would lead somebody to destroy it. And one
// that a newer three-maze wrote does not become readable by changing the number in it.
import type { Diagnostic } from '../../../experiment/index.ts'

export interface Foreign {
  /** 'slips': an experiment that can be put right here. */
  kind: 'slips' | 'version' | 'other'
  title: string
  /** What it is, and what to do about it. */
  words: string
  /** Of a file that is none: the one line that takes the place of all that the reader found wrong in it. */
  message?: string
}

/** One of the two is enough to take a text for an experiment, however broken it is. */
const LOOKS_LIKE_ONE = /"three-maze-experiment"|"worlds"\s*:/

const SLIPS: Foreign = {
  kind: 'slips', title: 'Not readable yet',
  words: 'The list says what is wrong and where. As soon as the text is right, the other workspaces show the experiment.',
}

export function foreignText(text: string, diagnostics: readonly Diagnostic[]): Foreign {
  if (diagnostics.some(({ code, pointer }) => code === 'TM107' && pointer === '/version')) {
    return {
      kind: 'version', title: 'Another version',
      words: 'Another version of three-maze wrote this file. Open it there: writing another number into it would not change what it means.',
    }
  }
  if (LOOKS_LIKE_ONE.test(text)) return SLIPS
  if (text.trim() === '') {
    return {
      kind: 'other', title: 'An empty file', message: 'The file is empty.',
      words: 'There is nothing in it. An experiment can be pasted here as text.',
    }
  }
  return {
    kind: 'other', title: 'Not an experiment', message: 'This is not an experiment: it has neither the format nor the worlds of one.',
    words: 'This file belongs to another program, or is of another kind. It is only shown here; nothing in it was changed.',
  }
}
