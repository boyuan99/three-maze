// Names and lengths beside the drawing: where they are written.
import { describe, expect, it } from 'vitest'
import { hullOf } from '../../../../src/designer/analysis/outline.ts'
import type { OrientedBox } from '../../../../src/designer/core/geometry.ts'
import { dimensionsOf, roundDimensions, STAND_OFF } from '../../../../src/designer/viewport/dimensions.ts'
import type { Dimension, DimensionOptions } from '../../../../src/designer/viewport/dimensions.ts'
import { spotsFor } from '../../../../src/designer/viewport/names.ts'
import type { NameItem } from '../../../../src/designer/viewport/names.ts'
import { silhouette } from '../../../../src/designer/viewport/picking.ts'
import type { Lens } from '../../../../src/designer/viewport/picking.ts'
import { runsOf } from '../../../../src/designer/viewport/labels.ts'
import { drawDimension } from '../../../../src/designer/viewport/lengths.ts'
import type { Draft } from '../../../../src/designer/viewport/lengths.ts'
import {
  around, clearOf, cross, crosses, leaderTo, meets, placeNames,
} from '../../../../src/designer/viewport/placement.ts'
import type { NameRequest, Rect, Stroke } from '../../../../src/designer/viewport/placement.ts'
import { box, camera, turnedY, wall } from './shapes.ts'

const PLATE: Rect = { x0: 72, y0: 16, x1: 1584, y1: 984 }
const request = (key: string, x: number, y: number, more: Partial<NameRequest> = {}): NameRequest => ({
  key, rank: 5, x, y, width: 60, height: 14,
  spots: [{ dx: 0, dy: -30 }, { dx: 0, dy: -50 }, { dx: 60, dy: -30 }, { dx: -60, dy: -30 }, { dx: 0, dy: 30 }],
  ...more,
})
const rectsOf = (placed: ReturnType<typeof placeNames>) =>
  placed.map(({ request: { width, height }, x, y }) => around(x, y, width, height))

describe('names', () => {
  it('never lie on each other, whatever the crowd, and the important ones come first', () => {
    for (let seed = 0; seed < 30; seed++) {
      const requests = Array.from({ length: 40 }, (_, i) =>
        request(
          `n${i}`, 500 + 300 * Math.abs(Math.sin(seed + 13.7 * i)),
          400 + 200 * Math.abs(Math.cos(seed * 2 + 7.3 * i)), { rank: i % 6 },
        ))
      const taken = [around(600, 450, 120, 40)], strokes: Stroke[] = [[500, 500, 900, 560]]
      const placed = placeNames(requests, taken, strokes, PLATE, new Map()), rects = rectsOf(placed)
      rects.forEach((a, i) => {
        for (const b of [...rects.slice(i + 1), ...taken]) expect(meets(a, b)).toBe(false)
        for (const line of strokes) expect(crosses(line, a)).toBe(false)
      })
      // A name of the first rank is left out only if even alone it would find no room
      const first = requests.filter(r => r.rank === 0)
      const alone = placeNames(first, taken, strokes, PLATE, new Map())
      expect(placed.map(p => p.request).filter(r => first.includes(r))).toEqual(alone.map(p => p.request))
    }
  })

  it('stay on the plate, off the tool column', () => {
    const requests = [request('left', 80, 500), request('top', 800, 20), request('corner', 1580, 980)]
    for (const rect of rectsOf(placeNames(requests, [], [], PLATE, new Map()))) {
      expect(rect.x0).toBeGreaterThanOrEqual(72)
      expect(rect.y0).toBeGreaterThanOrEqual(16)
      expect(rect.x1).toBeLessThanOrEqual(1584)
      expect(rect.y1).toBeLessThanOrEqual(984)
    }
  })

  it('keep their spot while it is free, even when a better one becomes free', () => {
    const memory = new Map<string, number>(), blocked = [around(500, 470, 70, 14)], me = request('a', 500, 500)
    const { spot } = placeNames([me], blocked, [], PLATE, memory)[0]!
    expect(spot).not.toBe(0)
    expect(placeNames([me], [], [], PLATE, memory)[0]!.spot).toBe(spot)
    expect(placeNames([me], [], [], PLATE, new Map())[0]!.spot).toBe(0)
    // And they do not tremble when the thing moves by a pixel to and fro
    let hops = 0, last = spot
    for (let i = 0; i < 100; i++) {
      const [now] = placeNames(
        [request('a', 500 + (i % 2), 500), request('b', 530, 500 + (i % 3), { rank: 6 })], [], [], PLATE,
        memory,
      )
      if (now!.spot !== last) hops++
      last = now!.spot
    }
    expect(hops).toBeLessThanOrEqual(1)
  })

  it('have no leader that lies on the arrow they belong to', () => {
    for (let degrees = 0; degrees < 360; degrees += 15) {
      const angle = (degrees * Math.PI) / 180, arrow = [Math.cos(angle), Math.sin(angle)] as const
      const spots = [{ dx: 80, dy: 42 }, { dx: -80, dy: 42 }, { dx: 0, dy: 34 }]
      const start = request('start', 800, 500, { arrow, spots })
      const { x, y } = placeNames([start], [], [], PLATE, new Map())[0]!
      const [, , lx, ly] = leaderTo(800, 500, around(x, y, 60, 14)), length = Math.hypot(lx - 800, ly - 500)
      expect(((lx - 800) * arrow[0] + (ly - 500) * arrow[1]) / length).toBeLessThan(0.88)
    }
  })

  it('have a leader from the anchor to the near side of the text', () => {
    const text = around(500, 400, 60, 14)
    expect(leaderTo(500, 500, text)).toEqual([500, 500, 500, 408])
    expect(leaderTo(400, 402, text)).toEqual([400, 402, 467, 400])
    const [x, y] = clearOf([500, 500, 500, 408], [around(500, 500, 22, 22)])
    expect([x, y]).toEqual([500, 489])
  })

  it('stand clear of what they name', () => {
    const lens = camera({ at: [0, 0, 0] })
    for (const body of [
      box('zone', [10, 10, 10], [0, 5, 0]), wall('long', [-40, 10], [40, -20]),
      box('turned', [20, 4, 3], [5, 2, 5], turnedY(40)),
    ]) {
      const item: NameItem = {
        key: `object:${body.id}`, text: body.id, tone: 'object', mark: null, rank: 1, body, kind: 'object',
        floor: false,
      }
      const { x, y, spots } = spotsFor(item, 60, lens, PLATE)!, outline = silhouette(body, lens)!
      const rect = around(x + spots[0]!.dx, y + spots[0]!.dy, 60, 14)
      const corners: Array<[number, number]> = [[rect.x0, rect.y1], [rect.x1, rect.y1]]
      // Its corners are outside the hull of the thing: adding them makes the hull larger
      for (const corner of corners) {
        expect(hullOf([...outline, corner]).some(p => p[0] === corner[0] && p[1] === corner[1])).toBe(true)
      }
    }
  })

  it('have a leader from the side of the thing they are on, and stand under the whole of a side view', () => {
    const nameOf = (body: ReturnType<typeof box>): NameItem => ({
      key: `object:${body.id}`, text: body.id, tone: 'object', mark: null, rank: 1, body, kind: 'object',
      floor: false,
    })
    const lens = camera({ view: 'front' })
    const crate = nameOf(box('crate', [10, 6, 10], [0, 7, 0]))
    const { x, y, spots } = spotsFor(crate, 40, lens, PLATE)!
    const [upper, lower] = [lens.project([0, 10, 0])!, lens.project([0, 4, 0])!]
    expect([x, y]).toEqual([expect.closeTo(upper.x), expect.closeTo(upper.y)])
    const below = spots.filter(spot => spot.from && spot.dx === 0)
    expect(below.length).toBeGreaterThan(0)
    for (const { from, dy } of below) {
      expect(y + from![1]).toBeCloseTo(lower.y)
      expect(y + dy).toBeGreaterThan(lower.y)
    }
    // Beside it: from its left or right side at half its height
    const beside = spots.filter(spot => spot.from && spot.from[0] !== 0)
    expect(beside.map(spot => Math.sign(spot.from![0]) === Math.sign(spot.dx))).toEqual([true, true])
    // The rest of the drawing goes down to here
    const foot = lens.project([0, -1, 0])!.y
    for (const { dy } of spotsFor(crate, 40, lens, PLATE, foot)!.spots.filter(s => s.from && s.dx === 0)) {
      expect(y + dy).toBeGreaterThan(foot)
    }
  })

  it('are figures, units and words, each in its own type', () => {
    const typeOf = (text: string) => runsOf(text, 't').map(run => [run.text, run.className.replace(/^t ?/, '')])
    expect(typeOf('Width 12.5 cm')).toEqual([
      ['Width ', ''], ['12.5', 'vp-text--figure'], [' cm', 'vp-text--unit'],
    ])
    expect(typeOf('-3 cm')).toEqual([['-3', 'vp-text--figure'], [' cm', 'vp-text--unit']])
    expect(typeOf('arm')).toEqual([['arm', '']])
    // Nothing is lost
    const words = (text: string) => text.replace(/\s+/g, ' ')
    for (const text of ['x +5  z -3 cm', 'Radius 0.5 m', '30\u00b0', '8 \u00d7 8 cm']) {
      expect(words(runsOf(text, 't').map(run => run.text).join(''))).toBe(words(text))
    }
  })
})

describe('strokes', () => {
  it('cross each other in the middle, not at an end that touches', () => {
    expect(cross([0, 0, 10, 10], [0, 10, 10, 0])).toBe(true)
    expect(cross([0, 0, 10, 0], [5, 0, 5, 10])).toBe(false)
    expect(cross([0, 0, 10, 0], [0, 1, 10, 1])).toBe(false)
    expect(cross([0, 0, 10, 0], [12, -5, 12, 5])).toBe(false)
  })
})

describe('dimensions', () => {
  const turned = (size: [number, number, number], degrees: number): OrientedBox => {
    const c = Math.cos((degrees * Math.PI) / 180), s = Math.sin((degrees * Math.PI) / 180)
    return { center: [0, size[1] / 2, 0], matrix: [c, 0, s, 0, 1, 0, -s, 0, c], size }
  }
  /** The lengths of a box with nothing in the way and texts of 40 pixels. */
  const measure = (
    kind: 'box' | 'zone' | 'wall', box: OrientedBox, lens: Lens, more: Partial<DimensionOptions> = {}, memory = new Map(),
  ) => dimensionsOf(kind, box, lens, memory, { away: 0, blocked: () => 0, width: () => 40, ...more })
  const drawn = (lens: Lens, { from, to, offset }: Dimension): Stroke => {
    const [a, b] = [from, to].map(p => lens.project([p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]])!)
    return [a!.x, a!.y, b!.x, b!.y]
  }

  it('measure the thing itself, and stand off it by the same distance from everywhere', () => {
    for (const angle of [0, 20, 45, 110]) {
      for (const yaw of [0.3, 0.576, 2, 4]) {
        const lens = camera({ at: [0, 5, 0], yaw }), measured = turned([30, 12, 14], angle)
        const list = measure('box', measured, lens)
        expect(list.map(d => [d.key, d.length])).toEqual([['width', 30], ['depth', 14], ['height', 12]])
        const corners =
          [-0.5, 0.5].flatMap(x => [-0.5, 0.5].flatMap(y => [-0.5, 0.5].map((z): [number, number] => {
          const m = measured.matrix, [px, py, pz] = [30 * x, 12 * y, 14 * z]
          const p = lens.project([m[0] * px + m[2] * pz, 6 + py, m[6] * px + m[8] * pz])!
          return [p.x, p.y]
        })))
        for (const item of list) {
          expect(Math.hypot(...item.to.map((v, i) => v - item.from[i]!))).toBeCloseTo(item.length)
          const [x0, y0, x1, y1] = drawn(lens, item)
          // Outside the thing: its hull does not hold the middle of the line
          const middle: [number, number] = [(x0 + x1) / 2, (y0 + y1) / 2]
          expect(hullOf([...corners, middle]).some(p => p[0] === middle[0] && p[1] === middle[1])).toBe(true)
          const [p, q] = [lens.project(item.from)!, lens.project(item.to)!]
          const gap = Math.abs(
            (q.x - p.x) * (y0 - p.y) - (q.y - p.y) * (x0 - p.x),
          ) / Math.hypot(q.x - p.x, q.y - p.y)
          expect(gap).toBeGreaterThan(0.7 * STAND_OFF)
          expect(gap).toBeLessThan(2.2 * STAND_OFF)
        }
      }
    }
  })

  it('leave out what runs into the picture', () => {
    const seen = (view: 'top' | 'front') =>
      measure('zone', turned([10, 10, 10], 0), camera({ view })).map(({ key }) => key)
    expect(seen('top')).toEqual(['width', 'depth'])
    expect(seen('front')).toEqual(['width', 'height'])
  })

  it('measure a wall over its top, on the side away from the corridor when seen from above', () => {
    const wallBox = turned([100, 10, 1], 90)
    const [length] = measure('wall', wallBox, camera({ at: [0, 5, 0] }), { away: 1 })
    expect(length!.offset[1]).toBeGreaterThan(0)
    for (const away of [-1, 1] as const) {
      const [over] = measure('wall', wallBox, camera({ view: 'top' }), { away })
      expect(Math.sign(over!.offset[0])).toBe(away)
    }
  })

  it('keep their edge while the view turns a little, and go round what is in the way', () => {
    const memory = new Map<string, string>(), measured = turned([20, 10, 20], 0)
    let changes = 0, last = ''
    for (let i = 0; i < 100; i++) {
      measure('box', measured, camera({ at: [0, 5, 0], yaw: Math.PI / 4 + 0.03 * Math.sin(i) }), {}, memory)
      const now = [...memory.values()].join()
      if (last && now !== last) changes++
      last = now
    }
    expect(changes).toBe(0)
    const lens = camera({ at: [0, 5, 0] })
    const [free] = measure('box', measured, lens)
    const line = drawn(lens, free!)
    const handle = around((line[0] + line[2]) / 2, (line[1] + line[3]) / 2, 20, 20)
    const [other] = measure('box', measured, lens, { blocked: stroke => crosses(stroke, handle) ? 5 : 0 })
    expect(crosses(drawn(lens, other!), handle)).toBe(false)
  })

  it('have their figure where the view cube does not cover it, or are left out', () => {
    const lens = camera({ view: 'front' })
    /** Where the figure of a level line over the plate is written, with something over a part of it. */
    const figure = (cube: Rect | null, always: boolean, length = 100) => {
      const written: Rect[] = []
      const draft: Draft = {
        lens, plate: PLATE, cube, taken: cube ? [cube] : [], strokes: [], stroke: () => {},
        write: (_key, x, y) => { written.push(around(x, y, 40, 14)) }, widthOf: () => 40,
      }
      const from = [-length / 2, 0, 0] as [number, number, number], to = [length / 2, 0, 0] as typeof from
      const drawn = drawDimension(draft, 'width', { from, to, offset: [0, 2, 0] }, [], { always })
      expect(written).toHaveLength(drawn ? 1 : 0)
      return written[0] ?? null
    }
    // 8 pixels to the cm: the line runs from 400 to 1200 at a height of 484
    expect(figure(null, false)).toEqual(around(800, 484, 40, 14))
    for (let x = 300; x < 1300; x += 20) {
      for (const always of [false, true]) {
        const cube = { x0: x, y0: 440, x1: x + 108, y1: 548 }, text = figure(cube, always)
        expect(text, `${x}`).not.toBe(null)
        expect(meets(text!, cube)).toBe(false)
      }
    }
    // Next to nothing of it is left: no figure, neither beside the cube nor under it
    expect(figure({ x0: 390, y0: 440, x1: 1190, y1: 548 }, false)).toBe(null)
    expect(figure({ x0: 390, y0: 440, x1: 1190, y1: 548 }, true)).toBe(null)
    // A short line has its figure beyond an end, on the side that is free
    for (const x of [800, 700]) {
      const cube = { x0: x, y0: 440, x1: x + 108, y1: 548 }, text = figure(cube, true, 2)
      if (text) expect(meets(text, cube)).toBe(false)
    }
    expect(figure({ x0: 815, y0: 440, x1: 923, y1: 548 }, true, 2)!.x1).toBeLessThan(800)
    expect(figure(null, true, 2)!.x0).toBeGreaterThan(800)
  })

  it('measure something round across the view', () => {
    const rig = camera({ at: [0, 3, 0] })
    const upright: OrientedBox = { center: [0, 3, 0], matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], size: [4, 6, 4] }
    const [diameter, height] = roundDimensions(
      'cylinder', upright, rig.axes.right, rig.axes.forward, rig,
    )
    expect([diameter!.length, height!.length]).toEqual([4, 6])
    const [x0, y0, x1, y1] = drawn(rig, diameter!)
    expect(Math.abs(y1 - y0)).toBeLessThan(0.05 * Math.abs(x1 - x0))
    expect(roundDimensions(
      'sphere', { ...upright, size: [4, 4, 4] }, rig.axes.right, rig.axes.forward, rig,
    )).toHaveLength(1)
    // Lying along x: the length beside its lower side, the diameter beyond an end
    const lying: OrientedBox = { center: [0, 2, 0], matrix: [0, -1, 0, 1, 0, 0, 0, 0, 1], size: [4, 20, 4] }
    const list = roundDimensions('cylinder', lying, rig.axes.right, rig.axes.forward, rig)
    expect(list.map(d => [d.key, d.length])).toEqual([['height', 20], ['diameter', 4]])
    for (const item of list) {
      expect(Math.hypot(...item.to.map((v, i) => v - item.from[i]!))).toBeCloseTo(item.length)
    }
  })
})
