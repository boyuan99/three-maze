// The modules of a running session (src/console/modules.ts): which are shown, and in which column each stands.
import { describe, expect, it } from 'vitest'
import { columnsOf, freshModules, isShared, isShown, MODULES, toggleModule } from '../../../src/console/modules.ts'

const ALL = MODULES.map(({ id }) => id), USUAL = { width: 1440, height: 900 }
const columns = (modules: readonly string[], size = USUAL, third: 'events' | 'health' = 'events') => columnsOf(modules, third, size).map(({ index, ids }) => `${index} ${ids.join('+')}`)

describe('which are shown', () => {
  it('is what was kept, and all of them if nothing was or if it cannot be read', () => {
    expect(freshModules()).toEqual(ALL)
    expect([freshModules(null), freshModules({ map: true })]).toEqual([ALL, ALL])
    expect(freshModules(['speed', 'view', 'pumps', 3])).toEqual(['view', 'speed'])
    expect(freshModules([])).toEqual([])
  })

  it('changes by one at a time, in an order that does not', () => {
    const without = toggleModule(ALL, 'map')
    expect([isShown(without, 'map'), without.length]).toEqual([false, 6])
    expect(toggleModule(without, 'map')).toEqual(ALL)
  })
})

describe('their places', () => {
  it('are three columns, in which one that is hidden gives its room to the others', () => {
    expect(columns(ALL)).toEqual(['0 map+settings', '1 speed+trials', '2 events'])
    expect(columns(['view', 'speed', 'events'])).toEqual(['1 speed', '2 events'])
    expect(columns([])).toEqual([])
    expect(columns(ALL, { width: 939, height: 900 })).toEqual(['0 map+settings+speed', '1 events+trials'])
    expect(columns(ALL, { width: 940, height: 900 })).toHaveLength(3)
  })

  it('of the events and Health is one, unless the window is large or one of them is hidden', () => {
    expect(columns(ALL, USUAL, 'health').at(-1)).toBe('2 health')
    expect(columns(ALL, { width: 1700, height: 1150 }).at(-1)).toBe('2 events+health')
    expect([isShared(ALL, { width: 1700, height: 1149 }), isShared(ALL, { width: 1699, height: 1150 })]).toEqual([true, true])
    expect(columns(toggleModule(ALL, 'events'), USUAL, 'events').at(-1)).toBe('2 health')
  })
})
