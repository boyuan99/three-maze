// What two versions of an experiment have in common is one object (src/designer/core/versions.ts), and
// what that is for: a history of hundreds of versions in the memory of a few.
import { describe, expect, it } from 'vitest'
import { addNode, group, move, remove, setOnNodes } from '../../../../src/designer/core/commands.ts'
import { createDocument } from '../../../../src/designer/core/document.ts'
import { findNode } from '../../../../src/designer/core/tree.ts'
import { copyOf, freeze, isSame, share } from '../../../../src/designer/core/versions.ts'
import type { ExperimentFile } from '../../../../src/experiment/types.ts'
import { fixture } from './fixture.ts'

/** Numbers from 0 to 1 that are the same with every run. */
function dice(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

/** A value such as a file holds, and at times what it must not hold: undefined and -0. */
function anyValue(roll: () => number, depth = 0): unknown {
  const kind = roll()
  if (depth > 3 || kind < 0.45) return [1, 0, -0, 2.5, 'a', 'b', true, null][Math.floor(roll() * 8)]
  const size = Math.floor(roll() * 4)
  if (kind < 0.7) return Array.from({ length: size }, () => anyValue(roll, depth + 1))
  const keys = ['id', 'x', 'y', 'z'].sort(() => roll() - 0.5).slice(0, size)
  return Object.fromEntries(keys.map(key => [key, roll() < 0.1 ? undefined : anyValue(roll, depth + 1)]))
}

/** The same value with a few things in it changed, moved, added or taken away. */
function altered(value: unknown, roll: () => number): unknown {
  if (roll() < 0.06) return anyValue(roll)
  if (Array.isArray(value)) {
    const list = value.map(item => altered(item, roll))
    if (roll() < 0.1) list.splice(Math.floor(roll() * (list.length + 1)), 0, anyValue(roll))
    if (roll() < 0.1) list.reverse()
    return list
  }
  if (typeof value !== 'object' || value === null) return value
  const entries = Object.entries(value).map(([key, item]) => [key, altered(item, roll)] as const)
  if (roll() < 0.05) entries.reverse()
  return Object.fromEntries(entries)
}

describe('versions of a value', () => {
  it('are the same exactly if their texts are, and share() changes no text', () => {
    const roll = dice(7)
    let [equal, different] = [0, 0]
    for (let i = 0; i < 4000; i++) {
      const before = freeze(anyValue(roll)), next = altered(copyOf(before), roll)
      const [old, text] = [JSON.stringify(before), JSON.stringify(next)]
      expect(isSame(before, freeze(copyOf(next)))).toBe(old === text)
      const shared = share(before, next)
      expect(JSON.stringify(shared)).toBe(text)
      expect(JSON.stringify(before)).toBe(old)
      if (typeof before === 'object' && before !== null) expect(shared === before).toBe(old === text)
      if (old === text) equal++
      else different++
    }
    expect([equal > 500, different > 500]).toEqual([true, true])
  })

  it('leave a frozen value as it is', () => {
    const before = { list: [{ id: 'a', at: [1, 2] }, { id: 'b' }] }
    const next = freeze({ list: [{ id: 'a', at: [1, 2] }, { id: 'c' }] })
    expect(share(before, next)).toBe(next)
    expect(next.list[0]).not.toBe(before.list[0])
  })
})

const node = (file: ExperimentFile, id: string) => findNode(file.worlds.maze!, id)!.node

describe('versions of a document', () => {
  it('share every object, material and the task that an edit left alone', () => {
    const doc = createDocument(fixture())
    const before = doc.file
    doc.edit('Move', d => move(d, ['object:panel'], [1, 0, 0]))
    expect(node(doc.file, 'panel')).not.toBe(node(before, 'panel'))
    for (const id of ['floor', 'leftWall', 'armWall', 'pillar', 'ball']) expect(node(doc.file, id), id).toBe(node(before, id))
    for (const id of ['arm', 'cues']) expect(node(doc.file, id), id).not.toBe(node(before, id))
    expect([doc.file.task === before.task, doc.world.materials === before.worlds.maze!.materials]).toEqual([true, true])
  })

  it('find an object again where others came or went before it', () => {
    const doc = createDocument(fixture())
    const before = doc.file
    doc.edit('Remove', d => remove(d, ['object:floor']))
    expect(node(doc.file, 'ball')).toBe(node(before, 'ball'))
    doc.edit('Add', d => addNode(d, { type: 'sphere', id: 'second', radius: 1 }))
    doc.edit('Group', d => group(d, ['object:second']))
    expect([node(doc.file, 'ball') === node(before, 'ball'), node(doc.file, 'arm') === node(before, 'arm')]).toEqual([true, true])
  })

  it('leave a world the same object when only the task or another world changes, also in an edit of the whole file', () => {
    const file = fixture()
    file.worlds.second = structuredClone(file.worlds.maze!)
    const doc = createDocument(file)
    const { maze, second } = doc.file.worlds
    doc.edit('Task', ({ file: draft }) => { draft.task!.stateMachine.states.run!.exit = [{ timer: { cancel: 'iti' } }] })
    expect(doc.file.worlds.maze).toBe(maze)
    doc.edit('Second', ({ file: draft }) => { draft.worlds.second!.fall = 'gravity' }, { whole: true })
    expect([doc.file.worlds.maze === maze, doc.file.worlds.second === second]).toEqual([true, false])
    // The File workspace puts a whole new file in the place of the old one
    doc.replace('Edit the text', { ...structuredClone(doc.file), meta: { title: 'Typed' } })
    expect([doc.file.meta!.title, doc.file.worlds.maze === maze]).toEqual(['Typed', true])
  })

  it('are the saved one again when a change is taken back by hand', () => {
    const doc = createDocument(fixture())
    doc.edit('Hide a collider', d => setOnNodes(d, ['object:floor'], 'collider', 'none'))
    expect(doc.dirty).toBe(true)
    doc.edit('Back', d => setOnNodes(d, ['object:floor'], 'collider', undefined))
    expect(doc.dirty).toBe(false)
    // In another order the keys are written differently
    doc.edit('Order', ({ file }) => {
      const { units, ...others } = file
      delete (file as Partial<ExperimentFile>).units
      Object.assign(file, { ...others, units })
    })
    expect(doc.dirty).toBe(true)
  })

  it('cost what they change: hundreds of steps on a large world hold it once', () => {
    const file = fixture()
    file.worlds.maze!.objects.push(...Array.from({ length: 1000 }, (_, i) =>
      ({ type: 'box' as const, id: `box${i}`, size: [1, 2, 3] as [number, number, number], position: [i, 0, 0] as [number, number, number] })))
    const doc = createDocument(file)
    const versions = [doc.file]
    for (let i = 0; i < 300; i++) {
      doc.edit('Move', d => move(d, [`object:box${i}`], [0, 1, 0]))
      versions.push(doc.file)
    }
    const objects = new Set(versions.flatMap(version => version.worlds.maze!.objects))
    expect(objects.size).toBe(file.worlds.maze!.objects.length + 300)
  })
})
