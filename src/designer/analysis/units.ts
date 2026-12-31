// Sizes that look like another length unit (TM701). The file says what unit its numbers are in, and a
// world of 200 in m instead of cm is valid, compiles and shows the animal a wall 20 m high. The body of
// the agent does not scale (ADR-0001 R3: 1 cm across, eye at 3.7 cm), so sizes can be judged: a world
// smaller than a few steps, or as large as a building, is no world for it. Said only if the sizes make
// no sense in the file's unit and do in exactly one other.
import type { CompiledExperiment } from '../../compiler/ir.ts'
import { DEFAULTS } from '../../compiler/compileExperiment.ts'
import { toCm } from '../../compiler/units.ts'
import type { Diagnostic } from '../../experiment/diagnostics.ts'
import { LENGTH_UNITS } from '../../experiment/types.ts'
import type { LengthUnit } from '../../experiment/types.ts'
import { thicknessOf, unite } from './outline.ts'
import type { RigFacts } from './rig.ts'
import { solidOf, solidsOf } from './solids.ts'
import { shown } from './words.ts'

/** The size of a scene, cm. */
interface Size {
  /** Its larger extent in the plan. */
  across: number
  /**
   * The thickness is null if it is that of a wall for which the file gives none: this is the same in every unit and says
   * nothing about it.
   */
  walls: { height: number, thickness: number | null } | null
}

type Range = readonly [least: number, most: number]
/** What a world for this agent may measure, cm: across, from a few steps to beyond the display's far plane. */
const ACROSS: Range = [8, 1500]
/** Walls the agent can neither step over nor look over, up to those of a real room. */
const HEIGHT: Range = [2, 80]
const THICKNESS: Range = [0.25, 8]

const within = (value: number, [least, most]: Range) => value >= least && value <= most
const isUsual = (thickness: number) => Math.abs(thickness - DEFAULTS.wallThickness) < 1e-9

type Wall = Record<'length' | 'height' | 'thickness', number>
/** The measure in the middle, by length of wall: a bend is made of many short pieces, some of them thin. */
function middleOf(walls: readonly Wall[], measure: 'height' | 'thickness'): number {
  let left = walls.reduce((sum, { length }) => sum + length, 0) / 2
  const sorted = [...walls].sort((a, b) => a[measure] - b[measure])
  return (sorted.find(({ length }) => (left -= length) < 0) ?? sorted.at(-1)!)[measure]
}

function sizeOf({ world }: CompiledExperiment): Size | null {
  // The extent is that of what collides, for a sky or a landmark may stand far away. The walls count in
  // any case: far too large, they are refused as colliders (TM404) and come here as mere scenery
  const all = world.primitives.flatMap(p => solidOf(p) ?? []), solids = solidsOf(world)
  if (!all.length) return null
  const { x0, x1, z0, z1 } = (solids.length ? solids : all).map(s => s.bounds).reduce(unite)
  // A wall is a box that is longer and higher than it is thick; or only longer, if its thickness is the usual one
  const walls = all.flatMap(({ outline, top, bottom, upright }): Wall[] => {
    if (!upright || outline.kind !== 'rect') return []
    const height = top - bottom, thickness = thicknessOf(outline), length = 2 * Math.max(outline.hu, outline.hv)
    return length > 2 * thickness && (height > 2 * thickness || isUsual(thickness)) ? [{ height, thickness, length }] : []
  })
  const across = Math.max(x1 - x0, z1 - z0)
  if (!walls.length) return { across, walls: null }
  const thickness = middleOf(walls, 'thickness')
  return { across, walls: { height: middleOf(walls, 'height'), thickness: isUsual(thickness) ? null : thickness } }
}

/** Which of its sizes would not suit the agent if they were `scale` times as large. */
const misfits = ({ across, walls }: Size, scale: number): number => [
  within(across * scale, ACROSS),
  !walls || within(walls.height * scale, HEIGHT),
  !walls || walls.thickness === null || within(walls.thickness * scale, THICKNESS),
].filter(ok => !ok).length

/** `isStuck`: the animal has no room where it is put; in a maze that was read too small it stands in the walls. */
export function misreadUnit(ir: CompiledExperiment, rig: RigFacts, isStuck: boolean): Diagnostic | null {
  const size = sizeOf(ir), unit = ir.sourceUnits
  if (!size) return null
  const { across, walls } = size
  // One size out of range is a matter of taste: a low rim round an arena, a very long track. Two are
  // not, nor is a world far too small or too large altogether
  if (misfits(size, 1) + Number(isStuck) < 2 && within(across, [ACROSS[0] / 2, 4 * ACROSS[1]])) return null
  const scaleOf = (other: LengthUnit) => toCm(1, other) / toCm(1, unit)
  const fitting = LENGTH_UNITS.filter(other => other !== unit && misfits(size, scaleOf(other)) === 0)
  if (fitting.length !== 1) return null
  const other = fitting[0]!, high = walls ? ` with walls ${shown(walls.height)} cm high` : ''
  return {
    severity: 'warning', code: 'TM701', pointer: '/units/length',
    message: `World "${ir.world.id}" is ${shown(across)} cm across${high}, for an animal `
      + `${shown(2 * rig.radius)} cm wide with its eye at ${shown(rig.eyeHeight)} cm. Read in ${other} instead of `
      + `${unit}, the same numbers make it ${shown(across * scaleOf(other))} cm across. If they are meant that `
      + `way, set the length unit to "${other}".`,
    fix: {
      label: `Read the numbers in ${other}`, patch: [{ op: 'replace', path: '/units/length', value: other }],
    },
  }
}
