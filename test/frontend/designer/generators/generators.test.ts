// Every generator of the scene designer (src/designer/generators), at its defaults, with each
// parameter at its limits, and with random values: the file is a valid experiment that compiles
// without a diagnostic, its walls close and do not overlap, no two faces flicker, the agent can walk
// from the start to every zone and cannot leave the floor, and the inner sizes measured on the
// compiled walls are the parameters.
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { validateExperiment } from '../../../../src/experiment/index.ts'
import {
  checkParameters, experimentOf, generatorById, GENERATORS, randomMaze,
} from '../../../../src/designer/generators/index.ts'
import type {
  ParameterSpec, ParameterValue, ParameterValues, PatternSpec, Segment,
} from '../../../../src/designer/generators/index.ts'
import { createRandom } from '../../../../src/designer/generators/random.ts'
import type { Random } from '../../../../src/designer/generators/random.ts'
import {
  flickeringFaces, footprints, gaps, obstacles, overlappingWalls, reachable, supported, within,
} from './plan.ts'
import type { Point } from './plan.ts'

/** Builds, validates and compiles; anything a check has to say is a failure. */
function make(id: string, values: ParameterValues = {}) {
  const scene = generatorById(id).build(values)
  const file = experimentOf(scene, { title: id })
  expect(validateExperiment(file)).toEqual([])
  const result = compileExperiment(file, { rapierVersion: '0.14.0' })
  expect(result.diagnostics).toEqual([])
  expect(result.ok).toBe(true)
  expect(result.manifest).not.toBeNull()
  return { scene, ir: result.ir!, plan: footprints(result.ir!) }
}

const LOOKS: PatternSpec[] = [
  { kind: 'plain', color: '#123456' },
  { kind: 'grating', period: 4 },
  { kind: 'grating', period: 3.3, orientation: 45, waveform: 'sine' },
  { kind: 'stripes', period: 2.5, duty: 0.3, mean: '#707070', contrast: 0.6 },
  { kind: 'checker', period: 7 },
  { kind: 'dots', period: 12, diameter: 1.7, seed: 9 },
  { kind: 'noise', period: 10, grain: 1 },
  { kind: 'rings', period: 6 },
  { kind: 'triangles', period: 5, colors: ['#ff0000', '#00ff00'] },
]

/** A value of a parameter within its limits. */
function sample(spec: ParameterSpec, random: Random): ParameterValue {
  const oneOf = <T>(list: readonly T[]) => list[random.below(list.length)]!
  switch (spec.type) {
    case 'length': case 'angle': case 'integer': {
      // Small values as often as large ones; lengths up to 160 cm, so that the walk below stays quick
      const whole = spec.type === 'integer', share = random.fraction()
      const { min } = spec, max = Math.min(spec.max, whole ? 24 : 160)
      const value = min > 0 ? min * (max / min) ** share : min + (max - min) * share
      return Math.min(max, Math.max(min, whole ? Math.round(value) : Math.round(10 * value) / 10))
    }
    case 'toggle': return random.below(2) === 1
    case 'choice': return oneOf(spec.options).value
    case 'pattern': return oneOf(LOOKS)
    case 'segments': return Array.from({ length: 1 + random.below(6) }, (_, i): Segment =>
      ({ name: `part${i}`, length: 1 + random.below(40), look: oneOf(LOOKS), floor: random.below(2) === 1 }))
    case 'cells': return randomMaze(random.bits(),
      { columns: 3 + random.below(12), rows: 3 + random.below(12), loops: random.below(6) })
  }
}

interface Case { id: string, what: string, values: ParameterValues }

const cases: Case[] = GENERATORS.flatMap((generator): Case[] => {
  const { id, parameters } = generator
  const limits = parameters.flatMap((spec): Case[] => {
    const visible: ParameterValues = {}
    for (const { key, is } of spec.visibleWhen ?? []) visible[key] = is[0]!
    const given = (value: ParameterValue): Case =>
      ({ id, what: `${spec.key} ${String(value)}`, values: { ...visible, [spec.key]: value } })
    switch (spec.type) {
      case 'length': case 'angle': case 'integer': return [given(spec.min), given(spec.max)]
      case 'toggle': return [given(!spec.default)]
      case 'choice': return spec.options.map(o => given(o.value))
      default: return []
    }
  })
  const random = createRandom(id.length + 1)
  const mixed = Array.from({ length: 24 }, (_, i): Case => {
    const values = Object.fromEntries(parameters.map(spec => [spec.key, sample(spec, random)]))
    return { id, what: `mixture ${i + 1}`, values }
  })
  return [{ id, what: 'defaults', values: {} }, ...limits, ...mixed]
})

/** Numbers in a value, with their paths. */
function numbers(value: unknown, path = ''): Array<[string, number]> {
  if (typeof value === 'number') return [[path, value]]
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, v]) => numbers(v, `${path}/${key}`))
}

describe('every generator', () => {
  it('is covered by several hundred combinations of values', () => {
    expect(cases.length).toBeGreaterThan(500)
    for (const { id } of GENERATORS) expect(cases.filter(c => c.id === id).length).toBeGreaterThan(24)
  })

  const byId = GENERATORS.map(g => [g.id, g] as const)
  it.each(byId)('%s makes a valid, closed and walkable scene from all of them', (id, generator) => {
    for (const { what, values } of cases.filter(c => c.id === id)) {
      const label = `${id}, ${what}`
      const checked = checkParameters(generator, values), again = checkParameters(generator, checked.values)
      expect(again, `${label}: corrected twice`).toEqual({ values: checked.values, messages: [] })
      const { scene, ir, plan } = make(id, values)

      expect(flickeringFaces(plan), `${label}: faces in one plane`).toEqual([])
      expect(overlappingWalls(plan), `${label}: overlapping walls`).toEqual([])
      const loose = obstacles(plan).filter(f => supported(plan, f) < 1 - 1e-6).map(f => f.id)
      expect(loose, `${label}: walls beside the floor`).toEqual([])
      const uneven = numbers([scene.objects, scene.zones, scene.spawns])
        .filter(([, n]) => Math.abs(n * 1e4 - Math.round(n * 1e4)) > 1e-6)
      expect(uneven, `${label}: numbers with more than four decimals`).toEqual([])
      const images = Object.values(scene.textures).map(t => t.image)
      expect(new Set(images), `${label}: images`).toEqual(new Set(Object.keys(scene.patterns)))
      for (const { from, to, text, offset } of scene.dimensions) {
        const length = Math.hypot(to[0] - from[0], to[1] - from[1])
        expect(text, label).toBe(`${Math.round(length * 100) / 100} cm`)
        expect(length > 0 && Number.isFinite(offset), label).toBe(true)
      }
      for (const note of scene.notes) expect(note, label).toMatch(/^[A-Z].*\.$/)
      if (generator.kind === 'part') continue

      // Squares small enough for the corridors and too large to slip through a wall, else as large as may be
      const extent = Math.max(...plan.flatMap(f => f.corners.flat().map(Math.abs)))
      const { width, cellSize, wallThickness, wallHeight } = checked.values
      const corridor = Number(width ?? cellSize ?? 10), wall = Number(wallThickness)
      const square = Math.min(Math.max(0.4, extent / 300), (corridor - 1.1) / 2, (wall + 1.1) / 1.5)
      const start: Point = [scene.spawns.start!.position[0], scene.spawns.start!.position[2]]
      const walk = reachable(plan, start, square)
      expect(walk.at(start), `${label}: the start is in a wall`).toBe(true)
      expect(walk.escapes, `${label}: a way off the floor`).toBe(false)
      for (const [zone, { position: [x, y, z], size }] of Object.entries(ir.world.zones)) {
        expect(walk.at([x, z]), `${label}: no way to ${zone}`).toBe(true)
        // From the floor to the top of the walls, and always well over the point that is looked up
        expect([y - size[1] / 2, y + size[1] / 2]).toEqual([0, Math.max(3, Number(wallHeight))])
      }
      // Whoever starts in a zone never enters it; only a lap of the figure eight ends where it began
      const around = Object.keys(scene.zones).filter(zone => within(scene.zones[zone]!, start))
      expect(around, `${label}: zones around the start`).toEqual(id === 'figureEight' ? ['stemFoot'] : [])
      // Looked at from the start and from a few of the places the agent gets to
      for (const place of [start, ...[0.02, 0.1, 0.4, 0.7, 1 - 1e-9].map(walk.place)]) {
        expect(gaps(plan, place), `${label}: seen past the walls from ${place}`).toEqual([])
      }
    }
  })

  it('measures what a dimensioned plan of it should show', () => {
    const texts = (id: string, values: ParameterValues = {}) =>
      generatorById(id).build(values).dimensions.map(d => d.text)
    expect(texts('linearTrack')).toEqual(['30 cm', '140 cm', '30 cm', '200 cm', '10 cm'])
    expect(texts('tMaze', { armLength: 32.5 })).toEqual(['100 cm', '32.5 cm', '32.5 cm', '10 cm'])
    expect(texts('yMaze', { armAngle: 80 })).toEqual(['80 cm', '60 cm', '60 cm', '10 cm'])
    expect(texts('radialArm')).toEqual(['40 cm', '10 cm', '40 cm'])
    expect(texts('radialArm', { arms: 5 })).toEqual(['40 cm', '10 cm', '20 cm']) // no arm faces another
    expect(texts('openField', { shape: 'round', size: 75 })).toEqual(['75 cm'])
    expect(texts('gridMaze', { cellSize: 8 })).toEqual(['72 cm', '56 cm', '8 cm'])
  })
})
