import { describe, expect, it } from 'vitest'
import { changeUnit, copy, paste, readClip } from '../../../../src/designer/core/clip.ts'
import { findNode, scopeOf } from '../../../../src/designer/core/tree.ts'
import { fixture } from './fixture.ts'
import { difference, worldPoses } from './worldPoses.ts'

describe('copy and paste', () => {
  it('carries objects with their materials and textures, standing where they stood', () => {
    const from = fixture()
    const clip = copy(scopeOf(from), ['object:panel', 'object:pillar', 'zone:goalLeft', 'spawn:second', 'light:1'])!
    expect(Object.keys(clip.materials!)).toEqual(['cue'])
    expect(Object.keys(clip.textures!)).toEqual(['stripes'])
    const text = JSON.stringify(clip)
    const into = fixture()
    const made = paste(scopeOf(into), readClip(text, 'cm')!)
    expect(made).toEqual(['object:panel2', 'object:pillar2', 'zone:goalLeft2', 'spawn:second2', 'light:2'])
    const poses = worldPoses(into)
    expect(difference(poses.get('panel2')!, poses.get('panel')!)).toBeLessThan(1e-5)
    // The same material is used again, not copied
    expect(Object.keys(scopeOf(into).world.materials!)).toEqual(['grey', 'cue'])
  })

  it('renames a material that means something else here', () => {
    const clip = copy(scopeOf(fixture()), ['object:leftWall'])!
    const into = fixture()
    scopeOf(into).world.materials!.cue = { color: '#ff0000' }
    paste(scopeOf(into), clip)
    const { world } = scopeOf(into)
    expect((findNode(world, 'leftWall2')!.node as { material: string }).material).toBe('cue2')
    expect(world.materials!.cue2).toEqual({ texture: 'stripes' })
  })

  it('pastes at the right size into a file with another unit', () => {
    const metres = fixture()
    changeUnit(metres, 'm')
    expect(scopeOf(metres).world.objects[0]).toMatchObject({ size: [0.4, 0.01, 1], position: [0, -0.005, 0] })
    expect(scopeOf(metres).world.textures!.stripes!.period).toEqual([0.04, 0.04])
    paste(scopeOf(metres), copy(scopeOf(fixture()), ['object:ball', 'zone:goalLeft'])!, [100, 0, 0])
    expect(findNode(scopeOf(metres).world, 'ball2')!.node).toMatchObject({ radius: 0.03, position: [1, 0.03, -0.5] })
    expect(scopeOf(metres).world.zones!.goalLeft2!.position).toEqual([0.9, 0.05, -0.9])
    changeUnit(metres, 'cm')
    expect(scopeOf(metres).world.objects.slice(0, 5)).toEqual(scopeOf(fixture()).world.objects)
  })

  it('reads what an agent or a text editor may give', () => {
    const box = { type: 'box', id: 'cue', size: [1, 2, 3] }
    expect(readClip(JSON.stringify(box), 'mm')).toMatchObject({ units: { length: 'mm' }, objects: [box] })
    expect(readClip(JSON.stringify([box]), 'cm')!.objects).toHaveLength(1)
    expect(readClip(JSON.stringify(fixture()), 'mm')).toMatchObject({ units: { length: 'cm' }, objects: expect.any(Array), zones: expect.any(Object) })
    expect(readClip(JSON.stringify({ zones: { a: { position: [0, 0, 0], size: [1, 1, 1] } } }), 'cm')!.zones).toHaveProperty('a')
    for (const text of ['hello', '[]', '{}', '[1]', '{"type":"cube","id":"x"}', 'null', '42']) expect(readClip(text, 'cm'), text).toBe(null)
    expect(copy(scopeOf(fixture()), ['world:maze'])).toBe(null)
  })
})
