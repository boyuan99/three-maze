// Builds the ready-made designs (./designs) into what the start screen offers: for each one the folder
// public/experiments/<id>/ with the experiment file, its images and its floor plan, and the list of all
// of them, public/experiments/index.json.
//
//   node --experimental-strip-types tools/gallery/build.ts [ids...]        (Node 22.6 or newer)
//
// Without ids all designs are built. With ids only those are, and what the list says of the others stays
// as it is. The same modules always give the same bytes, and only files that change are written. The two
// photographs of a design are taken by tools/gallery/pictures.mjs, from what is built here.
//
// Exit code: 0 done; 1 a design has an error (it is then not written) or a warning (it is written, but
// must not be shipped so), or its module cannot be loaded; 2 bad arguments.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { planDrawing, planSvg } from '../../src/designer/analysis/index.ts'
import { GALLERY_FAMILIES } from '../../src/designer/gallery/index.ts'
import type { GalleryEntry } from '../../src/designer/gallery/index.ts'
import { designIds, examine, loadDesign, sizeOf } from './check.ts'
import type { Examined } from './check.ts'

export const OUT = fileURLToPath(new URL('../../public/experiments/', import.meta.url))
export const INDEX = path.join(OUT, 'index.json')

/** What the tool for the photographs writes into a design's folder. */
const PHOTOGRAPHS = ['picture.webp', 'view.webp']

/** An entry of the list, and its place in the family, by which the list is sorted. */
export interface Listed { entry: GalleryEntry, order: number }

export function entryOf({ design, built, result }: Examined): GalleryEntry {
  const { id, title, lead, about, family, words, switching = null, size = sizeOf(result) } = design
  const url = (file: string) => `./experiments/${id}/${file}`
  return {
    id, title, lead, about, family, words,
    worlds: Object.keys(built.file.worlds).length, switching, size,
    file: url(`${id}.experiment.json`), picture: url('picture.webp'), view: url('view.webp'),
    plan: url('plan.svg'),
  }
}

/** The files of a design by their paths in its folder, but for the photographs. */
export function filesOf({ design, built, text, result }: Examined): Record<string, string | Uint8Array> {
  const plan = `${planSvg(planDrawing(result.ir!))}\n`
  return { [`${design.id}.experiment.json`]: text, ...built.images, 'plan.svg': plan }
}

/** The list as it is written: by family, then by the order the designs ask for, then by id. */
export function indexText(listed: readonly Listed[]): string {
  const rank = ({ entry }: Listed) => GALLERY_FAMILIES.indexOf(entry.family)
  const sorted = [...listed].sort((a, b) =>
    rank(a) - rank(b) || a.order - b.order || (a.entry.id < b.entry.id ? -1 : 1))
  return `${JSON.stringify(sorted.map(({ entry }) => entry), null, 2)}\n`
}

export const orderOf = ({ order = Number.MAX_SAFE_INTEGER }: Examined['design']): number => order

/** Writes a file if it says something else; whether it did. */
function write(file: string, content: string | Uint8Array): boolean {
  const bytes = Buffer.from(content)
  if (fs.existsSync(file) && fs.readFileSync(file).equals(bytes)) return false
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, bytes)
  return true
}

/** The files in a folder and its subfolders, as paths relative to it. */
const filesIn = (folder: string): string[] => fs.readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))

/** Writes a design's folder and takes out of it what the design no longer has. */
function writeDesign(examined: Examined): string[] {
  const folder = path.join(OUT, examined.design.id), files = filesOf(examined)
  const changed = Object.keys(files).filter(name => write(path.join(folder, name), files[name]!))
  for (const name of filesIn(folder)) {
    if (Object.hasOwn(files, name) || PHOTOGRAPHS.includes(name)) continue
    fs.rmSync(path.join(folder, name))
    changed.push(`-${name}`)
  }
  return changed
}

/** The entries of the designs that are not built now, with the place they have in the list. */
function kept(built: readonly string[], known: readonly string[]): Listed[] {
  if (!fs.existsSync(INDEX)) return []
  const entries = JSON.parse(fs.readFileSync(INDEX, 'utf8')) as GalleryEntry[]
  return entries.filter(({ id }) => !built.includes(id) && known.includes(id))
    .map((entry, i) => ({ entry, order: i }))
}

async function main(argv: readonly string[]): Promise<number> {
  const known = designIds(), wanted = argv.length ? [...new Set(argv)] : known
  const unknown = wanted.filter(id => !known.includes(id))
  if (unknown.length) {
    console.error(`no design ${unknown.join(', ')} in tools/gallery/designs; there are ${known.join(', ')}`)
    return 2
  }
  let sound = true
  const listed: Listed[] = []
  for (const id of wanted) {
    try {
      const examined = examine(await loadDesign(id)), { errors, warnings, remarks, design } = examined
      if (errors.length || warnings.length) sound = false
      if (!errors.length) {
        const changed = writeDesign(examined)
        listed.push({ entry: entryOf(examined), order: orderOf(design) })
        console.log(`${id}: ${changed.length ? changed.join(', ') : 'unchanged'}`)
      } else console.log(`${id}: not written`)
      for (const [name, list] of Object.entries({ error: errors, warning: warnings, info: remarks })) {
        for (const line of list) console.log(`  ${name} ${line}`)
      }
    } catch (error) {
      sound = false
      console.log(`${id}: ${error instanceof Error ? error.stack : String(error)}`)
    }
  }
  // The others keep their entries; their order is asked of their modules, if those can be read just now
  const done = listed.map(({ entry }) => entry.id)
  const others = await Promise.all(kept(done, known).map(async ({ entry, order }): Promise<Listed> => {
    const design = await loadDesign(entry.id).catch(() => null)
    return { entry, order: design ? orderOf(design) : order }
  }))
  if (write(INDEX, indexText([...listed, ...others]))) {
    console.log(`index.json: ${listed.length + others.length} designs`)
  }
  return sound ? 0 : 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2))
}
