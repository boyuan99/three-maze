// The sides of zones that stand where a setting says (./types.ts, Zone.edges; ADR-0005, Amendment 2026-12-30): what
// has to fit together for the operator to move them. A side is only moved from outside, never by the task, so the
// box has to be one for every value that the operator can choose, and `position` and `size`, which everything reads
// that knows nothing of settings, have to say where it stands at first.
import { valueAt } from './diagnostics.ts'
import type { Diagnostic, PatchOperation } from './diagnostics.ts'
import type { Content, MovedEdge, TaskContent } from './content.ts'
import { limitsOf } from './limits.ts'
import { isRecord } from './mend.ts'
import type { Certainty } from './ranges.ts'
import { problem, removes } from './report.ts'
import type { Fix } from './report.ts'
import type { EdgePlace, Id, Setting, Zone, ZoneEdge } from './types.ts'
import { ZONE_EDGES } from './types.ts'
import { quoted } from './words.ts'

/** The axis of a side, 0 to 2, and whether it is the upper one there. */
export const axisOf = (side: ZoneEdge): 0 | 1 | 2 => (side[1] === 'x' ? 0 : side[1] === 'y' ? 1 : 2)
export const isUpper = (side: ZoneEdge): boolean => side[0] === '+'
/** Where a side stands for a value of its variable, in the length unit of the file. */
export const edgeAt = ({ times = 1 }: EdgePlace, value: number): number => times * value

/** Whether two places are the same but for the rounding of decimal numbers. */
export const isSamePlace = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6 * (1 + Math.abs(b))

/** The sides of a zone that follow a variable. */
export const movedSides = ({ edges }: Zone): Array<[ZoneEdge, EdgePlace]> =>
  (edges ? ZONE_EDGES.flatMap((side): Array<[ZoneEdge, EdgePlace]> => (edges[side] ? [[side, edges[side]]] : [])) : [])

/** The box of a zone with its sides where `valueOf` has them; one of which it has no value stays. */
export function boxWith(zone: Zone, valueOf: (variable: Id) => unknown): Pick<Zone, 'position' | 'size'> {
  const position: Zone['position'] = [...zone.position], size: Zone['size'] = [...zone.size]
  for (const axis of [0, 1, 2] as const) {
    const ends = [position[axis] - size[axis] / 2, position[axis] + size[axis] / 2] as [number, number]
    let isMoved = false
    for (const [side, place] of movedSides(zone)) {
      const value = valueOf(place.var), end = isUpper(side) ? 1 : 0
      if (axisOf(side) !== axis || typeof value !== 'number') continue
      const at = edgeAt(place, value)
      if (isSamePlace(ends[end], at)) continue
      ends[end] = at
      isMoved = true
    }
    if (!isMoved) continue
    // Without the digits that the halving of decimal numbers adds
    position[axis] = Number(((ends[0] + ends[1]) / 2).toPrecision(12))
    size[axis] = Number((ends[1] - ends[0]).toPrecision(12))
  }
  return { position, size }
}

export function checkEdges(file: unknown, { edges, task }: Content, { doubtful }: Certainty): Diagnostic[] {
  const zones = new Map<string, MovedEdge[]>()
  for (const edge of edges) if (!doubtful(edge.zoneAt)) zones.set(edge.zoneAt, [...zones.get(edge.zoneAt) ?? [], edge])
  return [...zones].flatMap(([at, moved]) => checkZone(file, at, moved, task, doubtful))
}

function checkZone(
  file: unknown, at: string, moved: readonly MovedEdge[], task: TaskContent | null, doubtful: Certainty['doubtful'],
): Diagnostic[] {
  const zone = valueAt(file, at) as Zone, [first] = moved as [MovedEdge], name = `Zone ${quoted(first.zone)}`
  /** Lets sides stand still where they are. */
  const letGo = (gone: readonly MovedEdge[]): Fix => (gone.length === Object.keys(zone.edges!).length
    ? removes('Let it stand still', `${at}/edges`)
    : { label: 'Let it stand still', patch: gone.map((edge): PatchOperation => ({ op: 'remove', path: edge.at })) })
  if (zone.yaw !== undefined && zone.yaw !== 0) {
    return [problem('TM405', `${at}/yaw`, `${name} is turned by ${zone.yaw}°, and only a zone that is not turned can have `
      + '"edges" that a setting moves.', { related: [`${at}/edges`], fix: removes('Turn it back', `${at}/yaw`) })]
  }
  if (!task) {
    // One that cannot be read is told by itself
    return valueAt(file, '/task') !== undefined ? [] : [problem('TM201', first.variable.at, `The side ${quoted(first.side)} of ${lower(name)} follows the variable `
      + `${quoted(first.variable.name)}, but the experiment has no task, and so no variables.`, { fix: letGo(moved) })]
  }

  const found: Diagnostic[] = []
  const settings = new Map<Id, Setting & { initial: number }>()
  for (const edge of moved) {
    const { side, variable: { name: id, at: variableAt } } = edge, variable = task.variables.defined.find(one => one.name === id)
    // One that does not exist is told with all other names (./names.ts), and what is wrong with a setting by ./offers.ts
    if (!variable || doubtful(variable.at)) continue
    const it = `The side ${quoted(side)} of ${lower(name)} follows the variable ${quoted(id)}`
    const { initial, setting } = valueAt(file, variable.at) as { initial?: unknown, setting?: unknown }
    if (!isRecord(setting)) {
      found.push(problem('TM405', variableAt, `${it}, which is no setting: only a number that the operator can set moves a zone.`,
        { related: [variable.at], fix: letGo([edge]) }))
      continue
    }
    const setBy = task.assignments.filter(one => one.variable === id).map(one => one.at)
    if (setBy.length) {
      found.push(problem('TM405', variableAt, `${it}, which an action of the task sets: only the operator can move a zone.`,
        { related: setBy, fix: letGo([edge]) }))
      continue
    }
    const { min, max } = setting as unknown as Setting
    if (typeof initial !== 'number' || !(min < max) || initial < min || initial > max) continue
    settings.set(id, { ...setting as unknown as Setting, initial })
  }
  if (found.length || moved.some(({ variable }) => !settings.has(variable.name))) return found
  return checkBox(at, name, zone, settings)
}

const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1)
const AXES = ['x', 'y', 'z'] as const

/** That the box is where its sides say, and a box whatever the operator chooses. */
function checkBox(at: string, name: string, zone: Zone, settings: ReadonlyMap<Id, Setting & { initial: number }>): Diagnostic[] {
  const sides = movedSides(zone)
  for (const [side, place] of sides) {
    const { label, initial } = settings.get(place.var)!, axis = axisOf(side)
    const stands = zone.position[axis] + (isUpper(side) ? 1 : -1) * zone.size[axis] / 2, should = edgeAt(place, initial)
    if (isSamePlace(stands, should)) continue
    const meant = boxWith(zone, id => settings.get(id)?.initial)
    // Where the box would be none at all, only its author can say what was meant
    const fix: Fix | undefined = meant.size.every(extent => extent > 0) ? {
      label: `Put it at ${AXES[axis]} = ${tidied(should)}`,
      patch: [
        { op: 'replace', path: `${at}/position`, value: meant.position }, { op: 'replace', path: `${at}/size`, value: meant.size },
      ],
    } : undefined
    return [problem('TM405', `${at}/edges/${side}`, `The side ${quoted(side)} of ${lower(name)} belongs at ${AXES[axis]} = `
      + `${tidied(should)}, where the setting ${quoted(label)} has it at first (${initial}), but "position" and "size" put it at `
      + `${tidied(stands)}.`, { related: [`${at}/position`, `${at}/size`], fix })]
  }
  // The extent along an axis is a sum of values times numbers, so it is smallest at the end of each range
  for (const axis of [0, 1, 2] as const) {
    const moved = sides.filter(([side]) => axisOf(side) === axis)
    const ids = [...new Set(moved.map(([, place]) => place.var))]
    const ends = ids.map((id): number[] => { const { min, max } = settings.get(id)!; return [min, max] })
    const chosen = ends.reduce<number[][]>((all, two) => all.flatMap(some => two.map(end => [...some, end])), [[]])
    const none = moved.length ? chosen.find(values => !(boxWith(zone, id => values[ids.indexOf(id)]).size[axis] > 0)) : undefined
    if (!none) continue
    const [side, place] = moved[0]!, says = ids.map((id, i) => `${quoted(settings.get(id)!.label)} at ${none[i]}`).join(' and ')
    const limits = ids.map(id => limitsOf(settings.get(id)!)).join(' and ')
    return [problem('TM405', `${at}/edges/${side}`, `${name} would be no box with ${says}: its side ${quoted(side)} would then stand `
      + `at ${AXES[axis]} = ${tidied(edgeAt(place, none[ids.indexOf(place.var)]!))}, on or beyond the opposite one. It has to be a box for `
      + `all that the operator can choose, ${limits}.`, { related: ids.map(id => `/task/variables/${id}/setting`) })]
  }
  return []
}

const tidied = (value: number): number => Number(value.toPrecision(9))
