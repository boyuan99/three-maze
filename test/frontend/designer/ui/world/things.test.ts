// The figures of the data sheets (src/designer/ui/world/things.ts): what is read is what is drawn, a
// written figure is read back, and what should stay in place stays.
import { describe, expect, it } from 'vitest'
import type { ExperimentFile, GroupNode } from '../../../../../src/experiment/types.ts'
import { createDocument } from '../../../../../src/designer/core/document.ts'
import type { Ref } from '../../../../../src/designer/core/refs.ts'
import { changeUnit } from '../../../../../src/designer/core/clip.ts'
import {
  allHave, common, commonOf, endsOf, isTilted, lookOf, middleOf, moveEnd, moveMiddle, read, rotationOf, spanOf, thingOf, thingsOf, write, writeRotation,
} from '../../../../../src/designer/ui/world/things.ts'
import type { Measure } from '../../../../../src/designer/ui/world/things.ts'
import { fixture } from '../../core/fixture.ts'

const docOf = (change?: (file: ExperimentFile) => void) => {
  const file = fixture()
  change?.(file)
  return createDocument(file)
}
const figure = (doc: ReturnType<typeof docOf>, ref: Ref, measure: Measure) => read(thingOf(doc.scope, ref)!, measure)

describe('what a thing is', () => {
  it('names the kind as a person would', () => {
    const { scope } = docOf()
    const kinds = thingsOf(scope, ['object:floor', 'object:leftWall', 'object:pillar', 'object:ball', 'object:panel', 'object:arm', 'zone:goalLeft', 'spawn:start', 'light:1'])
      .map(thing => thing.kind)
    expect(kinds).toEqual(['floor', 'wall', 'cylinder', 'ball', 'panel', 'group', 'zone', 'spawn', 'light'])
  })

  it('leaves out what is gone and what stands nowhere', () => {
    const { scope } = docOf()
    expect(thingsOf(scope, ['object:nobody', 'zone:nobody', 'light:7', 'material:grey', 'world:maze']).length).toBe(0)
    expect(thingOf(scope, 'light:0')!.bounds).toBe(null)
  })

  it('means the first of two with one name, as the commands and the view do, and puts it where it was typed', () => {
    const doc = docOf((file) => {
      const twin = (z: number, radius: number) => ({ type: 'sphere' as const, id: 'twin', radius, position: [0, 5, z] as [number, number, number] })
      file.worlds.maze!.objects = [twin(-10, 2), twin(-60, 7)]
    })
    expect([figure(doc, 'object:twin', 'diameter'), middleOf([thingOf(doc.scope, 'object:twin')!])]).toEqual([4, [0, -10]])
    doc.edit('place', d => moveMiddle(d, ['object:twin'], 2, -30))
    expect(doc.world.objects.map(node => node.type === 'sphere' && node.position![2])).toEqual([-30, -60])
  })

  it('knows what moves with a group that is chosen too', () => {
    const things = thingsOf(docOf().scope, ['object:pillar', 'object:arm', 'object:ball'])
    expect(things.map(thing => [thing.id, thing.carried])).toEqual([['pillar', true], ['arm', false], ['ball', false]])
  })
})

describe('reading', () => {
  it('reads the figures of each kind', () => {
    const doc = docOf()
    expect([figure(doc, 'object:leftWall', 'length'), figure(doc, 'object:leftWall', 'height'), figure(doc, 'object:leftWall', 'thickness')]).toEqual([100, 10, 1])
    expect([figure(doc, 'object:rightWall', 'base'), figure(doc, 'object:rightWall', 'top')]).toEqual([2, 12])
    expect([figure(doc, 'object:floor', 'width'), figure(doc, 'object:floor', 'depth'), figure(doc, 'object:floor', 'thickness'), figure(doc, 'object:floor', 'top')]).toEqual([40, 100, 1, 0])
    expect([figure(doc, 'object:ball', 'diameter'), figure(doc, 'object:ball', 'height')]).toEqual([6, null])
    expect([figure(doc, 'zone:goalRight', 'width'), figure(doc, 'zone:goalRight', 'depth'), figure(doc, 'zone:goalRight', 'turned')]).toEqual([10, 12, 30])
    expect(figure(doc, 'spawn:second', 'turned')).toBe(90)
  })

  it('gives a wall the heading it runs in', () => {
    const doc = docOf((file) => {
      const add = (id: string, to: [number, number]) => file.worlds.maze!.objects.push({ type: 'wall', id, from: [0, 0], to, height: 5 })
      add('ahead', [0, -10]); add('left', [-10, 0]); add('right', [10, 0]); add('back', [0, 10]); add('between', [-10, -10])
    })
    expect(['ahead', 'left', 'right', 'back', 'between'].map(id => figure(doc, `object:${id}`, 'turned'))).toEqual([0, 90, -90, 180, 45])
  })

  it('reads places in the world, through turned groups', () => {
    const doc = docOf()
    // armFloor stands at [0, -5] in a group at [10, -20] that is turned to the left by a quarter
    expect(middleOf([thingOf(doc.scope, 'object:armFloor')!])).toEqual([5, -20])
    expect(endsOf(thingOf(doc.scope, 'object:armWall')!)).toEqual({ from: [10, -20], to: [0, -20] })
    expect(figure(doc, 'object:armWall', 'turned')).toBe(90)
  })

  it('has no single turn for a thing that leans', () => {
    const thing = thingOf(docOf().scope, 'object:panel')!
    expect(isTilted(thing)).toBe(true)
    expect(read(thing, 'turned')).toBe(null)
    expect(rotationOf(thing.node)).toEqual([20, 10, 5])
  })

  it('uses the unit of the file', () => {
    const doc = docOf((file) => changeUnit(file, 'mm'))
    expect(figure(doc, 'object:leftWall', 'length')).toBe(1000)
    expect(endsOf(thingOf(doc.scope, 'object:leftWall')!)).toEqual({ from: [-55, 0], to: [-55, -1000] })
    doc.edit('height', d => write(d, ['object:leftWall'], 'height', 125))
    expect(figure(doc, 'object:leftWall', 'height')).toBe(125)
  })
})

describe('writing', () => {
  const cases: Array<[Ref, Measure, number]> = [
    ['object:leftWall', 'length', 80], ['object:leftWall', 'height', 12.5], ['object:leftWall', 'thickness', 2], ['object:leftWall', 'base', 3], ['object:leftWall', 'turned', 30],
    ['object:floor', 'width', 12], ['object:floor', 'depth', 60], ['object:floor', 'thickness', 2.5], ['object:floor', 'top', 1], ['object:floor', 'turned', -45],
    ['object:pillar', 'diameter', 7], ['object:pillar', 'height', 3], ['object:ball', 'diameter', 9], ['object:ball', 'base', 1],
    ['object:armWall', 'length', 25], ['object:armWall', 'turned', 0], ['object:arm', 'turned', 15],
    ['zone:goalLeft', 'width', 7.05], ['zone:goalLeft', 'height', 20], ['zone:goalLeft', 'base', -1], ['zone:goalRight', 'turned', 0],
    ['spawn:start', 'turned', 22.5], ['spawn:start', 'base', 4], ['light:1', 'base', 50],
  ]
  it.each(cases)('%s: %s = %d is read back', (ref, measure, value) => {
    const doc = docOf()
    doc.edit('change', d => write(d, [ref], measure, value))
    expect(figure(doc, ref, measure)).toBeCloseTo(value, 5)
  })

  it('grows a wall at its end', () => {
    const doc = docOf()
    doc.edit('length', d => write(d, ['object:leftWall'], 'length', 80))
    expect(endsOf(thingOf(doc.scope, 'object:leftWall')!)).toEqual({ from: [-5.5, 0], to: [-5.5, -80] })
  })

  it('keeps the top of a floor and the foot of everything that stands', () => {
    const doc = docOf()
    doc.edit('thickness', d => write(d, ['object:floor'], 'thickness', 3))
    expect([figure(doc, 'object:floor', 'top'), figure(doc, 'object:floor', 'base')]).toEqual([0, -3])
    for (const ref of ['object:rightWall', 'object:pillar', 'zone:goalLeft'] as const) {
      const before = figure(doc, ref, 'base')
      doc.edit('height', d => write(d, [ref], 'height', 17))
      expect(figure(doc, ref, 'base')).toBeCloseTo(before!, 5)
    }
  })

  it('turns about the middle', () => {
    const doc = docOf()
    for (const ref of ['object:leftWall', 'object:floor', 'object:arm', 'zone:goalLeft'] as const) {
      const before = middleOf([thingOf(doc.scope, ref)!])!
      doc.edit('turn', d => write(d, [ref], 'turned', 90))
      const after = middleOf([thingOf(doc.scope, ref)!])!
      expect(after[0]).toBeCloseTo(before[0], 5)
      expect(after[1]).toBeCloseTo(before[1], 5)
    }
  })

  it('brings a group back when it is turned or tilted and back again, whatever is in it', () => {
    const doc = docOf()
    // What is in 'arm' lies to one side of its place; 'cues' is turned inside it and holds a leaning panel
    for (const ref of ['object:arm', 'object:cues'] as const) {
      const group = () => thingOf(doc.scope, ref)!.node as GroupNode
      const middle = () => middleOf([thingOf(doc.scope, ref)!])!
      const { position, yaw } = group(), [x, z] = middle(), turned = figure(doc, ref, 'turned')!
      const stays = () => {
        expect(middle()[0]).toBeCloseTo(x, 4)
        expect(middle()[1]).toBeCloseTo(z, 4)
      }
      const isBack = () => {
        expect(group().yaw).toBeCloseTo(yaw!, 6)
        group().position!.forEach((v, i) => expect(v).toBeCloseTo(position![i]!, 4))
      }
      doc.edit('turn', d => write(d, [ref], 'turned', turned + 37))
      stays()
      doc.edit('turn back', d => write(d, [ref], 'turned', turned))
      isBack()
      doc.edit('tilt', d => writeRotation(d, ref, 0, 25))
      stays()
      expect(group().rotation).toEqual([25, yaw, 0]) // as typed
      doc.edit('upright', d => writeRotation(d, ref, 0, 0))
      expect(group()).not.toHaveProperty('rotation')
      isBack()
    }
  })

  it('moves one end of a wall and leaves the other, also inside a turned group', () => {
    const doc = docOf()
    doc.edit('end', d => moveEnd(d, 'object:armWall', 'to', 0, -4))
    expect(endsOf(thingOf(doc.scope, 'object:armWall')!)).toEqual({ from: [10, -20], to: [-4, -20] })
    doc.edit('end', d => moveEnd(d, 'object:armWall', 'to', 1, -26))
    expect(endsOf(thingOf(doc.scope, 'object:armWall')!)).toEqual({ from: [10, -20], to: [-4, -26] })
    // Not onto the other end
    expect(doc.edit('end', d => moveEnd(d, 'object:leftWall', 'to', 1, 0))).toBe(false)
  })

  it('moves several things as one, and what is in a group once', () => {
    const doc = docOf()
    const refs: Ref[] = ['object:arm', 'object:pillar', 'object:ball']
    const before = thingsOf(doc.scope, refs).map(thing => middleOf([thing])!)
    const [x] = middleOf(thingsOf(doc.scope, refs))!
    doc.edit('move', d => moveMiddle(d, refs, 0, x + 5))
    expect(middleOf(thingsOf(doc.scope, refs))![0]).toBeCloseTo(x + 5, 5)
    thingsOf(doc.scope, refs).forEach((thing, i) => {
      const [nx, nz] = middleOf([thing])!
      expect(nx).toBeCloseTo(before[i]![0] + 5, 5)
      expect(nz).toBeCloseTo(before[i]![1], 5)
    })
  })

  it('gives several things one figure and leaves those without it', () => {
    const doc = docOf()
    const refs: Ref[] = ['object:leftWall', 'object:rightWall', 'object:ball']
    expect(allHave(thingsOf(doc.scope, refs), 'height')).toBe(false)
    expect(commonOf(thingsOf(doc.scope, refs.slice(0, 2)), 'height')).toBe(10)
    expect(commonOf(thingsOf(doc.scope, refs.slice(0, 2)), 'base')).toBe(null)
    doc.edit('base', d => write(d, refs, 'height', 14))
    expect(refs.map(ref => figure(doc, ref, 'height'))).toEqual([14, 14, null])
  })

  it('writes the turns of a leaning thing as they are typed, and an upright one with yaw', () => {
    const doc = docOf()
    doc.edit('lean', d => writeRotation(d, 'object:floor', 0, 35))
    expect(thingOf(doc.scope, 'object:floor')!.node).toMatchObject({ rotation: [35, 0, 0] })
    doc.edit('lean', d => writeRotation(d, 'object:floor', 1, 90))
    doc.edit('lean', d => writeRotation(d, 'object:floor', 0, 0))
    expect(thingOf(doc.scope, 'object:floor')!.node).toMatchObject({ yaw: 90 })
    expect(thingOf(doc.scope, 'object:floor')!.node).not.toHaveProperty('rotation')
  })
})

describe('small things', () => {
  it('finds what values have in common', () => {
    expect(common([3, 3, 3])).toBe(3)
    expect(common([0.1 + 0.2, 0.3])).toBeCloseTo(0.3)
    expect(common(['a', 'b'])).toBe(null)
    expect(common([])).toBe(null)
  })
  it('spans several things', () => {
    expect(spanOf(thingsOf(docOf().scope, ['object:leftWall', 'object:rightWall']))).toEqual([12.5, 12, 100])
  })
  it('looks ahead at 0 and to the left at 90', () => {
    expect(lookOf(0)).toEqual([0, -1])
    expect(lookOf(90)).toEqual([-1, 0])
  })
})
