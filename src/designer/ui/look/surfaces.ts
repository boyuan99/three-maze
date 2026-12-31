// The materials of a world as a person means them: who wears one, what happens to a texture when its
// material changes, what a copy is called. Functions on the experiment file's own objects and on
// drafts of it (src/designer/core/document.ts), without the page.
//
// A pattern is an image file that a texture names and a material wears. People change the pattern, so
// these commands keep the three together: a texture that only this material wears is changed in place;
// one that others wear too is left to them and a new one is made; and a texture that a change left
// without any material goes in the same step, so that trying patterns leaves nothing behind. A texture
// that is called after its pattern ('verticalGrating4cm', as the maze generators call them) is called
// after the new one then; a name that a person gave stays.
import { fromCm, toCm } from '../../../compiler/units.ts'
import type {
  AssetPath, Color, Id, LengthUnit, Material, SceneNode, ShapeNode, Texture, Vec2, World,
} from '../../../experiment/types.ts'
import { addMaterial, addTexture, rename } from '../../core/commands.ts'
import { tidy } from '../../../ui/numbers.ts'
import { parseRef, ref } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { findNode, freeId, shapesOf, walkNodes } from '../../core/tree.ts'
import type { Scope } from '../../core/tree.ts'
import type { PatternSpec } from '../../generators/index.ts'
import { isFloor } from '../../app/describe.ts'
import { parseColor } from '../../generators/color.ts'
import { isColoured } from './patternValues.ts'
import type { Place } from './seen.ts'

interface Wearer {
  ref: Ref
  id: Id
  /** The innermost group it is in, or null. */
  group: Id | null
  node: ShapeNode
}

/** Everything that wears a material (null: that wears none), in tree order. */
export function wearersOf(world: World, material: Id | null): Wearer[] {
  return [...walkNodes(world.objects)].flatMap(({ node, ancestors }) => {
    if (node.type === 'group' || (node.material ?? null) !== material) return []
    return [{ ref: ref('object', node.id), id: node.id, group: ancestors.at(-1)?.id ?? null, node }]
  })
}

/** How many things wear each material. */
export function countWearers(world: World): Map<Id, number> {
  const count = new Map<Id, number>()
  for (const { node } of walkNodes(world.objects)) {
    if (node.type !== 'group' && node.material) count.set(node.material, (count.get(node.material) ?? 0) + 1)
  }
  return count
}

/** The materials that wear a texture. */
export const materialsWith = (world: World, texture: Id): Id[] =>
  Object.entries(world.materials ?? {}).filter(([, m]) => m.texture === texture).map(([id]) => id)

/** The shapes behind some references: a group stands for everything in it. Each once. */
export function shapesBehind(world: World, refs: readonly Ref[]): ShapeNode[] {
  const nodes = refs.map(parseRef).flatMap(({ kind, id }) => {
    const node = kind === 'object' ? findNode(world, id)?.node : null
    return node ? shapesOf(node as SceneNode) : []
  })
  return [...new Set(nodes)]
}

interface Worn {
  /** null: nothing, which is drawn plain white. */
  material: Id | null
  count: number
}

/** What some things wear, the most frequent first. */
export function wornBy(world: World, refs: readonly Ref[]): Worn[] {
  const count = new Map<Id | null, number>()
  for (const node of shapesBehind(world, refs)) count.set(node.material ?? null, (count.get(node.material ?? null) ?? 0) + 1)
  return [...count].map(([material, n]) => ({ material, count: n })).sort((a, b) => b.count - a.count)
}

/** 'also on stemRight', 'also on 3 others': who else wears a material than these. '' if nobody does. */
export function alsoOn(world: World, material: Id, refs: readonly Ref[]): string {
  const own = new Set(shapesBehind(world, refs).map(node => node.id))
  const others = wearersOf(world, material).filter(w => !own.has(w.id))
  return others.length === 0 ? '' : others.length === 1 ? `also on ${others[0]!.id}` : `also on ${others.length} others`
}

/** How an animal meets the things that wear something: from the most frequent shape among them. */
export function placeOf(nodes: readonly SceneNode[]): Place['id'] {
  const votes = { side: 0, front: 0, floor: 0 }
  for (const node of nodes) votes[node.type === 'plane' ? 'front' : isFloor(node) ? 'floor' : 'side']++
  return votes.front > votes.side && votes.front >= votes.floor ? 'front' : votes.floor > votes.side ? 'floor' : 'side'
}

/** Two names, or how many there are: for a sentence. */
export const named = (names: readonly string[], many: string): string =>
  names.length === 0 ? '' : names.length <= 2 ? names.join(' and ') : `${names[0]} and ${names.length - 1} other ${many}`

// ---- lengths of a texture ----

/** A period of the file in cm. */
export const periodCm = (period: Vec2 | undefined, unit: LengthUnit): Vec2 | null =>
  period ? [toCm(period[0], unit), toCm(period[1], unit)] : null
/** A period in cm as the file writes it. */
export const periodOf = (cm: Readonly<Vec2>, unit: LengthUnit): Vec2 =>
  cm.map(value => tidy(fromCm(tidy(value), unit))) as Vec2

// ---- changes ----

const worn = (world: World): Set<Id> => new Set(Object.values(world.materials ?? {}).flatMap(m => m.texture ?? []))

/** A list without entries is left out of the file. */
function dropEmpty(world: World): void {
  if (world.materials && !Object.keys(world.materials).length) delete world.materials
  if (world.textures && !Object.keys(world.textures).length) delete world.textures
}

/** Takes out the textures that something wore before a change and nothing wears after it. */
function dropLeft(world: World, before: ReadonlySet<Id>): void {
  const now = worn(world)
  for (const id of before) if (!now.has(id)) delete world.textures?.[id]
  dropEmpty(world)
}

/** What a surface shows: one colour, or an image with the length one tile covers (null: once per face). */
export type Skin =
  | { color: Color }
  | {
    image: AssetPath
    period: Readonly<Vec2> | null
    /** What its texture is called, and what it was called after the look before, if it still is. */
    name?: Id
    was?: Id
  }

/** Changes what a material shows, wherever it is worn. */
export function setSkin(draft: Scope, material: Id, skin: Skin): void {
  const { world, unit } = draft
  const it = world.materials?.[material]
  if (!it) return
  const before = worn(world)
  if ('color' in skin) {
    delete it.texture
    if (skin.color === '#ffffff') delete it.color
    else it.color = skin.color
  } else {
    const { texture: now } = it
    const own = now !== undefined && world.textures?.[now] && materialsWith(world, now).length === 1 ? now : null
    const period = skin.period && periodOf(skin.period, unit)
    if (own) {
      const texture = world.textures![own]!
      texture.image = skin.image
      if (period) texture.period = period
      else delete texture.period
      if (skin.name && skin.was && skin.name !== skin.was && new RegExp(`^${skin.was}\\d*$`).test(own)) {
        rename(draft, ref('texture', own), freeId(skin.name, Object.keys(world.textures!).filter(id => id !== own)))
      }
    } else {
      // A colour of its own would tint the image: it was the look before, not a wish for the new one
      if (it.texture === undefined) delete it.color
      it.texture = addTexture(draft, { image: skin.image, ...period ? { period } : {} }, skin.name ?? material)
    }
  }
  dropLeft(world, before)
}

/** A new material that shows something. */
export function addSkin(draft: Scope, skin: Skin, wanted: Id): Id {
  const id = addMaterial(draft, {}, wanted)
  setSkin(draft, id, skin)
  return id
}

/** Copies one of them under a free name, beside the original; two materials wear the same texture until one changes. */
export function duplicateIn({ world }: Scope, list: 'materials' | 'textures', id: Id): Id {
  const entries: Array<[Id, Material | Texture]> = Object.entries(world[list]!)
  const copy = freeId(id, entries.map(([name]) => name))
  entries.splice(entries.findIndex(([name]) => name === id) + 1, 0, [copy, structuredClone(world[list]![id]!)])
  Object.assign(world, { [list]: Object.fromEntries(entries) })
  return copy
}

/** 'Only here': these things get a copy of their material, the others keep it. Gives the copy's name. */
export function splitOff(draft: Scope, material: Id, refs: readonly Ref[]): Id {
  const copy = duplicateIn(draft, 'materials', material)
  for (const node of shapesBehind(draft.world, refs)) if (node.material === material) node.material = copy
  return copy
}

/** Takes a material away; what wore it gets another one, or none. Its texture goes if nothing else wears it. */
export function replaceMaterial({ world }: Scope, id: Id, by: Id | null): void {
  if (!world.materials?.[id]) return
  const before = worn(world)
  for (const { node } of wearersOf(world, id)) {
    if (by === null) delete node.material
    else node.material = by
  }
  delete world.materials[id]
  dropLeft(world, before)
}

/** What nothing uses: materials nothing wears, and textures no material shows. */
export function unusedIn(world: World): { materials: Id[], textures: Id[] } {
  const used = countWearers(world), shown = worn(world)
  return {
    materials: Object.keys(world.materials ?? {}).filter(id => !used.has(id)),
    textures: Object.keys(world.textures ?? {}).filter(id => !shown.has(id)),
  }
}

/** Takes that away, and the textures that only such materials showed. */
export function removeUnused({ world }: Scope): void {
  for (const id of unusedIn(world).materials) delete world.materials![id]
  for (const id of unusedIn(world).textures) delete world.textures![id]
  dropEmpty(world)
}

/** Every colour the world uses, for a colour field to offer again. */
export function coloursOf(world: World): Color[] {
  const { materials = {}, lights = [], environment } = world
  const all = [
    ...Object.values(materials).flatMap(m => [m.color, m.emissive]), ...lights.map(l => l.color),
    environment?.background, environment?.fog?.color,
  ]
  return [...new Set(all.filter((c): c is Color => c !== undefined))]
}

/** A short name for a new material: 'grating', 'dots', 'grey'. */
export function nameFor(spec: PatternSpec): Id {
  if (spec.kind !== 'plain') return spec.kind
  if (isColoured(spec)) return 'colour'
  const [, green] = parseColor(spec.color)
  return green > 246 ? 'white' : green < 10 ? 'black' : 'grey'
}
