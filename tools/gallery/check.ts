// What the build and the tests look at in a ready-made design: the modules of ./designs, and for each one
// whether its experiment is valid, compiles without a warning, passes the checks of the scene designer
// (src/designer/analysis), brings exactly the images it names, and has no zone the animal cannot get to.
import fs from 'node:fs'
import { compileExperiment } from '../../src/compiler/compileExperiment.ts'
import type { CompileResult } from '../../src/compiler/ir.ts'
import { DEFAULT_RIG, lintScene, planDrawing, walkableMap } from '../../src/designer/analysis/index.ts'
import { assetPaths } from '../../src/designer/files/assets.ts'
import { lintStays, reachedLater } from '../../src/designer/task/stays.ts'
import { lintWaits } from '../../src/designer/task/waits.ts'
import { formatExperiment, readExperiment } from '../../src/experiment/index.ts'
import { pointer } from '../../src/experiment/diagnostics.ts'
import type { Diagnostic } from '../../src/experiment/diagnostics.ts'
import type { Built, Design } from './types.ts'

/** The Rapier build the app is pinned to (package.json); the compiler notes it in the manifests. */
export const RAPIER_VERSION = '0.14.0'

const DESIGNS = new URL('./designs/', import.meta.url)

/** The ids of all designs, by their files. */
export const designIds = (): string[] => fs.readdirSync(DESIGNS)
  .filter(name => name.endsWith('.ts') && !name.startsWith('_')).map(name => name.slice(0, -3)).sort()

/** The design in ./designs/<id>.ts. */
export async function loadDesign(id: string): Promise<Design> {
  const { default: design } = await import(new URL(`${id}.ts`, DESIGNS).href) as { default?: Design }
  if (!design) throw new Error(`designs/${id}.ts has no default export`)
  if (design.id !== id) throw new Error(`designs/${id}.ts holds '${design.id}'; file and id must have one name`)
  return design
}

export interface Examined {
  design: Design
  built: Built
  /** The experiment file as it is written. */
  text: string
  result: CompileResult
  /** Errors: such a design is not written at all. */
  errors: string[]
  /** What must not be there either in a design that ships. */
  warnings: string[]
  /** What the checks only remark on; right or not, somebody has to look. */
  remarks: string[]
}

export function examine(design: Design): Examined {
  const built = design.build(), text = formatExperiment(built.file)
  const result = compileExperiment(built.file, { rapierVersion: RAPIER_VERSION })
  const errors: string[] = [], warnings: string[] = [], remarks: string[] = []
  const lists = { error: errors, warning: warnings, info: remarks }
  const take = (found: readonly Diagnostic[], where = '') => {
    for (const d of found) lists[d.severity].push(`${where}${d.code} ${d.pointer}: ${d.message}`)
  }
  take(result.diagnostics)

  const several = Object.keys(result.worlds).length > 1
  take(lintWaits(built.file))
  take(lintStays(built.file, result.worlds, DEFAULT_RIG))
  const lints = Object.entries(result.worlds).map(([id, world]) => [id, lintScene(world, DEFAULT_RIG)] as const)
  const outOfReach = lints.flatMap(([, found]) => found).filter(({ code }) => code === 'TM413').map(found => found.pointer)
  const later = reachedLater(built.file, result.worlds, DEFAULT_RIG, new Set(outOfReach))
  for (const [id, found] of lints) {
    const { ir } = result.worlds[id]!
    if (!ir) continue
    const { zones, spawns } = ir.world
    take(found.filter(one => one.code !== 'TM413' || !later.has(one.pointer)), several ? `${id}: ` : '')
    const reached = new Set(walkableMap(ir, DEFAULT_RIG, { from: Object.keys(spawns) }).zones)
    const missed = Object.keys(zones).filter(zone => !reached.has(zone) && !later.has(pointer('worlds', id, 'zones', zone)))
    if (missed.length) warnings.push(`${id}: the animal cannot get to ${missed.join(', ')}`)
  }

  // What is written must be read back as what was built
  const isRead = errors.length > 0 || !readExperiment(text).diagnostics.some(d => d.severity === 'error')
  if (!isRead) errors.push('its text cannot be read')
  const named = new Set(assetPaths(built.file)), brought = Object.keys(built.images)
  for (const path of named) if (!Object.hasOwn(built.images, path)) errors.push(`the image ${path} is not there`)
  for (const path of brought) if (!named.has(path)) warnings.push(`no world uses the image ${path}`)
  return { design, built, text, result, errors, warnings, remarks }
}

/** Width and depth of the largest world, cm: of the floor the animal has there, from wall to wall. */
export function sizeOf(result: CompileResult): [number, number] {
  const sizes = Object.values(result.worlds).flatMap(({ ir }): Array<[number, number]> => {
    if (!ir) return []
    const { dimensions, bounds: { x0, x1, z0, z1 } } = planDrawing(ir)
    const along = (axis: 0 | 1, whole: number) =>
      dimensions.find(({ overall, out }) => overall && Math.abs(out[axis]) < 0.5)?.length ?? whole
    return [[along(0, x1 - x0), along(1, z1 - z0)]]
  })
  const [width, depth] = sizes.sort((a, b) => b[0] * b[1] - a[0] * a[1])[0] ?? [0, 0]
  return [Math.round(width), Math.round(depth)]
}
