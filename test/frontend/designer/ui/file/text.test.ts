// The text of the File workspace below its interface: lines and brackets, folds and what an edit of
// the folded text does to the whole, printed tones, line differences, search.
import { describe, expect, it } from 'vitest'
import { diffLines } from '../../../../../src/designer/ui/file/diff.ts'
import { changeBetween, editShown, fold, moveFolds, movedBy, toShown, toWhole } from '../../../../../src/designer/ui/file/folded.ts'
import { foldsOf, lineAt, lineText, scan, unclosed } from '../../../../../src/designer/ui/file/scan.ts'
import { findAll, nextFound } from '../../../../../src/designer/ui/file/search.ts'
import { decorate, tokensOf } from '../../../../../src/designer/ui/file/tokens.ts'

const TEXT = `{
  "worlds": {
    "maze": {
      "fall": "none",
      "objects": [
        { "type": "box", "id": "floor", "size": [10, 1, 10] },
        {
          "type": "wall", "id": "left",
          "height": 10
        }
      ]
    }
  },
  "initialWorld": "maze"
}
`

describe('scan', () => {
  it('knows the lines and the brackets that belong together', () => {
    const s = scan(TEXT)
    expect(s.starts).toHaveLength(16)
    expect(lineText(s, 3)).toBe('      "fall": "none",')
    expect(lineAt(s, TEXT.indexOf('"left"'))).toBe(7)
    // Line 8 begins in the wall, which stands in the list "objects" of the world "maze"
    const way: string[] = []
    for (let i = s.inside[7]!; i >= 0; i = s.containers[i]!.parent) way.unshift(s.containers[i]!.key)
    expect(way).toEqual(['', 'worlds', 'maze', 'objects', ''])
    expect([...foldsOf(s)]).toEqual([[0, 14], [1, 12], [2, 11], [4, 10], [6, 9]])
  })

  it('is not led astray by brackets in texts, by slips, or by a text that never ends', () => {
    const s = scan('{ "a": "}{\\"", "b": "open\n  "c": [1, 2 }\n}')
    expect(s.starts).toHaveLength(3)
    // The list is never closed; its line's bracket closes the object around it
    expect(s.containers.map(({ kind, close }) => [kind, close > 0])).toEqual([['{', true], ['[', false]])
    expect(scan('').starts).toEqual([0])
    expect(scan('"').containers).toEqual([])
  })

  it('leaves out the carriage return of a file from Windows', () => {
    expect(lineText(scan('{\r\n  "a": 1\r\n}'), 1)).toBe('  "a": 1')
  })
})

describe('a bracket left open', () => {
  const close = (text: string) => {
    const open = unclosed(scan(text))!
    return { line: open.line, text: text.slice(0, open.at) + open.by + text.slice(open.at) }
  }

  it('is found by the indentation, not at the end of the file', () => {
    for (const without of ['          "height": 10\n        }\n', '      ]\n']) {
      const at = TEXT.indexOf(without), closer = without.trimEnd().split('\n').at(-1)!
      const broken = TEXT.slice(0, at) + without.replace(`${closer}\n`, '') + TEXT.slice(at + without.length)
      expect(close(broken).text).toBe(TEXT)
    }
    expect(close(TEXT.replace('          "height": 10\n        }\n', '          "height": 10\n')).line).toBe(6)
  })

  it('is closed before what follows it, with a comma', () => {
    const broken = '{\n  "a": {\n    "x": 1\n  "b": 2\n}\n'
    expect(close(broken)).toEqual({ line: 1, text: '{\n  "a": {\n    "x": 1\n  },\n  "b": 2\n}\n' })
  })

  it('may be the last one of a text that ends', () => {
    expect(close('{\n  "a": [\n    1').text).toBe('{\n  "a": [\n    1\n  ]')
    expect(unclosed(scan(TEXT))).toBeNull()
  })
})

describe('folding', () => {
  const s = scan(TEXT), folds = foldsOf(s)

  it('hides the lines between two brackets and finds every place again', () => {
    const shown = fold(s, folds, new Set([6]))
    expect(shown.text.split('\n').slice(5, 9)).toEqual(['        { "type": "box", "id": "floor", "size": [10, 1, 10] },', '        {', '        }', '      ]'])
    for (const word of ['"fall"', '"initialWorld"', '"floor"']) {
      const whole = TEXT.indexOf(word), at = toShown(shown, whole)
      expect(shown.text.startsWith(word, at)).toBe(true)
      expect(toWhole(shown, at)).toBe(whole)
    }
    // A place that is hidden stands for the end of the line it is folded behind
    expect(shown.text.slice(0, toShown(shown, TEXT.indexOf('"height"')))).toMatch(/\{$/)
  })

  it('takes only the outer of two folds inside each other', () => {
    expect(fold(s, folds, new Set([4, 6])).lines).toEqual([0, 1, 2, 3, 4, 10, 11, 12, 13, 14, 15])
  })

  it('brings an edit of what shows into the whole text', () => {
    const shown = fold(s, folds, new Set([6])), at = shown.text.indexOf('none')
    const edited = `${shown.text.slice(0, at)}gravity${shown.text.slice(at + 4)}`
    const change = editShown(shown, edited, at + 7)!
    expect(TEXT.slice(0, change.from) + change.by + TEXT.slice(change.to)).toBe(TEXT.replace('none', 'gravity'))
    // What was selected across a fold goes as a whole
    const [from, to] = [shown.text.indexOf('        {\n'), shown.text.indexOf('      ]')]
    const cut = editShown(shown, shown.text.slice(0, from) + shown.text.slice(to), from)!
    expect(TEXT.slice(0, cut.from) + cut.by + TEXT.slice(cut.to)).not.toContain('left')
  })

  it('does not delete what is hidden behind one key press', () => {
    const shown = fold(s, folds, new Set([6])), end = shown.text.indexOf('        {\n') + 9
    expect(editShown(shown, shown.text.slice(0, end) + shown.text.slice(end + 1), end)).toBeNull()
  })

  it('moves folds with the lines above them', () => {
    const at = TEXT.indexOf('"fall"')
    expect([...moveFolds(new Set([6]), s, { from: at, to: at, by: '"a": 1,\n"b": 2,\n' })]).toEqual([8])
    expect([...moveFolds(new Set([6]), s, { from: TEXT.indexOf('"objects"'), to: TEXT.indexOf('"initialWorld"'), by: '' })]).toEqual([])
  })
})

describe('changeBetween', () => {
  it('finds a typed letter also among equal ones', () => {
    expect(changeBetween('aaa', 'aaaa', 2)).toEqual({ from: 1, to: 1, by: 'a' })
    expect(changeBetween('one two', 'one to', 5)).toEqual({ from: 5, to: 6, by: '' })
    expect(changeBetween('same', 'same', 0)).toMatchObject({ by: '' })
  })

  it('carries places over a change', () => {
    const { forward, back } = movedBy('height 10 cm', 'height 1000 cm')
    expect(forward(3)).toBe(3)
    expect(forward(12)).toBe(14)
    expect(back(14)).toBe(12)
  })
})

describe('tokens', () => {
  const s = scan(TEXT)
  const kinds = (line: number) => tokensOf(s, line).filter(t => t.kind !== 'space' && t.kind !== 'mark').map(t => `${t.kind} ${t.text}`)

  it('prints names of things strong and keys quiet', () => {
    expect(kinds(2)).toEqual(['name "maze"'])
    expect(kinds(3)).toEqual(['key "fall"', 'text "none"'])
    expect(kinds(5)).toEqual(['key "type"', 'text "box"', 'key "id"', 'name "floor"', 'key "size"', 'number 10', 'number 1', 'number 10'])
  })

  it('gives every character back, valid or not', () => {
    const odd = scan('  "a: 1, \'b\' -.5 @ tru "open')
    expect(tokensOf(odd, 0).map(t => t.text).join('')).toBe('  "a: 1, \'b\' -.5 @ tru "open')
  })

  it('cuts where an error or a match begins', () => {
    const pieces = decorate(tokensOf(s, 3), [{ from: 14, to: 20 }], [{ from: 7, to: 9, here: true }])
    expect(pieces.filter(p => p.wrong).map(p => p.text)).toEqual(['"none"'])
    expect(pieces.filter(p => p.match === 'found').map(p => p.text)).toEqual(['fa'])
    expect(pieces.map(p => p.text).join('')).toBe(lineText(s, 3))
  })
})

describe('diffLines', () => {
  const lines = (text: string) => text.split(' ')

  it('marks what is new, what is changed and where something was taken out', () => {
    const { changed, removed, from } = diffLines(lines('a b c d e f'), lines('a x c e f g'))
    expect([...changed]).toEqual([1, 5])
    expect([...removed]).toEqual([3])
    expect([...from]).toEqual([0, -1, 2, 4, 5, -1])
  })

  it('finds nothing in equal texts and everything in different ones', () => {
    expect(diffLines(lines('a b'), lines('a b')).changed.size).toBe(0)
    expect(diffLines([], ['x', 'y']).changed.size).toBe(2)
    expect(diffLines(['x'], []).changed.size).toBe(0)
  })

  it('stays quick on thousands of lines', () => {
    const before = Array.from({ length: 6000 }, (_, i) => `line ${i}`)
    const after = before.flatMap((line, i) => i % 500 === 0 ? [`new ${i}`] : i % 777 === 0 ? [] : [line])
    const began = performance.now()
    const { changed, removed } = diffLines(before, after)
    expect(performance.now() - began).toBeLessThan(200)
    expect(changed.size).toBe(12)
    expect(removed.size).toBeGreaterThan(5)
  })
})

describe('search', () => {
  it('finds words without regard to capitals and goes round', () => {
    const found = findAll('Wall wall WALL', 'wall')
    expect(found.map(f => f.from)).toEqual([0, 5, 10])
    expect(nextFound(found, 4, 1)).toBe(1)
    expect(nextFound(found, 14, 1)).toBe(0)
    expect(nextFound(found, 5, -1)).toBe(0)
    expect(nextFound(found, 2, -1)).toBe(2)
    expect(nextFound([], 0, 1)).toBe(-1)
    expect(findAll('abc', '')).toEqual([])
  })
})
