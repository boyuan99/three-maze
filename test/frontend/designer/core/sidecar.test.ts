import { describe, expect, it } from 'vitest'
import { emptyNotes, emptySidecar, readSidecar, writeSidecar } from '../../../../src/designer/core/sidecar.ts'
import type { SavedView, Sidecar } from '../../../../src/designer/core/sidecar.ts'
import { fixture } from './fixture.ts'

describe('the sidecar', () => {
  const full: Sidecar = {
    ...emptySidecar(),
    worlds: {
      maze: {
        hidden: ['object:ball'], locked: ['zone:goalLeft'], view: { kind: 'top', position: [0, 100, 0], target: [0, 0, 0], zoom: 2 },
        generated: { generator: 'tMaze', values: { stemLength: 100 }, world: 'abc' },
      },
    },
    states: { run: [10, 20] },
  }

  it('comes back as it was written', () => {
    expect(readSidecar(writeSidecar(full), fixture())).toEqual(full)
  })

  it('keeps every view, in words that a program from before some of them can read or leave', () => {
    const kinds = ['perspective', 'top', 'front', 'back', 'left', 'right'] as const
    const named = kinds.map((kind) => {
      const view = { kind, position: [1, 2, 3], target: [4, 5, 6], zoom: 7, ...kind === 'top' ? { turn: 90 as const } : {} } as SavedView
      const text = writeSidecar({ ...full, worlds: { maze: { ...full.worlds.maze!, view } } })
      expect(readSidecar(text, fixture()).worlds.maze!.view).toEqual(view)
      return JSON.parse(text).worlds.maze.view.kind
    })
    expect(named).toEqual(['perspective', 'top', 'front', 'back', 'left', 'side'])
    // As it was read then: one of four kinds, and what is not known is no view, but no harm to the rest
    const then = (kind: string) => ['perspective', 'top', 'front', 'side'].includes(kind)
    expect(named.filter(then)).toEqual(['perspective', 'top', 'front', 'side'])
    const old = JSON.parse(writeSidecar(full))
    old.worlds.maze.view = { kind: 'side', position: [500, 0, 0], target: [0, 5, -50], zoom: 6 }
    expect(readSidecar(JSON.stringify(old), fixture()).worlds.maze).toMatchObject({ view: { kind: 'right', zoom: 6 }, hidden: ['object:ball'] })
    for (const [key, value] of [['kind', 'below'], ['kind', 'right'], ['kind', undefined], ['zoom', 0]]) {
      old.worlds.maze.view = { kind: 'side', position: [500, 0, 0], target: [0, 5, -50], zoom: 6, [key as string]: value }
      expect(readSidecar(JSON.stringify(old), fixture()).worlds.maze).toMatchObject({ view: null, hidden: ['object:ball'] })
    }
    old.worlds.maze.view = { kind: 'top', position: [0, 500, 0], target: [0, 0, 0], zoom: 6, turn: 45 }
    expect(readSidecar(JSON.stringify(old), fixture()).worlds.maze!.view).not.toHaveProperty('turn')
  })

  it('forgets what no longer exists and ignores what it cannot read', () => {
    const file = fixture()
    const gone = { ...full, worlds: { ...full.worlds, other: emptyNotes(), maze: { ...full.worlds.maze!, hidden: ['object:gone', 'object:ball'] } }, states: { run: [1, 2], gone: [3, 4] } }
    expect(readSidecar(JSON.stringify(gone), file)).toMatchObject({ states: { run: [1, 2] }, worlds: { maze: { hidden: ['object:ball'] } } })
    expect(Object.keys(readSidecar(JSON.stringify(gone), file).worlds)).toEqual(['maze'])
    for (const text of [null, '', '{', '[]', '{"format":"other"}', JSON.stringify({ ...full, version: 2 })]) {
      expect(readSidecar(text, file)).toEqual(emptySidecar())
    }
    const maze = { hidden: [1, 'nonsense', null], locked: ['zone:goalLeft'], view: { kind: 'top', position: [0, 0], target: [0, 0, 0], zoom: 1 }, generated: { generator: 1 } }
    expect(readSidecar(JSON.stringify({ ...full, worlds: { maze }, states: { run: ['a', 1] } }), file)).toEqual(
      { ...emptySidecar(), worlds: { maze: { ...emptyNotes(), locked: ['zone:goalLeft'] } } })
  })
})
