// The ways of an animal over the floors of a maze: how long they are, which zones they cross, and where they end.
import { describe, expect, it } from 'vitest'
import { generateExperiment } from '../../../../src/designer/generators/index.ts'
import type { ExperimentFile } from '../../../../src/experiment/types.ts'
import { compiledTask, realGrounds, rehearse } from './running.ts'
import { alternation } from './tasks.ts'

const maze = (change: (file: ExperimentFile) => void = () => {}) => {
  const file = structuredClone(generateExperiment('tMaze'))
  change(file)
  return realGrounds(file).maze!
}
/** Where one looks at the end of a way, rad: 0 down -Z, positive to the left. */
const look = ({ length, place }: NonNullable<ReturnType<ReturnType<typeof maze>['into']>>) => {
  const [end, back] = [place(length), place(length - 14)]
  return Math.atan2(back.x - end.x, back.z - end.z)
}

describe('the ways over a floor', () => {
  it('lead up the stem and round the corner into an arm', () => {
    const floors = maze(), start = floors.spawn('start')!
    const [left, right] = [floors.into(start, 'goalLeft')!, floors.into(start, 'goalRight')!]
    expect(left.length).toBeGreaterThan(115)
    expect(left.length).toBeLessThan(155)
    expect(right.length).toBeCloseTo(left.length, 0)
    expect(left.place(left.length).x).toBeLessThan(-30)
    expect(floors.height(left.place(left.length))).toBeCloseTo(0, 3)
    expect(look(left)).toBeCloseTo(Math.PI / 2, 1)
    expect(look(right)).toBeCloseTo(-Math.PI / 2, 1)
    expect(left.place(0)).toEqual(start)
    expect(left.borders).toEqual([{ zone: 'goalLeft', edge: 'enter', at: expect.any(Number) }])
  })
  it('cross the zones that lie on them, in their order', () => {
    const floors = maze(({ worlds }) => {
      worlds.maze!.zones!.stem = { position: [0, 5, 50], size: [10, 10, 10] }
    })
    const { borders } = floors.into(floors.spawn('start')!, 'goalLeft')!
    expect(borders.map(({ zone, edge }) => `${edge} ${zone}`)).toEqual(['enter stem', 'exit stem', 'enter goalLeft'])
    expect(borders[1]!.at - borders[0]!.at).toBeCloseTo(10, 0)
  })
  it('go out of a zone and in again where the animal is in it already', () => {
    const floors = maze(), first = floors.into(floors.spawn('start')!, 'goalLeft')!
    const inside = first.place(first.length)
    expect(floors.inside(inside)).toEqual(['goalLeft'])
    const again = floors.into(inside, 'goalLeft')!
    expect(again.borders.map(border => border.edge)).toEqual(['exit', 'enter'])
    expect(floors.inside(floors.outOf(inside, 'goalLeft')!.place(Infinity))).toEqual([])
  })
  it('are missing where a wall closes the arm, and to a zone that lies off the floor', () => {
    const floors = maze(({ worlds }) => {
      worlds.maze!.objects.push({ id: 'closed', type: 'box', size: [1, 10, 12], position: [-15, 5, 0] })
      worlds.maze!.zones!.away = { position: [500, 5, 500], size: [10, 10, 10] }
    })
    const start = floors.spawn('start')!
    expect([floors.into(start, 'goalLeft'), floors.into(start, 'away')]).toEqual([null, null])
    expect(['goalLeft', 'away', 'goalRight'].map(zone => floors.leads(start, zone))).toEqual([false, false, true])
    expect(floors.into(start, 'goalRight')).not.toBeNull()
    expect(floors.spawn('nowhere')).toBeNull()
  })
  it('know whether the animal has room where it stands in another world', () => {
    const floors = maze(({ worlds }) => {
      worlds.maze!.objects.push({ id: 'closed', type: 'box', size: [1, 10, 12], position: [-15, 5, 0] })
    })
    const at = (x: number, feet = 0) => floors.hasRoom({ x, z: 0 }, feet)
    expect([-10, -14.5, -15, -16.1].map(x => at(x))).toEqual([true, false, false, true])
    // On a floor at most a step lower, as this maze lets no animal fall
    expect([at(-10, 0.2), at(-10, 2), floors.hasRoom({ x: 300, z: 0 }, 0)]).toEqual([true, false, false])
  })
  it('are searched in slices and are the same then', () => {
    const [sliced, whole] = [maze(), maze()]
    let slices = 1
    while (!sliced.prepare(0.5)) slices++
    expect(slices).toBeGreaterThan(1)
    const start = whole.spawn('start')!
    expect(sliced.into(start, 'goalRight')!.length).toBe(whole.into(start, 'goalRight')!.length)
  })
  it('let a session be rehearsed on a real maze', () => {
    const file = alternation()
    const { seconds, trials } = rehearse(compiledTask(file), { grounds: realGrounds(file), speed: 20 })
    expect(trials).toHaveLength(110)
    // About 135 cm a trial at 20 cm/s and 2 s between two
    expect(seconds / 60).toBeGreaterThan(13)
    expect(seconds / 60).toBeLessThan(18)
  })
})
