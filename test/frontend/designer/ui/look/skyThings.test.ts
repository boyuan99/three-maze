// What stands in a drawn sky (src/designer/ui/look/skyThings.ts): listed, added, moved and lifted as
// seen from the start, whichever way the start looks and the sky is turned.
import { describe, expect, it } from 'vitest'
import { CUE_SKIES } from '../../../../../src/designer/skies/index.ts'
import type { CueSky, SkyCue } from '../../../../../src/designer/skies/index.ts'
import { placeForWords } from '../../../../../src/designer/ui/look/panorama.ts'
import type { Cover } from '../../../../../src/designer/ui/look/panorama.ts'
import {
  azimuthFor, directionFromStart, draggedCue, frameOf, lifted, presetAt, presetOf, sameThing, thingsIn, withCue, withLandmark, withMountains,
  without, withStars,
} from '../../../../../src/designer/ui/look/skyThings.ts'
import type { SkyView } from '../../../../../src/designer/ui/look/skyThings.ts'

const open: SkyView = { ahead: 0, turned: 0, cover: null }
/** Walls up to 40 degrees everywhere but straight ahead, 60 degrees wide, where they reach 5. */
const cover = Array.from({ length: 360 }, (_, i): Cover => [[-40, Math.abs(i - 180) < 30 ? 5 : 40]])
const walled: SkyView = { ahead: 0, turned: 0, cover }
const four = (): CueSky => structuredClone(CUE_SKIES.find(p => p.id === 'four-landmarks')!.sky)
const cue: SkyCue = { shape: 'disc', azimuth: 90, elevation: 20, width: 30, height: 20, color: '#111111' }

describe('the list', () => {
  it('says what stands where and whether it is seen', () => {
    const list = thingsIn(withStars(withMountains(four())), walled)
    expect(list.map(t => [t.name, t.place, t.seen])).toEqual([
      ['Bars', 'ahead', 'part'], ['Disc', 'to the left', 'none'], ['Cross', 'behind', 'none'], ['Triangle', 'to the right', 'none'],
      ['Mountains', 'all around', 'part'], ['Stars', 'over the horizon', 'whole'],
    ])
    expect(sameThing({ kind: 'cue', index: 1 }, list[1]!.thing)).toBe(true)
    expect([sameThing({ kind: 'cue', index: 0 }, list[1]!.thing), sameThing(null, list[4]!.thing)]).toEqual([false, false])
  })

  it('counts directions from the start, whichever way it looks and the sky is turned', () => {
    const view: SkyView = { ahead: 90, turned: 30, cover: null }
    expect(directionFromStart(cue, view)).toBe(30)
    for (const direction of [-179, -90, 0, 45.5, 180]) expect(Math.abs(directionFromStart({ azimuth: azimuthFor(direction, view) }, view))).toBe(Math.abs(direction))
    expect(thingsIn({ ...four(), cues: [cue] }, view)[0]!.place).toBe('ahead, to the left')
  })
})

describe('changes', () => {
  it('puts new landmarks where nothing stands, made like the last one', () => {
    let sky: CueSky = { ...four(), cues: [] }
    for (const shape of ['card', 'ring', 'steps', 'disc', 'cross'] as const) sky = withLandmark(sky, shape, { ...open, ahead: 90 })
    expect(sky.cues.map(c => directionFromStart(c, { ...open, ahead: 90 }))).toEqual([0, 90, -90, -180, 45])
    expect(sky.cues.map(c => c.width)).toEqual([40, 26, 26, 26, 26])
    expect(withLandmark({ ...sky, cues: [cue] }, 'bars', open).cues[1]).toEqual({ ...cue, shape: 'bars', azimuth: 0 })
  })

  it('changes one and takes one away, and leaves the description it got as it was', () => {
    const sky = withMountains(four()), before = JSON.stringify(sky)
    expect(withCue(sky, 1, { width: 60 }).cues.map(c => c.width)).toEqual([26, 60, 26, 26])
    expect(without(sky, { kind: 'cue', index: 0 }).cues.map(c => c.shape)).toEqual(['disc', 'cross', 'triangle'])
    expect(without(sky, { kind: 'skyline' }).skyline).toBe(null)
    expect(JSON.stringify(sky)).toBe(before)
  })

  it('lifts what walls hide and nothing else', () => {
    const up = lifted(four(), walled)!
    expect(thingsIn(up, walled).map(t => t.seen)).toEqual(['whole', 'whole', 'whole', 'whole'])
    expect(up.cues[0]!.elevation).toBeLessThan(up.cues[1]!.elevation)
    expect([lifted(up, walled), lifted(four(), open)]).toEqual([null, null])
    // Under a sky that is closed nothing can be lifted
    expect(lifted(four(), { ...walled, cover: cover.map((): Cover => [[-90, 90]]) })).toBe(null)
  })

  it('stands a preset around the start and knows it again, turned or not, until it is changed', () => {
    for (const { id } of CUE_SKIES) for (const heading of [0, 137, -90]) expect(presetOf(presetAt(id, heading))).toBe(id)
    expect(directionFromStart(presetAt('four-landmarks', 90).cues[0]!, { ...open, ahead: 90 })).toBe(0)
    expect(presetOf(withCue(four(), 0, { width: 27 }))).toBe(null)
  })
})

describe('in the panorama', () => {
  it('moves a landmark with the mouse and stretches it about its middle', () => {
    expect(draggedCue(cue, 'move', 12.4, 5.6)).toEqual({ ...cue, azimuth: 78, elevation: 26 })
    expect(draggedCue(cue, 'move', 12.44, 0, true).azimuth).toBe(77.6)
    expect(draggedCue({ ...cue, azimuth: -170 }, 'move', 20, 0).azimuth).toBe(170)
    expect([draggedCue(cue, 'left', -4, 0).width, draggedCue(cue, 'right', 4, 0).width, draggedCue(cue, 'top', 0, 3).height]).toEqual([38, 38, 26])
    expect([draggedCue(cue, 'right', -90, 0).width, draggedCue(cue, 'move', 0, 300).elevation]).toEqual([2, 80])
  })

  it('frames it where it is drawn', () => {
    const { left, right, low, high } = frameOf({ ...cue, elevation: 0 }, { ahead: 45, turned: 10 })
    expect([left, right]).toEqual([70, 40])
    expect([low, high]).toEqual([expect.closeTo(-10, 6), expect.closeTo(10, 6)])
  })

  it('finds a place for the words on the line of the walls', () => {
    const flat = new Array<number>(720).fill(100)
    expect(placeForWords(flat, 720, 100, [], { top: 18, bottom: 200 })).toEqual({ x: expect.closeTo(180, -1), y: 93 })
    const beside = placeForWords(flat, 720, 100, [{ x: 100, y: 60, width: 160, height: 60 }], { top: 18, bottom: 200 })!
    expect(beside.x).toBeGreaterThan(300)
    expect(placeForWords(flat, 720, 100, [], { top: 90, bottom: 200 })).toBe(null)
    expect(placeForWords(flat, 720, 100, [], { top: 18, bottom: 90 })).toBe(null)
  })
})
