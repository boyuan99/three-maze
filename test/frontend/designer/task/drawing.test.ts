// The drawing of a task keeps its promises whatever the task: no line runs through a state, words cover
// neither states nor other words, every transition has its own line, and what does not change stays
// where it is. Tried on the tasks people start from and on made-up ones of up to 30 states.
import { describe, expect, it } from 'vitest'
import { GENERATORS, generateExperiment } from '../../../../src/designer/generators/index.ts'
import { BLOCK, drawTask, renamedState, setLines, smallWords } from '../../../../src/designer/task/drawing.ts'
import type { DrawOptions, Measure, TaskDrawing } from '../../../../src/designer/task/drawing.ts'
import { addState, addTransition, removeStates, rename } from '../../../../src/designer/task/edit.ts'
import { allFlows } from '../../../../src/designer/task/parts.ts'
import { crossingPath, headPath, linePath } from '../../../../src/designer/task/paths.ts'
import { meet } from '../../../../src/designer/task/rects.ts'
import type { Point } from '../../../../src/designer/task/rects.ts'
import { actionsPhrase } from '../../../../src/designer/task/words.ts'
import type { ExperimentFile, Task } from '../../../../src/experiment/types.ts'
import { alternation, draftOf, radial, timed, wild } from './tasks.ts'

const measure: Measure = (text, kind) => text === ' ' ? 3.2 : text.length * (kind && kind !== 'strong' ? 6.9 : 6.1)
const draw = (task: Task, more: Partial<DrawOptions> = {}) =>
  drawTask({ task, worlds: {} }, { measure, picture: () => true, ...more })

/** What is wrong with a drawing, in words; nothing for a good one. */
function faults({ states, flows }: TaskDrawing): string[] {
  const found: string[] = []
  for (const [i, state] of states.entries()) {
    for (const other of states.slice(i + 1)) if (meet(state, other)) found.push(`${state.id} covers ${other.id}`)
  }
  for (const [i, flow] of flows.entries()) {
    for (const [k, segment] of flow.segments.entries()) {
      if (segment.width && segment.height) found.push(`${flow.key} runs aslant`)
      for (const state of states) if (meet(segment, state)) found.push(`${flow.key} runs through ${state.id} in part ${k}`)
    }
    for (const state of states) if (meet(flow.label, state, -1)) found.push(`the words of ${flow.key} cover ${state.id}`)
    for (const other of flows.slice(i + 1)) {
      if (meet(flow.label, other.label, -1)) found.push(`the words of ${flow.key} cover those of ${other.key}`)
    }
  }
  return found
}
/** Two lines along each other closer than one can tell apart. */
function together({ flows }: TaskDrawing): string[] {
  const found: string[] = []
  for (const [i, one] of flows.entries()) {
    for (const other of flows.slice(i + 1)) {
      for (const a of one.segments) {
        for (const b of other.segments) {
          const flat = a.height === 0
          if (flat !== (b.height === 0)) continue
          const [apart, shared] = flat ? [Math.abs(a.y - b.y), Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)]
            : [Math.abs(a.x - b.x), Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)]
          if (apart < 8 && shared > 12) found.push(`${one.key} and ${other.key}`)
        }
      }
    }
  }
  return found
}
const placeOf = (drawing: TaskDrawing, id: string): Point => {
  const state = drawing.states.find(s => s.id === id)!
  return [state.x, state.y]
}

describe('the drawing of a task', () => {
  it('is clean for every task the mazes come with', () => {
    for (const { id, kind } of GENERATORS) {
      const { task } = generateExperiment(id)
      if (kind !== 'maze' || !task) continue
      const drawing = draw(task)
      expect([id, faults(drawing), together(drawing)]).toEqual([id, [], []])
      expect(drawing.flows).toHaveLength(allFlows(task).filter(
        ({ at, transition }) => transition.goto !== undefined && transition.goto !== at.state
      ).length)
    }
  })
  it('goes round in a ring from the top left', () => {
    const drawing = draw(timed().task!)
    expect(faults(drawing)).toEqual([])
    const [iti, run, evaluate, consume] = ['iti', 'run', 'evaluate', 'consume']
      .map(id => placeOf(drawing, id)) as [Point, Point, Point, Point]
    expect(iti).toEqual([0, 0])
    expect(run[0]).toBeGreaterThan(iti[0])
    expect(run[1]).toBe(iti[1])
    expect(evaluate[0]).toBe(run[0])
    expect(evaluate[1]).toBeGreaterThan(run[1])
    expect(consume).toEqual([iti[0], evaluate[1]])
    // Neighbours are joined by straight lines
    expect(drawing.flows.every(flow => flow.points.length === 2)).toBe(true)
  })
  it('keeps states clear of lines and words in tasks of any size', () => {
    for (const [n, more] of [[1, 2], [2, 4], [3, 4], [5, 4], [6, 6], [8, 5], [12, 8], [20, 10], [30, 12]] as const) {
      for (const seed of [1, 2, 3]) {
        const drawing = draw(wild(n, more, seed))
        expect([n, more, seed, faults(drawing).filter(fault => !fault.includes('cover those of'))]).toEqual([n, more, seed, []])
      }
    }
  })
  it('gets by without words over words as long as there is room for them', () => {
    for (const [n, more] of [[3, 3], [4, 4], [6, 4], [8, 4]] as const) {
      for (const seed of [4, 5, 6]) expect([n, seed, faults(draw(wild(n, more, seed)))]).toEqual([n, seed, []])
    }
  })
  it('is laid out for the page it is shown on, with low pictures where high ones would leave no room for the words', () => {
    const { task } = timed()
    const [large, small] = [{ x: 960, y: 640 }, { x: 700, y: 460 }]
    const zoomOn = ({ bounds }: TaskDrawing, page: { x: number, y: number }) => Math.min(page.x / bounds.width, page.y / bounds.height)
    expect(draw(task!, { page: large }).memory.pictures).toBe(BLOCK.picture)
    const low = draw(task!, { page: small })
    expect([low.memory.pictures, faults(low)]).toEqual([BLOCK.strip, []])
    expect(zoomOn(low, small)).toBeGreaterThan(zoomOn(draw(task!, { page: large }), small))
    // In a high page the states stand below each other, in a wide one beside each other
    const shape = (page: { x: number, y: number }) => {
      const { bounds: { width, height } } = draw(alternation().task!, { page })
      return width > height ? 'wide' : 'high'
    }
    expect([shape({ x: 320, y: 1200 }), shape({ x: 1200, y: 320 })]).toEqual(['high', 'wide'])
  })
  it('finds room for the words that are read from far away, larger than its own', () => {
    // Thirty states one after the other, each left for one of two zones or when a timer runs out
    const events = ['enter:goalLeft', 'enter:goalRight', 'timer:wait']
    const states = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [
      `step${i}`, { on: { [events[i % 3]!]: [{ goto: `step${(i + 1) % 30}` }] } },
    ]))
    const file = { task: { stateMachine: { initial: 'step0', states } }, worlds: {} }
    const page = { x: 900, y: 560 }
    const drawing = drawTask(file, { measure, picture: () => true, page })
    const zoom = Math.min(page.x / drawing.bounds.width, page.y / drawing.bounds.height)
    expect(zoom).toBeLessThan(0.64)
    const words = smallWords(file, drawing, zoom, measure)
    expect(words).toHaveLength(30)
    for (const [i, { label }] of words.entries()) {
      expect(drawing.states.filter(state => meet(label, state))).toEqual([])
      expect(words.slice(i + 1).filter(other => meet(label, other.label))).toEqual([])
    }
  })
  it('makes room for a state that a person has put somewhere', () => {
    const { task } = timed()
    const free = draw(task!)
    // Right on top of another one
    const drawing = draw(task!, { places: { consume: placeOf(free, 'run') } })
    expect([placeOf(drawing, 'consume'), faults(drawing)]).toEqual([placeOf(free, 'run'), []])
  })
  it('is the same every time', () => {
    expect(draw(wild(9, 5, 7))).toEqual(draw(wild(9, 5, 7)))
  })
  it('is worked out fast enough to follow the mouse', () => {
    const task = wild(8, 6, 3)
    const before = draw(task)
    const moved = before.states[2]!
    const started = performance.now()
    for (let i = 1; i <= 10; i++) draw(task, { before, places: { [moved.id]: [moved.x + 8 * i, moved.y] } })
    expect((performance.now() - started) / 10).toBeLessThan(120)
  })
})

describe('what stays where it is', () => {
  const change = (file: ExperimentFile, edit: (draft: ReturnType<typeof draftOf>) => void) => {
    const next = structuredClone(file)
    edit(draftOf(next))
    return next.task!
  }
  it('the states, when another one comes', () => {
    const file = timed()
    const before = draw(file.task!)
    const after = draw(change(file, draft => addTransition(draft, 'run', 'enter:goalLeft', { goto: addState(draft) })), { before })
    for (const state of before.states) expect(placeOf(after, state.id)).toEqual([state.x, state.y])
    expect(faults(after)).toEqual([])
  })
  it('the others, when one goes', () => {
    const file = timed()
    const before = draw(file.task!)
    const after = draw(change(file, draft => removeStates(draft, ['evaluate'])), { before })
    expect(['iti', 'run', 'consume'].map(id => placeOf(after, id)[0]))
      .toEqual(['iti', 'run', 'consume'].map(id => placeOf(before, id)[0]))
  })
  it('a state that gets another name, with its lines', () => {
    const file = timed()
    const before = draw(file.task!)
    const task = change(file, draft => rename(draft, 'state', 'evaluate', 'judge'))
    const after = draw(task, { before })
    expect(renamedState(['a', 'b', 'c'], ['a', 'x', 'c'])).toEqual({ from: 'b', to: 'x' })
    expect(renamedState(['a', 'b', 'c'], ['a', 'c', 'x'])).toBeNull()
    expect(placeOf(after, 'judge')).toEqual(placeOf(before, 'evaluate'))
    expect(after.flows.map(flow => flow.points)).toEqual(before.flows.map(flow => flow.points))
  })
  it('a line whose neighbours change', () => {
    const file = alternation()
    const before = draw(file.task!)
    const task = structuredClone(file.task!)
    task.stateMachine.states.betweenTrials!.on!['timer:interval']![0]!.do = []
    const after = draw(task, { before })
    const kept = (drawing: TaskDrawing) =>
      drawing.flows.filter(flow => flow.at.state !== 'betweenTrials').map(flow => [flow.points, flow.label])
    expect(kept(after)).toEqual(kept(before))
  })
  it('a state put there by hand', () => {
    const drawing = draw(timed().task!, { places: { consume: [900, 40] } })
    expect(placeOf(drawing, 'consume')).toEqual([900, 40])
    expect(drawing.states.find(state => state.id === 'consume')?.byHand).toBe(true)
    expect(faults(drawing)).toEqual([])
  })
})

describe('what a state says', () => {
  it('lists what it does, and transitions that stay inside it', () => {
    const forage = draw(radial().task!).states.find(state => state.id === 'forage')!
    expect(forage.rows.map(row => row.kind)).toEqual(['action', 'flow', 'flow', 'note'])
    expect(forage.rows.at(-1)).toMatchObject({ kind: 'note', text: 'and 6 more' })
    const { states } = draw(timed().task!)
    expect(states.find(state => state.id === 'run')!.rows)
      .toMatchObject([{ kind: 'action', list: 'entry' }, { kind: 'heading', text: 'on exit' }, { kind: 'action', list: 'exit' }])
    expect(states.find(state => state.id === 'evaluate')!.rows).toEqual([{ kind: 'note', text: 'decides at once' }])
  })
  it('writes a transition that comes back to its state into it, not as a loop beside it', () => {
    const task: Task = {
      variables: { count: { initial: 0 } },
      stateMachine: {
        initial: 'forage',
        states: {
          forage: {
            on: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`enter:spot${i}`, [{ do: [{ freeze: true }], goto: 'forage' }]])),
          }
        },
      },
    }
    const { flows, states: [forage] } = draw(task)
    expect(flows).toEqual([])
    expect(forage!.rows.map(row => row.kind === 'flow' ? row.again : row.kind)).toEqual([true, true, 'note'])
    expect(forage!.rows.at(-1)).toMatchObject({ text: 'and 14 more', flows: { length: 14 } })
  })
  it('sets words in lines that fit', () => {
    const lines = setLines(
      [{ words: [{ text: 'enters' }, { text: 'aVeryLongNameOfAZone', kind: 'zone' }, { text: 'and more words' }], tone: 'when' }],
      150, measure
    )
    expect(lines.map(line => line.words.map(w => w.text))).toEqual([['enters'], ['aVeryLongNameOfAZone'], ['and', 'more', 'words']])
    const cut = setLines([{ words: [{ text: 'one two three four five six seven eight nine ten' }], tone: 'do' }], 60, measure, 2)
    expect(cut).toHaveLength(2)
    expect(cut[1]!.words.at(-1)).toEqual({ text: '\u2026', tight: true })
  })
  it('ends no line between a variable and its value, or a figure and its unit', () => {
    const words = actionsPhrase({ task: {} as Task, worlds: {} }, [
      { reward: { durationMs: 60 } }, { set: { rewardedSide: 'right' } }, { set: { correction: false } },
    ])
    const lines = setLines([{ words, tone: 'do' }], 150, measure).map(line => line.words.map(w => w.text).join(' '))
    expect(lines).toEqual(['reward 60 ms ,', 'rewardedSide = right ,', 'correction = false'])
    // What is too long for any line is broken all the same
    expect(setLines([{ words, tone: 'do' }], 60, measure, 9).length).toBeGreaterThan(4)
  })
})

describe('lines as paths', () => {
  it('turn with a small curve and end inside their arrowhead', () => {
    expect(linePath([[0, 0], [100, 0]])).toBe('M0 0L93 0')
    expect(linePath([[0, 0], [100, 0], [100, 50]])).toBe('M0 0L93 0Q100 0 100 7L100 43')
    expect(headPath([[0, 0], [100, 0]])).toBe('M100 0L91 4L91 -4Z')
    expect(headPath([])).toBe('')
  })
  it('have two bars across them where they lead into another world', () => {
    expect(crossingPath([[0, 0], [100, 0]])).toBe('M84 7L84 -7M80 7L80 -7')
    expect(crossingPath([[0, 100], [0, 0]])).toBe('M7 16L-7 16M7 20L-7 20')
    expect(crossingPath([[0, 0]])).toBe('')
  })
})
