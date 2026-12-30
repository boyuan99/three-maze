// Finding things in a world (src/designer/core/tree.ts): in a snapshot by an index that is made once, in a
// draft by a walk through the tree, with the same answers. And the names that are made for things.
import { describe, expect, it } from 'vitest'
import { createDocument } from '../../../../src/designer/core/document.ts'
import { mirroredName } from '../../../../src/designer/core/commands.ts'
import { findNode, freeId, idProblem, isId, toId, topNodes, walkNodes } from '../../../../src/designer/core/tree.ts'
import { validateExperiment } from '../../../../src/experiment/index.ts'
import { LONGEST_NAME } from '../../../../src/experiment/types.ts'
import { fixture } from './fixture.ts'

const idsOf = (visits: ReturnType<typeof topNodes>) => visits.map(({ node }) => node.id)

describe('finding a node', () => {
  it('gives the same in a snapshot as in a draft', () => {
    const draft = fixture().worlds.maze!, snapshot = createDocument(fixture()).world
    expect(Object.isFrozen(snapshot.objects)).toBe(true)
    const all = [...walkNodes(draft.objects)]
    expect(all.length).toBeGreaterThan(8)
    for (const { node: { id } } of all) {
      expect(findNode(snapshot, id), id).toEqual(findNode(draft, id))
      expect(findNode(snapshot, id), id).toBe(findNode(snapshot, id)) // out of the index
      expect(findNode(draft, id)?.node.id).toBe(id)
    }
    expect([findNode(snapshot, 'nothing'), findNode(draft, 'nothing')]).toEqual([null, null])
  })

  it('follows a draft from change to change', () => {
    const draft = fixture().worlds.maze!
    expect(findNode(draft, 'ball')).not.toBe(null)
    draft.objects = draft.objects.filter(({ id }) => id !== 'ball')
    expect(findNode(draft, 'ball')).toBe(null)
  })

  it('takes the first of two with one id, which a broken file may have', () => {
    const twice = fixture()
    twice.worlds.maze!.objects.push({ type: 'sphere', id: 'floor', radius: 1, position: [0, 0, 0] })
    expect([findNode(createDocument(twice).world, 'floor')?.node.type, findNode(twice.worlds.maze!, 'floor')?.node.type]).toEqual(['box', 'box'])
  })

  it('leaves out what is in a group that is asked for as well', () => {
    const { world } = createDocument(fixture())
    expect(idsOf(topNodes(world, ['armWall', 'arm', 'ball']))).toEqual(['arm', 'ball'])
    expect([idsOf(topNodes(world, ['armWall'])), idsOf(topNodes(world, ['nothing'])), idsOf(topNodes(world, []))]).toEqual([['armWall'], [], []])
  })
})

describe('a name', () => {
  const long = 'x'.repeat(LONGEST_NAME)

  it('is refused with the reason, for the limit of a session too', () => {
    expect(['left', '', '2nd', '_a', 'left wall', '\u7403', long, `${long}x`].map(idProblem)).toEqual([
      null, 'Enter a name', 'A name starts with a letter', 'A name starts with a letter', 'Use only the letters a to z, digits and _',
      'Use only the letters a to z, digits and _', null, 'A name has at most 64 characters',
    ])
  })

  it('that the designer makes is one the format takes, however long what it is made of', () => {
    const sentence = toId('Left wall of the first arm, '.repeat(4))
    expect([sentence.length, isId(sentence)]).toEqual([LONGEST_NAME, true])
    const taken: string[] = [long, 'cage1234567890123456789012', 'wall', 'Wall2']
    for (const wanted of [long, long, 'cage1234567890123456789012', 'wall', `${long}${long}`, mirroredName(`left${'y'.repeat(60)}`)]) {
      const id = freeId(wanted, taken)
      expect(isId(id), id).toBe(true)
      expect(taken.map(name => name.toLowerCase())).not.toContain(id.toLowerCase())
      taken.push(id)
    }
    expect(taken.slice(4)).toEqual([
      `${long.slice(1)}2`, `${long.slice(1)}3`, 'cage1234567890123456789013', 'wall3', `${long.slice(1)}4`, `right${'y'.repeat(59)}`,
    ])
    const file = fixture()
    file.worlds.maze!.objects = [{ type: 'sphere', id: freeId(sentence, [sentence]), radius: 1 }]
    expect(validateExperiment(file).filter(({ severity }) => severity === 'error')).toEqual([])
  })
})
