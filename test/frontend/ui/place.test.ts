import { describe, expect, it } from 'vitest'
import { placePanel } from '../../../src/ui/place.ts'

const PAGE = { width: 1000, height: 600 }
const button = (left: number, top: number) => ({ left, top, width: 80, height: 24 })

describe('the place of a floating panel', () => {
  it('is under its anchor, and over it where there is no room below', () => {
    expect(placePanel(button(100, 100), { width: 200, height: 150 }, PAGE)).toMatchObject({ left: 100, top: 128, side: 'bottom' })
    expect(placePanel(button(100, 560), { width: 200, height: 150 }, PAGE)).toMatchObject({ left: 100, top: 406, side: 'top' })
  })

  it('is beside it on the side that was asked for, and on the other one at the edge of the window', () => {
    expect(placePanel(button(100, 100), { width: 200, height: 150 }, PAGE, { side: 'right' })).toMatchObject({ left: 184, top: 100, side: 'right' })
    expect(placePanel(button(900, 100), { width: 200, height: 150 }, PAGE, { side: 'right' })).toMatchObject({ left: 696, side: 'left' })
  })

  it('never goes over an edge, and scrolls where it is longer than the room', () => {
    expect(placePanel(button(950, 100), { width: 200, height: 150 }, PAGE)).toMatchObject({ left: 792 })
    const { top, maxHeight } = placePanel(button(100, 200), { width: 200, height: 900 }, PAGE)
    expect([top, maxHeight, top + maxHeight]).toEqual([228, 364, 592])
  })
})
