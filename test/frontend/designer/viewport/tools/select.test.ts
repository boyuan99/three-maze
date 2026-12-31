import { describe, expect, it } from 'vitest'
import type {
  BoxNode,
  CylinderNode,
  PlaneNode,
  SceneNode,
  SphereNode,
  WallNode,
} from '../../../../../src/experiment/types.ts'
import { bench, beside, experiment } from './bench.ts'

const box = (id: string, x: number, z: number, more: Partial<BoxNode> = {}): BoxNode => ({
  type: 'box',
  id,
  size: [10, 10, 10],
  position: [x, 5, z],
  ...more,
})
const floor: BoxNode = { type: 'box', id: 'floor', size: [120, 1, 120], position: [0, -0.5, 0] }
const wall = (
  id: string,
  from: [number, number],
  to: [number, number],
  more: Partial<WallNode> = {},
): WallNode => ({ type: 'wall', id, from, to, height: 10, ...more })

describe('choosing things', () => {
  const things = () =>
    bench(
      experiment([
        box('a', -30, 0),
        box('b', 0, 0),
        box('c', 0, -14),
        {
          type: 'group',
          id: 'pair',
          children: [box('d', 30, 0), { type: 'group', id: 'inner', children: [box('e', 30, 20)] }],
        },
      ]),
    )

  it('clicks, adds and takes away with Shift, and clears on nothing', () => {
    const b = things()
    b.click([-30, 10, 0])
    expect(b.selection()).toEqual(['object:a'])
    b.click([0, 10, 0], { shift: true })
    expect(b.selection()).toEqual(['object:a', 'object:b'])
    b.click([-30, 10, 0], { shift: true })
    expect(b.selection()).toEqual(['object:b'])
    b.click([60, 0, -50])
    expect(b.selection()).toEqual([])
    expect(b.model.doc.undoLabel).toBeNull()
  })

  it('takes the thing behind with Ctrl, one after the other', () => {
    const b = things()
    // A point of c's front, hidden behind b
    const place = b.at([0, 3, -9])
    b.click(place)
    expect(b.selection()).toEqual(['object:b'])
    b.click(place, { ctrl: true })
    expect(b.selection()).toEqual(['object:c'])
    b.click(place, { ctrl: true })
    expect(b.selection()).toEqual(['object:b'])
    b.click([-30, 10, 0], { ctrl: true })
    expect(b.selection()).toEqual(['object:a'])
  })

  it('takes the group with a double-click, then the one around it', () => {
    const b = things()
    b.click([30, 10, 20])
    expect(b.selection()).toEqual(['object:e'])
    b.doubleClick([30, 10, 20])
    expect(b.selection()).toEqual(['object:inner'])
    b.doubleClick([30, 10, 20])
    expect(b.selection()).toEqual(['object:pair'])
    b.doubleClick([-30, 10, 0])
    expect(b.selection()).toEqual(['object:a'])
  })

  it('draws a frame: to the right what is wholly in it, to the left what it touches', () => {
    const b = things()
    const [p, q] = [beside(b.at([-36, 0, 6]), -40, 40), beside(b.at([0, 5, 0]), 6, -170)]
    b.press(p)
    b.move(q)
    expect(b.shown.frame).toEqual({ x0: p.x, y0: p.y, x1: q.x, y1: q.y })
    expect(b.selection()).toEqual(['object:a'])
    b.release()
    expect([b.shown.frame, b.selection()]).toEqual([null, ['object:a']])
    b.drag(q, p)
    expect(b.selection()).toEqual(expect.arrayContaining(['object:a', 'object:b']))
    b.click([30, 10, 20])
    b.drag(p, q, { shift: true })
    expect(b.selection()).toEqual(['object:e', 'object:a'])
  })

  it('gives back what was selected when a frame is stopped', () => {
    const b = things()
    b.click([-30, 10, 0])
    b.press([60, 0, 50])
    b.move([-60, 0, -60])
    expect(b.selection().length).toBeGreaterThan(1)
    expect(b.key('Escape')).toBe(true)
    expect([b.selection(), b.shown.frame]).toEqual([['object:a'], null])
    b.move([-70, 0, -70])
    b.release()
    expect(b.selection()).toEqual(['object:a'])
    // With nothing held it takes the selection away
    expect([b.key('Escape'), b.selection(), b.key('Escape')]).toEqual([true, [], false])
  })

  it('does not see locked and hidden things, nor give them handles', () => {
    const b = things()
    b.model.doc.select(['object:a'])
    expect(Object.keys(b.handles()).length).toBeGreaterThan(3)
    b.model.setLocked(['object:a'], true)
    expect(b.handles()).toEqual({})
    b.click([-30, 10, 0])
    expect(b.selection()).toEqual([])
    b.model.doc.select(['object:pair'])
    b.model.setHidden(['object:pair'], true)
    expect(b.handles()).toEqual({})
  })
})

describe('moving', () => {
  it('moves what was grabbed over the floor, to the grid, as one undo step', () => {
    const b = bench(experiment([box('a', -30.5, 0)]))
    const from = [-30.5, 10, 0] as [number, number, number]
    b.press(from)
    b.move(beside(b.at(from), 2, 1))
    expect(b.model.doc.revision).toBe(0)
    for (const x of [-25, -10, 5.3]) b.move([x, 10, 7.8])
    expect(b.readout()).toBe('x 35.5  z 8 cm')
    b.release()
    // Its lower corner stands on the grid: at 5 + 5 it is 0, whatever it was before
    expect(b.node<BoxNode>('a').position).toEqual([5, 5, 8])
    expect([b.model.doc.undoLabel, b.selection()]).toEqual(['Move', ['object:a']])
    b.model.doc.undo()
    expect([b.node<BoxNode>('a').position, b.model.doc.undoLabel]).toEqual([[-30.5, 5, 0], null])
  })

  it('moves a wall by whole steps, so that its corners stay on the grid', () => {
    const b = bench(experiment([wall('w', [-10, 12], [10, 12])]))
    b.drag([0, 10, 12], [0.2, 10, 8.1], { shift: true })
    expect(b.node<WallNode>('w')).toMatchObject({ from: [-10, 8], to: [10, 8] })
    b.drag([4, 10, 8], [11.3, 10, 3.2])
    expect(b.node<WallNode>('w')).toMatchObject({ from: [-3, 3], to: [17, 3] })
  })

  it('meets the faces of others and shows where', () => {
    const b = bench(experiment([box('a', -30, 0), box('b', 20.3, 40)]))
    b.press([-30, 10, 0])
    b.move([10.1, 10, 0.2])
    // a's right face meets b's left one at 15.3
    expect(b.shown.guides).toMatchObject([{ axis: 0, at: 15.3 }])
    b.release()
    expect(b.node<BoxNode>('a').position).toEqual([10.3, 5, 0])
    expect(b.shown.guides).toEqual([])
  })

  it('keeps to one axis with Shift, and off the grid with Alt', () => {
    const b = bench(experiment([box('a', 0, 0)]))
    b.drag([0, 10, 0], [22, 10, 9], { shift: true })
    expect(b.node<BoxNode>('a').position).toEqual([22, 5, 0])
    // Beside the handle of its top: from 3, 3 on it
    b.drag([25, 10, 3], [13.37, 10, 12], { alt: true })
    const [x, y, z] = b.node<BoxNode>('a').position!
    expect([Math.abs(x - 10.37) < 0.2, y, Math.abs(z - 9) < 0.2, Number.isInteger(x)]).toEqual([
      true,
      5,
      true,
      false,
    ])
  })

  it('moves a copy with Ctrl, and selects the copy', () => {
    const b = bench(experiment([box('a', 0, 0)]))
    b.drag([0, 10, 0], [20, 10, 0], { ctrl: true })
    expect([b.node<BoxNode>('a').position, b.node<BoxNode>('a2').position]).toEqual([
      [0, 5, 0],
      [20, 5, 0],
    ])
    expect([b.selection(), b.model.doc.undoLabel]).toEqual([['object:a2'], 'Move a copy'])
    b.model.doc.undo()
    expect(b.model.doc.world.objects).toHaveLength(1)
  })

  it('moves everything that is selected, but nothing that is locked', () => {
    const b = bench(experiment([box('a', 0, 0), box('b', 20, 0), box('c', 40, 0)]))
    b.model.setLocked(['object:c'], true)
    b.model.doc.select(['object:a', 'object:b', 'object:c'])
    b.drag([0, 10, 0], [0, 10, 30])
    expect(['a', 'b', 'c'].map(id => b.node<BoxNode>(id).position![2])).toEqual([30, 30, 0])
  })

  it('takes a typed distance, in steps of the snap angle, and can take it back', () => {
    const b = bench(experiment([box('a', 0.5, 0)]))
    b.press([0.5, 10, 0])
    b.move([9, 10, 1])
    b.type('12.')
    expect(b.readout()).toBe('12.\u258f cm')
    b.key('Backspace')
    b.key('5')
    expect(b.node<BoxNode>('a').position).toEqual([125.5, 5, 0])
    b.key('Backspace')
    b.key('Enter')
    expect(b.node<BoxNode>('a').position).toEqual([12.5, 5, 0])
    // The button is still down: nothing more happens until it is released
    b.move([-40, 10, 0])
    b.release()
    expect(b.node<BoxNode>('a').position).toEqual([12.5, 5, 0])
    expect(b.model.doc.undoLabel).toBe('Move')
  })

  it('puts everything back with Escape', () => {
    const b = bench(experiment([box('a', 0, 0)]))
    b.press([0, 10, 0])
    b.move([30, 10, 0])
    expect(b.node<BoxNode>('a').position).toEqual([30, 5, 0])
    expect(b.key('Escape')).toBe(true)
    b.move([40, 10, 0])
    b.release()
    expect([b.node<BoxNode>('a').position, b.model.doc.undoLabel, b.readout()]).toEqual([
      [0, 5, 0],
      null,
      undefined,
    ])
    // and the document takes changes again
    b.drag([3, 10, 3], [3, 10, 13])
    expect(b.node<BoxNode>('a').position).toEqual([0, 5, 10])
  })

  it('moves in height, too, in the front and the side view', () => {
    const b = bench(experiment([box('a', 0, 0)]), { view: 'front' })
    b.drag([0, 5, 5], [13, 9, 5])
    expect(b.node<BoxNode>('a').position).toEqual([13, 9, 0])
    b.view('right')
    b.drag([18, 9, 0], [18, 9, -21])
    expect(b.node<BoxNode>('a').position).toEqual([13, 9, -21])
  })

  it('leaves everything else alone while it drags, and shortcuts too', () => {
    const b = bench(experiment([box('a', 0, 0)]))
    b.press([0, 10, 0])
    b.move([10, 10, 0])
    expect([b.key('Delete'), b.key('z', { ctrl: true }), b.key('s'), b.key(' ')]).toEqual([
      true,
      true,
      false,
      false,
    ])
    b.release()
    expect(b.key('Delete')).toBe(false)
  })

  it('counts in the unit of the file', () => {
    const b = bench(
      experiment([{ type: 'box', id: 'a', size: [0.1, 0.1, 0.1], position: [0, 0.05, 0] }], {}, 'm'),
    )
    b.press([0, 10, 0])
    b.move([20, 10, 0])
    expect(b.readout()).toBe('x 0.2 m')
    b.type('0.35')
    b.release()
    expect(b.node<BoxNode>('a').position).toEqual([0.35, 0.05, 0])
  })
})

describe('handles', () => {
  const one = (node: SceneNode, view?: 'top' | 'front' | 'right') => {
    const b = bench(experiment([node]), { view, distance: 200 })
    b.model.doc.select([`object:${node.id}`])
    return b
  }

  it('pulls a face and leaves the opposite one where it is', () => {
    const b = one(box('a', 0, 0))
    b.drag(b.handles()['face:0:1']!, beside(b.at([12, 5, 0]), 0, 0))
    expect(b.node<BoxNode>('a')).toMatchObject({ size: [17, 10, 10], position: [3.5, 5, 0] })
    const top = b.handles()['face:1:1']!
    b.press(top)
    b.move(beside(top, 0, -30))
    b.type('25')
    expect(b.readout()).toBe('Height 25\u258f cm')
    b.release()
    expect(b.node<BoxNode>('a')).toMatchObject({ size: [17, 25, 10], position: [3.5, 12.5, 0] })
    expect(b.model.doc.undoLabel).toBe('Change the height')
  })

  it('pulls both sides with Ctrl', () => {
    const b = one(box('a', 0, 0))
    b.drag(b.handles()['face:0:1']!, b.at([8, 5, 0]), { ctrl: true })
    expect(b.node<BoxNode>('a')).toMatchObject({ size: [16, 10, 10], position: [0, 5, 0] })
  })

  it('never makes anything thinner than a millimetre', () => {
    const b = one(box('a', 0, 0))
    b.drag(b.handles()['face:0:1']!, b.at([-30, 5, 0]))
    expect(b.node<BoxNode>('a').size).toEqual([0.1, 10, 10])
    b.press(b.handles()['face:1:1']!)
    b.move(beside(b.handles()['face:1:1']!, 0, 10))
    b.type('0')
    b.release()
    expect(b.node<BoxNode>('a').size[1]).toBe(0.1)
  })

  it('changes the radius of round things about their middle', () => {
    const b = one({ type: 'cylinder', id: 'pillar', radius: 4, height: 12, position: [0, 6, 0] })
    const { radius } = b.handles()
    b.press(radius!)
    b.move(beside(radius!, 20, 0))
    b.type('6.5')
    b.key('Enter')
    b.release()
    expect(b.node<CylinderNode>('pillar')).toMatchObject({ radius: 6.5, height: 12, position: [0, 6, 0] })
  })

  it('keeps a ball on the floor it stands on, and a hanging one where it hangs', () => {
    const b = bench(
      experiment([
        floor,
        { type: 'sphere', id: 'ball', radius: 4, position: [0, 4, 0] },
        { type: 'sphere', id: 'lamp', radius: 4, position: [40, 14, 0] },
      ]),
      { distance: 300 },
    )
    for (const [id, y] of [
      ['ball', 6.5],
      ['lamp', 14],
    ] as const) {
      b.model.doc.select([`object:${id}`])
      b.press(b.handles().radius!)
      b.move(beside(b.handles().radius!, 20, 0))
      b.type('6.5')
      b.release()
      expect(b.node<SphereNode>(id)).toMatchObject({ radius: 6.5, position: [id === 'ball' ? 0 : 40, y, 0] })
    }
  })

  it('turns in steps of 15 degrees, by a typed angle, and freely with Alt', () => {
    const b = one(box('a', 0, 0, { size: [20, 10, 6], yaw: 7 }))
    const center: [number, number, number] = [0, 0, 0]
    const knob = b.handles().turn!
    // The knob goes round the middle: from where it is by about 40 degrees
    const from = Math.atan2(knob.at[2], knob.at[0])
    const radius = Math.hypot(knob.at[0], knob.at[2])
    const round = (degrees: number) =>
      b.at([
        center[0] + radius * Math.cos(from - (degrees * Math.PI) / 180),
        knob.at[1],
        center[2] + radius * Math.sin(from - (degrees * Math.PI) / 180),
      ])
    b.drag(knob, round(40))
    expect(b.node<BoxNode>('a').yaw).toBe(45)
    b.model.doc.undo()
    b.drag(knob, round(-30), { alt: true })
    expect(b.node<BoxNode>('a').yaw).toBeCloseTo(-23, 0)
    b.model.doc.undo()
    b.press(knob)
    b.move(round(10))
    b.type('90')
    expect(b.readout()).toBe('90\u258f\u00b0')
    b.release()
    expect(b.node<BoxNode>('a').yaw).toBe(97)
    b.model.doc.undo()
    // Typed, it goes on the way it was turned, also when the pointer has left the floor over the horizon
    b.press(knob)
    b.move(round(-30))
    b.move({ x: 800, y: -20000 })
    b.type('90')
    b.release()
    expect(b.node<BoxNode>('a').yaw).toBe(-83)
  })

  it('lifts by the pill, onto the tops of others', () => {
    const b = bench(
      experiment([box('a', 0, 0), box('low', 30, 0, { size: [10, 7.3, 10], position: [30, 3.65, 0] })]),
      { distance: 200 },
    )
    b.model.doc.select(['object:a'])
    const { lift } = b.handles()
    const px = Math.abs(b.at([0, 10, 0]).y - b.at([0, 0, 0]).y) / 10
    b.drag(lift!, beside(lift!, 0, Math.round(-7 * px)))
    expect(b.node<BoxNode>('a').position).toEqual([0, 12.3, 0])
  })

  it('shows only what one can take hold of', () => {
    const ids = (b: ReturnType<typeof one>) => Object.keys(b.handles()).sort()
    expect(ids(one(box('a', 0, 0)))).toEqual(['face:0:1', 'face:1:1', 'face:2:1', 'lift', 'move', 'turn'])
    // From above: the four sides, no height and nothing to lift
    expect(ids(one(box('a', 0, 0), 'top'))).toEqual([
      'face:0:-1',
      'face:0:1',
      'face:2:-1',
      'face:2:1',
      'move',
      'turn',
    ])
    // From the front the floor is a line: nothing to turn
    expect(ids(one(box('a', 0, 0), 'front'))).toEqual([
      'face:0:-1',
      'face:0:1',
      'face:1:-1',
      'face:1:1',
      'move',
    ])
    expect(ids(one(wall('w', [-20, 0], [20, 0])))).toEqual([
      'end:from',
      'end:to',
      'face:1:1',
      'face:2:1',
      'lift',
      'move',
      'turn',
    ])
    expect(ids(one({ type: 'sphere', id: 'ball', radius: 5, position: [0, 5, 0] }))).toEqual([
      'lift',
      'move',
      'radius',
    ])
  })

  it('keeps 16 pixels between any two, and the disc off a small thing', () => {
    for (const view of ['perspective', 'top', 'front', 'right'] as const) {
      for (const distance of [60, 120, 250, 500, 1200, 3000]) {
        for (const node of [
          box('a', 0, 0),
          box('a', 0, 0, { size: [3, 3, 3] }),
          wall('a', [-30, 4], [20, -7]),
          { type: 'plane', id: 'a', size: [8, 8], position: [0, 5, 0] } as PlaneNode,
        ]) {
          const b = bench(experiment([node]), { view, distance })
          b.model.doc.select(['object:a'])
          const all = Object.values(b.handles())
          expect(all.length).toBeGreaterThan(0)
          for (const p of all)
            for (const q of all)
              if (p !== q) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(16)
          const bounds = b.stage.bounds('object:a')!
          const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i =>
            b.stage.toScreen([
              i & 1 ? bounds.max[0] : bounds.min[0],
              i & 2 ? bounds.max[1] : bounds.min[1],
              i & 4 ? bounds.max[2] : bounds.min[2],
            ])!,
          )
          const [x0, x1, y0, y1] = [
            Math.min(...corners.map(p => p.x)),
            Math.max(...corners.map(p => p.x)),
            Math.min(...corners.map(p => p.y)),
            Math.max(...corners.map(p => p.y)),
          ]
          const { move } = b.handles()
          const on = move!.x > x0 && move!.x < x1 && move!.y > y0 && move!.y < y1
          if (Math.max(x1 - x0, y1 - y0) < 78) expect(on).toBe(false)
        }
      }
    }
  })
})

describe('whatever happens', () => {
  const two = () => bench(experiment([box('a', 0, 0), box('b', 30, 0)]))

  it('forgets what was pointed at when it is deleted, and when the pointer leaves', () => {
    const b = two()
    b.move([0, 10, 0])
    expect(b.shown.hover).toBe('object:a')
    b.model.doc.edit('Delete', ({ world }) => {
      world.objects.shift()
    })
    b.tick()
    expect(b.shown.hover).toBeNull()
    b.move([30, 10, 0])
    b.away()
    expect(b.shown.hover).toBeNull()
  })

  it('says what to do again when one comes back from another tool without having drawn anything', () => {
    const b = two(), idle = b.shown.hint
    expect(idle!.text).toMatch(/^Click a thing to select it/)
    b.use('panel')
    expect(b.shown.hint).not.toEqual(idle)
    b.use('select')
    expect(b.shown.hint).toEqual(idle)
  })

  it('drags nothing that has gone since the press', () => {
    const b = two()
    b.press([0, 10, 0])
    b.model.doc.edit('Delete', ({ world }) => {
      world.objects.shift()
    })
    b.move([20, 10, 0])
    b.release()
    expect([b.model.doc.undoLabel, b.model.doc.world.objects.length]).toEqual(['Delete', 1])
  })

  it('puts everything back when another tool is chosen in the middle, and leaves the document free', () => {
    const b = two()
    b.press([0, 10, 0])
    b.move([20, 10, 0])
    b.use('box')
    expect([b.node<BoxNode>('a').position, b.model.doc.undoLabel, b.readout(), b.shown.guides]).toEqual([
      [0, 5, 0],
      null,
      undefined,
      [],
    ])
    expect(
      b.model.doc.edit('Other', ({ world }) => {
        world.objects.pop()
      }),
    ).toBe(true)
  })

  it('takes a thing back that a click on a handle would have lost', () => {
    const b = two()
    b.model.doc.select(['object:a'])
    b.tick()
    b.click(b.handles().turn!)
    expect(b.selection()).toEqual(['object:a'])
    b.click([30, 10, 0], { shift: true })
    expect(b.selection()).toEqual(['object:a', 'object:b'])
  })

  it('says what a handle changes while the pointer is over it', () => {
    const b = two()
    b.model.doc.select(['object:a'])
    b.tick()
    const handles = b.handles()
    b.move(handles['face:1:1']!)
    expect([b.readout(), b.shown.cursor, b.shown.hint!.text]).toEqual([
      'Height 10 cm',
      'ns-resize',
      'Drag to change the height',
    ])
    b.move(handles.turn!)
    expect([b.readout(), b.shown.cursor]).toEqual([undefined, 'grab'])
    b.move(handles.move!)
    expect(b.shown.cursor).toBe('move')
    b.move([60, 0, 60])
    expect([b.shown.cursor, b.readout()]).toEqual(['default', undefined])
  })
})

describe('the ends of walls', () => {
  const corner = () => {
    const b = bench(
      experiment([
        floor,
        wall('a', [-20, 0], [20, 0]),
        wall('b', [20, 0], [20, -30]),
        wall('c', [20.5, -30.5], [-20, -30.5]),
      ]),
      { distance: 260 },
    )
    b.model.doc.select(['object:a'])
    return b
  }

  it('take the walls of the same corner along', () => {
    const b = corner()
    const end = b.handles()['end:to']!
    expect(end.at).toEqual([20, 5, 0])
    b.press(end)
    expect(b.shown.hint!.text).toContain('Drag')
    b.move(b.at([28, 5, 9]))
    expect(b.shown.hint!.text).toContain('follow')
    b.release()
    expect([b.node<WallNode>('a').to, b.node<WallNode>('b').from, b.node<WallNode>('b').to]).toEqual([
      [28, 9],
      [28, 9],
      [20, -30],
    ])
    b.model.doc.undo()
    expect(b.node<WallNode>('b').from).toEqual([20, 0])
  })

  it('go alone with Ctrl', () => {
    const b = corner()
    b.drag(b.handles()['end:to']!, b.at([28, 5, 9]), { ctrl: true })
    expect([b.node<WallNode>('a').to, b.node<WallNode>('b').from]).toEqual([
      [28, 9],
      [20, 0],
    ])
  })

  it('run on along the wall while the pointer is close to its line, and take an exact length', () => {
    const b = corner()
    const end = b.handles()['end:to']!
    b.press(end)
    b.move(beside(b.at([33.2, 5, 0]), 1, 3))
    expect(b.readout()).toBe('Length 53 cm')
    b.type('52.5')
    b.release()
    expect([b.node<WallNode>('a').to, b.node<WallNode>('b').from]).toEqual([
      [32.5, 0],
      [32.5, 0],
    ])
  })

  it('stay where they were when a wall would lose its length', () => {
    const b = corner()
    b.press(b.handles()['end:to']!)
    b.move(b.at([20, 5, -20]))
    const before = b.node<WallNode>('b').from
    b.move(b.at([20, 5, -30]))
    b.release()
    expect(b.node<WallNode>('b').from).toEqual(before)
  })

  it('leave a locked wall behind', () => {
    const b = corner()
    b.model.setLocked(['object:b'], true)
    b.drag(b.handles()['end:to']!, b.at([28, 5, 9]))
    expect([b.node<WallNode>('a').to, b.node<WallNode>('b').from]).toEqual([
      [28, 9],
      [20, 0],
    ])
  })
})

describe('a panel on a board that leans', () => {
  it('moves like anything else: only upright faces hold a panel', () => {
    const lean = (degrees: number) => {
      const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]
      const middle: [number, number, number] = [0, 12 - 2.05 * s, 2.05 * c]
      const b = bench(
        experiment([
          floor,
          { type: 'box', id: 'board', size: [30, 20, 4], position: [0, 12, 0], rotation: [degrees, 0, 0] },
          { type: 'plane', id: 'cue', size: [8, 6], position: middle, rotation: [degrees, 0, 0] },
        ]),
        { distance: 260 },
      )
      b.drag(middle, [middle[0] + 5, middle[1], middle[2] + 5])
      return b.node<PlaneNode>('cue').position!.map((v, i) => Math.round(v - middle[i]!))
    }
    for (const degrees of [10, 14, 20]) {
      expect(lean(degrees).map(Math.abs), `${degrees} degrees`).not.toEqual([0, 0, 0])
    }
  })
})

describe('a panel on a wall', () => {
  const room = () =>
    bench(
      experiment([
        floor,
        wall('back', [-30, -20], [30, -20]),
        wall('side', [-30.5, -20.5], [-30.5, 30]),
        { type: 'plane', id: 'cue', size: [8, 6], position: [0, 5, -19.45] },
      ]),
      { distance: 260 },
    )

  it('slides along it, stays on it, and keeps its distance', () => {
    const b = room()
    b.drag([0, 5, -19.45], [11.2, 5.1, -19.45])
    // Counted from the left end of the wall: 30 + 11 - 4 = 37
    expect(b.node<PlaneNode>('cue').position).toEqual([11, 5, -19.45])
    b.drag([11, 5, -19.45], [48, 30, -19.45])
    expect(b.node<PlaneNode>('cue').position).toEqual([26, 7, -19.45])
  })

  it('hangs on it wherever that is, also turned by a degree', () => {
    for (const x of [-20, 0, 20]) {
      const cue: PlaneNode = { type: 'plane', id: 'cue', size: [8, 6], position: [x, 5, -19.4], yaw: 1 }
      const b = bench(experiment([floor, wall('back', [-30, -20], [30, -20]), cue]), { distance: 260 })
      b.drag([x, 5, -19.4], [x + 3, 5, -10])
      // Free of the wall it would have come nearer
      expect(b.node<PlaneNode>('cue').position![2], `at ${x}`).toBe(-19.4)
    }
  })

  it('slides along the wall alone with Shift, also over the wall itself', () => {
    const b = room()
    b.drag([0, 5, -19.45], [14.1, 8.2, -19.5], { shift: true })
    expect(b.node<PlaneNode>('cue').position).toEqual([14, 5, -19.45])
  })

  it('goes over to another wall and faces out of it', () => {
    const b = room()
    b.drag([0, 5, -19.45], [-30, 5, 10])
    const { position, yaw } = b.node<PlaneNode>('cue')
    expect([position![0], position![1], yaw]).toEqual([-29.95, 5, 90])
    expect(position![2]).toBeCloseTo(10, 0)
    b.model.doc.undo()
    expect(b.node<PlaneNode>('cue')).toEqual({
      type: 'plane',
      id: 'cue',
      size: [8, 6],
      position: [0, 5, -19.45],
    })
  })
})
