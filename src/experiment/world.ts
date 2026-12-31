// Values of a world that are right one by one and wrong together (plan item TS-03): a wall whose two
// points are the same, fog that is complete before it begins. The schema cannot compare two values. The
// file has the right form all the same, so these are no TM1xx: an editor can open it, draw the rest and
// offer the repair, also while someone is still drawing the wall.
import { pointerToken } from './diagnostics.ts'
import type { Diagnostic } from './diagnostics.ts'
import { isRecord } from './mend.ts'
import { problem, removes } from './report.ts'
import type { Fix } from './report.ts'
import { capital, placeOf, shown } from './words.ts'

export function checkWorlds(file: unknown): Diagnostic[] {
  const found: Diagnostic[] = []

  const walls = (list: unknown, at: string) => {
    if (!Array.isArray(list)) return
    list.forEach((node: unknown, i) => {
      if (!isRecord(node)) return
      const { type, from, to } = node
      const isWall = type === 'wall' && Array.isArray(from) && Array.isArray(to) && from.length === 2
      if (isWall && from.every((coordinate, axis) => coordinate === to[axis])) {
        const here = `${at}/${i}`
        const wall = capital(placeOf(file, here))
        const message = `${wall} begins and ends at the same point, ${shown(from)}, so it has no length.`
        found.push(problem('TM404', here, message,
          { related: [`${here}/to`], fix: removes('Delete the wall', here) }))
      }
      walls(node.children, `${at}/${i}/children`)
    })
  }

  for (const [id, world] of isRecord(file) && isRecord(file.worlds) ? Object.entries(file.worlds) : []) {
    if (!isRecord(world)) continue
    const at = `/worlds/${pointerToken(id)}`
    walls(world.objects, `${at}/objects`)
    const fog = isRecord(world.environment) ? world.environment.fog : undefined
    if (!isRecord(fog) || fog.type !== 'linear') continue
    const { near, far } = fog
    if (typeof near === 'number' && typeof far === 'number' && near >= far) {
      const nearAt = `${at}/environment/fog/near`, farAt = `${at}/environment/fog/far`
      const swap: Fix = {
        label: 'Swap "near" and "far"',
        patch: [{ op: 'replace', path: nearAt, value: far }, { op: 'replace', path: farAt, value: near }],
      }
      found.push(problem('TM405', farAt,
        `The fog must begin before it is complete: "far" (${far}) has to be more than "near" (${near}).`,
        { related: [nearAt], ...(near > far ? { fix: swap } : {}) }))
    }
  }
  return found
}
