import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type {
  BoxNode,
  CylinderNode,
  PlaneNode,
  PointLight,
  SphereNode,
  WallNode,
} from '../../../../../src/experiment/types.ts'
import { ref } from '../../../../../src/designer/core/refs.ts'
import { generateExperiment } from '../../../../../src/designer/generators/index.ts'
import { bench, beside, experiment } from './bench.ts'
import type { Bench } from './bench.ts'

const floor: BoxNode = { type: 'box', id: 'ground', size: [120, 1, 120], position: [0, -0.5, 0] }
const wall = (
  id: string,
  from: [number, number],
  to: [number, number],
  more: Partial<WallNode> = {},
): WallNode => ({ type: 'wall', id, from, to, height: 10, ...more })
/** An empty floor to draw on, close enough that a cm is about 13 pixels. */
const plain = (options: Parameters<typeof bench>[1] = {}) =>
  bench(experiment([floor]), { distance: 230, look: [0, 0, 0], ...options })
const steps = (b: Bench) => {
  const labels: string[] = []
  while (b.model.doc.undoLabel) {
    labels.push(b.model.doc.undoLabel)
    b.model.doc.undo()
  }
  return labels
}

describe('box', () => {
  it('takes its footprint from a drag and its height from the pointer, until a click', () => {
    const b = plain({ tool: 'box' })
    b.drag([-10.2, 0, -5.1], [5.3, 0, 7.2])
    // At once the usual height; from there it follows the pointer
    expect([b.readout(), b.selection(), b.tool]).toEqual(['Height 10 cm', [], 'box'])
    const px = b.at([5, 0, 7]).y - b.at([5, 10, 7]).y
    b.move(beside(b.at([5.3, 0, 7.2]), 0, -Math.round(px * 0.6)))
    expect(b.readout()).toBe('Height 16 cm')
    b.click(beside(b.at([5.3, 0, 7.2]), 0, -Math.round(px * 0.6)))
    expect(b.node('box')).toEqual({ type: 'box', id: 'box', size: [15, 16, 12], position: [-2.5, 8, 1] })
    expect([b.selection(), b.tool, steps(b)]).toEqual([['object:box'], 'select', ['Draw a box']])
  })

  it('takes two clicks as well, and two on one place as a usual box there', () => {
    const b = plain({ tool: 'box' })
    b.click([0, 0, 0])
    expect(b.shown.hint!.text).toBe('Click the opposite corner')
    b.move([12, 0, 5])
    b.click([20, 0, 8])
    b.key('Enter')
    expect(b.node('box')).toMatchObject({ size: [20, 10, 8], position: [10, 5, 4] })
    b.use('box')
    b.click([-30, 0, 10])
    b.click([-30, 0, 10])
    b.click([-30, 0, 10])
    expect(b.node('box2')).toMatchObject({ size: [10, 10, 10], position: [-30, 5, 10] })
  })

  it('takes typed sizes, one after the other', () => {
    const b = plain({ tool: 'box' })
    b.press([0, 0, 0])
    b.move([12, 0, -5])
    b.type('25x7.5')
    b.key('Enter')
    // The button is still down; its release does not end the box
    b.release()
    b.type('3')
    expect(b.readout()).toBe('3\u258f cm')
    b.key('Enter')
    expect(b.node('box')).toMatchObject({ size: [25, 3, 7.5], position: [12.5, 1.5, -3.75] })
  })

  it('stands on what is under the pointer', () => {
    const b = bench(
      experiment([floor, { type: 'box', id: 'stand', size: [30, 4, 30], position: [0, 2, 0] }]),
      { distance: 230, tool: 'box' },
    )
    b.drag([-5, 4, -5], [5, 4, 5])
    b.key('Enter')
    expect(b.node('box')).toEqual({
      type: 'box',
      id: 'box',
      size: [10, 10, 10],
      position: [0, 9, 0],
    })
  })

  it('is done with its footprint when one looks straight down', () => {
    const b = plain({ tool: 'box', view: 'top' })
    b.drag([0, 0, 0], [10, 0, 6])
    expect([b.node('box'), b.tool]).toEqual([
      { type: 'box', id: 'box', size: [10, 10, 6], position: [5, 5, 3] },
      'select',
    ])
  })

  it('is drawn with its height in the front view', () => {
    const b = plain({ tool: 'box', view: 'front' })
    b.drag([-10, 0, 60], [5, 8, 60])
    // How far back it stands cannot be drawn: in the middle of the floor
    expect(b.node('box')).toMatchObject({ size: [15, 8, 10], position: [-2.5, 4, 0] })
    b.use('box')
    b.drag([-5, 2, 5], [0, 6, 5])
    // Before what one points at
    expect(b.node('box2')).toMatchObject({ size: [5, 4, 10], position: [-2.5, 4, 10] })
  })

  it('goes on after one while Shift is held, and stops with Escape', () => {
    const b = plain({ tool: 'box', view: 'top' })
    b.drag([0, 0, 0], [10, 0, 6], { shift: true })
    expect(b.tool).toBe('box')
    b.press([20, 0, 0])
    b.move([30, 0, 9])
    expect(b.key('Escape')).toBe(true)
    b.release()
    expect([b.tool, b.model.doc.world.objects.length]).toEqual(['box', 2])
    b.key('Escape')
    expect(b.tool).toBe('select')
  })
})

describe('floor', () => {
  it('has its top at 0, wherever it is drawn', () => {
    const b = plain({ tool: 'floor' })
    b.drag([0, 0, 0], [30, 0, -10])
    expect(b.node('floor')).toEqual({ type: 'box', id: 'floor', size: [30, 1, 10], position: [15, -0.5, -5] })
    expect(b.model.doc.undoLabel).toBe('Draw a floor')
    b.use('floor')
    b.click([40.3, 0, 40.2])
    expect(b.node('floor2')).toMatchObject({ size: [20, 1, 20], position: [40, -0.5, 40] })
  })
})

describe('zone', () => {
  // From above, where no wall stands before the floor: the bench does not cut walls away
  const corridor = () =>
    bench(generateExperiment('tMaze'), { tool: 'zone', distance: 300, look: [0, 0, 60], view: 'top' })

  it('goes to the inner faces of the walls it is drawn between', () => {
    const b = corridor()
    b.drag([-4.7, 0, 60.2], [5.4, 0, 40.1])
    expect(b.model.doc.world.zones!.zone).toEqual({ position: [0, 5, 50], size: [10, 10, 20] })
    expect([b.selection(), b.model.doc.undoLabel]).toEqual([['zone:zone'], 'Draw a zone'])
  })

  it('fills the corridor it is clicked in, and stops at a dead end', () => {
    const b = corridor()
    b.click([1.2, 0, 50.3])
    expect(b.model.doc.world.zones!.zone).toEqual({ position: [0, 5, 50], size: [10, 10, 10] })
    b.use('zone')
    b.click([1.2, 0, 103])
    // The wall behind the start stands at 105
    expect(b.model.doc.world.zones!.zone2).toEqual({ position: [0, 5, 100], size: [10, 10, 10] })
  })

  it('has its usual size where it is clicked in a wall', () => {
    const b = corridor()
    b.click([-5.5, 0, 50])
    expect(b.model.doc.world.zones!.zone!.size).toEqual([10, 10, 10])
  })

  it('turns with the corridor', () => {
    const b = bench(
      experiment([
        floor,
        {
          type: 'group',
          id: 'arm',
          yaw: 30,
          children: [wall('l', [-5.5, 0], [-5.5, -40]), wall('r', [5.5, 0], [5.5, -40])],
        },
      ]),
      { tool: 'zone', distance: 260 },
    )
    // 20 cm out along the arm: heading 30 is toward -x
    b.click([-10, 0, -17.32])
    const { position, size, yaw } = b.model.doc.world.zones!.zone!
    expect([yaw, size]).toEqual([30, [10, 10, 10]])
    expect(Math.hypot(position[0] + 10, position[2] + 17.32)).toBeLessThan(0.3)
  })

  it('is a square of the usual size in the open', () => {
    const b = plain({ tool: 'zone' })
    b.click([10.2, 0, -9.8])
    expect(b.model.doc.world.zones!.zone).toEqual({ position: [10, 5, -10], size: [10, 10, 10] })
  })
})

describe('wall', () => {
  const walls = (b: Bench) =>
    b.model.doc.world.objects
      .filter((n): n is WallNode => n.type === 'wall')
      .map(({ from, to }) => [...from, ...to])

  it('goes from corner to corner in steps of 15 degrees and is one undo step', () => {
    const b = plain({ tool: 'wall' })
    b.click([-20, 0, 10])
    b.move([10, 0, 10.9])
    expect(b.readout()).toBe('30 cm  0\u00b0')
    b.click([10, 0, 10.9])
    b.move([10.7, 0, -15])
    expect(b.readout()).toBe('25 cm  90\u00b0')
    b.click([10.7, 0, -15])
    b.key('Enter')
    // The first wall fills the corner, half its thickness further, and the second begins at its side
    expect(walls(b)).toEqual([
      [-20, 10, 10.5, 10],
      [10, 9.5, 10, -15],
    ])
    expect(b.node('wall')).toEqual({ type: 'wall', id: 'wall', from: [-20, 10], to: [10.5, 10], height: 10 })
    expect([b.selection(), b.tool, steps(b)]).toEqual([
      ['object:wall', 'object:wall2'],
      'wall',
      ['Draw 2 walls'],
    ])
  })

  it('closes on its first corner, and ends with a double-click', () => {
    const b = plain({ tool: 'wall' })
    for (const at of [
      [0, 0, 0],
      [20, 0, 0],
      [20, 0, 15],
      [0, 0, 15],
    ] as const)
      b.click([...at])
    b.click([0.4, 0, 0.3])
    // Each wall fills one corner: all are as long as they were drawn
    expect(walls(b)).toEqual([
      [0.5, 0, 20.5, 0],
      [20, 0.5, 20, 15.5],
      [19.5, 15, -0.5, 15],
      [0, 14.5, 0, -0.5],
    ])
    b.click([-30, 0, 0])
    b.doubleClick([-30, 0, 20])
    expect(walls(b).slice(4)).toEqual([[-30, 0, -30, 20]])
  })

  it('closes too when a floor or a typed length brings the corner to the first one', () => {
    const b = bench(experiment([{ type: 'box', id: 'way', size: [40, 1, 40], position: [0, -0.5, 0] }]), {
      tool: 'wall', distance: 100, look: [0, 0, 0],
    })
    // Always pointing at the edge of the floor, which is farther than 12 pixels from where the corners are
    for (const at of [[-20, 0, -20], [20, 0, -20], [20, 0, 20], [-20, 0, 20]] as const) b.click([...at])
    b.click([-20, 0, -19.8])
    expect(walls(b)).toHaveLength(4)
    expect(b.model.doc.undoLabel).toBe('Draw 4 walls')
    b.model.doc.undo()
    for (const at of [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]] as const) b.click([...at])
    b.move([0, 0, 6])
    b.type('10')
    b.key('Enter')
    expect(walls(b)).toHaveLength(4)
  })

  it('takes exact lengths, takes corners back, and leaves nothing behind when it is dropped', () => {
    const b = plain({ tool: 'wall' })
    b.click([0, 0, 0])
    b.move([20, 0, 0.6])
    b.type('32.5')
    b.key('Enter')
    b.move([32, 0, 20])
    b.click([32, 0, 20])
    b.key('Backspace')
    b.move([33, 0, -10])
    b.click([33, 0, -10])
    b.key('z', { ctrl: true })
    b.click([33, 0, -12])
    b.key('Enter')
    expect(walls(b)).toEqual([
      [0, 0, 33, 0],
      [32.5, -0.5, 32.5, -12],
    ])
    b.click([0, 0, 40])
    b.move([20, 0, 40])
    b.type('17.25')
    b.key('Enter')
    b.key('Enter')
    expect(walls(b).at(-1)).toEqual([0, 40, 17.25, 40])
    const before = b.model.doc.file
    b.click([0, 0, 20])
    b.click([10, 0, 20])
    b.key('Escape')
    b.key('Enter')
    expect([b.model.doc.file === before, b.tool]).toEqual([true, 'wall'])
    b.click([0, 0, 20])
    expect([b.key('Backspace'), b.key('Backspace')]).toEqual([true, false])
  })

  it('ends a dragged piece with Enter: the release that follows adds none', () => {
    const b = plain({ tool: 'wall' })
    b.press([0, 0, 0])
    b.move([20, 0, 0])
    b.type('32')
    b.key('Enter')
    b.release()
    b.key('Enter')
    expect(walls(b)).toEqual([[0, 0, 32, 0]])
  })

  it('begins at the ends of other walls and stands beside floors', () => {
    const b = bench(
      experiment([
        { type: 'box', id: 'way', size: [10, 1, 60], position: [0, -0.5, 0] },
        wall('old', [20.3, -10], [20.3, 10.7]),
      ]),
      { tool: 'wall', distance: 230, look: [0, 0, 0] },
    )
    b.click([20, 0, 10.4])
    b.click([40, 0, 10.4])
    b.key('Enter')
    expect(b.node<WallNode>('wall').from).toEqual([20.3, 10.7])
    // Along the edge of the floor: its inner face is flush with the edge at 5
    b.click([5.2, 0, 30.3])
    b.click([5.2, 0, -30.1])
    b.key('Enter')
    expect(b.node<WallNode>('wall2')).toMatchObject({ from: [5.5, 30.5], to: [5.5, -30.5] })
  })

  it('stands beside a floor from close by too, where 8 pixels are less than half a wall', () => {
    // From here a cm is 60 pixels
    const b = bench(experiment([{ type: 'box', id: 'way', size: [40, 1, 40], position: [0, -0.5, 0] }]), {
      tool: 'wall', distance: 48, look: [20, 0, 20],
    })
    b.click([20, 0, 14])
    b.click([20, 0, 20])
    b.click([15, 0, 20])
    b.key('Enter')
    expect(walls(b)).toEqual([[20.5, 14, 20.5, 21], [20, 20.5, 15, 20.5]])
  })

  it('goes any way with Alt, and can be dragged piece by piece', () => {
    const b = plain({ tool: 'wall' })
    b.drag([0, 0, 0], [20, 0, 3], { alt: true })
    b.key('Enter')
    const [x0, z0, x1, z1] = walls(b)[0] as [number, number, number, number]
    expect([x0, z0].map(Math.round)).toEqual([0, 0])
    expect(Math.hypot(x1 - 20, z1 - 3)).toBeLessThan(0.2)
  })

  it('forgets a chain when another world is opened, and keeps it through an undo elsewhere', () => {
    const b = plain({ tool: 'wall' })
    b.model.doc.edit('Add', ({ world }) => {
      world.objects.push(wall('other', [40, 40], [50, 40]))
    })
    b.click([0, 0, 0])
    b.click([20, 0, 0])
    b.model.doc.undo()
    b.move([20, 0, 10])
    b.click([20, 0, 10])
    b.key('Enter')
    expect(walls(b)).toEqual([
      [0, 0, 20.5, 0],
      [20, 0.5, 20, 10],
    ])
    b.click([0, 0, 30])
    b.click([20, 0, 30])
    b.model.create(experiment([floor]))
    b.move([20, 0, 40])
    b.key('Enter')
    expect(walls(b)).toEqual([])
  })
})

describe('cylinder and ball', () => {
  it('stand on the floor with the radius that was dragged', () => {
    const b = plain({ tool: 'cylinder' })
    b.drag([10.2, 0, 3.9], [16.1, 0, 3.9])
    expect(b.node<CylinderNode>('cylinder')).toEqual({
      type: 'cylinder',
      id: 'cylinder',
      radius: 6,
      height: 10,
      position: [10, 5, 4],
    })
    b.use('sphere')
    b.press([-20, 0, 0])
    b.move([-17, 0, 0])
    b.type('4.5')
    expect(b.readout()).toBe('4.5\u258f cm')
    b.release()
    expect(b.node<SphereNode>('ball')).toEqual({
      type: 'sphere',
      id: 'ball',
      radius: 4.5,
      position: [-20, 4.5, 0],
    })
    b.use('sphere')
    b.click([-40, 0, 10])
    expect(b.node<SphereNode>('ball2')).toMatchObject({ radius: 3, position: [-40, 3, 10] })
  })
})

describe('panel', () => {
  const room = (extra = {}) =>
    bench(
      experiment([
        floor,
        { type: 'group', id: 'north', position: [0, 0, -20], children: [wall('back', [-30, 0], [30, 0])] },
      ]),
      { distance: 230, look: [0, 0, 0], tool: 'panel', ...extra },
    )

  it('hangs before the wall under the pointer and looks out of it, in the group of the wall', () => {
    const b = room()
    b.move([10.3, 5.2, -19.5])
    expect(b.readout()).toBe('8 \u00d7 8 cm')
    b.click([10.3, 5.2, -19.5])
    // In the group's own frame: the face is at 0.5, the panel 0.05 before it
    expect(b.node<PlaneNode>('panel')).toEqual({
      type: 'plane',
      id: 'panel',
      size: [8, 8],
      position: [10, 5, 0.55],
    })
    expect([b.model.doc.world.objects.length, b.selection(), b.model.doc.undoLabel]).toEqual([
      2,
      ['object:panel'],
      'Hang a panel',
    ])
  })

  it('takes its size from a drag, and never leaves the wall', () => {
    const b = room()
    b.drag([0, 2, -19.5], [12, 8, -19.5])
    expect(b.node<PlaneNode>('panel')).toMatchObject({ size: [12, 6], position: [6, 5, 0.55] })
    b.use('panel')
    b.drag([20, 1, -19.5], [60, 9.8, -19.5])
    const { size, position } = b.node<PlaneNode>('panel2')
    expect(position![0] + size[0] / 2).toBe(30)
  })

  it('hangs in the middle of the wall one sees, and never in the wall beside it', () => {
    // The wall runs on behind the left one, as walls that are drawn as one chain do
    const b = bench(
      experiment([floor, wall('back', [-31, -20.5], [30, -20.5]), wall('left', [-30.5, 40], [-30.5, -20])]),
      { distance: 230, look: [0, 0, 0], tool: 'panel' },
    )
    b.click([0.3, 4.9, -20])
    expect(b.node<PlaneNode>('panel').position).toEqual([0, 5, -19.95])
    b.use('panel')
    b.click([-29.5, 5, -20])
    expect(b.node<PlaneNode>('panel2').position).toEqual([-26, 5, -19.95])
  })

  it('hangs nowhere but on upright faces', () => {
    const b = room()
    b.click([0, 0, 20])
    expect([b.model.doc.undoLabel, b.tool]).toEqual([null, 'panel'])
    expect(b.shown.hint!.text).toContain('upright face')
  })

  it('finds the face beside the pointer from above', () => {
    const b = room({ view: 'top' })
    b.click([4.2, 0, -19])
    expect(b.node<PlaneNode>('panel')).toMatchObject({ size: [8, 8], position: [4, 5, 0.55] })
    b.use('panel')
    b.click([4.2, 0, -21])
    expect(b.node<PlaneNode>('panel2')).toMatchObject({ position: [4, 5, -0.55], yaw: 180 })
    // The height cannot be drawn from there but typed, and the panel stays in the middle of the wall
    b.use('panel')
    b.press([10, 0, -19])
    b.move([20, 0, -19])
    b.type('12x8')
    b.key('Enter')
    expect(b.node<PlaneNode>('panel3')).toMatchObject({ size: [12, 8], position: [16, 5, 0.55] })
  })
})

describe('spawn', () => {
  it('looks where the drag went, or along the corridor', () => {
    const b = bench(generateExperiment('tMaze'), {
      tool: 'spawn',
      distance: 300,
      look: [0, 0, 60],
      view: 'top',
    })
    b.drag([0, 0, 50.2], [-20, 0, 49])
    expect(b.model.doc.world.spawns.spawn).toEqual({ position: [0, 0, 50], heading: 90 })
    b.use('spawn')
    b.click([0.3, 0, 90.1])
    // The way out of the stem is along -z
    expect(b.model.doc.world.spawns.spawn2).toEqual({ position: [0, 0, 90] })
    b.use('spawn')
    b.press([0, 0, 30])
    b.move([10, 0, 30])
    b.type('-72')
    expect(b.readout()).toBe('Heading -72\u258f\u00b0')
    b.release()
    expect(b.model.doc.world.spawns.spawn3).toEqual({ position: [0, 0, 30], heading: -72 })
  })

  it('looks to the middle in the open', () => {
    const b = plain({ tool: 'spawn' })
    b.click([30, 0, 0])
    expect(b.model.doc.world.spawns.spawn).toEqual({ position: [30, 0, 0], heading: 90 })
  })
})

describe('light', () => {
  it('hangs ten above the walls, bright enough to be seen', () => {
    const b = plain({ tool: 'light' })
    b.click([10.1, 0, -5.2])
    const [light] = b.model.doc.world.lights as PointLight[]
    expect(light).toEqual({ type: 'point', position: [10, 20, -5], intensity: 1300 })
    expect(b.selection()).toEqual(['light:0'])
  })

  it('hangs where the pointer is in the front view', () => {
    const b = plain({ tool: 'light', view: 'front' })
    b.click([12, 30.2, 60])
    expect((b.model.doc.world.lights as PointLight[])[0]!.position).toEqual([12, 30, 0])
  })
})

describe('measure', () => {
  it('shows a distance with its parts and changes nothing', () => {
    const b = bench(experiment([floor, wall('w', [0, 0], [20, 0], { thickness: 2 })]), {
      tool: 'measure',
      distance: 230,
      look: [0, 0, 0],
    })
    b.click([-20, 0, 30])
    b.move([-0.2, 0, 1.3])
    // Lands on the corner of the wall's foot
    b.click([-0.2, 0, 1.3])
    expect(b.shown.dimensions).toEqual(['35.23 cm', 'x 20 cm', 'z 29 cm'])
    b.move([40, 0, 40])
    expect(b.shown.dimensions).toHaveLength(3)
    expect([b.model.doc.undoLabel, b.tool]).toEqual([null, 'measure'])
    b.key('Escape')
    expect([b.shown.dimensions, b.tool]).toEqual([[], 'measure'])
  })
})

describe('all drawing tools', () => {
  const TOOLS = [
    'box',
    'floor',
    'wall',
    'cylinder',
    'sphere',
    'panel',
    'zone',
    'spawn',
    'light',
    'measure',
  ] as const
  const things = () =>
    bench(
      {
        ...experiment([floor, wall('back', [-30, -20], [30, -20])]),
        worlds: {
          maze: experiment([floor, wall('back', [-30, -20], [30, -20])]).worlds.maze!,
          other: experiment([floor]).worlds.maze!,
        },
      },
      { distance: 230, look: [0, 0, 0] },
    )

  it('say what to do, show what follows the pointer, and take it away when it leaves', () => {
    for (const tool of TOOLS) {
      const b = things()
      b.use(tool)
      b.move(tool === 'panel' ? [0, 5, -19.5] : [10, 0, 10])
      expect(b.shown.hint!.text, tool).toMatch(/^[A-Z].*[^.]$/)
      expect(b.shown.hint!.keys.at(-1), tool).toEqual({ key: 'Esc', does: 'back to Select' })
      expect(b.shown.cursor).toBe('crosshair')
      const shown = () =>
        [b.stage.handles, b.stage.previews]
          .flatMap(group => group.children)
          .filter(part => part.visible && part.type === 'Mesh').length
      expect(shown(), tool).toBeGreaterThan(0)
      b.away()
      expect([shown(), b.shown.labels.length, b.shown.dimensions.length], tool).toEqual([0, 0, 0])
      b.use('select')
      expect(
        [b.stage.handles, b.stage.previews].map(group => group.children.length),
        tool,
      ).toEqual([expect.any(Number), 0])
    }
  })

  /** The bounds of the solids that are drawn but not in the experiment yet; null: nothing. */
  const drawnIn = (b: Bench) => {
    const box = new THREE.Box3()
    b.stage.previews.updateMatrixWorld(true)
    // Their edges are meshes, too, but only a shader knows where they are
    const isSolid = ({ material }: THREE.Mesh) => [material].flat()[0] instanceof THREE.MeshBasicMaterial
    for (const part of b.stage.previews.children) {
      if (part.visible && isSolid(part as THREE.Mesh)) box.expandByObject(part, true)
    }
    return box.isEmpty() ? null : [...box.min, ...box.max].map(v => Math.round(v * 10) / 10 + 0)
  }

  it('show a shape exactly where it will be, also on something that stands on the floor', () => {
    const stand: BoxNode = { type: 'box', id: 'stand', size: [40, 4, 40], position: [15, 2, 15] }
    for (const tool of ['floor', 'wall', 'cylinder', 'sphere', 'panel', 'zone'] as const) {
      const b = bench(experiment([floor, stand, wall('back', [-30, -20], [30, -20])]), {
        tool, distance: 230, look: [0, 0, 0],
      })
      const [from, to]: Array<[number, number, number]> =
        tool === 'panel' ? [[0, 2, -19.5], [10, 8, -19.5]] : [[10, 4, 10], [16, 4, 18]]
      b.press(from)
      b.move(to)
      const shown = drawnIn(b)
      b.release()
      if (tool === 'wall') b.key('Enter')
      const { min, max } = b.stage.bounds(b.selection()[0]!)!
      expect(shown, tool).toEqual([...min, ...max].map(v => Math.round(v * 10) / 10 + 0))
    }
  })

  it('keep what stands, and nothing that strays, while the pointer goes to turn the view between two clicks', () => {
    const turn = (b: Bench) => {
      b.away()
      const before = [drawnIn(b), b.readout(), b.shown.dimensions]
      b.view('top')
      b.view('perspective')
      expect([drawnIn(b), b.readout(), b.shown.dimensions]).toEqual(before)
      return before
    }
    const wall = plain({ tool: 'wall' })
    wall.click([-20, 0, 0])
    wall.click([0, 0, 0])
    wall.move([20, 0, 25])
    expect(drawnIn(wall)![3]).toBeGreaterThan(18)
    expect(wall.readout()).toMatch(/ cm /)
    expect(turn(wall)).toEqual([[-20, 0, -0.5, 0, 10, 0.5], undefined, ['20 cm']])
    // A number still counts, toward where the pointer was; and it goes on when the pointer comes back
    wall.type('3')
    expect(wall.readout()).toBe('3\u258f cm')
    wall.key('Backspace')
    wall.move([0, 0, 15])
    wall.click([0, 0, 15])
    wall.key('Enter')
    expect(wall.node<WallNode>('wall2').to).toEqual([0, 15])

    const measure = plain({ tool: 'measure' })
    measure.click([-20, 0, 0])
    measure.move([10, 0, 15])
    expect(measure.shown.dimensions).toHaveLength(3)
    expect(turn(measure)).toEqual([null, undefined, []])
    measure.click([10, 0, 0])
    expect(turn(measure)).toEqual([null, undefined, ['30 cm']])

    const box = plain({ tool: 'box' })
    box.click([0, 0, 0])
    box.move([12, 0, 9])
    expect(drawnIn(box)).toEqual([0, 0, 0, 12, 0, 9])
    expect(turn(box)).toEqual([null, undefined, []])
    box.click([12, 0, 9])
    box.move(beside(box.at([12, 0, 9]), 0, -200))
    expect(drawnIn(box)![4]).toBeGreaterThan(15)
    // Without the pointer it is as high as it would be with none
    expect(turn(box)).toEqual([[0, 0, 0, 12, 10, 9], undefined, []])
    box.key('Enter')
    expect(box.node<BoxNode>('box').size.filter((_, i) => i !== 1)).toEqual([12, 9])
  })

  it('drop what was begun when another world is entered, and the release does not count', () => {
    for (const tool of TOOLS) {
      const b = things()
      // There is a floor of the same name in the other world: it was not that one that was selected
      b.model.doc.select([ref('object', floor.id)])
      b.use(tool)
      const [from, to]: Array<[number, number, number]> =
        tool === 'panel'
          ? [
              [0, 5, -19.5],
              [10, 8, -19.5],
            ]
          : [
              [10, 0, 10],
              [20, 0, 20],
            ]
      b.press(from)
      b.move(to)
      b.model.doc.enter('other')
      b.tick()
      b.release()
      expect(
        [b.model.doc.undoLabel, b.model.doc.world.objects.length, b.tool, b.shown.dimensions, b.selection()],
        tool,
      ).toEqual([null, 1, tool, [], []])
      // and it can be used in the new world
      if (tool === 'box') {
        b.drag(from, to)
        b.key('Enter')
        expect(b.model.doc.worldId).toBe('other')
        expect(b.node('box')).toMatchObject({ size: [10, 10, 10] })
      }
    }
  })

  it('put the selection aside while they draw, and bring it back when nothing comes of it', () => {
    for (const tool of TOOLS) {
      const b = things()
      const [from, to]: Array<[number, number, number]> =
        tool === 'panel'
          ? [
              [0, 2, -19.5],
              [10, 8, -19.5],
            ]
          : [
              [10, 0, 10],
              [16, 0, 18],
            ]
      b.model.doc.select([ref('object', floor.id)])
      const chosen = b.selection()
      b.use(tool)
      b.move(from)
      expect(b.selection(), tool).toEqual(chosen)
      b.press(from)
      b.move(to)
      // Measuring changes nothing, not even that
      expect(b.selection(), tool).toEqual(tool === 'measure' ? chosen : [])
      b.key('Escape')
      expect(b.selection(), tool).toEqual(chosen)
      b.release()
      if (tool === 'measure') continue
      b.drag(from, to)
      // A box still has to rise, and a chain of walls to be ended
      if (tool === 'box' || tool === 'wall') b.key('Enter')
      const after = b.selection()
      expect([after.length, after[0] === chosen[0]], tool).toEqual([1, false])
      expect([steps(b).length, b.selection()], `${tool}, undone`).toEqual([1, chosen])
      // Left in the middle for another tool
      b.use(tool)
      b.press(from)
      b.use('select')
      expect(b.selection(), `${tool}, left`).toEqual(chosen)
    }
  })

  it('make one undo step each, select what they made and go back to the select tool', () => {
    const made: Record<string, string> = {
      floor: 'object:floor',
      cylinder: 'object:cylinder',
      sphere: 'object:ball',
      panel: 'object:panel',
      zone: 'zone:zone',
      spawn: 'spawn:spawn',
      light: 'light:0',
    }
    for (const [tool, target] of Object.entries(made)) {
      const b = things()
      b.use(tool as (typeof TOOLS)[number])
      const [from, to]: Array<[number, number, number]> =
        tool === 'panel'
          ? [
              [0, 2, -19.5],
              [10, 8, -19.5],
            ]
          : [
              [10, 0, 10],
              [16, 0, 18],
            ]
      const before = b.model.doc.file
      b.drag(from, to)
      expect([b.selection(), b.tool, steps(b).length], tool).toEqual([[target], 'select', 1])
      expect(b.model.doc.file).toEqual(before)
      // With Shift it stays; the name is the next free one
      b.use(tool as (typeof TOOLS)[number])
      b.drag(from, to, { shift: true })
      b.click(tool === 'panel' ? [-15, 5, -19.5] : [-20, 0, 10], { shift: true })
      expect([b.tool, b.selection()], tool).toEqual([
        tool,
        [target.startsWith('light') ? 'light:1' : `${target}2`],
      ])
    }
  })
})
