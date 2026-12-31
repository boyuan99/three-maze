// The photographed skies that ship with the app: public/skies, described by skies.json, which
// tools/skies/convert.py writes. The designer shows their previews and copies the chosen file into the
// experiment's assets, so that the experiment stands on its own.

export interface LibrarySky {
  id: string
  title: string
  /**
   * 'sky': clouds and sun over an even ground; 'landscape': with land around, which gives distal
   * landmarks; 'city': streets and squares; 'room': under a roof, with walls close by.
   */
  kind: 'sky' | 'landscape' | 'city' | 'room'
  /** How light it is: a room is 'day' when it is as light in it as outside by day. */
  hour: 'day' | 'dusk' | 'night'
  /** What it gives an animal, one sentence. */
  note: string
  /** URLs of the EXR file and of its preview. */
  file: string
  preview: string
  bytes: number
  sha256: string
  /** The original: its name at Poly Haven, who made it, its page and the license stated there. */
  source: { name: string, author: string, url: string, license: string }
}

/**
 * The library, or an empty list if it cannot be read (the designer then offers drawn skies only). `base` is
 * relative to the page, as the mazes are, so that it works from the dev server, rig mode and a packaged app.
 */
export async function readSkyLibrary(
  base = 'skies/', fetchJson: (url: string) => Promise<unknown> = async url => (await fetch(url)).json(),
): Promise<LibrarySky[]> {
  try {
    const { skies } = await fetchJson(`${base}skies.json`) as { skies: LibrarySky[] }
    return skies.map(sky => ({ ...sky, file: base + sky.file, preview: base + sky.preview }))
  } catch (error) {
    console.warn('The sky library cannot be read:', error)
    return []
  }
}
