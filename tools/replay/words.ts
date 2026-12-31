// How the replay says what it finds: numbers with their nouns, lists, and what differs between two records.
import { canonicalJson } from '../../src/compiler/hash.ts'

/** "a", "a and b", "a, b and c" */
export const listed = (names: readonly string[]): string =>
  names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** "1 pose", "2 poses" */
export const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`

const MOST = 100

/** A value as the files write it, cut off where it gets long */
export function shown(value: unknown): string {
  if (value === undefined) return 'nothing'
  const text = JSON.stringify(value)
  return text.length > MOST ? `${text.slice(0, MOST)}...` : text
}

export const isEqual = (a: unknown, b: unknown): boolean =>
  a === b || (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b))

/** Every field in which two records differ, with both values; `whose`: where the one and the other are from */
export const apart = (then: object, now: object, whose = ['then', 'now']): string =>
  [...new Set([...Object.keys(then), ...Object.keys(now)])].flatMap(name => {
    const [a, b] = [then, now].map(one => (one as Record<string, unknown>)[name])
    return isEqual(a, b) ? [] : [`${name} ${shown(a)} ${whose[0]}, ${shown(b)} ${whose[1]}`]
  }).join('; ')
