// What surrounds a world: fog and sky, as the world's data sheet changes them.
import { densityFromCm, fromCm } from '../../../compiler/units.ts'
import type { Environment, Fog, LengthUnit, World } from '../../../experiment/types.ts'
import { capital } from '../../../experiment/words.ts'
import type { CompiledWorld } from '../../../compiler/ir.ts'
import { formatNumber } from '../../../ui/numbers.ts'

export type FogKind = 'off' | Fog['type']

export const FOG_KINDS = [
  { value: 'off', label: 'Off', tip: 'The view is clear to its end' },
  { value: 'linear', label: 'Linear', tip: 'Begins at one distance and hides everything at another' },
  { value: 'exp2', label: 'Exponential', tip: 'Thickens with distance as real fog does' },
] as const satisfies ReadonlyArray<{ value: FogKind, label: string, tip: string }>

/** The world's surroundings to write into; empty ones are taken out again by tidyEnvironment(). */
export const environmentOf = (world: World): Environment => world.environment ??= {}

export function tidyEnvironment(world: World): void {
  if (world.environment && !Object.keys(world.environment).length) delete world.environment
}

/** Fog of another kind with the colour of the old one; for a world `reach` cm across, gone at its far end. */
export function fogAs(fog: Fog | undefined, kind: FogKind, background: string, reach: number, unit: LengthUnit): Fog | undefined {
  if (kind === 'off') return undefined
  const color = fog?.color ?? background
  if (kind === 'linear') return { type: 'linear', color, near: round(fromCm(reach / 10, unit)), far: round(fromCm(reach, unit)) }
  // exp(-(density x)^2) leaves a twentieth of a thing at x = reach
  return { type: 'exp2', color, density: Number(densityFromCm(Math.sqrt(Math.log(20)) / reach, unit).toPrecision(2)) }
}
const round = (value: number) => Number(value.toPrecision(2))

/** How far a world goes across or deep, cm, by the middles of what stands in it. */
export function reachOf(world: CompiledWorld | undefined): number {
  const far = (axis: 0 | 2) => {
    const places = (world?.primitives ?? []).map(primitive => primitive.position[axis])
    return places.length ? Math.max(...places) - Math.min(...places) : 0
  }
  return Math.max(20, far(0), far(2))
}

/** How far one sees in such fog, in the file's unit: where a twentieth of a thing is left. */
export const sightIn = (density: number): string => density > 0 ? formatNumber(Math.sqrt(Math.log(20)) / density, 1) : ''

/** Colours that a drawn picture has in the name of its file: a single one needs a digit, for -facade is a word. */
const COLOURS = /(?:[-_][0-9a-f]{6}){2,}$|[-_](?=[a-f]*\d)[0-9a-f]{6}$/i

/** 'Evening road' of 'assets/evening-road.exr', 'Even sky' of 'assets/even-sky-b9bab6-dcdbd5.exr'. */
export function pictureName(path: string): string {
  const words = path.split('/').at(-1)!.replace(/\.[a-z0-9]+$/i, '').replace(COLOURS, '').replace(/[-_]+/g, ' ').trim()
  return capital(words)
}
