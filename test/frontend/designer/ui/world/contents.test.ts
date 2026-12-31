// The contents list without its page (src/designer/ui/world): the lines, looking for something,
// selecting, and where a drag will put things.
import { describe, expect, it } from 'vitest'
import type { ExperimentFile, SceneNode } from '../../../../../src/experiment/types.ts'
import { marksOf } from '../../../../../src/designer/app/marks.ts'
import type { Problem } from '../../../../../src/designer/app/model.ts'
import { createDocument } from '../../../../../src/designer/core/document.ts'
import type { Ref } from '../../../../../src/designer/core/refs.ts'
import { refBounds } from '../../../../../src/designer/core/commands.ts'
import { walkNodes } from '../../../../../src/designer/core/tree.ts'
import { dropAt, dropChange, dropProblem, dropThings, movedBy } from '../../../../../src/designer/ui/world/dropping.ts'
import type { Drop } from '../../../../../src/designer/ui/world/dropping.ts'
import { contentsLines, detailOf, findLines, linesToOpen, markOf, partsOf } from '../../../../../src/designer/ui/world/lines.ts'
import type { Folds } from '../../../../../src/designer/ui/world/lines.ts'
import { keyAction, pressLine, rangeOf } from '../../../../../src/designer/ui/world/picking.ts'
import { fixture } from '../../core/fixture.ts'

const docOf = (change?: (file: ExperimentFile) => void) => {
  const file = fixture()
  change?.(file)
  return createDocument(file)
}
const linesOf = (folds: Folds = new Map(), doc = docOf()) => contentsLines(doc.scope, folds)
const treeOf = (nodes: readonly SceneNode[]): unknown[] => nodes.map(n => n.type === 'group' ? [n.id, treeOf(n.children)] : n.id)
const key = (name: string, more: Partial<{ ctrlKey: boolean, shiftKey: boolean, altKey: boolean }> = {}) =>
  ({ key: name, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more })

describe('the lines', () => {
  it('has the five sections with their counts, and the tree', () => {
    const lines = linesOf()
    expect(lines.filter(line => line.ref === null).map(line => [line.name, line.count])).toEqual([
      ['Objects', 8], ['Zones', 2], ['Spawn points', 2], ['Lights', 2], ['Materials', 2],
    ])
    expect(lines.filter(line => line.section === 'objects' && line.ref).map(line => `${line.depth} ${line.name}`)).toEqual([
      '1 floor', '1 leftWall', '1 rightWall', '1 arm', '2 armFloor', '2 armWall', '2 cues', '3 panel', '3 pillar', '1 ball',
    ])
  })

  it('counts how often a material is used, and says size, heading and light', () => {
    const doc = docOf(), lines = linesOf()
    const figure = (name: string) => detailOf(doc.scope, lines.find(line => line.name === name)!).figure
    expect(['grey', 'cue', 'leftWall', 'floor', 'arm', 'second', 'goalLeft'].map(figure)).toEqual(['1', '2', '100', '40\u00d7100', '3', '90\u00b0', '10\u00d712'])
  })

  it('folds groups and sections', () => {
    const lines = linesOf(new Map([['object:cues', false], ['section:zones', false]]))
    const names = lines.map(line => line.name)
    expect(names).toContain('cues')
    expect(names).not.toContain('pillar')
    expect(names).not.toContain('goalLeft')
    expect(lines.find(line => line.name === 'Zones')).toMatchObject({ open: false, count: 2 })
  })

  it('starts long groups folded, and has nothing to fold in an empty section', () => {
    const doc = docOf((file) => {
      const { maze } = file.worlds
      maze!.objects = [{ type: 'group', id: 'many', children: Array.from({ length: 60 }, (_, i) => ({ type: 'sphere', id: `s${i}`, radius: 1 })) }]
      delete maze!.zones
      delete maze!.lights
    })
    const lines = linesOf(new Map(), doc)
    expect(lines.find(line => line.name === 'many')!.open).toBe(false)
    expect(lines.filter(line => line.ref === null).map(line => line.open)).toEqual([true, null, true, null, true])
    expect(linesOf(new Map([['object:many', true]]), doc).filter(line => line.section === 'objects').length).toBe(62)
  })

  it('numbers the lights of one kind', () => {
    const doc = docOf((file) => { file.worlds.maze!.lights!.push({ type: 'point', position: [0, 1, 0] }) })
    expect(linesOf(new Map(), doc).filter(line => line.section === 'lights').map(line => line.name)).toEqual(['Lights', 'Ambient light', 'Lamp 1', 'Lamp 2'])
  })

  it('opens what hides a thing', () => {
    expect(linesToOpen(docOf().scope, ['object:pillar', 'zone:goalLeft']).sort()).toEqual(['object:arm', 'object:cues', 'section:objects', 'section:zones'])
  })

  it('gives a folded line the worst mark of what is under it', () => {
    const doc = docOf()
    const problem = (ref: Ref, severity: Problem['severity']): Problem => ({ ref, world: 'maze', severity, code: 'TM999', pointer: '', message: '' })
    const marks = marksOf([problem('object:pillar', 'error'), problem('object:arm', 'warning'), problem('object:ball', 'info')], 'maze')
    const find = (folds: Folds, name: string) => markOf(doc.scope, linesOf(folds, doc).find(line => line.name === name)!, marks)?.number ?? null
    expect(find(new Map(), 'arm')).toBe(2)
    expect(find(new Map([['object:arm', false]]), 'arm')).toBe(1)
    expect(find(new Map([['section:objects', false]]), 'Objects')).toBe(1)
    expect(find(new Map(), 'Objects')).toBe(null)
  })

  it('is quick for a thousand objects', () => {
    const doc = docOf((file) => {
      file.worlds.maze!.objects = Array.from({ length: 100 }, (_, g) => ({
        type: 'group', id: `g${g}`, children: Array.from({ length: 10 }, (_, i) => ({ type: 'wall', id: `w${g}_${i}`, from: [i, g], to: [i + 1, g], height: 5 })),
      }))
    })
    const before = performance.now()
    for (let i = 0; i < 20; i++) expect(contentsLines(doc.scope, new Map()).length).toBeGreaterThan(1000)
    expect((performance.now() - before) / 20).toBeLessThan(25)
  })
})

describe('looking for something', () => {
  const names = (query: string) => findLines(docOf().scope, query).map(line => line.name)
  it('finds names first, then kinds, materials and notes', () => {
    expect(names('wall')).toEqual(['leftWall', 'rightWall', 'armWall'])
    expect(names('left wall')).toEqual(['leftWall'])
    expect(names('goal')).toEqual(['goalLeft', 'goalRight'])
    expect(names('zone')).toEqual(['goalLeft', 'goalRight'])
    expect(names('cue')).toEqual(['cues', 'cue', 'leftWall', 'panel'])
    expect(names('nothing like it')).toEqual([])
    expect(names('  ')).toEqual([])
  })
  it('says what else matched', () => {
    const [, , wall] = findLines(docOf().scope, 'cue')
    expect(wall).toMatchObject({ name: 'leftWall', note: 'cue', found: [] })
  })
  it('sets the matching parts apart', () => {
    const [line] = findLines(docOf().scope, 'le wa')
    expect(partsOf(line!.name, line!.found)).toEqual([{ text: 'le', strong: true }, { text: 'ft', strong: false }, { text: 'Wa', strong: true }, { text: 'll', strong: false }])
    expect(partsOf('floor', [])).toEqual([{ text: 'floor', strong: false }])
  })
})

describe('selecting', () => {
  const lines = linesOf()
  const at = (name: string) => lines.find(line => line.name === name)!.key
  const press = (selection: Ref[], anchor: string | null, name: string, more = {}) => pressLine(lines, selection, anchor, { key: at(name), ctrl: false, shift: false, ...more })
  it('takes one, adds one, takes one away', () => {
    expect(press([], null, 'floor')).toEqual({ select: ['object:floor'], anchor: 'object:floor' })
    expect(press(['object:floor'], 'object:floor', 'ball', { ctrl: true }).select).toEqual(['object:floor', 'object:ball'])
    expect(press(['object:floor', 'object:ball'], null, 'floor', { ctrl: true }).select).toEqual(['object:ball'])
  })
  it('takes everything from where one began', () => {
    const { select, anchor } = press(['object:leftWall'], 'object:leftWall', 'armFloor', { shift: true })
    expect(select).toEqual(['object:leftWall', 'object:rightWall', 'object:arm', 'object:armFloor'])
    expect(anchor).toBe('object:leftWall')
    expect(rangeOf(lines, at('ball'), at('goalLeft'))).toEqual(['object:ball', 'zone:goalLeft'])
  })
  it('never mixes materials with things that stand in the world', () => {
    expect(press(['object:floor'], 'object:floor', 'grey', { ctrl: true }).select).toEqual(['material:grey'])
    expect(rangeOf(lines, at('goalLeft'), at('cue'))).toEqual(['zone:goalLeft', 'zone:goalRight', 'spawn:start', 'spawn:second', 'light:0', 'light:1'])
  })
  it('moves with the keys, folds with Left and Right, and keeps keys it cannot use from the view', () => {
    expect(keyAction(lines, at('floor'), key('ArrowDown'), 10)).toEqual({ do: 'go', to: at('leftWall'), extend: false })
    expect(keyAction(lines, at('floor'), key('ArrowDown', { shiftKey: true }), 10)).toEqual({ do: 'go', to: at('leftWall'), extend: true })
    expect(keyAction(lines, at('arm'), key('ArrowLeft'), 10)).toEqual({ do: 'fold', key: at('arm'), open: false })
    expect(keyAction(lines, at('arm'), key('ArrowRight'), 10)).toEqual({ do: 'go', to: at('armFloor'), extend: false })
    expect(keyAction(lines, at('pillar'), key('ArrowLeft'), 10)).toEqual({ do: 'go', to: at('cues'), extend: false })
    expect(keyAction(lines, at('ball'), key('ArrowRight'), 10)).toEqual({ do: 'stay' })
    expect(keyAction(lines, null, key('End'), 10)).toEqual({ do: 'go', to: at('cue'), extend: false })
    expect(keyAction(lines, at('ball'), key('a', { ctrlKey: true }), 10)).toEqual({ do: 'all' })
    expect(keyAction(lines, at('ball'), key('Enter'), 10)).toEqual({ do: 'show' })
    for (const other of [key('Delete'), key('F2'), key('w'), key('d', { ctrlKey: true }), key('Enter', { shiftKey: true })]) expect(keyAction(lines, at('ball'), other, 10)).toBe(null)
  })
})

describe('dragging', () => {
  const doc = docOf()
  const lines = linesOf().filter(line => line.section === 'objects' && line.ref)
  const index = (name: string) => lines.findIndex(line => line.name === name)
  const place = (name: string, part: number, depth: number) => dropAt({ lines, line: index(name), part, depth })

  it('goes between lines, into groups, and to the depth asked for at the end of a group', () => {
    expect(place('leftWall', 0.2, 1)).toEqual({ kind: 'between', parent: null, index: 1, gap: 1, depth: 1 })
    expect(place('arm', 0.5, 1)).toEqual({ kind: 'into', parent: 'arm' })
    expect(place('arm', 0.9, 1)).toEqual({ kind: 'between', parent: 'arm', index: 0, gap: 4, depth: 2 })
    // Under pillar three groups end at once
    expect(place('pillar', 0.8, 3)).toEqual({ kind: 'between', parent: 'cues', index: 2, gap: 9, depth: 3 })
    expect(place('pillar', 0.8, 2)).toEqual({ kind: 'between', parent: 'arm', index: 3, gap: 9, depth: 2 })
    expect(place('pillar', 0.8, 1)).toEqual({ kind: 'between', parent: null, index: 4, gap: 9, depth: 1 })
    expect(dropAt({ lines, line: lines.length + 3, part: 0.5, depth: 5 })).toEqual({ kind: 'between', parent: null, index: 5, gap: lines.length, depth: 1 })
    expect(dropAt({ lines, line: -2, part: 0.5, depth: 1 })).toEqual({ kind: 'between', parent: null, index: 0, gap: 0, depth: 1 })
    expect(dropAt({ lines: [], line: 0, part: 0, depth: 1 })).toEqual({ kind: 'between', parent: null, index: 0, gap: 0, depth: 1 })
  })

  const problem = (refs: Ref[], drop: Drop) => dropProblem(doc.scope, movedBy(doc.scope, refs), drop)
  it('says why something cannot go there', () => {
    expect(problem(['object:arm'], { kind: 'into', parent: 'cues' })).toBe('arm cannot go into itself')
    expect(problem(['object:leftWall'], { kind: 'into', parent: 'arm' })).toBe(null)
    const leaning = docOf((file) => { Object.assign(file.worlds.maze!.objects[3]!, { yaw: undefined, rotation: [20, 0, 0] }) })
    expect(dropProblem(leaning.scope, movedBy(leaning.scope, ['object:leftWall']), { kind: 'into', parent: 'arm' })).toMatch(/stand upright/)
    expect(dropProblem(leaning.scope, movedBy(leaning.scope, ['object:ball']), { kind: 'into', parent: 'arm' })).toBe(null)
  })
  it('knows when nothing would change', () => {
    expect(problem(['object:leftWall'], { kind: 'between', parent: null, index: 1, gap: 1, depth: 1 })).toBe('')
    expect(problem(['object:leftWall'], { kind: 'between', parent: null, index: 2, gap: 2, depth: 1 })).toBe('')
    expect(problem(['object:leftWall', 'object:rightWall'], { kind: 'between', parent: null, index: 2, gap: 2, depth: 1 })).toBe('')
    expect(problem(['object:leftWall'], { kind: 'between', parent: null, index: 0, gap: 0, depth: 1 })).toBe(null)
    expect(problem(['object:cues'], { kind: 'into', parent: 'arm' })).toBe('')
  })

  it('knows which group is joined or left', () => {
    const change = (refs: Ref[], parent: string | null) => dropChange(doc.scope, movedBy(doc.scope, refs), { kind: 'between', parent, index: 0, gap: 0, depth: 1 })
    expect(change(['object:leftWall'], 'arm')).toEqual({ into: 'arm' })
    expect(change(['object:pillar'], 'arm')).toEqual({ into: 'arm' })
    expect(change(['object:pillar'], null)).toEqual({ outOf: 'cues' })
    // Another place in the same group, or at the top
    expect(change(['object:pillar'], 'cues')).toBe(null)
    expect(change(['object:leftWall', 'object:ball'], null)).toBe(null)
    // From several places at once
    expect(change(['object:leftWall', 'object:pillar'], null)).toBe(null)
    expect(change(['object:leftWall', 'object:pillar'], 'cues')).toEqual({ into: 'cues' })
  })

  const after = (refs: Ref[], drop: Drop) => {
    const changed = docOf()
    const ids = [...walkNodes(changed.world.objects)].filter(({ node }) => node.type !== 'group').map(({ node }) => node.id)
    const places = ids.map(id => refBounds(changed.scope, `object:${id}`)!)
    changed.edit('drop', d => dropThings(d, refs, drop))
    // Nothing has moved in the world
    ids.forEach((id, i) => refBounds(changed.scope, `object:${id}`)!.min.forEach((v, k) => expect(v).toBeCloseTo(places[i]!.min[k]!, 4)))
    return treeOf(changed.world.objects)
  }
  it('puts one thing or several in their order, where they were dropped', () => {
    expect(after(['object:ball'], { kind: 'between', parent: null, index: 0, gap: 0, depth: 1 }))
      .toEqual(['ball', 'floor', 'leftWall', 'rightWall', ['arm', ['armFloor', 'armWall', ['cues', ['panel', 'pillar']]]]])
    expect(after(['object:ball', 'object:leftWall'], { kind: 'between', parent: 'arm', index: 1, gap: 5, depth: 2 }))
      .toEqual(['floor', 'rightWall', ['arm', ['armFloor', 'leftWall', 'ball', 'armWall', ['cues', ['panel', 'pillar']]]]])
    expect(after(['object:panel', 'object:armFloor'], { kind: 'between', parent: null, index: 2, gap: 2, depth: 1 }))
      .toEqual(['floor', 'leftWall', 'armFloor', 'panel', 'rightWall', ['arm', ['armWall', ['cues', ['pillar']]]], 'ball'])
    expect(after(['object:floor', 'object:rightWall'], { kind: 'into', parent: 'cues' }))
      .toEqual(['leftWall', ['arm', ['armFloor', 'armWall', ['cues', ['panel', 'pillar', 'floor', 'rightWall']]]], 'ball'])
    // Forward in the same list, past itself
    expect(after(['object:floor', 'object:leftWall'], { kind: 'between', parent: null, index: 4, gap: 9, depth: 1 }))
      .toEqual(['rightWall', ['arm', ['armFloor', 'armWall', ['cues', ['panel', 'pillar']]]], 'floor', 'leftWall', 'ball'])
  })
})
