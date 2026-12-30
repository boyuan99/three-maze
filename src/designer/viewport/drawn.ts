// What of the scene is on the plate at the moment: every shape that is not hidden, cut where the
// cut-away cuts it, with the lines on its edges. The studio look, the pointer and the selection all go
// by this one list.
//
// Working out the edges is the costly part, since each has to be compared with the neighbours. A change
// (a wall moved, a wall cut because the view has turned) touches only the shapes that are near the old
// place or the new one; the others keep their lines. What is moved together with everything it touches,
// as nearly all of an arm of a maze is, takes its lines along.
import type { Id, Vec3 } from '../../experiment/types.ts'
import { add, subtract } from '../core/geometry.ts'
import type { Bodies, Body } from './bodies.ts'
import { cutAt } from './bodies.ts'
import { creasesOf } from './creases.ts'
import type { Crease } from './creases.ts'
import type { Cut, Cuts } from './cutaway.ts'
import { boundsTouch, edgesOf, HAIR } from './edges.ts'
import type { Edge } from './edges.ts'
import { goesOn, isFiller } from './joints.ts'

/** Where two shapes meet that stand in each other; a seam if one goes on in the other. */
export interface Meeting extends Crease {
  with: Id
  seam: boolean
}

export interface Drawn {
  readonly id: Id
  /** Its place in the scene: of two that share a seam the first draws it. */
  readonly index: number
  /** The shape as it is drawn; the whole one unless a stump is left of it. */
  readonly body: Body
  readonly whole: Body
  /** What is cut away of it; null: nothing. */
  readonly cut: Cut | null
  /** What it touches, as that is drawn. */
  beside: readonly Body[]
  /** It only fills the gap between two pieces that go on in each other (./joints.ts), and has no outline. */
  filler: boolean
  edges: readonly Edge[]
  /** Where it meets others that it stands in; of two such shapes the first has the lines. */
  creases: readonly Meeting[]
  /** The edges of what was cut away. */
  ghost: readonly Crease[]
}

export interface DrawnList {
  /** The same ones as long as nothing has changed. */
  readonly list: readonly Drawn[]
  readonly byId: ReadonlyMap<Id, Drawn>
  /** Brings the list up to date; true if anything of it changed. */
  update(bodies: Bodies, hidden: ReadonlySet<Id>, cuts: Cuts): boolean
}

/** What is left above a height of some lines. */
function above(lines: readonly Crease[], height: number): Crease[] {
  return lines.flatMap((line): Crease[] => {
    const { from, to } = line
    if (from[1] <= height + 1e-6 && to[1] <= height + 1e-6) return []
    if (from[1] >= height && to[1] >= height) return [line]
    const [low, high] = from[1] < to[1] ? [from, to] : [to, from], t = (height - low[1]) / (high[1] - low[1])
    return [{ from: [low[0] + t * (high[0] - low[0]), height, low[2] + t * (high[2] - low[2])], to: high }]
  })
}

/** Whether two shapes share more height than where one stands on the other. */
const isDeep = ({ bounds: a }: Body, { bounds: b }: Body): boolean =>
  a.max[1] > b.min[1] + HAIR && b.max[1] > a.min[1] + HAIR

const isSame = (a: readonly number[], b: readonly number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-6)

/** How far a body has been moved, if that is all that has happened to it. */
const moveOf = (before: Body, now: Body): Vec3 | null =>
  before.kind === now.kind && isSame(before.half, now.half) && isSame(before.matrix, now.matrix)
    ? subtract(now.center, before.center) : null

/** Lines moved along. */
const shifted = <T extends Crease>(lines: readonly T[], by: Readonly<Vec3>): T[] =>
  lines.map(line => ({ ...line, from: add(line.from, by), to: add(line.to, by) }))

export function createDrawnList(): DrawnList {
  let list: readonly Drawn[] = []
  let byId: ReadonlyMap<Id, Drawn> = new Map()

  /** Works out the lines of a shape among what it touches. */
  function draw(item: Drawn, beside: readonly Drawn[]): void {
    const { body, whole, cut, index } = item, has = (other: Body) => byId.get(other.id)!
    const first = (other: Body) => index < has(other).index
    const merged = (other: Body) => [item, has(other)].some(d => typeof d.cut === 'number')
    const creases = (body: Body, others: readonly Body[]): Meeting[] =>
      // Most things only stand on each other: a floor under three hundred walls has to be quick
      others.filter(other => isDeep(body, other) && first(other) && !has(other).filler).flatMap((other) => {
        // The lines lie on the other one's outline: of all that stands on a floor only what is there counts
        const lines = creasesOf(body, other, others.filter(b => b !== other && boundsTouch(b, other)))
        const seam = lines.length > 0 && goesOn(body, other)
        return lines.map((line): Meeting => ({ ...line, with: other.id, seam }))
      })
    const isSeen = cut !== 'gone' && !item.filler, wholes = beside.map(d => d.whole)
    item.edges = isSeen ? edgesOf(body, item.beside, first, merged) : []
    item.creases = isSeen ? creases(body, item.beside) : []
    item.ghost = cut === null || isFiller(whole, wholes) ? [] : above(
      [...edgesOf(whole, wholes, first), ...creases(whole, wholes)].filter(line => !line.seam),
      cut === 'gone' ? -Infinity : body.bounds.max[1],
    )
  }

  return {
    get list() { return list },
    get byId() { return byId },
    update(bodies, hidden, cuts) {
      const before = byId
      /** Shapes that are new, gone or different, as they were and as they are. */
      const touched: Body[] = []
      /** What was there before of a shape that has only been moved, and how far. */
      const moved = new Map<Id, { old: Drawn, by: Vec3 }>()
      const next = bodies.list.flatMap((whole, index): Drawn[] => {
        const { id } = whole, cut = cuts.get(id) ?? null, old = before.get(id)
        if (hidden.has(id)) return []
        if (old?.whole === whole && old.cut === cut && old.index === index) return [old]
        const body = typeof cut === 'number' ? cutAt(whole, cut) : whole
        touched.push(whole)
        if (old && old.whole !== whole) touched.push(old.whole)
        if (old?.index === index && (old.cut === 'gone') === (cut === 'gone')) {
          const by = moveOf(old.whole, whole), byToo = moveOf(old.body, body)
          if (by && byToo && isSame(by, byToo)) moved.set(id, { old, by })
        }
        return [{ id, index, body, whole, cut, beside: [], filler: false, edges: [], creases: [], ghost: [] }]
      })
      const nextById = new Map(next.map(item => [item.id, item]))
      for (const { id, whole } of before.values()) if (!nextById.has(id)) touched.push(whole)
      if (!touched.length) return false
      list = next
      byId = nextById
      const standing = list.filter(d => d.cut !== 'gone')
      const near = list
        .filter(item => before.get(item.id) !== item || touched.some(b => boundsTouch(b, item.whole)))
        .map(item => ({ item, beside: standing.filter(d => d !== item && boundsTouch(d.whole, item.whole)) }))
      for (const { item, beside } of near) {
        item.beside = beside.map(d => d.body)
        item.filler = isFiller(item.body, item.beside)
      }
      for (const { item, beside } of near) {
        const move = moved.get(item.id)
        const isAlong = move && move.old.beside.length === beside.length && beside.every((d, i) => {
          const other = moved.get(d.id)
          return move.old.beside[i] === other?.old.body && isSame(other.by, move.by)
        })
        if (!isAlong) {
          draw(item, beside)
          continue
        }
        const { old, by } = move
        item.edges = shifted(old.edges, by)
        item.creases = shifted(old.creases, by)
        item.ghost = shifted(old.ghost, by)
      }
      return true
    },
  }
}
