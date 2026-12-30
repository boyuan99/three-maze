// Ids for generated objects, materials and textures: names of ADR-0005 F4 (a letter, then letters,
// digits or _), each given once.
import { LONGEST_NAME } from '../../experiment/types.ts'

/** What belongs to a named part is called after it, with a word and a number behind: 'cueZoneRight2'. */
const ROOM = 8

/** An id out of what a person typed: 'cue zone 1' -> 'cueZone1'; '' if nothing is left of it. */
export function idFrom(text: string): string {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/^[^A-Za-z]+/, '')
    .replace(/[^A-Za-z0-9_]+(.)?/g, (_, next: string | undefined) => (next ?? '').toUpperCase())
    .slice(0, LONGEST_NAME - ROOM)
}

/** Gives every name once: a second 'wall' becomes 'wall2'. Letter case does not tell ids apart (F4). */
export function uniqueIds(): (name: string) => string {
  const used = new Set<string>()
  return (name) => {
    let id = name
    for (let n = 2; used.has(id.toLowerCase()); n++) id = `${name}${n}`
    used.add(id.toLowerCase())
    return id
  }
}
