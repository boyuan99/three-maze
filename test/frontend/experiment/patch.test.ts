// JSON Patch (src/experiment/patch.ts, RFC 6902), with which fixes are applied.
import { describe, expect, it } from 'vitest'
import { applyPatch } from '../../../src/experiment/index.ts'
import type { PatchOperation } from '../../../src/experiment/index.ts'

describe('a patch', () => {
  // The examples of RFC 6902, appendix A, that apply
  it.each<[string, unknown, PatchOperation[], unknown]>([
    ['adds a member', { foo: 'bar' }, [{ op: 'add', path: '/baz', value: 'qux' }],
      { baz: 'qux', foo: 'bar' }],
    ['adds an entry', { foo: ['bar', 'baz'] }, [{ op: 'add', path: '/foo/1', value: 'qux' }],
      { foo: ['bar', 'qux', 'baz'] }],
    ['removes a member', { baz: 'qux', foo: 'bar' }, [{ op: 'remove', path: '/baz' }], { foo: 'bar' }],
    ['removes an entry', { foo: ['bar', 'qux', 'baz'] }, [{ op: 'remove', path: '/foo/1' }],
      { foo: ['bar', 'baz'] }],
    ['replaces a value', { baz: 'qux', foo: 'bar' }, [{ op: 'replace', path: '/baz', value: 'boo' }],
      { baz: 'boo', foo: 'bar' }],
    ['moves a value', { foo: { bar: 'baz', waldo: 'fred' }, qux: { corge: 'grault' } },
      [{ op: 'move', from: '/foo/waldo', path: '/qux/thud' }],
      { foo: { bar: 'baz' }, qux: { corge: 'grault', thud: 'fred' } }],
    ['moves an entry', { foo: ['all', 'grass', 'cows', 'eat'] },
      [{ op: 'move', from: '/foo/1', path: '/foo/3' }], { foo: ['all', 'cows', 'eat', 'grass'] }],
    ['tests values', { baz: 'qux', foo: ['a', 2, 'c'] },
      [{ op: 'test', path: '/baz', value: 'qux' }, { op: 'test', path: '/foo/1', value: 2 }],
      { baz: 'qux', foo: ['a', 2, 'c'] }],
    ['adds a nested object', { foo: 'bar' }, [{ op: 'add', path: '/child', value: { grandchild: {} } }],
      { foo: 'bar', child: { grandchild: {} } }],
    ['reads escaped keys', { '/': 9, '~1': 10 }, [{ op: 'test', path: '/~01', value: 10 }],
      { '/': 9, '~1': 10 }],
    ['adds to the end of a list', { foo: ['bar'] }, [{ op: 'add', path: '/foo/-', value: ['abc', 'def'] }],
      { foo: ['bar', ['abc', 'def']] }],
    ['copies a value', { a: [1], b: {} }, [{ op: 'copy', from: '/a', path: '/b/c' }],
      { a: [1], b: { c: [1] } }],
    ['replaces everything', { a: 1 }, [{ op: 'replace', path: '', value: [] }], []],
    ['goes step by step', { a: { b: 1 } },
      [{ op: 'move', from: '/a', path: '/c' }, { op: 'replace', path: '/c/b', value: 2 }], { c: { b: 2 } }],
  ])('%s', (_, before, patch, after) => {
    const kept = structuredClone(before)
    expect(applyPatch(before, patch)).toStrictEqual(after)
    expect(before).toStrictEqual(kept)
  })

  it.each<[string, unknown, PatchOperation[]]>([
    ['a missing parent', { foo: 'bar' }, [{ op: 'add', path: '/baz/bat', value: 'qux' }]],
    ['a missing member', { foo: 'bar' }, [{ op: 'remove', path: '/baz' }]],
    ['a member to replace', { foo: 'bar' }, [{ op: 'replace', path: '/baz', value: 1 }]],
    ['an index out of range', { foo: [1] }, [{ op: 'add', path: '/foo/3', value: 1 }]],
    ['an index with a leading zero', { foo: [1, 2] }, [{ op: 'remove', path: '/foo/01' }]],
    ['to remove what is behind a list', { foo: [1, 2] }, [{ op: 'remove', path: '/foo/2' }]],
    ['the length of a list', { foo: [1, 2] }, [{ op: 'copy', from: '/foo/length', path: '/bar' }]],
    ['another value than the one tested', { baz: 'qux' }, [{ op: 'test', path: '/baz', value: 'bar' }]],
    ['a number for a text', { '~1': 10 }, [{ op: 'test', path: '/~01', value: '10' }]],
    ['a key every object has by itself', {}, [{ op: 'copy', from: '/constructor', path: '/a' }]],
  ])('refuses %s, and changes nothing', (_, before, patch) => {
    const kept = structuredClone(before)
    expect(() => applyPatch(before, patch)).toThrow(RangeError)
    expect(before).toStrictEqual(kept)
  })

  it('leaves a renamed key in its place, and shares what it does not touch', () => {
    const before = { first: 1, sise: { x: 1 }, last: { y: 2 } }
    const after = applyPatch(before, [{ op: 'move', from: '/sise', path: '/size' }])
    expect(Object.entries(after)).toEqual([['first', 1], ['size', { x: 1 }], ['last', { y: 2 }]])
    expect(after.last).toBe(before.last)
    // Onto a key that is there: RFC 6902 says that the value replaces it
    const onto = applyPatch(before, [{ op: 'move', from: '/sise', path: '/last' }])
    expect(Object.entries(onto)).toEqual([['first', 1], ['last', { x: 1 }]])
  })

  it('gives values that can be changed like any other', () => {
    const after: { a: { b?: number, c?: number }, d?: number } = applyPatch({ a: { b: 1 } }, [
      { op: 'move', from: '/a/b', path: '/a/c' }, { op: 'add', path: '/d', value: 2 },
    ])
    after.a.c = after.d = 3
    delete after.a.b
    expect(after).toEqual({ a: { c: 3 }, d: 3 })
  })

  it('treats __proto__ as a key like any other', () => {
    const before = JSON.parse('{"a": 1}')
    const after = applyPatch(before, [{ op: 'add', path: '/__proto__', value: { b: 2 } }])
    expect(Object.keys(after)).toEqual(['a', '__proto__'])
    expect((after as { b?: number }).b).toBeUndefined()
    expect(applyPatch(after, [{ op: 'remove', path: '/__proto__' }])).toStrictEqual({ a: 1 })
  })
})
