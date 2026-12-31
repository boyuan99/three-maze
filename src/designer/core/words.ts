// The few words that every part of the designer writes in the same way: how many there are of
// something, lists of names, and what went wrong. Numbers are in ./numbers.ts.
import { enumerated } from '../../experiment/words.ts'

/** '1 wall', '3 walls', '2 boxes'. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** 'a, b and c', and no more than `most` of them: 'a, b, c and 4 more'. */
export const listed = (names: readonly string[], most = 3): string =>
  enumerated(names.length > most ? [...names.slice(0, most), `${names.length - most} more`] : names)

/** What an error says, also one that is no Error. */
export const reasonOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
