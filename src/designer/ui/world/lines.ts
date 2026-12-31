// The contents list of a world as one flat array of lines: five sections, the object tree with its
// groups folded or open, and, while something is being looked for, a plain list of what matches.
// WorldContents.vue draws only the lines that are in view, so this has to be quick for a thousand
// objects and says nothing that costs more than a walk through the tree.
import type { Id, SceneNode, World } from '../../../experiment/types.ts'
import { describe, describeNode } from '../../app/describe.ts'
import type { Description } from '../../app/describe.ts'
import type { Mark } from '../../app/marks.ts'
import { usage } from '../../core/commands.ts'
import { parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { shapesOf, walkNodes } from '../../core/tree.ts'
import type { Scope } from '../../core/tree.ts'

/** `kind`: what finds everything in it. An object is found by the kind it is itself. */
const SECTIONS = [
  { id: 'objects', title: 'Objects', kind: '' }, { id: 'zones', title: 'Zones', kind: 'Zone' }, { id: 'spawns', title: 'Spawn points', kind: 'Spawn point' },
  { id: 'lights', title: 'Lights', kind: 'Light' }, { id: 'materials', title: 'Materials', kind: 'Material' },
] as const
export type SectionId = (typeof SECTIONS)[number]['id']

export interface Line {
  /** Its reference, or 'section:zones'; unique in the list. */
  key: string
  /** The thing it stands for; null for the title of a section. */
  ref: Ref | null
  section: SectionId
  /** 0 for a section, 1 for what is in it, more inside groups. */
  depth: number
  name: string
  /** Whether what is under it shows; null for a line with nothing under it. */
  open: boolean | null
  /** How many things a section or a group holds; how often a material is used. */
  count: number
  /** Where an object stands in the tree. */
  node: SceneNode | null
  parent: Id | null
  index: number
  /** While looking for something: the parts of the name that match, and what else matched. */
  found: Array<[from: number, to: number]>
  note: string
}

/** What a person has folded or opened, by line key. Sections start open, and so do groups that are not long. */
export type Folds = ReadonlyMap<string, boolean>

/** A group with more in it than this starts folded: a maze of 200 walls is one line until one wants to see them. */
const LONG_GROUP = 12

const plain = { open: null, count: 0, node: null, parent: null, index: 0, found: [], note: '' }

const objectLine = (node: SceneNode, parent: Id | null, index: number, depth: number): Line => ({
  ...plain, key: `object:${node.id}`, ref: `object:${node.id}`, section: 'objects', depth, name: node.id, node, parent, index,
  count: node.type === 'group' ? node.children.length : 0,
})

/** The objects of a list and, under every group that is open, what is in it. */
function* objectLines(nodes: readonly SceneNode[], folds: Folds, parent: Id | null = null, depth = 1): Generator<Line> {
  for (const [index, node] of nodes.entries()) {
    const line = objectLine(node, parent, index, depth)
    if (line.count) line.open = folds.get(line.key) ?? line.count <= LONG_GROUP
    yield line
    if (node.type === 'group' && line.open) yield* objectLines(node.children, folds, node.id, depth + 1)
  }
}

/** The things of a section that are not objects, in the order of the file. */
function* otherLines(world: World, section: SectionId): Generator<Line> {
  const line = (ref: Ref, name: string, count = 0): Line => ({ ...plain, key: ref, ref, section, depth: 1, name, count })
  switch (section) {
    case 'zones': for (const id of Object.keys(world.zones ?? {})) yield line(`zone:${id}`, id); break
    case 'spawns': for (const id of Object.keys(world.spawns)) yield line(`spawn:${id}`, id); break
    case 'lights': for (const index of (world.lights ?? []).keys()) yield line(`light:${index}`, lightName(world, index)); break
    case 'materials': {
      const uses = usage(world)
      for (const id of Object.keys(world.materials ?? {})) yield line(`material:${id}`, id, uses.get(`material:${id}`))
    }
  }
}

const LIGHTS = { ambient: 'Ambient light', directional: 'Sunlight', point: 'Lamp' } as const

/** Lights have no names in the file; of several of one kind each gets its number. */
export function lightName(world: World, index: number): string {
  const list = world.lights ?? [], type = list[index]!.type
  const same = list.flatMap((light, i) => light.type === type ? [i] : [])
  return same.length > 1 ? `${LIGHTS[type]} ${same.indexOf(index) + 1}` : LIGHTS[type]
}

/** Every line that shows, from top to bottom. */
export function contentsLines({ world }: Scope, folds: Folds): Line[] {
  return SECTIONS.flatMap(({ id, title }) => {
    const isObjects = id === 'objects', key = `section:${id}`, open = folds.get(key) ?? true
    const lines = [...isObjects ? objectLines(world.objects, folds) : otherLines(world, id)]
    // Groups hold objects and are none
    const count = isObjects ? world.objects.flatMap(shapesOf).length : lines.length
    // An empty section has nothing to fold
    const head: Line = { ...plain, key, ref: null, section: id, depth: 0, name: title, count, open: count ? open : null }
    return open ? [head, ...lines] : [head]
  })
}

/**
 * What has all the typed words in it: first the things whose name has them, then those of the kind
 * ('zone', 'floor'), with the material or with the note that was typed. Plain list, tree order.
 */
export function findLines(scope: Scope, query: string): Line[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const byName: Line[] = [], byOther: Line[] = []
  const look = (line: Line, kind: string, more: string[] = []) => {
    const name = line.name.toLowerCase()
    const found = words.map((word): [number, number] => [name.indexOf(word), name.indexOf(word) + word.length]).filter(([from]) => from >= 0)
    if (found.length === words.length) {
      byName.push({ ...line, found: merged(found) })
      return
    }
    const rest = words.filter(word => !name.includes(word))
    const hit = [kind, ...more].find(text => rest.every(word => text.toLowerCase().includes(word)))
    if (hit) byOther.push({ ...line, found: merged(found), note: hit === kind ? '' : hit })
  }
  const { world } = scope
  for (const { node, ancestors, index } of walkNodes(world.objects)) {
    const line = objectLine(node, ancestors.at(-1)?.id ?? null, index, 1)
    look(line, describeNode(node, scope.unit).kind, [node.type === 'group' ? '' : node.material ?? '', node.label ?? ''])
  }
  for (const { id, kind } of SECTIONS) for (const line of otherLines(world, id)) look(line, kind)
  return [...byName, ...byOther]
}

/** Stretches of text in order, those that touch joined. */
function merged(parts: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (const [from, to] of parts.sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1)
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else out.push([from, to])
  }
  return out
}

/** A name cut where the matches begin and end. */
export function partsOf(name: string, found: ReadonlyArray<readonly [number, number]>): Array<{ text: string, strong: boolean }> {
  const parts: Array<{ text: string, strong: boolean }> = []
  let at = 0
  for (const [from, to] of found) {
    if (from > at) parts.push({ text: name.slice(at, from), strong: false })
    parts.push({ text: name.slice(from, to), strong: true })
    at = to
  }
  if (at < name.length) parts.push({ text: name.slice(at), strong: false })
  return parts
}

/** The icon and the figure of a line that is in view. */
export function detailOf(scope: Scope, line: Line): Pick<Description, 'icon' | 'figure'> {
  if (line.ref === null || line.section === 'materials') return { icon: '', figure: String(line.count) }
  return line.node ? describeNode(line.node, scope.unit) : describe(scope, line.ref) ?? { icon: '', figure: '' }
}

const refsIn = (nodes: SceneNode[]): Ref[] => [...walkNodes(nodes)].map(({ node }): Ref => `object:${node.id}`)

/** The things in a group, all levels down. */
export const insideOf = (node: SceneNode): Ref[] => node.type === 'group' ? refsIn(node.children) : []

/** What a folded line stands for: the things under it that do not show. */
export function foldedUnder({ world }: Scope, { open, node, section }: Line): Ref[] {
  if (open !== false) return []
  if (node) return insideOf(node)
  return section === 'objects' ? refsIn(world.objects) : [...otherLines(world, section)].map(line => line.ref!)
}

/** The worst remark about a line, or about what is folded under it. */
export function markOf(scope: Scope, line: Line, marks: ReadonlyMap<Ref, Mark>): Mark | null {
  const about = [...line.ref ? [line.ref] : [], ...foldedUnder(scope, line)].flatMap(ref => marks.get(ref) ?? [])
  return about.sort((a, b) => a.number - b.number)[0] ?? null
}

/** The lines that have to be open for these things to show: their groups and their sections. */
export function linesToOpen({ world }: Scope, refs: readonly Ref[]): string[] {
  const wanted = new Set(refs), keys = new Set<string>()
  for (const { node, ancestors } of walkNodes(world.objects)) {
    if (!wanted.has(`object:${node.id}`)) continue
    keys.add('section:objects')
    for (const group of ancestors) keys.add(`object:${group.id}`)
  }
  for (const ref of refs) {
    const { kind } = parseRef(ref)
    if (kind === 'zone' || kind === 'spawn' || kind === 'light' || kind === 'material') keys.add(`section:${kind}s`)
  }
  return [...keys]
}
