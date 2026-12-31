// Applies the JSON Patches (RFC 6902) that diagnostics carry as fixes (./diagnostics.ts), without
// changing the value it is given: what a patch does not touch is shared with the original, so that a
// fix on a file of hundreds of objects copies only the few containers on its way.
//
// The validator uses it too: later checks run on a copy with the certain repairs made
// (./validate.ts), so that one mistake is not reported again by everything that depends on it.
import { pointerKeys } from './diagnostics.ts'
import type { PatchOperation } from './diagnostics.ts'

type Dictionary = Record<string, unknown>
type Container = unknown[] | Dictionary

const isContainer = (value: unknown): value is Container => typeof value === 'object' && value !== null

/** Sets a key like any other, `__proto__` included. */
function setKey(target: Dictionary, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true })
}

const missing = (pointer: string): RangeError => new RangeError(`nothing at ${JSON.stringify(pointer)}`)

function copyOf(value: Container): Container {
  return Array.isArray(value) ? [...value] : { ...value }
}

/** The index a pointer token names in a list; `length` itself only where something can be added. */
function indexIn(list: unknown[], key: string, adding: boolean, where: string): number {
  if (adding && key === '-') return list.length
  const index = /^(?:0|[1-9][0-9]*)$/.test(key) ? Number(key) : NaN
  if (index < list.length || (adding && index === list.length)) return index
  throw new RangeError(`no entry ${key} in the list at ${where}`)
}

/** `root` with `change` done to a copy of the container that holds the pointer's last key. */
function changeAt(root: unknown, pointer: string, change: (parent: Container, key: string) => void): unknown {
  const keys = pointerKeys(pointer)
  const last = keys.pop()
  if (last === undefined) throw new RangeError('the whole value has no container')
  if (!isContainer(root)) throw new RangeError(`no container at ${JSON.stringify(pointer)}`)
  const top = copyOf(root)
  let parent = top
  keys.forEach((key, i) => {
    const where = JSON.stringify(`/${keys.slice(0, i).join('/')}`)
    const child: unknown = Array.isArray(parent) ? parent[indexIn(parent, key, false, where)]
      : Object.hasOwn(parent, key) ? parent[key] : undefined
    if (!isContainer(child)) {
      throw new RangeError(`no container at key ${JSON.stringify(key)} of ${JSON.stringify(pointer)}`)
    }
    const copy = copyOf(child)
    if (Array.isArray(parent)) parent[Number(key)] = copy
    else setKey(parent, key, copy)
    parent = copy
  })
  change(parent, last)
  return top
}

function valueOf(root: unknown, pointer: string): unknown {
  let value = root
  for (const key of pointerKeys(pointer)) {
    if (!isContainer(value) || !Object.hasOwn(value, key) || (Array.isArray(value) && key === 'length')) {
      throw missing(pointer)
    }
    value = (value as Dictionary)[key]
  }
  return value
}

function put(root: unknown, pointer: string, value: unknown, replacing: boolean): unknown {
  if (pointer === '') return value
  return changeAt(root, pointer, (parent, key) => {
    if (Array.isArray(parent)) {
      parent.splice(indexIn(parent, key, !replacing, pointer), replacing ? 1 : 0, value)
    } else if (replacing && !Object.hasOwn(parent, key)) throw missing(pointer)
    else setKey(parent, key, value)
  })
}

function take(root: unknown, pointer: string): unknown {
  return changeAt(root, pointer, (parent, key) => {
    if (Array.isArray(parent)) parent.splice(indexIn(parent, key, false, pointer), 1)
    else if (!Object.hasOwn(parent, key)) throw missing(pointer)
    else delete parent[key]
  })
}

/**
 * Gives a key of an object another name and leaves it where it is among the others: a `move`
 * inside one object does the same to the value but puts the key last.
 */
function renameKey(root: unknown, pointer: string, name: string): unknown {
  const keys = pointerKeys(pointer)
  const old = keys.at(-1)!
  return changeAt(root, pointer, (parent) => {
    const entries = Object.entries(parent)
    for (const [key] of entries) delete (parent as Dictionary)[key]
    for (const [key, value] of entries) {
      if (key === old) setKey(parent as Dictionary, name, value)
      else if (key !== name) setKey(parent as Dictionary, key, value)
    }
  })
}

const equal = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (!isContainer(a) || !isContainer(b) || Array.isArray(a) !== Array.isArray(b)) return false
  const entries = Object.entries(a)
  return entries.length === Object.keys(b).length
    && entries.every(([key, value]) => Object.hasOwn(b, key) && equal(value, (b as Dictionary)[key]))
}

/**
 * `value` with a patch applied. A key that is renamed keeps its place among the other keys. Throws a
 * RangeError if the patch does not fit the value (the file has changed since the diagnostic), and
 * then nothing has been applied.
 */
export function applyPatch<T>(value: T, patch: readonly PatchOperation[]): T {
  let root: unknown = value
  for (const step of patch) {
    switch (step.op) {
      case 'add': root = put(root, step.path, step.value, false); break
      case 'replace': root = put(root, step.path, step.value, true); break
      case 'remove': root = take(root, step.path); break
      case 'copy': root = put(root, step.path, valueOf(root, step.from), false); break
      case 'move': {
        const moved = valueOf(root, step.from)
        const from = pointerKeys(step.from), to = pointerKeys(step.path)
        const holder = step.from.slice(0, step.from.lastIndexOf('/'))
        const stays = from.length === to.length && step.path.slice(0, step.path.lastIndexOf('/')) === holder
        if (stays && !Array.isArray(valueOf(root, holder))) root = renameKey(root, step.from, to.at(-1)!)
        else root = put(take(root, step.from), step.path, moved, false)
        break
      }
      case 'test':
        if (equal(valueOf(root, step.path), step.value)) break
        throw new RangeError(`another value at ${JSON.stringify(step.path)}`)
    }
  }
  return root as T
}
