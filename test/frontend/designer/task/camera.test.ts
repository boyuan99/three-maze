import { describe, expect, it } from 'vitest'
import { fit, freePlace, showing, snapBlock, toDrawing, zoomAt } from '../../../../src/designer/task/camera.ts'
import { meet } from '../../../../src/designer/task/rects.ts'

const plate = { width: 1000, height: 700, margin: { top: 60, right: 40, bottom: 40, left: 40 } }

describe('how a drawing lies on its plate', () => {
  it('shows all of it in the middle, never larger than it is', () => {
    expect(fit({ x: 0, y: 0, width: 400, height: 200 }, plate)).toEqual({ zoom: 1, x: 300, y: 260 })
    const large = fit({ x: -100, y: 50, width: 4600, height: 1200 }, plate)
    expect(large.zoom).toBeCloseTo(0.2)
    expect(large.x + -100 * large.zoom).toBeCloseTo(40, 0)
    // Nothing to show, and a plate with no room, are no reason to divide by nothing
    for (const camera of [
      fit({ x: 0, y: 0, width: 0, height: 0 }, plate),
      fit({ x: 0, y: 0, width: 50, height: 50 }, { ...plate, width: 0, height: 0 }),
    ]) {
      expect(Object.values(camera).every(Number.isFinite)).toBe(true)
    }
  })
  it('keeps the point under the pointer while it zooms, between two limits', () => {
    const camera = { x: 120, y: 80, zoom: 0.8 }
    const near = zoomAt(camera, 500, 300, 1.4)
    expect(toDrawing(near, 500, 300)[0]).toBeCloseTo(toDrawing(camera, 500, 300)[0])
    expect(toDrawing(near, 500, 300)[1]).toBeCloseTo(toDrawing(camera, 500, 300)[1])
    expect(zoomAt(camera, 0, 0, 100).zoom).toBe(2)
    expect(zoomAt(camera, 0, 0, 0.001).zoom).toBe(0.15)
  })
  it('moves no further than it takes to show a part', () => {
    const camera = { x: 0, y: 0, zoom: 1 }
    expect(showing(camera, { x: 100, y: 100, width: 200, height: 100 }, plate)).toEqual(camera)
    expect(showing(camera, { x: 900, y: 100, width: 200, height: 100 }, plate)).toEqual({ x: -140, y: 0, zoom: 1 })
    // What is larger than the plate shows from its beginning
    expect(showing(camera, { x: 500, y: 0, width: 3000, height: 10 }, plate)).toEqual({ x: -460, y: 60, zoom: 1 })
  })
})

describe('putting a state somewhere', () => {
  const others = [{ x: 0, y: 0, width: 224, height: 200 }, { x: 400, y: 0, width: 224, height: 200 }]
  it('lines it up with others that are nearly in line, else on the raster', () => {
    expect(snapBlock({ x: 403, y: 317, width: 224, height: 100 }, others, 8, 7)).toEqual({ x: 400, y: 320, guides: [{ x: 400 }] })
    expect(snapBlock({ x: 803, y: -5, width: 224, height: 100 }, others, 8, 7)).toEqual({ x: 800, y: 0, guides: [{ y: 0 }] })
    expect(snapBlock({ x: 211, y: 340, width: 224, height: 100 }, others, 8, 7).guides).toEqual([])
  })
  it('finds the nearest place where it covers nothing', () => {
    const block = { x: 40, y: 150, width: 224, height: 100 }
    const [x, y] = freePlace(block, others, 8, 24)
    expect([x, y]).toEqual([40, 224])
    expect(others.some(other => meet(other, { ...block, x, y }))).toBe(false)
    expect(freePlace({ ...block, y: 600 }, others, 8, 24)).toEqual([40, 600])
  })
})
