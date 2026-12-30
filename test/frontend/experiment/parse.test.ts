// The strict parser of experiment files (src/experiment/parse.ts): accepts exactly what JSON.parse
// accepts and gives the same value, except that a repeated key is an error; says in plain words what
// a syntax error is and where; knows the place of every value in the text.
import { describe, expect, it } from 'vitest'
import { parseExperimentText, pointer, pointerKeys, valueAt } from '../../../src/experiment/index.ts'
import type { Diagnostic } from '../../../src/experiment/index.ts'
import { adrExample, adrText, createRandom, pointersOf, tmaze, tmazeText } from './helpers.ts'

const problem = (text: string): Diagnostic => {
  const { value, diagnostics } = parseExperimentText(text)
  expect(value).toBeUndefined()
  expect(diagnostics).toHaveLength(1)
  expect(diagnostics[0]).toMatchObject({ severity: 'error', code: 'TM101', pointer: '' })
  return diagnostics[0]!
}

/** JSON.parse's value, or undefined where it refuses the text. */
const reference = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

describe('values', () => {
  it('are those of JSON.parse, for the files of the format and for every corner of JSON', () => {
    const texts = [
      adrText, tmazeText, tmazeText.replace(/\n/g, '\r\n'), JSON.stringify(JSON.parse(tmazeText)),
      'null', 'true', ' false\t', '0', '-0', '-1.5e-7', '1E+3', '123456789012345678901234567890', '1e999',
      '""', '[]', '{}', '[[[]]]', '"\\u0041\\n\\t\\"\\\\\\/\\b\\f\\r"',
      '"\\ud83d\\ude00 \u00e9 \ud83d\ude00"', '"\\ud800"', '"\u2028\u007f"',
      '{"__proto__": {"a": 1}, "constructor": 2, "": 3}', '[ 1 , [ 2 , { "a" : [ ] } ] ]',
    ]
    for (const text of texts) {
      const { value, diagnostics } = parseExperimentText(text)
      expect(diagnostics, text.slice(0, 60)).toEqual([])
      expect(value, text.slice(0, 60)).toStrictEqual(JSON.parse(text))
    }
    expect(Object.keys(parseExperimentText('{"__proto__": 1}').value as object)).toEqual(['__proto__'])
  })

  it('exist exactly where JSON.parse gives one, whatever happens to the text', () => {
    const { next, pick } = createRandom(1)
    const pieces = [
      ...'{}[]",:\'/\\ \n0123456789.+-eEtfn_\u201c\ufeff', 'true', 'null', '//', '\\u00', '"a": 1', ',,', '""',
    ]
    const valid = [
      adrExample().worlds.hallway.zones, adrExample().task, tmaze().worlds.tMaze.materials,
      [0, -1.5e-7, 'a "b"', true, null, [], {}],
    ]
    let refused = 0
    const count = 4000
    for (let n = 0; n < count; n++) {
      let mutated = JSON.stringify(pick(valid), null, pick([0, 1]))
      for (let k = next() < 0.7 ? 1 : 3; k > 0; k--) {
        const at = Math.floor(next() * mutated.length)
        const piece = next() < 0.4 ? '' : pick(pieces)
        mutated = mutated.slice(0, at) + piece + mutated.slice(at + Math.floor(next() * 2))
      }
      const expected = reference(mutated)
      const { value, diagnostics } = parseExperimentText(mutated)
      if (expected === undefined) {
        refused++
        expect(diagnostics.map(d => d.code), mutated).toEqual(['TM101'])
        expect(diagnostics[0]!.message).toMatch(/^Line \d+, column \d+: .+\.$/)
      }
      expect(value, mutated).toStrictEqual(expected)
    }
    // Both kinds occurred often, so that the comparison means something
    expect(refused / count).toBeGreaterThan(0.2)
    expect(refused / count).toBeLessThan(0.8)
  })
})

describe('a syntax error', () => {
  it.each([
    ['a trailing comma', '{\n  "a": [1, 2,],\n  "b": 3\n}', /^Line 2, column 13: .*trailing comma.*\]/],
    ['a trailing comma in an object', '{\n  "a": 1,\n}', /^Line 2, column 9: .*trailing comma.*\}/],
    // Where the comma belongs, not where its absence shows
    ['a missing comma', '{\n  "a": 1\n  "size": 2\n}',
      /^Line 2, column 9: a comma is missing here, before "size"\.$/],
    ['a missing comma in a list', '[1 2]', /^Line 1, column 3: a comma is missing/],
    ['a missing comma before an empty text', '[1 ""]', /a comma is missing here, before ""\.$/],
    ['single quotes', "{'a': 1}", /^Line 1, column 2: .*double quotes.*single quotes/],
    ['single quotes around a value', "{\"a\": 'x'}", /^Line 1, column 7: .*single quotes/],
    ['typographic quotes', '{\u201ca\u201d: 1}', /^Line 1, column 2: .*straight double quotes/],
    ['a comment', '{\n  // the floor\n  "a": 1\n}', /^Line 2, column 3: .*comments/],
    ['a block comment', '{"a": 1 /* cm */}', /^Line 1, column 9: .*comments/],
    ['a comment as in Python', '{"a": 1} # cm', /^Line 1, column 10: .*comments/],
    ['a key without quotes', '{size: 1}', /^Line 1, column 2: a key stands in double quotes: "size"/],
    ['text without quotes', '{"a": red}', /^Line 1, column 7: text stands in double quotes: "red"/],
    ['a word that every object knows', '{"a": constructor}', /text stands in double quotes: "constructor"/],
    ['a missing colon', '{"a" 1}', /^Line 1, column 6: a colon .* missing .*"a"/],
    ['an equals sign', '{"a" = 1}', /^Line 1, column 6: .*colon/],
    ['a key without a value', '{"a": , "b": 1}', /^Line 1, column 5: the key "a" has no value/],
    ['a key without a colon and a value', '{"a"}', /^Line 1, column 5: the key "a" has no value/],
    ['Python words', '{"a": True}', /^Line 1, column 7: True .* write true in small letters/],
    ['words for true', '{"a": yes}', /yes .* write true/],
    ['words for false', '{"a": no}', /no .* write false/],
    ['None', '{"a": None}', /leave the key out/],
    ['a bracket that is not closed', '{\n  "a": [1, 2\n',
      /^Line 3, column 1: the file ends before the \[ of line 2 is closed: a \] is missing/],
    ['the wrong bracket', '{\n  "a": [1, 2}\n}', /^Line 2, column 13: the \[ of line 2 is closed with \}/],
    ['a bracket too many', '{"a": 1}}', /^Line 1, column 9: there is one \} too many/],
    ['a bracket for a value', '{"a": [1, }', /^Line 1, column 11: there is a \} where a value was/],
    ['two values', '{} {}', /^Line 1, column 4: the file goes on after its end/],
    ['a leading zero', '[007]', /^Line 1, column 2: .*start with a 0/],
    ['a number that starts with a point', '[.5]', /write 0\.5, not \.5/],
    ['a plus sign', '[+5]', /no plus sign/],
    ['a unit', '{"a": 40cm}', /^Line 1, column 7: 40cm is not a number.*unit/],
    ['a colour as a number', '[0xff0000]', /"#rrggbb"/],
    ['text over two lines', '{"a": "x\ny"}', /^Line 1, column 7: .*no closing "/],
    ['a backslash in a path', '["textures\\wall.png"]', /^Line 1, column 11: .*forward slashes/],
    ['a quotation mark in text', '["the "left" arm"]', /^Line 1, column 8: .*written \\"/],
    ['round brackets', '{"a": (1, 2)}', /square brackets/],
    ['an empty file', ' \n ', /^Line 2, column 2: the file is empty/],
    ['a byte order mark', '\ufeff{}', /BOM/],
    ['a space copied from a web page', '{"a":\u00a01}', /U\+00A0/],
  ])('names %s', (_, text, message) => {
    expect(problem(text).message).toMatch(message)
  })

  it('leaves no value but its own place, under the pointer of the diagnostic', () => {
    const text = '{\n  "a": 1\n  "b": 2\n}'
    const { positions } = parseExperimentText(text)
    expect(positions.rangeOf('')).toEqual({ start: 10, end: 11, line: 2, column: 9 })
    expect(positions.rangeOf('/a')).toBeNull()
    expect(positions.pointerAt(5)).toBe('')
  })

  it('counts lines at LF, CR LF and CR, and columns in UTF-16 units', () => {
    expect(problem('{\r\n"a": 1,\r\n"b" 2}').message).toMatch(/^Line 3, column 5:/)
    expect(problem('{\r"a": 1,\r"b" 2}').message).toMatch(/^Line 3, column 5:/)
    expect(problem('["\ud83d\ude00" 1]').message).toMatch(/^Line 1, column 6:/)
  })
})

describe('nesting', () => {
  const nested = (depth: number) => '['.repeat(depth) + ']'.repeat(depth)

  it('goes 200 deep and no deeper, without running out of stack', () => {
    expect(parseExperimentText(nested(200)).diagnostics).toEqual([])
    expect(problem(nested(201)).message).toMatch(/^Line 1, column 201: .*more than 200 deep/)
    expect(problem('{"a":'.repeat(500_000)).message).toMatch(/more than 200 deep/)
  })
})

describe('a key written twice', () => {
  const text = '{\n  "walls": {\n    "left": 1,\n    "right": 2,\n    "left": { "a": 3 }\n  }\n}'

  it('is one TM102 at the second one, naming both lines; the rest of the file is read', () => {
    const { value, diagnostics, positions } = parseExperimentText(text)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({ severity: 'error', code: 'TM102', pointer: '/walls/left' })
    expect(diagnostics[0]!.message).toMatch(/Line 5: .*"left".*line 3/)
    expect(value).toEqual(JSON.parse(text))
    const { line, start, end } = positions.rangeOf('/walls/left')!
    expect([line, text.slice(start, end)]).toEqual([5, '{ "a": 3 }'])
    expect(positions.rangeOf('/walls/left/a')).toMatchObject({ line: 5 })
  })

  it('is found in every object, also under names that objects have by themselves', () => {
    const objects = [
      '{"a": 1, "a": 2, "a": 3}', '{"__proto__": 1, "__proto__": 2}', '{"a/b": 1, "a/b": 2}',
      '{"x": 1}', '{"x": 1}',
    ]
    const { diagnostics } = parseExperimentText(`[${objects.join()}]`)
    expect(diagnostics.map(d => d.pointer)).toEqual(['/0/a', '/0/a', '/1/__proto__', '/2/a~1b'])
    expect(parseExperimentText('{"constructor": 1, "toString": 2}').diagnostics).toEqual([])
  })
})

describe('positions', () => {
  const text = tmazeText
  const { value, positions } = parseExperimentText(text)
  const lines = text.split('\n')

  it('give the text of every value, with its line and column', () => {
    const pointers = ['', ...pointersOf(value)]
    expect(pointers.length).toBeGreaterThan(400)
    for (const at of pointers) {
      const { start, end, line, column } = positions.rangeOf(at)!
      expect(JSON.parse(text.slice(start, end)), at).toEqual(valueAt(value, at))
      const before = lines.slice(0, line - 1).map(whole => `${whole}\n`).join('')
      expect(before.length + column - 1, at).toBe(start)
      expect(column, at).toBeLessThanOrEqual(lines[line - 1]!.length)
    }
  })

  it('lead back from the first and the last character of every value, and from its key', () => {
    for (const at of pointersOf(value)) {
      const { start, end } = positions.rangeOf(at)!
      const inner = valueAt(value, at)
      const isLeaf = typeof inner !== 'object' || Object.keys(inner as object).length === 0
      expect(positions.pointerAt(start)).toBe(at)
      expect(positions.pointerAt(end)).toBe(at)
      for (let offset = start; isLeaf && offset <= end; offset++) expect(positions.pointerAt(offset)).toBe(at)
      // The key stands before the value, and the caret in it means the member
      const key = pointerKeys(at).at(-1)!
      if (!Array.isArray(valueAt(value, at.slice(0, at.lastIndexOf('/'))))) {
        const keyAt = text.lastIndexOf(JSON.stringify(key), start)
        for (const offset of [keyAt, keyAt + 1, start - 1]) expect(positions.pointerAt(offset), at).toBe(at)
      }
    }
  })

  it('between two values are those of what holds them, and outside of all the file', () => {
    const small = '  { "a": [1,  2],  "b": {} }\n\n'
    const { positions: p } = parseExperimentText(small)
    // The caret after the given text
    const after = (before: string) => p.pointerAt(small.indexOf(before) + before.length)
    expect(after('[')).toBe('/a/0')
    expect(after('[1')).toBe('/a/0')
    expect(after('[1, ')).toBe('/a')
    expect(after('[1,  ')).toBe('/a/1')
    expect(after('2]')).toBe('/a')
    expect(after('2], ')).toBe('')
    expect(after('"b": {')).toBe('/b')
    for (const offset of [0, small.length, -1, 1e9, NaN]) expect(p.pointerAt(offset), `${offset}`).toBe('')
  })

  it('know nothing of pointers that name no value', () => {
    const entries = ['99', '-1', '01', 'length'].map(key => `/worlds/tMaze/objects/${key}`)
    for (const at of ['/x', ...entries, '/version/0', 'version']) {
      expect(positions.rangeOf(at), at).toBeNull()
    }
    // Not even if the next value has that name
    const { positions: p } = parseExperimentText('{"a": {}, "b": [[], 5]}')
    expect([p.rangeOf('/a/b'), p.rangeOf('/b/0/1')]).toEqual([null, null])
  })

  it('read pointers with escaped keys', () => {
    const odd = '{"a/b": {"c~d": [1]}, "": 2}'
    const { positions: p } = parseExperimentText(odd)
    expect(p.rangeOf(pointer('a/b', 'c~d', 0))).toMatchObject({ start: odd.indexOf('1') })
    expect(p.pointerAt(odd.indexOf('1'))).toBe('/a~1b/c~0d/0')
    expect(p.rangeOf('/')).toMatchObject({ start: odd.indexOf('2') })
  })
})

describe('a large file', () => {
  it('of 1 MB is parsed in well under 200 ms, and its places are found at once', () => {
    const box = { type: 'box', label: 'a "quoted" text', size: [40, 1, 200.5], material: 'track' }
    const objects = Array.from({ length: 6000 }, (_, i) =>
      ({ ...box, id: `box${i}`, position: [0.25, -0.5, i] }))
    const text = JSON.stringify({ worlds: { main: { objects } } }, null, 1)
    expect(text.length).toBeGreaterThan(1_000_000)
    parseExperimentText(text)
    // The fastest of three: other processes share the machine
    const times = [1, 2, 3].map(() => {
      const start = performance.now()
      const { positions, value } = parseExperimentText(text)
      const range = positions.rangeOf('/worlds/main/objects/5999/position/2')!
      expect(positions.pointerAt(range.start)).toBe('/worlds/main/objects/5999/position/2')
      const time = performance.now() - start
      expect(value).toEqual({ worlds: { main: { objects } } })
      return time
    })
    expect(Math.min(...times)).toBeLessThan(200)
  })
})
