// Many things at once (src/designer/ui/world): the space between them, and repeating them.
import { describe, expect, it } from 'vitest'
import type { ExperimentFile, SceneNode, Vec3 } from '../../../../../src/experiment/types.ts'
import { createDocument } from '../../../../../src/designer/core/document.ts'
import type { Ref } from '../../../../../src/designer/core/refs.ts'
import {
  centerFor, copiesOf, firstPlan, radiusOf, repeatedOf, repeatThings, stepOfRing,
} from '../../../../../src/designer/ui/world/repeat.ts'
import type { RepeatPlan } from '../../../../../src/designer/ui/world/repeat.ts'
import { setSpacing, spacingOf } from '../../../../../src/designer/ui/world/spacing.ts'
import { middleOf, read, thingOf, thingsOf } from '../../../../../src/designer/ui/world/things.ts'

const worldWith = (...objects: SceneNode[]) => createDocument({
  format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' },
  worlds: { w: { fall: 'none', objects, spawns: { start: { position: [0, 0, 0] } } } }, initialWorld: 'w',
} satisfies ExperimentFile)
const pillar = (id: string, position: Vec3): SceneNode => ({ type: 'cylinder', id, radius: 2, height: 10, position })
const refsOf = (doc: ReturnType<typeof worldWith>): Ref[] => doc.world.objects.map((node): Ref => `object:${node.id}`)
const places = (doc: ReturnType<typeof worldWith>, refs = refsOf(doc)) => refs.map(ref => middleOf([thingOf(doc.scope, ref)!])!.map(v => Math.round(v * 1000) / 1000 || 0))

describe('the space between things', () => {
  it('is the free width of a corridor', () => {
    const doc = worldWith(
      { type: 'wall', id: 'left', from: [-5.5, 0], to: [-5.5, -100], height: 10 }, { type: 'wall', id: 'right', from: [5.5, 1], to: [5.5, -100], height: 10 },
    )
    expect(spacingOf(thingsOf(doc.scope, refsOf(doc)))).toEqual([{ axis: 0, gap: 10 }])
    doc.edit('wider', d => setSpacing(d, refsOf(doc), 0, 14))
    expect(places(doc)).toEqual([[-5.5, -50], [9.5, -49.5]])
  })

  it('is the same between all of a row, or mixed, and can be made the same', () => {
    const doc = worldWith(pillar('a', [0, 5, 0]), pillar('c', [30, 5, 0]), pillar('b', [10, 5, 0]))
    const refs = refsOf(doc)
    expect(spacingOf(thingsOf(doc.scope, refs))).toEqual([{ axis: 0, gap: null }])
    doc.edit('even', d => setSpacing(d, refs, 0, 6))
    expect(spacingOf(thingsOf(doc.scope, refs))).toEqual([{ axis: 0, gap: 6 }])
    expect(places(doc, ['object:a', 'object:b', 'object:c'])).toEqual([[0, 0], [10, 0], [20, 0]])
  })

  it('has two directions in a grid, and moves whole ranks', () => {
    const doc = worldWith(...[0, 1, 2].flatMap(i => [0, 1].map(k => pillar(`p${i}${k}`, [14 * i, 5, 9 * k]))))
    expect(spacingOf(thingsOf(doc.scope, refsOf(doc)))).toEqual([{ axis: 0, gap: 10 }, { axis: 2, gap: 5 }])
    doc.edit('wider', d => setSpacing(d, refsOf(doc), 0, 1))
    expect(spacingOf(thingsOf(doc.scope, refsOf(doc)))).toEqual([{ axis: 0, gap: 1 }, { axis: 2, gap: 5 }])
  })

  it('is none between a thing and what stands within its length', () => {
    const wall: SceneNode = { type: 'wall', id: 'wall', from: [-50, 0], to: [50, 0], height: 10 }
    const floor: SceneNode = { type: 'box', id: 'floor', size: [100, 1, 60], position: [0, -0.5, 0] }
    // Pillars before a wall, not in its middle: the wall is no neighbour of theirs
    const doc = worldWith(wall, pillar('a', [-40, 5, 10]), pillar('b', [-20, 5, 10]))
    expect(spacingOf(thingsOf(doc.scope, refsOf(doc)))).toEqual([{ axis: 2, gap: 7.5 }])
    expect(spacingOf(thingsOf(doc.scope, ['object:a', 'object:b']))).toEqual([{ axis: 0, gap: 16 }])
    // Of a floor and all that is on it only one thing can be said: it stands on the floor
    const room = worldWith(floor, wall, pillar('a', [-40, 5, 10]), pillar('b', [30, 5, 20]))
    expect(spacingOf(thingsOf(room.scope, refsOf(room)))).toEqual([{ axis: 1, gap: 0 }])
    // The walls round a room, each running past the end of the next one as they do in corners
    const round = worldWith(floor, ...([
      ['north', [-50, -30.5], [51, -30.5]], ['east', [50.5, -30], [50.5, 31]], ['south', [50, 30.5], [-51, 30.5]], ['west', [-50.5, 30], [-50.5, -31]],
    ] as const).map(([id, from, to]): SceneNode => ({ type: 'wall', id, from: [...from], to: [...to], height: 10 })))
    expect(spacingOf(thingsOf(round.scope, refsOf(round)))).toEqual([{ axis: 1, gap: 0 }])
  })

  it('goes upwards only for what is stacked, and is negative for what overlaps a little', () => {
    const doc = worldWith(pillar('a', [0, 5, 0]), pillar('b', [0, 25, 0]))
    expect(spacingOf(thingsOf(doc.scope, refsOf(doc)))).toEqual([{ axis: 1, gap: 10 }])
    const near = worldWith(pillar('a', [0, 5, 0]), pillar('b', [3, 5, 0]))
    expect(spacingOf(thingsOf(near.scope, refsOf(near)))).toEqual([{ axis: 0, gap: -1 }])
    expect(spacingOf(thingsOf(near.scope, ['object:a']))).toEqual([])
  })
})

describe('repeating', () => {
  const doc = worldWith(pillar('pillar', [0, 5, -40]))
  const refs = refsOf(doc)
  const what = repeatedOf(doc.scope, refs)!
  const plan = (change: Partial<RepeatPlan>): RepeatPlan => ({ ...firstPlan(what), ...change })
  const made = (change: Partial<RepeatPlan>, from = worldWith(pillar('pillar', [0, 5, -40]))) => {
    from.edit('repeat', d => repeatThings(d, refsOf(from), plan(change)))
    return from
  }

  it('begins with something sensible', () => {
    expect(what).toEqual({ middle: [0, 5, -40], size: [4, 10, 4], panels: false })
    expect(firstPlan(what)).toMatchObject({ kind: 'row', row: { count: 3, axis: 0, every: 14 }, ring: { center: [0, 0] }, grid: { everyX: 14, everyZ: 14 } })
    // A long wall is repeated beside itself; something at the origin goes round a point beside it
    expect(firstPlan({ middle: [0, 5, 0], size: [100, 10, 1], panels: false })).toMatchObject({ row: { axis: 2, every: 11 }, ring: { center: [0, -20] } })
    expect(firstPlan(what, { kind: 'grid', grouped: true })).toMatchObject({ kind: 'grid', grouped: true })
  })

  it('goes along the wall with cue panels, not into the room', () => {
    const cue = (id: string, x: number, more = {}): SceneNode => ({ type: 'plane', id, size: [8, 6], position: [x, 5, -19.95], ...more })
    const cues = worldWith(cue('north', 0), cue('west', 30, { yaw: 90 }), { type: 'group', id: 'pair', children: [cue('c', 50), cue('d', 60)] }, pillar('post', [0, 5, 0]))
    const row = (...refs: Ref[]) => firstPlan(repeatedOf(cues.scope, refs)!).row
    expect(row('object:north')).toMatchObject({ axis: 0, every: 18 })
    expect(row('object:west')).toMatchObject({ axis: 2, every: 18 })
    expect(row('object:pair')).toMatchObject({ axis: 0, every: 28 })
    expect(repeatedOf(cues.scope, ['object:north', 'object:post'])!.panels).toBe(false)
  })

  it('makes a row, also the other way and rising', () => {
    const row = made({ row: { count: 4, axis: 0, every: -6, rise: 2 } })
    expect(row.world.objects.map(node => node.id)).toEqual(['pillar', 'pillar2', 'pillar3', 'pillar4'])
    expect(places(row)).toEqual([[0, -40], [-6, -40], [-12, -40], [-18, -40]])
    expect(refsOf(row).map(ref => read(thingOf(row.scope, ref)!, 'base'))).toEqual([0, 2, 4, 6])
    expect(copiesOf(plan({ row: { count: 4, axis: 0, every: -6, rise: 2 } }))).toBe(3)
  })

  it('makes a whole ring and a part of one', () => {
    const ring = made({ kind: 'ring', ring: { count: 4, center: [0, 0], over: 360, turns: true } })
    expect(places(ring)).toEqual([[0, -40], [-40, 0], [0, 40], [40, 0]])
    expect(refsOf(ring).map(ref => read(thingOf(ring.scope, ref)!, 'turned'))).toEqual([0, 90, 180, -90])
    const same = made({ kind: 'ring', ring: { count: 4, center: [0, 0], over: 360, turns: false } })
    expect(places(same)).toEqual(places(ring))
    expect(refsOf(same).map(ref => read(thingOf(same.scope, ref)!, 'turned'))).toEqual([0, 0, 0, 0])
    expect(places(made({ kind: 'ring', ring: { count: 3, center: [0, 0], over: -90, turns: true } }))[2]).toEqual([40, 0])
    expect([stepOfRing({ count: 8, center: [0, 0], over: 360, turns: true }), stepOfRing({ count: 4, center: [0, 0], over: 90, turns: true })]).toEqual([45, 30])
  })

  it('keeps the first one where it is when the radius changes', () => {
    const { ring } = firstPlan(what)
    expect(radiusOf(ring, what)).toBe(40)
    expect(centerFor(ring, what, 25)).toEqual([0, -15])
  })

  it('makes a grid, in a group of its own if wanted', () => {
    const grid = made({ kind: 'grid', grid: { across: 3, deep: 2, everyX: 10, everyZ: 20 }, grouped: true })
    expect(copiesOf(plan({ kind: 'grid', grid: { across: 3, deep: 2, everyX: 10, everyZ: 20 } }))).toBe(5)
    const [group] = grid.world.objects
    expect(group).toMatchObject({ type: 'group', id: 'pillars' })
    expect(group!.type === 'group' && group!.children.map(node => node.id)).toEqual(['pillar', 'pillar2', 'pillar3', 'pillar4', 'pillar5', 'pillar6'])
    expect(places(grid, ['object:pillar3', 'object:pillar4'])).toEqual([[20, -40], [0, -20]])
    expect(grid.selection).toEqual(['object:pillars'])
  })

  it('repeats several things together, and undoes them in one step', () => {
    const two = made({ row: { count: 3, axis: 2, every: 30, rise: 0 } }, worldWith(pillar('a', [0, 5, 0]), pillar('b', [10, 5, 0])))
    expect(two.world.objects.map(node => node.id)).toEqual(['a', 'b', 'a2', 'b2', 'a3', 'b3'])
    two.undo()
    expect(two.world.objects.length).toBe(2)
  })
})
