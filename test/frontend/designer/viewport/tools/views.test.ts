// The tools in every flat view, from each side and on a plan with each side up: what is right in the
// picture is right in the world, what is drawn has the lengths one drew, lengths and handles stand on the
// sides they do from the front, and nothing is offered under the view cube.
import { describe, expect, it } from 'vitest'
import type { BoxNode, CylinderNode, SceneNode, Vec3, WallNode } from '../../../../../src/experiment/types.ts'
import type { View } from '../../../../../src/designer/app/workbench.ts'
import { wayOf } from '../../../../../src/designer/viewport/tools/moving.ts'
import { lengthsOf } from '../../../../../src/designer/viewport/tools/solids.ts'
import { bench, beside, experiment } from './bench.ts'

const ground: BoxNode = { type: 'box', id: 'ground', size: [120, 1, 120], position: [0, -0.5, 0] }
const crate: BoxNode = { type: 'box', id: 'crate', size: [10, 10, 10], position: [0, 5, 0] }

/** Every flat view, with what is right and up in its picture. */
const VIEWS: Array<{ name: string, view: View, turn?: number, right: Vec3, up: Vec3 }> = [
  { name: 'front', view: 'front', right: [1, 0, 0], up: [0, 1, 0] },
  { name: 'back', view: 'back', right: [-1, 0, 0], up: [0, 1, 0] },
  { name: 'left', view: 'left', right: [0, 0, 1], up: [0, 1, 0] },
  { name: 'right', view: 'right', right: [0, 0, -1], up: [0, 1, 0] },
  { name: 'top', view: 'top', turn: 0, right: [1, 0, 0], up: [0, 0, -1] },
  { name: 'top turned by 90', view: 'top', turn: 90, right: [0, 0, -1], up: [-1, 0, 0] },
  { name: 'top turned by 180', view: 'top', turn: 180, right: [-1, 0, 0], up: [0, 0, 1] },
  { name: 'top turned by 270', view: 'top', turn: 270, right: [0, 0, 1], up: [1, 0, 0] },
]
const add = (...terms: Array<readonly [Readonly<Vec3>, number]>): Vec3 =>
  [0, 1, 2].map(i => terms.reduce((sum, [v, k]) => sum + v[i]! * k, 0) + 0) as Vec3
const plain = (v: readonly number[]) => v.map(x => Math.round(x * 1e6) / 1e6 + 0)
/** How far something goes along a direction of the world, or how large it is that way. */
const along = (v: readonly number[], way: Readonly<Vec3>) => v.reduce((sum, x, i) => sum + x * way[i]!, 0)
const sizeOf = (size: readonly number[], way: Readonly<Vec3>) => Math.abs(along(size, way))
/** On which side of a place another one is on the screen, by a pixel at least: right, down. */
const sideOf = (at: { x: number, y: number }, from: { x: number, y: number }) =>
  [at.x - from.x, at.y - from.y].map(v => (Math.abs(v) <= 1 ? 0 : Math.sign(v)))

describe.each(VIEWS)('from the $name', ({ view, turn, right, up }) => {
  const isPlan = view === 'top'
  const open = (options: Parameters<typeof bench>[1] = {}, objects: SceneNode[] = [ground]) =>
    bench(experiment(objects), { view, turn, distance: 230, look: [0, 0, 0], ...options })

  it('shows what it says', () => {
    const b = open(), [x, y] = [b.at([0, 0, 0]).x, b.at([0, 0, 0]).y]
    expect(b.at(add([right, 10])).x).toBeGreaterThan(x)
    expect(b.at(add([right, 10])).y).toBe(y)
    expect(b.at(add([up, 10])).y).toBeLessThan(y)
    expect(b.at(add([up, 10])).x).toBe(x)
  })

  it('draws a box from corner to corner, 20 to the right and 8 up', () => {
    const b = open({ tool: 'box' })
    b.drag(add([right, -5], [up, 2]), add([right, 15], [up, 10]))
    const { size, position } = b.node<BoxNode>('box')
    expect([right, up].map(way => sizeOf(size, way))).toEqual([20, 8])
    expect([right, up].map(way => along(position!, way))).toEqual([5, 6])
  })

  it('draws a wall to the right, as long as it was drawn, and one of an exact length', () => {
    const b = open({ tool: 'wall' })
    b.click(add([right, -20]))
    b.click(add([right, 10]))
    b.move(add([right, 20]))
    b.type('12')
    b.key('Enter')
    b.key('Enter')
    // In one line they are one wall
    const walls = b.model.doc.world.objects.filter((node): node is WallNode => node.type === 'wall')
    const ends = walls.flatMap(({ from, to }) => [from, to]).map(([x, z]) => along([x, 0, z], right))
    expect([Math.min(...ends), Math.max(...ends)]).toEqual([expect.closeTo(-20, 0), expect.closeTo(22, 0)])
    expect(b.model.doc.undoLabel).toMatch(/^Draw/)
  })

  it('draws a cylinder, a zone, a light, a panel and a spawn without a word', () => {
    const b = open({}, [ground, { type: 'wall', id: 'wall', from: [-30, 0], to: [30, 0], height: 10 }])
    b.use('cylinder')
    b.drag(add([right, 30], [up, 20]), add([right, 34], [up, 20]))
    expect(b.node<CylinderNode>('cylinder').radius).toBe(4)
    b.use('zone')
    b.drag(add([right, -30], [up, 12]), add([right, -20], [up, 22]))
    const zone = b.model.doc.world.zones!.zone!
    expect([right, up].map(way => sizeOf(zone.size, way))).toEqual([10, 10])
    b.use('light')
    b.click(add([right, 5], [up, 30]))
    const [light] = b.model.doc.world.lights!
    expect(light!.type === 'point' && along(light!.position, right)).toBe(5)
    b.use('spawn')
    b.drag(add([right, 10], [up, 20]), add([right, 25], [up, 20]))
    // It looks where the drag went: to the right
    const spawn = Object.values(b.model.doc.world.spawns).at(-1)!, a = ((spawn.heading ?? 0) * Math.PI) / 180
    expect(plain([-Math.sin(a), 0, -Math.cos(a)])).toEqual(plain(right))
    b.use('measure')
    b.click(add([right, -10], [up, 14]))
    b.click(add([right, 20], [up, 14]))
    expect(b.shown.dimensions).toContain('30 cm')
  })

  it('moves a thing with the pointer, and to one side only with Shift', () => {
    const b = open({}, [ground, crate])
    b.drag([0, 5, 0], add([[0, 5, 0], 1], [right, 13], [up, 6]))
    expect(plain(b.node<BoxNode>('crate').position!)).toEqual(plain(add([[0, 5, 0], 1], [right, 13], [up, 6])))
    b.model.doc.undo()
    b.drag([0, 5, 0], add([[0, 5, 0], 1], [right, 13], [up, 6]), { shift: true })
    expect(plain(b.node<BoxNode>('crate').position!)).toEqual(plain(add([[0, 5, 0], 1], [right, 13])))
  })

  it('knows which way the arrow keys point', () => {
    const { stage } = open()
    const ways = (['Right', 'Left', 'Up', 'Down'] as const).map(arrow => plain(wayOf(stage, arrow)))
    expect(ways).toEqual([[right, 1], [right, -1], [up, 1], [up, -1]].map(way => plain(add(way as [Vec3, number]))))
  })

  it('pulls the side that is at the right, and the upper one', () => {
    const b = open({}, [ground, crate]), axisOf = (way: Vec3) => way.findIndex(v => Math.abs(v) > 0.5)
    b.model.doc.select(['object:crate'])
    for (const [way, dx, dy] of [[right, 1, 0], [up, 0, -1]] as const) {
      const axis = axisOf(way), handle = b.handles()[`face:${axis}:${Math.sign(way[axis]!)}`]!
      expect(sideOf(handle, b.at([0, 5, 0]))).toEqual([dx, dy])
      const pixels = 5 / b.stage.pixelSize([0, 5, 0])
      b.drag(handle, beside(handle, dx * pixels, dy * pixels))
      expect(b.node<BoxNode>('crate').size[axis]).toBe(15)
      b.model.doc.undo()
      b.model.doc.select(['object:crate'])
    }
  })

  it('has the lengths of a shape below it and to its right', () => {
    const b = open(), size: Vec3 = [20, 12, 16], center: Vec3 = [0, 6, 0]
    const sheet = isPlan ? { u: 0, v: 2 } as const : { u: right[0] ? 0 : 2, v: 1 } as const
    const matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const
    const lines = lengthsOf(b.stage, sheet, { center, size, matrix: [...matrix] })
    expect(lines.map(line => line.text)).toEqual([`${size[sheet.u]} cm`, `${size[sheet.v]} cm`])
    const middle = b.at(center)
    const sides = lines.map(({ from, to, offset }) => sideOf(b.at(add([from, 0.5], [to, 0.5], [offset, 1])), middle))
    expect(sides.map(side => side.join()).sort()).toEqual(['0,1', '1,0'])
  })

  if (isPlan) {
    it('has the handle for the radius of a cylinder at its right', () => {
      const post: CylinderNode = { type: 'cylinder', id: 'post', radius: 6, height: 10, position: [0, 5, 0] }
      const b = open({}, [ground, post])
      b.model.doc.select(['object:post'])
      expect(sideOf(b.handles().radius!, b.at([0, 5, 0]))).toEqual([1, 0])
    })
  }
})

describe('arrow keys in perspective', () => {
  it('point along the axis of the floor that is nearest: from the front right as from the front', () => {
    const { stage } = bench(experiment([ground, crate]), { distance: 300 })
    expect(plain(wayOf(stage, 'Right'))).toEqual([1, 0, 0])
    expect(plain(wayOf(stage, 'Up'))).toEqual([0, 0, -1])
  })
})

describe('the view cube', () => {
  it('covers no handle: what would lie under it is somewhere else, or not there', () => {
    const wall: WallNode = { type: 'wall', id: 'wall', from: [-40, 0], to: [40, 0], height: 10 }
    for (const view of ['perspective', 'top', 'front'] as const) {
      const free = bench(experiment([ground, wall]), { view, distance: 300 })
      free.model.doc.select(['object:wall'])
      const places = Object.values(free.handles())
      expect(places.length).toBeGreaterThan(3)
      for (const { x, y } of places) {
        const cube = { x0: x - 54, y0: y - 54, x1: x + 54, y1: y + 54 }
        const b = bench(experiment([ground, wall]), { view, distance: 300, cube })
        b.model.doc.select(['object:wall'])
        for (const handle of Object.values(b.handles())) {
          const isOutside = handle.x <= cube.x0 - 10 || handle.x >= cube.x1 + 10
            || handle.y <= cube.y0 - 10 || handle.y >= cube.y1 + 10
          expect(isOutside, `${view}: ${handle.id}`).toBe(true)
        }
      }
    }
  })
})
