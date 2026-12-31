// Where a floating panel (menu, picker, tooltip) goes: beside its anchor, on the side asked for if
// there is room and on the opposite one if not, and never over the edge of the window.
export type Side = 'bottom' | 'top' | 'right' | 'left'
export type Align = 'start' | 'center' | 'end'

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface Placement {
  left: number
  top: number
  side: Side
  /** Room for the panel on that side; a longer one scrolls. */
  maxHeight: number
}

const MARGIN = 8
const OPPOSITE: Record<Side, Side> = { bottom: 'top', top: 'bottom', right: 'left', left: 'right' }

export function placePanel(
  anchor: Box, panel: { width: number, height: number }, page: { width: number, height: number },
  { side = 'bottom', align = 'start', gap = 4 }: { side?: Side, align?: Align, gap?: number } = {},
): Placement {
  const right = anchor.left + anchor.width
  const bottom = anchor.top + anchor.height
  const room: Record<Side, number> = {
    bottom: page.height - bottom - gap - MARGIN, top: anchor.top - gap - MARGIN, right: page.width - right - gap - MARGIN, left: anchor.left - gap - MARGIN,
  }
  const needs = side === 'bottom' || side === 'top' ? panel.height : panel.width
  const chosen = room[side] >= needs || room[side] >= room[OPPOSITE[side]] ? side : OPPOSITE[side]
  const vertical = chosen === 'bottom' || chosen === 'top'
  const along = (start: number, extent: number, size: number) =>
    align === 'start' ? start : align === 'end' ? start + extent - size : start + (extent - size) / 2
  const maxHeight = Math.max(80, vertical ? room[chosen] : page.height - 2 * MARGIN)
  const height = Math.min(panel.height, maxHeight)
  const clamp = (value: number, size: number, extent: number) => Math.max(MARGIN, Math.min(extent - size - MARGIN, value))
  const left = vertical ? along(anchor.left, anchor.width, panel.width) : chosen === 'right' ? right + gap : anchor.left - gap - panel.width
  const top = vertical ? chosen === 'bottom' ? bottom + gap : anchor.top - gap - height : along(anchor.top, anchor.height, height)
  return {
    left: Math.round(clamp(left, panel.width, page.width)), top: Math.round(clamp(top, height, page.height)), side: chosen,
    maxHeight: Math.floor(maxHeight),
  }
}
