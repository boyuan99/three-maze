// The ready-made designs as the start screen shows them: which match the chosen family and the words
// typed, and what stands under a picture besides its title.
import type { GalleryEntry, GalleryFamily } from '../../gallery/index.ts'
import { GALLERY_FAMILIES } from '../../gallery/index.ts'
import { formatNumber } from '../../../ui/numbers.ts'

/** The two pictures of a design. */
export const LOOKS = [{ value: 'picture', label: 'From outside' }, { value: 'view', label: 'What the animal sees' }] as const
export type DesignLook = (typeof LOOKS)[number]['value']

export type Family = GalleryFamily | 'All'

/** The families that have designs, with their numbers, 'All' first. */
export function familiesOf(entries: readonly GalleryEntry[]): Array<{ family: Family, count: number }> {
  const count = (family: GalleryFamily) => entries.filter(e => e.family === family).length
  return [
    { family: 'All' as const, count: entries.length },
    ...GALLERY_FAMILIES.map(family => ({ family, count: count(family) })).filter(one => one.count > 0),
  ]
}

/** The designs of a family in which every word typed occurs, those with it in the title first. */
export function findDesigns(entries: readonly GalleryEntry[], family: Family, query: string): GalleryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = entries.filter(e => family === 'All' || e.family === family).filter((e) => {
    const several = e.worlds > 1 ? 'several worlds switching' : ''
    const text = [e.title, e.lead, e.about, e.family, e.switching ?? '', several, ...e.words].join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
  const inTitle = (e: GalleryEntry) => words.filter(word => e.title.toLowerCase().includes(word)).length
  return found.sort((a, b) => inTitle(b) - inTitle(a))
}

/** 'width x depth' with the sign, in cm. */
export const sizeText = ([width, depth]: readonly [number, number]): string =>
  `${formatNumber(width, 0)} \u00d7 ${formatNumber(depth, 0)} cm`

/** '2 worlds, change after 5 laps', '2 worlds, drawn for every lap'; '' for an experiment in one world. */
export function worldsText({ worlds, switching }: GalleryEntry): string {
  if (worlds < 2) return ''
  if (!switching) return `${worlds} worlds`
  const saysWhen = /^(after|at|by|every|in|on|once|when|with)\b/.test(switching)
  return `${worlds} worlds, ${saysWhen ? 'change ' : ''}${switching}`
}
