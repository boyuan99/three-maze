// The floor plans of the start screen and of the maze form: a world or a generated maze as the plan
// drawing of src/designer/analysis, in the interface's own colours, with the lengths its generator
// names, and many plans at one common scale, as in an atlas, so that their sizes can be compared.
//
// The colours are CSS variables, so a plan follows the theme without being drawn again. A drawing that
// was stored as text (the list of recent files) has the colours of the light theme written into it;
// themed() gives it those of the theme in force.
import { compileExperiment } from '../../../compiler/compileExperiment.ts'
import type { ExperimentFile, Id } from '../../../experiment/types.ts'
import { PLAN_DARK, PLAN_LIGHT, planDrawing, planSvg } from '../../analysis/index.ts'
import type { PlanColors, PlanDimension, PlanDrawing } from '../../analysis/index.ts'
import { experimentOf } from '../../generators/index.ts'
import type { GeneratedScene } from '../../generators/index.ts'

export const PLAN_INK: Readonly<PlanColors> = {
  paper: 'none', floor: 'var(--wash)', floorLine: 'var(--tick)', block: 'var(--press)', blockLine: 'var(--tick)',
  wall: 'var(--ink-2)', zone: 'var(--zone-field)', zoneLine: 'var(--green)', spawn: 'var(--yellow)',
  cue: 'var(--blue-wash)', cueLine: 'var(--blue)', line: 'var(--tick)', text: 'var(--ink-2)',
}

/** The plan of every world of an experiment; null for one with errors that leave nothing to draw. */
export function drawingsOf(file: ExperimentFile): Record<Id, PlanDrawing | null> {
  // Only drawn, never run: no Rapier build reads their colliders
  const { worlds } = compileExperiment(file, { rapierVersion: 'none' })
  return Object.fromEntries(Object.entries(worlds).map(([id, { ir }]) => [id, ir ? planDrawing(ir) : null]))
}
/** The plan of the only world of an experiment, or of the one its sessions start in. */
export const drawingOf = (file: ExperimentFile): PlanDrawing | null => drawingsOf(file)[file.initialWorld] ?? null

/** More lengths than this side by side only repeat what the form says better. */
const MOST_PARTS = 4

/**
 * A generator's lengths for the plan drawing: which side each line is drawn on, and which of several on
 * one side is the whole and which are its parts.
 */
export function planDimensions(list: GeneratedScene['dimensions']): PlanDimension[] {
  const lines = list.flatMap(({ from, to, offset }) => {
    const dx = to[0] - from[0], dz = to[1] - from[1], length = Math.hypot(dx, dz)
    if (!(length > 0)) return []
    const side = offset < 0 ? -1 : 1
    const out: [number, number] = [(-dz / length) * side + 0, (dx / length) * side + 0]
    return [{ from, to, out, length: Number(length.toFixed(2)), reach: Math.abs(offset) }]
  })
  return lines.flatMap(({ reach, ...line }) => {
    const beside = lines.filter(other => other.out[0] * line.out[0] + other.out[1] * line.out[1] > 0.99)
    const overall = reach > Math.min(...beside.map(other => other.reach)) + 1e-6
    const parts = beside.filter(other => Math.abs(other.reach - reach) < 1e-6).length
    return !overall && parts > MOST_PARTS && beside.length > parts ? [] : [{ ...line, overall }]
  })
}

/** The plan of a generated maze or part, with the lengths its form asks for. */
export function drawingOfScene(scene: GeneratedScene, title: string): PlanDrawing | null {
  const drawing = drawingOf(experimentOf(scene, { title }))
  return drawing && { ...drawing, dimensions: planDimensions(scene.dimensions) }
}

// ---- an atlas: many plans at one scale ----

/** cm; a longer plan lies on its side, across two columns. */
const LONGEST = 150

export interface Plate {
  id: string
  drawing: PlanDrawing
}

/** Whether a plate takes two columns. */
export const isWide = ({ drawing: { bounds } }: Plate): boolean => bounds.z1 - bounds.z0 > LONGEST

/** Across and down the page, cm. */
const extentOf = (plate: Plate): [number, number] => {
  const { x0, x1, z0, z1 } = plate.drawing.bounds
  return isWide(plate) ? [z1 - z0, x1 - x0] : [x1 - x0, z1 - z0]
}

export interface Atlas {
  /** px per cm. */
  scale: number
  /** The pictures, all of one height, by the plates' ids; the plan stands on the lower edge at the left. */
  pictures: Record<string, string>
  /** A picture reaches this far over its column on every side, px, for the lines at its edge. */
  inset: number
  height: number
  /** A round length and how long it is drawn, for a scale bar. */
  bar: { cm: number, width: number }
}

/** The plates at the largest scale at which each fits its column (two for a long one) and none is higher than `most` px. */
export function drawAtlas(plates: readonly Plate[], column: number, gap: number, most: number): Atlas {
  const extents = plates.map(extentOf)
  const widths = plates.map(plate => isWide(plate) ? 2 * column + gap : column)
  const scale = Math.min(...extents.map(([w, h], i) => Math.min(widths[i]! / w, most / h)))
  const tallest = Math.ceil(scale * Math.max(...extents.map(([, h]) => h)))
  // planSvg() keeps a margin of 0.07 of the shorter side round a small plan (sizesOf)
  const inset = Math.ceil(0.07 * Math.min(column, tallest) / 0.86) + 1
  const height = tallest + 2 * inset
  const pictures = Object.fromEntries(plates.map((plate, i) => {
    const width = widths[i]! + 2 * inset, margin = 0.07 * Math.min(width, height)
    // The drawing is given room to the right and above until its picture has exactly this scale
    const across = (width - 2 * margin) / scale, down = (height - 2 * margin) / scale, { x0, x1, z1 } = plate.drawing.bounds
    const bounds = isWide(plate) ? { x0: x1 - down, x1, z0: z1 - across, z1 } : { x0, x1: x0 + across, z0: z1 - down, z1 }
    const style = { style: 'thumbnail', width, height, turn: isWide(plate), colors: PLAN_INK } as const
    return [plate.id, planSvg({ ...plate.drawing, bounds }, style)]
  }))
  const cm = [100, 50, 20, 10].find(length => length * scale <= 0.75 * column) ?? 10
  return { scale, pictures, inset, height, bar: { cm, width: cm * scale } }
}

// ---- stored drawings ----

/**
 * A stored drawing (planSvg's thumbnail in the light colours) without its paper, in the colours of a
 * theme. It is shown much smaller than it was drawn, so its walls get wide lines.
 */
export function themed(svg: string, theme: 'light' | 'dark'): string {
  const { wall } = theme === 'dark' ? PLAN_DARK : PLAN_LIGHT
  const paperless = svg.replace(/<rect [^>]*\/>/, `<style>[fill="${wall}"]{stroke-width:6px}</style>`)
  if (theme === 'light') return paperless
  return (Object.keys(PLAN_LIGHT) as Array<keyof PlanColors>).filter(key => key !== 'paper')
    .reduce((text, key) => text.replaceAll(`"${PLAN_LIGHT[key]}"`, `"${PLAN_DARK[key]}"`), paperless)
}

/** An SVG as the source of an image: nothing in it can run there. */
export const svgUrl = (svg: string): string => `data:image/svg+xml,${encodeURIComponent(svg)}`
