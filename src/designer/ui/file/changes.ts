// The changes since the last save, in words: 'stemLeft, to z: −90 → −100', 'goalLeft added'. Things are
// matched by their names, not by their places in the file, so that a wall that was moved up in the list
// is one change and not two hundred. Each change knows where it is, in its world and in the text.
import { pointer, valueAt } from '../../../experiment/diagnostics.ts'
import { isRecord } from '../../../experiment/mend.ts'
import type { ExperimentFile, Id, SceneNode } from '../../../experiment/types.ts'
import { numberText } from '../../../ui/numbers.ts'
import { walkNodes } from '../../core/tree.ts'
import { plural } from '../../core/words.ts'

export interface Difference {
  kind: 'changed' | 'added' | 'removed'
  /** The world it is in; null for the task and the file's own keys. */
  world: Id | null
  /** What sort of thing it is, for many that change at once: 'object', 'zone', 'state'; '' for what is gone or there once. */
  sort: string
  /** What it is called: 'stemLeft', 'state choose', 'title'. */
  name: string
  /** Which of its values: 'height', 'to z'; '' for the thing as a whole. */
  what: string
  from: string
  to: string
  /** Where it is in the file now; null for what is gone. */
  pointer: string | null
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** A value in the few characters a line of the list has. */
export function shortValue(value: unknown): string {
  switch (typeof value) {
    case 'undefined': return '\u2013'
    case 'number': return numberText(value)
    case 'string': return value.length > 28 ? `${value.slice(0, 27)}\u2026` : value === '' ? '\u201c\u201d' : value
  }
  if (Array.isArray(value)) {
    const isPlain = value.length <= 4 && value.every(v => typeof v !== 'object')
    return isPlain ? value.map(shortValue).join(', ') : plural(value.length, 'entry', 'entries')
  }
  if (!isRecord(value)) return String(value)
  const entries = Object.entries(value), [first] = entries
  return first && entries.length === 1 && !isRecord(first[1]) ? `${first[0]} ${shortValue(first[1])}` : plural(entries.length, 'key')
}

/** The parts of a vector have names, by the vector's key. */
const AXES: Record<string, readonly string[]> = {
  position: ['x', 'y', 'z'], target: ['x', 'y', 'z'], rotation: ['x', 'y', 'z'],
  from: ['x', 'z'], to: ['x', 'z'], period: ['across', 'up'],
}
const axesOf = (key: string, length: number) =>
  key === 'size' ? (length === 3 ? ['x', 'y', 'z'] : ['across', 'up']) : AXES[key]

interface Changed { way: string[], what: string, from: string, to: string }

/** What differs between two values of one thing, one entry per value a person would name. */
function* compare(before: unknown, after: unknown, way: string[] = []): Generator<Changed> {
  if (same(before, after)) return
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    const axes = axesOf(way.at(-1) ?? '', before.length)
    const [i, ...more] = before.flatMap((value, index) => same(value, after[index]) ? [] : [index])
    if (axes && i !== undefined && !more.length) {
      yield { way, what: `${way.join(' ')} ${axes[i]}`, from: shortValue(before[i]), to: shortValue(after[i]) }
      return
    }
  }
  if (isRecord(before) && isRecord(after) && way.length < 3) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)])
    for (const key of keys) yield* compare(before[key], after[key], [...way, key])
    return
  }
  yield { way, what: way.join(' '), from: shortValue(before), to: shortValue(after) }
}

interface Thing extends Pick<Difference, 'world' | 'sort' | 'name'> {
  pointer: string
  value: unknown
  /** More about one that was added or removed: 'with 4 objects'. */
  note: string
}

function nodeValue(node: SceneNode, group: Id | undefined): unknown {
  if (node.type !== 'group') return { ...node, group }
  const { children: _children, ...rest } = node
  return { ...rest, group }
}

/** Everything in a file that has a name, by a key that says its kind, its world and its name. */
function thingsOf(file: ExperimentFile): Map<string, Thing> {
  const things = new Map<string, Thing>()
  const add = (key: string, name: string, at: string, value: unknown, more: Partial<Thing> = {}) => {
    if (value !== undefined) things.set(key, { name, pointer: at, value, world: null, sort: '', note: '', ...more })
  }
  add('meta title', 'title', pointer('meta', 'title'), file.meta?.title)
  add('meta description', 'description', pointer('meta', 'description'), file.meta?.description)
  add('unit', 'unit of length', pointer('units', 'length'), file.units.length)
  add('renderer', 'renderer', pointer('renderer'), file.renderer)
  add('initial', 'first world', pointer('initialWorld'), file.initialWorld)
  for (const [id, world] of Object.entries(file.worlds)) {
    const at = (...keys: Array<string | number>) => pointer('worlds', id, ...keys)
    const { objects, lights, textures, materials, spawns, zones, ...rest } = world
    add(`world ${id}`, `world ${id}`, at(), rest, { sort: 'world', world: id })
    for (const { node, ancestors, path } of walkNodes(objects)) {
      const note = node.type === 'group' ? `with ${plural(node.children.length, 'object')}` : ''
      const more = { sort: 'object', world: id, note }
      add(`object ${id} ${node.id}`, node.id, at('objects') + path, nodeValue(node, ancestors.at(-1)?.id), more)
    }
    for (const [sort, named] of Object.entries({ texture: textures, material: materials, spawn: spawns, zone: zones })) {
      for (const [name, value] of Object.entries(named ?? {})) {
        add(`${sort} ${id} ${name}`, name, at(`${sort}s`, name), value, { sort, world: id })
      }
    }
    lights?.forEach((value, i) => add(`light ${id} ${i}`, `light ${i + 1}`, at('lights', i), value, { sort: 'light', world: id }))
  }
  if (file.task) taskThings(file.task, add)
  return things
}

function taskThings(
  { stateMachine, variables, buttons, guards, trials, end, record }: NonNullable<ExperimentFile['task']>,
  add: (key: string, name: string, at: string, value: unknown, more?: Partial<Thing>) => void,
): void {
  const at = (...keys: Array<string | number>) => pointer('task', ...keys)
  const { seed, seedPerSession } = trials ?? {}
  add('task', 'task', at(), { initial: stateMachine.initial, end, record: record?.perTrial, seed, seedPerSession })
  const each = (kind: string, record: Record<string, unknown> | undefined, ...way: string[]) => {
    for (const [name, value] of Object.entries(record ?? {})) {
      add(`${kind} ${name}`, `${kind} ${name}`, at(...way, name), value, { sort: kind === 'state' ? kind : '' })
    }
  }
  each('state', stateMachine.states, 'stateMachine', 'states')
  each('variable', variables, 'variables')
  each('button', buttons, 'buttons')
  each('guard', guards, 'guards')
  each('factor', trials?.factors, 'trials', 'factors')
  trials?.blocks?.forEach((block, i) => add(`block ${block.id}`, `block ${block.id}`, at('trials', 'blocks', i), block))
}

type Things = ReadonlyMap<string, Thing>

/** Whether a thing came or went with the world or the group it is in, which says it for all of them. */
function wentAlong({ world, sort, value }: Thing, own: Things, other: Things): boolean {
  if (world !== null && sort !== 'world' && !other.has(`world ${world}`)) return true
  const group = sort === 'object' ? `object ${world} ${(value as { group?: Id }).group}` : ''
  return own.has(group) && !other.has(group)
}

/** Everything that differs, in the order of the file; what was removed stands last. */
export function changesBetween(before: ExperimentFile, after: ExperimentFile): Difference[] {
  if (before === after) return []
  const old = thingsOf(before), now = thingsOf(after)
  const list: Difference[] = []
  for (const [key, thing] of now) {
    const { name, sort, world, pointer: at, value, note } = thing, earlier = old.get(key), about = { world, sort, name }
    if (!earlier) {
      if (!wentAlong(thing, now, old)) list.push({ kind: 'added', ...about, what: '', from: '', to: note, pointer: at })
      continue
    }
    // Worlds that did not change are shared between the versions of a document
    if (world !== null && before.worlds[world] === after.worlds[world]) continue
    for (const { way, what, from, to } of compare(earlier.value, value)) {
      const said = what === 'group' ? 'in the group' : what
      list.push({ kind: 'changed', ...about, what: said, from, to, pointer: placeOf(after, at, way) })
    }
  }
  for (const [key, thing] of old) {
    if (now.has(key) || wentAlong(thing, old, now)) continue
    const { world, name, note } = thing
    list.push({ kind: 'removed', world, sort: '', name, what: '', from: '', to: note, pointer: null })
  }
  return list
}

/** The place of a value, or of the thing it belongs to if it is no longer there or stands elsewhere. */
function placeOf(file: ExperimentFile, thing: string, way: readonly string[]): string {
  let place = thing
  for (const key of way) {
    const next = place + pointer(key)
    if (valueAt(file, next) === undefined) break
    place = next
  }
  return place
}

/** More changes than this are not listed one by one. */
const MOST = 60

/** The changes of many things at once as one line: moving a hundred walls is one thing a person did. */
export function gathered(list: readonly Difference[]): Array<Difference & { count: number }> {
  if (list.length <= MOST) return list.map(difference => ({ ...difference, count: 1 }))
  const groups = new Map<string, Difference & { count: number }>()
  for (const difference of list) {
    const { kind, world, sort, name, what } = difference
    const key = [kind, world, sort || name, what.split(' ')[0]].join('|'), group = groups.get(key)
    if (!group) groups.set(key, { ...difference, count: 1 })
    else {
      group.count++
      group.to = '' // what it says of the first is not true of them all
    }
  }
  return [...groups.values()]
}
