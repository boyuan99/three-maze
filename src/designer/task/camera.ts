// How the drawing of a task lies on its plate: how large it is drawn and where its origin stands. The
// plate shows a point p of the drawing at camera.x + p.x * camera.zoom, in px from its own corner.
import { meet } from './rects.ts'
import type { Rect } from './rects.ts'

export interface Camera {
  x: number
  y: number
  zoom: number
}

export interface Plate {
  width: number
  height: number
  /** Room at the edges that the drawing leaves free, px: the words over the plate stand there. */
  margin: { top: number, right: number, bottom: number, left: number }
}

const LEAST_ZOOM = 0.15
const MOST_ZOOM = 2
/** From here on down a drawing is a map: its words could not be read any more, so there are fewer and larger ones. */
export const MAP_ZOOM = 0.64

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

/** The whole drawing in the middle of the plate, never larger than its natural size. */
export function fit(bounds: Rect, plate: Plate): Camera {
  const { margin } = plate
  const width = Math.max(40, plate.width - margin.left - margin.right),
    height = Math.max(40, plate.height - margin.top - margin.bottom)
  const zoom = clamp(Math.min(width / Math.max(1, bounds.width), height / Math.max(1, bounds.height)), LEAST_ZOOM, 1)
  return {
    zoom,
    x: Math.round(margin.left + (width - bounds.width * zoom) / 2 - bounds.x * zoom),
    y: Math.round(margin.top + (height - bounds.height * zoom) / 2 - bounds.y * zoom),
  }
}

/** Zooms by a factor so that the point of the drawing under (x, y) of the plate stays there. */
export function zoomAt(camera: Camera, x: number, y: number, factor: number): Camera {
  const zoom = clamp(camera.zoom * factor, LEAST_ZOOM, MOST_ZOOM)
  const by = zoom / camera.zoom
  return { zoom, x: x - (x - camera.x) * by, y: y - (y - camera.y) * by }
}

export const toDrawing = (camera: Camera, x: number, y: number): [number, number] =>
  [(x - camera.x) / camera.zoom, (y - camera.y) / camera.zoom]

/** The camera moved as little as it takes to show a part of the drawing. */
export function showing(camera: Camera, part: Rect, plate: Plate): Camera {
  const { margin } = plate
  const along = (start: number, size: number, low: number, high: number) => {
    const end = start + size
    if (size > high - low) return low - start
    return start < low ? low - start : end > high ? high - end : 0
  }
  const { x, y, zoom } = camera
  return {
    ...camera,
    x: x + along(x + part.x * zoom, part.width * zoom, margin.left, plate.width - margin.right),
    y: y + along(y + part.y * zoom, part.height * zoom, margin.top, plate.height - margin.bottom),
  }
}

export interface Snapped {
  x: number
  y: number
  /** Lines to draw where the moved thing is in line with another, in the drawing's px. */
  guides: Array<{ x: number } | { y: number }>
}

/** Puts a moved block in line with others that are nearly in line with it, else on the raster. */
export function snapBlock(block: Rect, others: readonly Rect[], raster: number, reach: number): Snapped {
  /** Of the values within reach the nearest, the first of several. */
  const nearest = (value: number, targets: readonly number[]): number | null => targets
    .filter(target => Math.abs(target - value) <= reach)
    .sort((a, b) => Math.abs(a - value) - Math.abs(b - value))[0] ?? null
  const x = nearest(block.x, others.map(other => other.x))
  // Rows line up at the rule on top, where one looks
  const y = nearest(block.y, others.map(other => other.y))
  return {
    x: x ?? Math.round(block.x / raster) * raster, y: y ?? Math.round(block.y / raster) * raster,
    guides: [...x === null ? [] : [{ x }], ...y === null ? [] : [{ y }]],
  }
}

/** The nearest place to `block` where it covers none of the others. */
export function freePlace(block: Rect, others: readonly Rect[], raster: number, gap: number): [number, number] {
  const covers = (x: number, y: number) => others.some(other => meet({ ...block, x, y }, other, gap))
  if (!covers(block.x, block.y)) return [block.x, block.y]
  let best: [number, number] = [block.x, block.y], least = Infinity
  // The nearest free place touches the edge of one of the others, or of two of them
  const xs = [block.x, ...others.flatMap(other => [other.x + other.width + gap, other.x - gap - block.width])]
  const ys = [block.y, ...others.flatMap(other => [other.y + other.height + gap, other.y - gap - block.height])]
  for (const rawX of xs) {
    for (const rawY of ys) {
      const x = rawX > block.x ? Math.ceil(rawX / raster) * raster : Math.floor(rawX / raster) * raster
      const y = rawY > block.y ? Math.ceil(rawY / raster) * raster : Math.floor(rawY / raster) * raster
      const far = Math.hypot(x - block.x, y - block.y)
      if (far < least && !covers(x, y)) {
        least = far
        best = [x, y]
      }
    }
  }
  return best
}
