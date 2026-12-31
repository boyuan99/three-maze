import { describe, expect, it } from 'vitest'
import type { LengthUnit } from '../../../../../src/experiment/types.ts'
import { createEntry, lengthText } from '../../../../../src/designer/viewport/tools/entry.ts'

const press = (key: string, more = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...more })
function typed(keys: string[], fields = 1, unit: LengthUnit | null = 'cm') {
  const entry = createEntry({ fields, unit: () => unit })
  const taken = keys.map(key => entry.key(press(key)))
  return { entry, taken, values: entry.values }
}

describe('numbers typed during a gesture', () => {
  it('reads digits, sums and units, in the unit of the file', () => {
    expect(typed([...'25.5']).values).toEqual([25.5])
    expect(typed([...'10+2']).values).toEqual([12])
    expect(typed([...'2,5'], 1, 'm').values).toEqual([250])
    expect(typed([...'25mm']).values).toEqual([2.5])
    expect(typed([...'90'], 1, null).values).toEqual([90])
    expect(typed(['-', '4']).values).toEqual([-4])
  })

  it('has no value while nothing or half a sum is typed, and says why', () => {
    expect(typed([]).values).toEqual([null])
    const { entry } = typed([...'12+'])
    expect([entry.values, entry.problem]).toEqual([[null], 'The number is missing'])
    entry.key(press('3'))
    expect([entry.values, entry.problem]).toEqual([[15], null])
  })

  it('takes several lengths with x or Tab between them', () => {
    expect(typed([...'10x100'], 2).values).toEqual([10, 100])
    expect(typed(['1', '0', 'Tab', '5'], 3).values).toEqual([10, 5, null])
    expect(typed([...'10x', 'x', '7'], 2).values).toEqual([10, 7])
    expect(typed([...'8x']).taken).toEqual([true, false])
    expect(typed([...'10x100'], 2).entry.shown).toBe('10 \u00d7 100\u258f cm')
    expect(typed([...'90'], 1, null).entry.shown).toBe('90\u258f\u00b0')
  })

  it('takes back with Backspace, and leaves the key alone when there is nothing to take back', () => {
    const { entry } = typed([...'25'])
    expect([entry.key(press('Backspace')), entry.text]).toEqual([true, '2'])
    expect([entry.key(press('Backspace')), entry.key(press('Backspace')), entry.values]).toEqual([
      true,
      false,
      [null],
    ])
  })

  it('leaves shortcuts alone', () => {
    expect(typed(['v', 'm', 'c', 'Enter', 'ArrowUp', ' ']).taken).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ])
    const entry = createEntry({ fields: 1, unit: () => 'cm' })
    expect([
      entry.key(press('1', { ctrlKey: true })),
      entry.key(press('1', { altKey: true })),
      entry.text,
    ]).toEqual([false, false, ''])
    expect(typed(['9', 'm'], 1, null).taken).toEqual([true, false])
  })

  it('writes lengths short', () => {
    expect([
      lengthText(25, 'cm'),
      lengthText(25, 'm'),
      lengthText(0.05, 'cm'),
      lengthText(10 / 3, 'cm'),
      lengthText(10 / 3, 'mm'),
    ]).toEqual(['25', '0.25', '0.05', '3.33', '33.3'])
  })
})
