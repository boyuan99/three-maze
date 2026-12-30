// How the text of the File workspace and the experiment follow each other: when what is typed becomes
// a step, what undo takes back, what happens to text that cannot be read, and what is compared with
// the last save.
import { beforeEach, describe, expect, it } from 'vitest'
import { createModel } from '../../../../../src/designer/app/model.ts'
import type { DesignerModel } from '../../../../../src/designer/app/model.ts'
import { move } from '../../../../../src/designer/core/commands.ts'
import { formatExperiment } from '../../../../../src/experiment/index.ts'
import type { ExperimentFile } from '../../../../../src/experiment/index.ts'
import type { Origin } from '../../../../../src/designer/files/service.ts'
import { BURST_MS, COMPOSING, createWriting, PAUSE_MS } from '../../../../../src/designer/ui/file/writing.ts'
import type { Writing } from '../../../../../src/designer/ui/file/writing.ts'
import { handClock, memoryFiles } from '../../app/fakes.ts'

const FILE: ExperimentFile = {
  format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' },
  worlds: {
    maze: {
      fall: 'none',
      objects: [
        { type: 'box', id: 'floor', size: [40, 1, 200], position: [0, -0.5, 0] },
        { type: 'wall', id: 'left', from: [-20, 100], to: [-20, -100], height: 10 },
      ],
      spawns: { start: { position: [0, 0, 50] } },
    },
  },
  initialWorld: 'maze',
}

let clock: ReturnType<typeof handClock>
let time = 0
let model: DesignerModel
let writing: Writing
const files = memoryFiles()

beforeEach(() => {
  clock = handClock()
  time = 0
  model = createModel({ files, rapierVersion: '0.14.0', file: FILE, after: clock.after })
  writing = createWriting({ model, after: clock.after, now: () => time })
})
const pass = (ms: number) => {
  time += ms
  clock.pass(ms)
}
/** Replaces words of the text, as typing does. */
function change(from: string, to: string, burst = 'insert'): void {
  const at = writing.text.indexOf(from)
  expect(at).toBeGreaterThanOrEqual(0)
  const caret = at + to.length
  writing.type(writing.text.slice(0, at) + to + writing.text.slice(at + from.length), { from: caret, to: caret }, burst)
}
const height = () => (model.doc.world.objects[1] as { height: number }).height

describe('typing', () => {
  it('becomes a step of the experiment after a pause', () => {
    change('"height": 10', '"height": 12')
    expect(writing.pending).toBe(true)
    expect(height()).toBe(10)
    pass(PAUSE_MS)
    expect(height()).toBe(12)
    expect(writing.pending).toBe(false)
    expect(model.doc.undoLabel).toBe('Edit the text')
  })

  it('makes the file one of the version it needs', () => {
    change('"fall": "none"', '"taskParams": { "sound": 1 }, "fall": "none"')
    pass(PAUSE_MS)
    expect(writing.text).toContain('"version": "1.0"')
    expect(model.doc.file.version).toBe('1.1')
    expect(model.problems.filter(problem => problem.severity === 'error')).toEqual([])
    writing.undo()
    expect(model.doc.file.version).toBe('1.0')
  })

  it('leaves the other worlds and everything known about them as they are', () => {
    const two = structuredClone(FILE)
    two.worlds.other = structuredClone(FILE.worlds.maze!)
    model.doc.replace('two', { ...two, version: '1.1' })
    const other = model.doc.file.worlds.other
    change('"height": 10', '"height": 12')
    pass(PAUSE_MS)
    expect(model.doc.file.worlds.other).toBe(other)
  })

  it('keeps the experiment and says what is wrong while the text cannot be read', () => {
    change('"height": 10', '"height": ')
    pass(PAUSE_MS)
    expect(writing.pending).toBe(true)
    expect(writing.reading.file).toBeNull()
    expect(writing.reading.diagnostics[0]!.code).toBe('TM101')
    expect(height()).toBe(10)
    change('"height": ', '"height": 14')
    pass(PAUSE_MS)
    expect(height()).toBe(14)
  })

  it('does not read what an input method is still composing', () => {
    change('"id": "left"', '"id": "left", "label": "mi"', COMPOSING)
    pass(1000)
    expect(model.doc.undoLabel).toBeNull()
    change('"mi"', '"\u8ff7\u5bab"')
    pass(PAUSE_MS)
    expect((model.doc.world.objects[1] as { label?: string }).label).toBe('\u8ff7\u5bab')
  })

  it('stays as it was typed, until it is tidied or saved', async () => {
    change('"height": 10', '"height":   10.0')
    pass(PAUSE_MS)
    expect(writing.text).toContain('"height":   10.0')
    expect(writing.untidy).toBe(true)
    writing.tidy()
    expect(writing.text).toBe(formatExperiment(model.doc.file))
    change('"height": 10', '"height":   11')
    pass(PAUSE_MS)
    await model.saveAs()
    expect(writing.text).toBe(formatExperiment(model.doc.file))
  })
})

describe('undo', () => {
  it('takes back the last step of the experiment, wherever it was made', () => {
    const first = writing.text
    model.doc.edit('Move', draft => move(draft, ['object:left'], [5, 0, 0]))
    expect(writing.text).toContain('[-15, 100]')
    change('"height": 10', '"height": 12')
    pass(PAUSE_MS)
    writing.undo()
    expect(height()).toBe(10)
    expect(writing.text).toContain('[-15, 100]')
    writing.undo()
    expect(writing.text).toBe(first)
    writing.redo()
    writing.redo()
    expect(height()).toBe(12)
    expect(writing.text).toContain('"height": 12')
  })

  it('joins quick typing into one step', () => {
    for (const next of ['1', '12', '125']) {
      change(/"height": \d+/.exec(writing.text)![0], `"height": ${next}`)
      pass(PAUSE_MS)
    }
    expect(height()).toBe(125)
    writing.undo()
    expect(height()).toBe(10)
  })

  it('goes back piece by piece while the text cannot be read', () => {
    const first = writing.text
    change('"height": 10', '"height": 10x')
    pass(BURST_MS + 1)
    change('10x', '10xyz')
    pass(PAUSE_MS)
    writing.undo()
    expect(writing.text).toContain('10x\n'.trim())
    expect(writing.text).not.toContain('10xyz')
    expect(writing.pending).toBe(true)
    writing.undo()
    expect(writing.text).toBe(first)
    expect(writing.pending).toBe(false)
    writing.redo()
    writing.redo()
    expect(writing.text).toContain('10xyz')
    expect(model.doc.undoLabel).toBeNull()
  })

  it('puts the caret back where the first letter was typed', () => {
    const at = writing.text.indexOf('"height": 10') + 12
    writing.moveCaret({ from: at, to: at })
    for (const letters of ['x', 'xy', 'xyz']) change(/"height": 10[xyz]*/.exec(writing.text)![0], `"height": 10${letters}`)
    pass(PAUSE_MS)
    writing.undo()
    expect([writing.pending, writing.caret]).toEqual([false, { from: at, to: at }])
  })

  it('brings back what was given up for the version that can be read', () => {
    model.doc.edit('Move', draft => move(draft, ['object:left'], [5, 0, 0]))
    change('"height": 10', '"height": 10x')
    pass(BURST_MS + 1)
    change('10x', '10xyz')
    pass(PAUSE_MS)
    writing.revert()
    expect([writing.text === formatExperiment(model.doc.file), model.typed]).toEqual([true, null])
    writing.undo()
    expect([writing.text.includes('10xyz'), model.typed?.includes('10xyz')]).toEqual([true, true])
    // As it was typed: piece by piece, and then the step before
    writing.undo()
    writing.undo()
    expect(writing.text).toBe(formatExperiment(model.doc.file))
    writing.undo()
    expect(writing.text).toContain('[-20, 100]')
    // Before it stands the experiment as it is written anew, not as it had been typed
    change('"height": 10', '"height":   10.0')
    pass(PAUSE_MS)
    change('10.0', '10x')
    pass(PAUSE_MS)
    writing.revert()
    const tidy = writing.text
    writing.undo()
    writing.undo()
    expect([tidy, writing.text, writing.untidy]).toEqual([formatExperiment(model.doc.file), tidy, false])
    // Nothing comes back into another version
    change('"height": 10', '"height": 10x')
    pass(PAUSE_MS)
    writing.revert()
    model.doc.edit('Move', draft => move(draft, ['object:left'], [5, 0, 0]))
    writing.undo()
    expect([writing.text.includes('10x'), writing.text.includes('[-20, 100]')]).toEqual([false, true])
  })

  it('does not lose what was just typed to the step before it', () => {
    model.doc.edit('Move', draft => move(draft, ['object:left'], [5, 0, 0]))
    change('"height": 10', '"height": 12')
    // Without waiting for the pause
    writing.undo()
    expect(height()).toBe(10)
    expect(writing.text).toContain('[-15, 100]')
  })
})

describe('changes made elsewhere', () => {
  it('write the text anew and set unfinished text aside', () => {
    change('"height": 10', '"height": 10x')
    pass(PAUSE_MS)
    model.doc.edit('Move', draft => move(draft, ['object:left'], [5, 0, 0]))
    expect(writing.text).toContain('[-15, 100]')
    expect(writing.pending).toBe(false)
    expect(writing.setAside).toContain('10x')
    writing.bringBack()
    expect(writing.text).toContain('10x')
    expect(writing.setAside).toBeNull()
    writing.revert()
    expect(writing.text).toBe(formatExperiment(model.doc.file))
  })

  it('set one text aside after the other, and give each of them back', () => {
    for (const [x, words] of [[1, '10x'], [2, '10y']] as const) {
      change('"height": 10', `"height": ${words}`)
      pass(PAUSE_MS)
      model.doc.edit('Move', draft => move(draft, ['object:left'], [x, 0, 0]))
    }
    expect(writing.setAside).toContain('10y')
    writing.dropSetAside()
    expect([writing.setAside!.includes('10x'), model.unsaved]).toEqual([true, true])
    writing.bringBack()
    expect([writing.text.includes('10x'), writing.setAside]).toEqual([true, null])
  })

  it('are taken over only when somebody looks', () => {
    writing.rest()
    model.doc.edit('Move', draft => move(draft, ['object:left'], [5, 0, 0]))
    expect(writing.text).not.toContain('[-15, 100]')
    writing.wake()
    expect(writing.text).toContain('[-15, 100]')
  })

  it('leave the caret in what stayed the same', () => {
    writing.moveCaret({ from: 5, to: 5 })
    model.doc.edit('Move', draft => move(draft, ['object:left'], [5, 0, 0]))
    expect(writing.caret).toEqual({ from: 5, to: 5 })
  })
})

describe('a file that cannot be read', () => {
  const broken = formatExperiment(FILE).replace('"height": 10', '"height" 10')
  const origin = { kind: 'file', path: 'x.json', name: 'x.json', folder: '', sha256: '' } as const
  const open = () => model.open({ origin, text: broken, sidecar: null, readAsset: async () => { throw new Error('none') } })

  it('is shown as it is and becomes the experiment when it is mended', () => {
    expect(open().kind).toBe('broken')
    expect(writing.text).toBe(broken)
    expect(writing.pending).toBe(true)
    change('"height" 10', '"height": 15')
    pass(PAUSE_MS)
    expect(height()).toBe(15)
    expect(model.brokenText).toBeNull()
    expect(model.since.how).toBe('mended')
    expect(model.since.file).toBe(model.doc.file)
  })
})

describe('the saved version', () => {
  const nudge = () => model.doc.edit('Move', draft => move(draft, ['object:left'], [5, 0, 0]))

  it('is the one that was made or saved last', async () => {
    model.create(structuredClone(FILE))
    expect(model.since.how).toBe('opened')
    expect(model.since.file).toBe(model.doc.file)
    nudge()
    expect(model.since.file).not.toBe(model.doc.file)
    await model.saveAs()
    expect(model.since.how).toBe('saved')
    expect(model.since.file).toBe(model.doc.file)
  })

  it('is the opened one, and a ready-made design is not a saved one', () => {
    const readAsset = async () => { throw new Error('none') }
    const open = (origin: Origin) => model.open({ origin, text: formatExperiment(FILE), sidecar: null, readAsset })
    open({ kind: 'example', url: 'x.json', name: 'x.json' })
    expect(model.since.how).toBe('opened')
    nudge()
    model.doc.undo()
    expect(model.since.how).toBe('opened')
    open({ kind: 'file', path: 'x.json', name: 'x.json', folder: '', sha256: '' })
    expect(model.since.how).toBe('saved')
    expect(model.since.file).toBe(model.doc.file)
  })
})
