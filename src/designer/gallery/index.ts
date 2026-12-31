// The ready-made designs the start screen offers: complete experiments with their task, shipped in
// public/experiments/<id>/ (the experiment file, its images, a picture and a plan) and listed in
// public/experiments/index.json. tools/gallery builds them; opening one is opening a file, so
// everything about it can be changed.
export const GALLERY_URL = './experiments/index.json'

export const GALLERY_FAMILIES = [
  'Tracks', 'S-shaped tracks', 'Choices', 'Open fields', 'Mazes', 'Several worlds', 'From v0.3', 'For the rig',
] as const
export type GalleryFamily = (typeof GALLERY_FAMILIES)[number]

export interface GalleryEntry {
  /** The folder's name, also the file's: <id>/<id>.experiment.json. */
  id: string
  title: string
  /** One sentence: what the animal does in it. */
  lead: string
  /** What it is good for, one or two sentences. */
  about: string
  family: GalleryFamily
  /** Words to find it by, four or more. */
  words: string[]
  /** How many worlds, and for several: what makes them change, in a few words. */
  worlds: number
  switching: string | null
  /** Width and depth of the largest world, cm. */
  size: [number, number]
  /** URLs, relative to the page. */
  file: string
  /** What it looks like from above and in front, 960 x 600. */
  picture: string
  /** What the animal sees at the start, 960 x 600. */
  view: string
  /** The floor plan, SVG. */
  plan: string
}

/** The list; empty if it cannot be read (the start screen then offers the generators only). */
export async function readGallery(load: (url: string) => Promise<unknown> = async url => (await fetch(url)).json()): Promise<GalleryEntry[]> {
  try {
    const list = await load(GALLERY_URL)
    return Array.isArray(list) ? (list as GalleryEntry[]).filter(entry => typeof entry?.id === 'string' && typeof entry.file === 'string') : []
  } catch {
    return []
  }
}
