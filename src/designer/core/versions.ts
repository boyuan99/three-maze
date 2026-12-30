// Versions of an experiment file that have most of it in common. An edit works on a copy, and the undo
// history keeps hundreds of versions; if each were a file of its own, a session with a large maze would
// hold every wall three hundred times, and whatever is worked out about a world (compiled, checked,
// drawn) would be worked out again after a change of the task. So what a change has left as it was is
// taken from the version before, down to the single vector: a step of the history is as large as what it
// changed, and `===` says whether something is as it was.
//
// The values are those of JSON, and what its text does not show makes no difference here either: a key
// whose value is undefined is no key, and -0 is 0. The order of the keys does, because the file shows it.

type Container = Record<string, unknown>
const isContainer = (value: unknown): value is Container => typeof value === 'object' && value !== null

/** A copy that can be changed; ten times as fast as structuredClone, which a drag calls with every move. */
export function copyOf<T>(value: T): T {
  if (!isContainer(value)) return value
  if (Array.isArray(value)) return value.map(copyOf) as T
  const copy: Container = {}
  for (const key of Object.keys(value)) copy[key] = copyOf(value[key])
  return copy as T
}

/** Freezes a value with everything in it. What is frozen already was frozen here, or shares what was. */
export function freeze<T>(value: T): T {
  if (isContainer(value) && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const item of Object.values(value)) freeze(item)
  }
  return value
}

/**
 * The next version with everything that is as in the one before taken from there: `before` itself if
 * nothing differs. Works in place on what is not frozen yet.
 */
export function share<T>(before: unknown, next: T): T {
  if (before === next || !isContainer(before) || !isContainer(next)) return next
  if (Array.isArray(next)) return Array.isArray(before) && shareList(before, next) ? before as T : next
  return !Array.isArray(before) && shareRecord(before, next) ? before as T : next
}

/** Whether two values are written the same. The second is a frozen one, or may be changed as by share(). */
export const isSame = (before: unknown, next: unknown): boolean => share(before, next) === before

/** Whether nothing differs; what does not is shared. */
function shareRecord(before: Container, next: Container): boolean {
  const isFrozen = Object.isFrozen(next)
  const keys = Object.keys(before).filter(key => before[key] !== undefined)
  let same = true
  let at = 0
  for (const key of Object.keys(next)) {
    const value = next[key]
    if (value === undefined) continue
    const there = before[key]
    const kept = share(there, value)
    if (kept !== value && !isFrozen) next[key] = kept
    if (keys[at++] !== key || kept !== there) same = false
  }
  return same && at === keys.length
}

const idOf = (value: unknown): string | undefined => isContainer(value) && typeof value.id === 'string' ? value.id : undefined

/** The same for a list. An object with an id is found again wherever in the list it stands now. */
function shareList(before: readonly unknown[], next: unknown[]): boolean {
  const isFrozen = Object.isFrozen(next)
  let places: Map<string | undefined, unknown> | null = null
  const partnerOf = (item: unknown, index: number): unknown => {
    const id = idOf(item), there = before[index]
    if (id === undefined || idOf(there) === id) return there
    places ??= new Map(before.map(entry => [idOf(entry), entry]))
    return places.get(id)
  }
  let same = before.length === next.length
  for (const [index, item] of next.entries()) {
    const kept = share(partnerOf(item, index), item)
    if (kept !== item && !isFrozen) next[index] = kept
    if (kept !== before[index]) same = false
  }
  return same
}
