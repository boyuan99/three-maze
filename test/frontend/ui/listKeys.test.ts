// The keys of menus and pickers (src/ui/parts/listKeys.ts).
import { describe, expect, it } from 'vitest'
import { createListKeys } from '../../../src/ui/parts/listKeys.ts'

const NAMES = ['Title', 'Duplicate', 'Hide', 'Align', 'Snap to grid', 'Snap to objects', 'Not now', 'Delete']
/** A title and a line that cannot be chosen. */
const isUsable = (index: number) => index !== 0 && index !== 6

/** Presses keys one after another, `ms` apart, from a marked line; the line that is marked in the end. */
function press(keys: string[], { active = -1, ms = 100, names = NAMES, usable = isUsable, typing = false } = {}): string | null {
  const listKey = createListKeys()
  let at = active
  keys.forEach((key, i) => {
    const event = { key, timeStamp: 1000 + i * ms, ctrlKey: false, metaKey: false, altKey: false } as KeyboardEvent
    at = listKey(event, { count: names.length, active: at, isUsable: usable, labelOf: index => names[index]! }, typing) ?? at
  })
  return names[at] ?? null
}

describe('the keys of a list', () => {
  it('go from line to line, past what cannot be chosen and round the ends', () => {
    expect(press(['ArrowDown'])).toBe('Duplicate')
    expect(press(['ArrowUp'])).toBe('Delete')
    expect(press(['ArrowDown'], { active: 5 })).toBe('Delete')
    expect(press(['ArrowDown', 'ArrowDown'], { active: 5 })).toBe('Duplicate')
    expect(press(['ArrowUp'], { active: 1 })).toBe('Delete')
    expect([press(['Home'], { active: 4 }), press(['End'])]).toEqual(['Duplicate', 'Delete'])
  })

  it('go ten lines on in a long list, and no farther than its ends', () => {
    const names = Array.from({ length: 25 }, (_, i) => `wall${i}`), usable = (index: number) => index !== 24
    expect(press(['PageDown'], { active: 3, names, usable })).toBe('wall13')
    expect(press(['PageDown', 'PageDown'], { active: 9, names, usable })).toBe('wall23')
    expect(press(['PageUp'], { active: 4, names, usable })).toBe('wall0')
  })

  it('find a line by its first letters', () => {
    expect(press(['h'])).toBe('Hide')
    expect(press(['d', 'e'])).toBe('Delete')
    // The same letter goes on to the next, and round
    expect([press(['s']), press(['s', 's']), press(['s', 's', 's'])]).toEqual(['Snap to grid', 'Snap to objects', 'Snap to grid'])
    // After a pause, or where the letters make no word, another one begins
    expect(press(['d', 'e'], { ms: 1000 })).toBe('Duplicate')
    expect(press(['s', 'a'])).toBe('Align')
    expect(press(['n'], { active: 2 })).toBe('Hide')
  })

  it('leave letters, Home and End to a field in which one types', () => {
    expect(press(['h', 'Home', 'End'], { active: 1, typing: true })).toBe('Duplicate')
    expect(press(['ArrowDown', 'ArrowDown'], { active: 1, typing: true })).toBe('Align')
  })

  it('stay where they are in a list without a line to choose', () => {
    expect(press(['ArrowDown', 'End', 'x'], { usable: () => false })).toBe(null)
    expect(press(['ArrowDown'], { names: [] })).toBe(null)
  })
})
