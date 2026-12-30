// The keys of the control window (src/console/keys.ts) against the slips of a hand in a hurry, in the dark: what gives
// water twice, what misses a pause, what types into nothing, other keyboards and input methods.
import { describe, expect, it } from 'vitest'
import { actionKey, createKeys, keyList, KEYS, pressed, spaced } from '../../../src/console/keys.ts'
import type { KeyPress, Where } from '../../../src/console/keys.ts'

const CODES: Record<string, string> = { ' ': 'Space', ',': 'Comma', '?': 'Slash' }
const codeOf = (key: string) => CODES[key] ?? (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key)
/** 'g', 'Ctrl+g', 'Ctrl+Shift+1' at a time, ms */
function press(keys: string, at = 0, more: Partial<KeyPress> = {}): KeyPress {
  const parts = keys.split(/\+(?=.)/), key = parts.pop()!
  return {
    key, code: codeOf(key), ctrlKey: parts.includes('Ctrl'), altKey: parts.includes('Alt'), metaKey: parts.includes('Meta'), shiftKey: parts.includes('Shift'),
    repeat: false, isComposing: false, timeStamp: at, ...more
  }
}

/** A window that hears keys: what each press did, by its name; '-' for nothing, and the key itself if it was left to the page */
function hearing(where: Where = {}) {
  const keys = createKeys()
  const hear = (event: KeyPress, here: Where = where, isUsed = false) => {
    const act = keys.first(event, here) ?? keys.last(event, here, isUsed)
    return act ? `${act.name}${act.name === 'action' ? ` ${act.index}` : ''}` || '-' : `<${event.key}>`
  }
  /** Letters, so many ms apart */
  const write = (text: string, gap: number, here?: Where) => [...text].map((letter, i) => hear(press(letter, i * gap, { shiftKey: /[A-Z]/.test(letter) }), here)).filter(act => !act.startsWith('<'))
  return { keys, hear, write, series: (key: string, ...times: number[]) => times.map(at => hear(press(key, at))) }
}

describe('the table of keys', () => {
  it('has Ctrl for what reaches the animal for good, and a key once', () => {
    for (const name of ['water', 'back', 'end', 'endNow', 'run'] as const) expect(KEYS[name]).toMatch(/^Ctrl\+/)
    const all = [...Object.values(KEYS), ...Array.from({ length: 9 }, (_, i) => actionKey(i))]
    expect(new Set(all).size).toBe(all.length)
    expect([actionKey(0), actionKey(9), spaced(KEYS.endNow), spaced('Ctrl++')]).toEqual(['Ctrl+Shift+1', '', 'Ctrl Shift E', 'Ctrl +'])
  })

  it('is told in words, with what the experiment offers and what moves the animal in a rehearsal', () => {
    const [session, window] = keyList([{ label: 'Five dry trials' }, { label: 'Open the gate' }], true)
    expect(session!.lines).toEqual(expect.arrayContaining([['Open the gate', 'Ctrl+Shift+2'], ['Pause, in a rehearsal', 'Space'], ['Give water once', KEYS.water]]))
    expect(keyList()[0]!.lines).toContainEqual(['What the experiment offers', 'Ctrl+Shift+1'])
    expect(keyList()[0]!.lines).not.toContainEqual(['Pause, in a rehearsal', 'Space'])
    expect(keyList(Array.from({ length: 12 }, (_, i) => ({ label: `No. ${i + 1}` })))[0]!.lines.filter(([what]) => what.startsWith('No.'))).toHaveLength(9)
    const told = [...session!.lines, ...window!.lines].map(([, keys]) => keys)
    expect(Object.values(KEYS).filter(keys => !told.includes(keys))).toEqual([])
  })
})

describe('keys with Ctrl', () => {
  it('work from everywhere, also from a field, but not through a menu or a dialog', () => {
    const { hear } = hearing()
    for (const [i, where] of [{}, { isField: true }].entries()) {
      const at = 1000 * i
      expect(['Ctrl+g', 'Ctrl+b', 'Ctrl+e', 'Ctrl+Shift+E', 'Ctrl+Enter', 'Ctrl+,', 'Ctrl+f', 'Ctrl+1', 'Ctrl+2', 'Ctrl+Shift+1', 'Ctrl+Shift+9'].map(keys => hear(press(keys, at), where)))
        .toEqual(['water', 'back', 'end', 'endNow', 'run', 'settings', 'find', 'experiments', 'serial', 'action 0', 'action 8'])
    }
    expect(['Ctrl+g', 'p', 'Escape', '?'].map(keys => hear(press(keys, 9000), { isCovered: true }))).toEqual(['<g>', '<p>', '<Escape>', '<?>'])
  })

  it('leave to a field what works on its text, and do nothing without Ctrl, with Alt, or with the key of Windows', () => {
    const { hear } = hearing({ isField: true })
    expect(['Ctrl+c', 'Ctrl+a', 'Ctrl+z', 'Ctrl+ArrowLeft', 'g', 'P', 'Escape', 'Enter', ' '].map(keys => hear(press(keys))))
      .toEqual(['<c>', '<a>', '<z>', '<ArrowLeft>', '<g>', '<P>', '<Escape>', '<Enter>', '< >'])
    const { hear: outside } = hearing()
    // Alt Gr is Ctrl and Alt: on a German keyboard it writes the sign of the euro with E
    expect(['g', 'b', 'e', 'Ctrl+Alt+e', 'Ctrl+Alt+g', 'Meta+g', 'Ctrl+Meta+g', 'Alt+1'].map((keys, i) => outside(press(keys, 1000 * i))))
      .toEqual(['<g>', '<b>', '<e>', '<e>', '<g>', '<g>', '<g>', '<1>'])
    // Windows P chooses a screen, Windows M clears the desktop, Windows V shows what was copied
    for (const letter of 'psmnv') for (const keys of [`Meta+${letter}`, `Alt+${letter}`, `Ctrl+${letter}`]) expect(hearing().hear(press(keys)), keys).toBe(`<${letter}>`)
  })

  it('give one drop for a double press, for an impatient series, and for a key that is held down', () => {
    expect(hearing().series('Ctrl+g', 0, 120, 250, 700, 1300)).toEqual(['water', '-', '-', '-', 'water'])
    const { hear } = hearing()
    const held = Array.from({ length: 40 }, (_, i) => hear(press('Ctrl+g', 30 * i, { repeat: i > 0 })))
    expect(held.filter(act => act === 'water')).toHaveLength(1)
    expect(new Set(held.slice(1))).toEqual(new Set(['-']))
    // Over a remote desktop the presses of a held key do not say that they are such; nor does a finger that slips off
    expect(new Set(Array.from({ length: 40 }, (_, i) => hear(press('Ctrl+g', 5000 + 30 * i))).slice(1))).toEqual(new Set(['-']))
    expect(hear(press('Ctrl+g', 5000 + 30 * 39 + 200))).toBe('-')
    // One step does not hold up another
    expect([hear(press('Ctrl+b', 6400)), hear(press('Ctrl+Shift+1', 6450)), hear(press('Ctrl+Shift+2', 6500)), hear(press('Ctrl+Shift+2', 6700))]).toEqual(['back', 'action 0', 'action 1', '-'])
  })

  it('that are no steps may be pressed twice: Ctrl 1 leads to the page, and then to the session', () => {
    expect(hearing().series('Ctrl+1', 0, 150)).toEqual(['experiments', 'experiments'])
  })

  it('that are let go of and pressed again at once after they were held are still the same press', () => {
    const { hear } = hearing()
    for (let at = 0; at < 1200; at += 30) hear(press('Ctrl+g', at, { repeat: at > 0 }))
    expect([hear(press('Ctrl+g', 1400)), hear(press('Ctrl+g', 2000))]).toEqual(['-', 'water'])
  })
})

it('a key that is held down acts once, also Enter on a button; but what one goes along with goes on', () => {
  const held = (key: string, where: Where = {}) => hearing().hear(press(key, 600, { repeat: true }), where)
  expect(['Enter', ' ', 'v', 'Escape', 'Ctrl+1'].map(key => held(key))).toEqual(['-', '-', '-', '-', '-'])
  expect(['ArrowDown', 'PageUp', 'Tab', 'Backspace', 'Delete', '+', '-'].map(key => held(key))).toEqual(['arrow', '<PageUp>', '<Tab>', '<Backspace>', '<Delete>', '<+>', '<->'])
  expect(['a', 'Enter', 'Ctrl+z'].map(key => held(key, { isField: true }))).toEqual(['<a>', '<Enter>', '<z>'])
  expect(held('Ctrl+c')).toBe('<c>')
  expect(held('Ctrl+g', { isField: true })).toBe('-')
})

describe('the letters that work alone', () => {
  it('pause when the key goes down, and one time however often it is pressed in a hurry', () => {
    for (const times of [[0], [0, 120], [0, 250], [0, 400], [0, 200, 400, 600]]) {
      expect(hearing().series('p', ...times).filter(act => act === 'pause'), String(times)).toHaveLength(1)
    }
    expect(hearing().series('p', 0, 600)).toEqual(['pause', 'pause']) // on, and off again
    const { hear } = hearing()
    expect(Array.from({ length: 10 }, (_, i) => hear(press('p', 60 * i, { repeat: i > 0 })))).toEqual(['pause', ...Array(9).fill('-')])
  })

  it('pause also right after a key that is no typing, and after a note', () => {
    for (const before of ['Escape', 'Tab', 'ArrowDown', 'Enter', 'Ctrl+g', 'F5']) {
      const { hear } = hearing()
      hear(press(before, 0))
      expect(hear(press('p', 150)), before).toBe('pause')
    }
    const { hear } = hearing()
    for (const [i, letter] of [...'Spout dry'].entries()) hear(press(letter, 40 * i), { isField: true })
    hear(press('Enter', 360), { isField: true })
    expect(hear(press('p', 400))).toBe('pause')
  })

  it('make the stimulus black right after the pause, and open the note at any moment', () => {
    const { hear } = hearing()
    expect([hear(press('p', 0)), hear(press('s', 150))]).toEqual(['pause', 'black'])
    expect([hear(press('p', 1000)), hear(press('n', 1150))]).toEqual(['pause', 'note'])
    expect([hear(press('m', 2000)), hear(press('v', 3000)), hear(press('?', 4000, { shiftKey: true })), hear(press('Escape', 4100)), hear(press('ArrowUp', 4200))])
      .toEqual(['mark', 'view', 'help', 'escape', 'arrow'])
  })

  it('do nothing while somebody types into nothing, but for its first letter; N finds a place for the rest', () => {
    for (const gap of [40, 180, 420]) {
      const { write } = hearing()
      expect(write('Licks, goes back, spout wiped, map v2 p s m', gap), `${gap} ms`).toEqual([])
      expect(hearing().write('apple', gap)).toEqual([])
      expect(hearing().write('Went back', gap)).toEqual(['note'])
      expect(hearing().write('put back', gap)).toEqual(['pause']) // a wrong pause stands large on the page and costs one key
      // An S after a P that is in a word is no black
      for (const word of ['oops', 'lips', 'apps', 'grooms, jumps', 'Psalm', 'us']) expect(hearing().write(word, gap), word).toEqual([])
      expect([hearing().write('ms', gap), hearing().write('pm', gap)]).toEqual([['mark'], ['pause']])
    }
    expect(hearing().write('ps', 150)).toEqual(['pause', 'black'])
    expect(hearing().write('pps', 150)).toEqual(['pause', '-', 'black']) // an impatient pause is one all the same
    expect(hearing().series('P', 0)).toEqual(['pause']) // Caps Lock
    expect(hearing().hear(press('P', 0, { shiftKey: true }))).toBe('<P>')
  })

  it('do not act for a part of the page that has used the key, which is typing all the same', () => {
    const { hear } = hearing()
    expect([hear(press('m', 0), {}, true), hear(press('p', 200))]).toEqual(['<m>', '<p>'])
    expect(hear(press('ArrowUp', 900), {}, true)).toBe('<ArrowUp>')
  })
})

describe('a click', () => {
  it('on the button of a step is the same press as its key just before, and the other way round', () => {
    const { keys, hear } = hearing()
    expect([hear(press('p', 0)), keys.click('pause', 250), keys.click('pause', 600), hear(press('p', 900)), keys.click('pause', 1500)]).toEqual(['pause', false, false, '-', true])
    expect([keys.click('water', 2000), hear(press('Ctrl+g', 2300)), keys.click('water', 2900)]).toEqual([true, '-', true])
    expect([keys.click('action 0', 3000), keys.click('action 1', 3100), hear(press('Ctrl+Shift+2', 3300))]).toEqual([true, true, '-'])
  })

  it('counts though somebody has just typed a letter that would be its key', () => {
    const { keys, write } = hearing()
    write('apple', 100)
    expect(keys.click('pause', 500)).toBe(true)
  })
})

describe('in a rehearsal', () => {
  const REHEARSAL = { isRehearsal: true }
  it('the space bar holds it, but not on a button that it presses, and nowhere else', () => {
    const { hear } = hearing(REHEARSAL)
    expect([hear(press(' ', 0)), hear(press(' ', 200)), hear(press('s', 350)), hear(press('p', 500))]).toEqual(['pause', '-', 'black', '-'])
    expect(hear(press(' ', 2000), { ...REHEARSAL, isOnButton: true })).toBe('< >')
    expect(hearing().hear(press(' ', 0))).toBe('< >')
    // With P after it, or before it, it is one pause all the same; and an S in a word is no black here either
    for (const both of [' ps', 'p s']) expect(hearing(REHEARSAL).write(both, 150), both).toEqual(['pause', '-', 'black'])
    expect(hearing(REHEARSAL).write('us', 150)).toEqual([])
  })

  it('keys that steer are no typing: the pause works while one of them is held', () => {
    for (const key of ['w', 'a', 'd', 'c']) {
      const { hear } = hearing(REHEARSAL)
      expect([hear(press(key, 0)), hear(press('p', 100))], key).toEqual([`<${key}>`, 'pause'])
    }
    const session = hearing()
    session.hear(press('w', 0))
    expect(session.hear(press('p', 200))).toBe('<p>')
  })
})

describe('other keyboards', () => {
  it('count by the letter on the key, or by its place where that is no Latin one', () => {
    // Russian, Greek: the letters where G, P and S stand
    expect([['\u043f', 'KeyG'], ['\u03b3', 'KeyG']].map(([key, code], i) => hearing().hear(press(`Ctrl+${key}`, 1000 * i, { code })))).toEqual(['water', 'water'])
    expect([['\u0437', 'KeyP'], ['\u044b', 'KeyS']].map(([key, code]) => hearing().hear(press(key!, 0, { code })))).toEqual(['pause', 'black'])
    // Dvorak has P where R stands on others, and a letter of its own where P does
    expect([hearing().hear(press('p', 0, { code: 'KeyR' })), hearing().hear(press('l', 0, { code: 'KeyP' }))]).toEqual(['pause', '<l>'])
    // French: the figures need Shift, and Ctrl with their keys is the page all the same
    expect([hearing().hear(press('Ctrl+&', 0, { code: 'Digit1' })), hearing().hear(press('Ctrl+Shift+1', 0, { code: 'Digit1' }))]).toEqual(['experiments', 'action 0'])
    // US: with Shift the key of 2 writes @
    expect([pressed(press('Ctrl+Shift+@', 0, { code: 'Digit2' })), pressed(press('Ctrl+1', 0, { code: 'Numpad1' }))]).toEqual(['Ctrl+Shift+2', 'Ctrl+1'])
  })

  it('leave an input method its keys: the Enter that ends a word in Chinese, and all that it takes', () => {
    const { hear } = hearing({ isField: true })
    for (const more of [{ isComposing: true }, { key: 'Process' }, { keyCode: 229 }]) {
      for (const keys of ['Enter', 'Ctrl+g', 'Ctrl+Enter', 'Escape']) {
        expect(hear(press(keys, 0, more))).toMatch(/^</)
        expect(hear(press(keys, 0, more), {})).toMatch(/^</)
      }
    }
    // Left on after the note it makes wide letters and signs
    expect(['\uff50', '\uff1f'].map((key, i) => hearing().hear(press(key, 1000 * i, { code: 'KeyP' })))).toEqual(['pause', 'help'])
  })
})

it('a time that goes back makes no key deaf, and no press count twice', () => {
  for (const back of [600, 3_600_000]) {
    const { keys, hear } = hearing()
    expect([hear(press('Ctrl+g', 5_000_000)), hear(press('p', 5_000_100)), keys.click('mark', 5_000_200)]).toEqual(['water', 'pause', true])
    const at = 5_000_000 - back
    expect([hear(press('Ctrl+g', at)), hear(press('Ctrl+g', at + 100)), hear(press('p', at + 100)), hear(press('p', at + 200)), keys.click('mark', at + 200)], `${back} ms`)
      .toEqual(['water', '-', 'pause', '-', true])
  }
})

it('the answer has the place of an action, and says by an empty name that nothing is to be done', () => {
  const keys = createKeys(), NONE = { index: -1 }
  expect([keys.first(press('Ctrl+Shift+3')), keys.first(press('Ctrl+g', 0)), keys.first(press('Ctrl+g', 100)), keys.first(press('q')), keys.last(press('q'))])
    .toEqual([{ name: 'action', index: 2 }, { name: 'water', ...NONE }, { name: '', ...NONE }, null, null])
  expect([keys.last(press('p', 1000)), keys.last(press('Escape', 1100)), keys.last(press('ArrowUp', 1200))])
    .toEqual([{ name: 'pause', ...NONE }, { name: 'escape', ...NONE }, { name: 'arrow', ...NONE }])
})
