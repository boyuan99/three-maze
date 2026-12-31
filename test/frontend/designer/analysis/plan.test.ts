// The plan drawing (src/designer/analysis/plan.ts, region.ts, planSvg.ts): what of a scene is a wall, a
// floor or a cue in the plan, which part of a floor is drawn, the dimensions; and of the SVG what a
// machine can judge: that it is well-formed and stands on its own, that no text covers a wall, another
// text or the edge of the picture, that the caller's colours are the only ones. How it looks was
// judged by eye, on pictures of every maze at 320 x 200 and 1200 x 900.
import { describe, expect, it } from 'vitest'
import { migrateV0 } from '../../../../src/compat/v0/index.ts'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import type { CompiledExperiment, Vec2 } from '../../../../src/compiler/ir.ts'
import { planDrawing } from '../../../../src/designer/analysis/plan.ts'
import type { PlanDrawing } from '../../../../src/designer/analysis/plan.ts'
import { PLAN_DARK, PLAN_LIGHT, PLAN_PRINT, planSvg } from '../../../../src/designer/analysis/planSvg.ts'
import type { PlanColors, PlanStyle } from '../../../../src/designer/analysis/planSvg.ts'
import {
  areaOf, boundsOfPoints, clipPolygon, cornersOf, distanceTo,
} from '../../../../src/designer/analysis/outline.ts'
import { DEFAULT_RIG } from '../../../../src/designer/analysis/rig.ts'
import { lintScene } from '../../../../src/designer/analysis/lints.ts'
import { searchOf, walkableMap } from '../../../../src/designer/analysis/walkable.ts'
import { GENERATORS, generateExperiment } from '../../../../src/designer/generators/index.ts'
import type { LengthUnit } from '../../../../src/experiment/types.ts'
import { readMaze, shippedMazes } from '../../v0Reference/harness.ts'
import {
  box, cylinder, euler, floor, material, plane, radialMaze, random, room, scene, spawn, sphere, tMaze, wall, zone,
} from './scenes.ts'
import type { SceneParts } from './scenes.ts'

const compile = (file: unknown): CompiledExperiment => compileExperiment(file, { rapierVersion: '0.14.0' }).ir!
const plan = (parts: SceneParts) => planDrawing(scene(parts))
const roles = (drawing: PlanDrawing) => Object.fromEntries(drawing.shapes.map(s => [s.id, s.role]))
const lengths = (drawing: PlanDrawing) => drawing.dimensions.map(d => d.length)
/** Zero but for the residue of a sine or cosine. */
const zero = expect.closeTo(0, 9)

const MAZES: Record<string, CompiledExperiment> =
  { 'T-maze 2 m': scene(tMaze()), 'radial maze': scene(radialMaze()) }
for (const maze of shippedMazes()) MAZES[maze.name] = compile(migrateV0(readMaze(maze), { units: 'cm' }).file)
for (const { id } of GENERATORS) MAZES[id] = compile(generateExperiment(id))

/** Whether a point is on what is drawn of the floors: in more rings round floor than round holes. */
function isDrawn(drawing: PlanDrawing, x: number, z: number): boolean {
  let winding = 0
  for (const { role, parts, outline } of drawing.shapes) {
    if (role !== 'floor') continue
    for (const ring of parts ?? [cornersOf(outline)]) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, az] = ring[j]!, [bx, bz] = ring[i]!
        if (az <= z !== bz <= z && x < ax + ((bx - ax) * (z - az)) / (bz - az)) winding += bz > az ? 1 : -1
      }
    }
  }
  return winding !== 0
}

describe('the search of a world, which the plan shares with the checks', () => {
  it('is made once for a world and a rig', () => {
    const { world } = scene(tMaze()), search = searchOf(world, DEFAULT_RIG)
    expect(searchOf(world, DEFAULT_RIG)).toBe(search)
    expect(searchOf({ ...world }, DEFAULT_RIG)).not.toBe(search)
    expect(searchOf(world, { ...DEFAULT_RIG, eyeHeight: 3 })).not.toBe(search)
  })

  // The checks look at more places than the plan and mark the floors that are out of reach
  it.each(Object.entries(MAZES))('gives both the same, whichever comes first, in %s', (_name, ir) => {
    const anew = (): CompiledExperiment => Object.assign({ ...ir }, { world: { ...ir.world } })
    const lints = (of: CompiledExperiment) => JSON.stringify(lintScene({ ir: of, sources: {} }, DEFAULT_RIG))
    const drawn = (of: CompiledExperiment) => JSON.stringify(planDrawing(of))
    const [alone, first, second] = [anew(), anew(), anew()]
    const found = lints(alone), plan = drawn(anew())
    expect([lints(first), drawn(first), lints(first)]).toEqual([found, plan, found])
    expect([drawn(second), lints(second), drawn(second)]).toEqual([plan, found, plan])
  })
})

describe('the plan of a scene', () => {
  it('is cut at eye height: what rises past it is a wall, what lies below it is seen from above', () => {
    const hall = plan({
      primitives: [
        floor('ground', [-30, -30], [30, 30]), ...room('hall', [-30, -30], [30, 30]),
        cylinder('pillar', 2, 8, [10, 4, 10]), box('justOver', [3, 3.8, 3], [-10, 1.9, 10]),
        box('justUnder', [3, 3.6, 3], [-10, 1.8, -10]), box('step', [10, 0.28, 10], [15, 0.14, -15]),
        box('podium', [10, 1, 10], [-20, 0.5, -20]), sphere('ball', 1, [20, 1, 20]),
        box('beam', [40, 1, 1], [0, 6, 0]), box('ghost', [3, 6, 3], [0, 3, 20], { solid: false }),
        plane('mark', [4, 4], [0, 0.01, -10], { rotation: euler(-90, 0, 0) }),
        plane('poster', [6, 4], [-29.9, 4, 0], { yaw: 90 }), sphere('sky', 400, [0, 0, 0], { solid: false }),
        box('hill', [40, 60, 40], [300, 30, 0], { solid: false }),
      ],
    })
    expect(roles(hall)).toEqual({
      ground: 'floor', hallNorth: 'wall', hallSouth: 'wall', hallWest: 'wall', hallEast: 'wall', pillar: 'wall',
      justOver: 'wall', justUnder: 'block', step: 'floor', podium: 'floor', ball: 'block', beam: 'above',
      ghost: 'cue', mark: 'floor',
    })
    const x = expect.closeTo(-29.9, 9)
    expect(hall.panels).toEqual([{ id: 'poster', from: [x, 3], to: [x, -3], facing: [1, zero] }])
    expect(hall.bounds).toEqual({ x0: -31, x1: 31, z0: -31, z1: 31 })
    // Drawn from the lowest floor up, then the walls, then what hangs above
    const order = hall.shapes.map(s => s.role)
    const low = hall.shapes.filter(s => s.role !== 'wall' && s.role !== 'above').map(s => s.top)
    expect(low).toEqual([...low].sort((a, b) => a - b))
    expect([order.indexOf('wall') > order.lastIndexOf('block'), order.at(-1)]).toEqual([true, 'above'])
  })

  it('has no panel that lies on the side of a floor, below its edge, but one that rises over the floor beside it', () => {
    const drawing = plan({
      primitives: [
        floor('high', [-20, -30], [20, 30]), floor('low', [20, -30], [60, 30], -10),
        plane('side', [60, 1], [-20.01, -0.5, 0], { yaw: -90 }), plane('poster', [6, 4], [20.01, -5, 0], { yaw: 90 }),
      ],
    })
    expect(drawing.panels.map(({ id }) => id)).toEqual(['poster'])
  })

  it('is cut over the floor the animal starts on', () => {
    const primitives = [
      floor('ground', [-30, -30], [30, 30]), box('tower', [20, 12, 20], [0, 6, 0]),
      box('post', [2, 6, 2], [6, 15, 6]),
    ]
    expect(roles(plan({ primitives, spawns: { start: spawn(0, 0, 12) } })))
      .toEqual({ ground: 'floor', tower: 'floor', post: 'wall' })
    expect(roles(plan({ primitives, spawns: { start: spawn(20, 20) } })))
      .toEqual({ ground: 'floor', tower: 'wall', post: 'above' })
  })

  it('has what the animal walks on for a floor, however high it lies, and judges what stands there from it', () => {
    // A stair up to a deck, on two walls that end below it, with a rim and a post; and a wall beside the stair
    const steps = Array.from({ length: 20 }, (_, i) => box(`step${i + 1}`, [8, 0.28 * (i + 1), 2], [0, 0.14 * (i + 1), 19 - 2 * i]))
    const parts: SceneParts = {
      fall: 'none', spawns: { start: spawn(0, 25) },
      zones: { deckZone: zone([0, 8, -30], [16, 10, 6]) },
      primitives: [
        floor('ground', [-30, -40], [30, 40]), ...room('hall', [-30, -40], [30, 40]), ...steps,
        box('deck', [40, 0.6, 15], [0, 5.3, -27.5]), box('pierLeft', [2, 5, 12], [-3, 2.5, -28]), box('pierRight', [2, 5, 12], [3, 2.5, -28]),
        box('rim', [1, 2, 14], [-19.5, 6.6, -28]), box('post', [2, 6, 2], [15, 8.6, -25]), box('beside', [2, 10, 10], [10, 5, 10]),
      ],
    }
    const hill = plan(parts), role = roles(hill), order = (id: string) => hill.shapes.findIndex(shape => shape.id === id)
    expect(steps.map(({ id }) => role[id])).toEqual(steps.map(() => 'floor'))
    expect(role).toMatchObject({ deck: 'floor', rim: 'block', post: 'wall', beside: 'wall', hallNorth: 'wall' })
    // Seen from above the deck hides its piers, and what stands on it hides the deck
    for (const id of ['pierLeft', 'pierRight', 'step19']) expect(order(id), id).toBeLessThan(order('deck'))
    for (const id of ['rim', 'post']) expect(order(id), id).toBeGreaterThan(order('deck'))
    expect(hill.zones).toEqual([expect.objectContaining({ id: 'deckZone', floor: expect.closeTo(5.6, 9) })])
    // So the zone has its name in the middle of the deck, where the piers are
    const svg = planSvg(hill, { width: 900, height: 700 }), { elements } = parse(svg)
    const field = elements.findIndex(({ attributes }) => attributes.fill === PLAN_LIGHT.zone)
    const { x0, x1, z0, z1 } = boundsOfPoints(shapesOf(elements[field]!.attributes.d!)[0]!)
    const name = elements.find(({ text }) => text === 'deckZone')!
    expect(Number(name.attributes.x)).toBeCloseTo((x0 + x1) / 2, 1)
    expect(Number(name.attributes.y)).toBeGreaterThan(z0)
    expect(Number(name.attributes.y)).toBeLessThan(z1)
    const ink = elements.flatMap(({ attributes: { fill } }, i) => fill === PLAN_LIGHT.wall ? [i] : [])
    expect([ink.length, ink[0]! < field, ink[1]! > field]).toEqual([2, true, true])
  })

  it('takes no wall for a floor because the animal could fall on it', () => {
    const drop = plan({
      fall: 'gravity', spawns: { start: spawn(0, 0, 12) },
      primitives: [
        box('tower', [20, 12, 20], [0, 6, 0]), floor('ground', [-60, -60], [60, 60]),
        ...room('hall', [-60, -60], [60, 60]), box('fence', [100, 6, 1], [0, 3, 20]),
      ],
    })
    expect(roles(drop)).toMatchObject({ tower: 'floor', ground: 'floor', fence: 'wall', hallNorth: 'wall' })
  })

  it('shows of a slab only the floor inside the walls, with holes where walls enclose something', () => {
    // A ring corridor 10 wide round a block, on a slab much larger than it
    const ring = plan({ fall: 'none', spawns: { start: spawn(-25, 0) }, primitives: [
      floor('slab', [-80, -60], [80, 60]), ...room('outer', [-30, -30], [30, 30]),
      ...room('inner', [-19, -19], [19, 19]),
    ] })
    expect(ring.bounds).toEqual({ x0: -31, x1: 31, z0: -31, z1: 31 })
    const drawn = [[-25, 0], [25, 25], [-20.1, 5], [-29.9, -29.9]], left = [[0, 0], [-18, 0], [32, 0], [70, 50]]
    expect(drawn.filter(([x, z]) => !isDrawn(ring, x!, z!))).toEqual([])
    expect(left.filter(([x, z]) => isDrawn(ring, x!, z!))).toEqual([])
    expect(ring.shapes[0]!.parts!.map(points => Math.sign(areaOf(points)))).toEqual([1, -1])
    expect(ring.shapes[0]!.parts!.reduce((n, points) => n + points.length, 0)).toBeLessThan(16)
  })

  it.each(Object.entries(MAZES))('tones the floor the animal has, from wall to wall, in %s', (_name, ir) => {
    const drawing = planDrawing(ir), map = walkableMap(ir, DEFAULT_RIG, { from: Object.keys(ir.world.spawns) })
    const walls = drawing.shapes.filter(s => s.role === 'wall').map(s => s.outline)
    // Floors of their own that it never gets to are drawn whole, as those behind the end walls of
    // HallwaySerialMigrated
    const apart = drawing.shapes.filter(s => s.role === 'floor' && !s.parts).map(s => s.outline)
    const { x0, x1, z0, z1 } = drawing.bounds, next = random(9)
    let inside = 0
    for (let k = 0; k < 1500; k++) {
      const x = x0 - 2 + (x1 - x0 + 4) * next(), z = z0 - 2 + (z1 - z0 + 4) * next()
      if (map.stateAt(x, z).state === 'reachable') {
        inside++
        expect([x, z, isDrawn(drawing, x, z)]).toEqual([x, z, true])
      } else if (walls.every(outline => distanceTo(outline, x, z) > 1.7)
        && apart.every(outline => distanceTo(outline, x, z) > 0) && !isReachedNear(map, x, z)) {
        expect([x, z, isDrawn(drawing, x, z)]).toEqual([x, z, false])
      }
    }
    expect(inside).toBeGreaterThan(80)
  })

  it('has the zones on the floor, and not one that waits for falls below it', () => {
    const net = zone([0, -30, -50], [300, 10, 200]), high = zone([0, 30, -50], [10, 10, 10])
    const { zones } = plan({ ...tMaze(), zones: { ...tMaze().zones, net, high } })
    expect(zones.map(z => z.id)).toEqual(['goalLeft', 'goalRight'])
  })

  it('has the spawns, the start first, with their headings', () => {
    const { spawns } = plan({ ...tMaze(), spawns: { another: spawn(-50, -105, 0, 90), start: spawn(0, -5) } })
    expect(spawns).toEqual([
      { id: 'start', position: [0, -5], forward: [zero, -1] },
      { id: 'another', position: [-50, -105], forward: [-1, zero] },
    ])
  })

  it('tells floors of another material by its colour', () => {
    const [grey, blue] = [material({ color: '#808080' }), material({ color: '#0000ff' })]
    const track = (ends: string) => plan({
      materials: { grey, blue, alike: grey }, primitives: [
        floor('middle', [-5, -50], [5, 50], 0, { material: 'grey' }),
        floor('end', [-5, 50], [5, 80], 0, { material: ends }),
      ],
    }).shapes.map(s => s.tint)
    expect([track('blue'), track('alike')]).toEqual([[null, '#0000ff'], [null, null]])
  })
})

/** Whether the agent gets to within 1.5 cm of a point. */
function isReachedNear(map: ReturnType<typeof walkableMap>, x: number, z: number): boolean {
  const steps = [-1.5, -1, -0.5, 0, 0.5, 1, 1.5]
  return steps.some(dx => steps.some(dz => ['reachable', 'edge'].includes(map.stateAt(x + dx, z + dz).state)))
}

describe('its dimensions', () => {
  it('are the clear size of the floor, and the width of the corridor at the start', () => {
    expect(lengths(plan(tMaze()))).toEqual([200, 110, 10])
    expect(lengths(plan(radialMaze({ arms: 8, length: 60 })))).toEqual([120, 120])
    // 40 by 200: the corridor's width is the overall width, stated once
    expect(lengths(planDrawing(MAZES.Hallway04!))).toEqual([40, 200])
    // An open floor counts to its edge; a room without a corridor has none; a turned one keeps its width
    expect(lengths(planDrawing(MAZES.Hallway02!))).toEqual([40, 200])
    const hall = [floor('ground', [-30, -20], [30, 20]), ...room('hall', [-30, -20], [30, 20])]
    expect(lengths(plan({ primitives: hall }))).toEqual([60, 40])
    expect(lengths(planDrawing(MAZES.yMaze!)).at(-1)).toBe(10)
  })

  it('have the width of a corridor only where there is one', () => {
    const widths = (parts: SceneParts) => plan(parts).dimensions.filter(d => !d.overall).map(d => d.length)
    expect(widths(tMaze())).toEqual([10])
    // Between many short pieces, and in a cell of a labyrinth that is open ahead and to the sides there
    const pieces = [-5.5, 5.5].flatMap(x => Array.from({ length: 10 }, (_, i) => wall(`w${x}/${i}`, [x, 40 - 4 * i], [x, 36 - 4 * i])))
    expect(widths({ spawns: { start: spawn(0, 30) }, primitives: [
      floor('ground', [-30, -40], [30, 41]), ...pieces, wall('behind', [-6, 40.5], [6, 40.5]),
      wall('nearLeft', [-30, 0.5], [-5, 0.5]), wall('nearRight', [5, 0.5], [30, 0.5]),
      wall('west', [-30.5, 1], [-30.5, -40]), wall('east', [30.5, 1], [30.5, -40]), wall('far', [-31, -40.5], [31, -40.5]),
    ] })).toEqual([10])
    expect(widths({ primitives: [
      floor('ground', [-30, -40], [30, 40]), ...room('hall', [-30, -40], [30, 40]),
      wall('left', [-5.5, 6], [-5.5, -5]), wall('right', [5.5, 6], [5.5, -5]), wall('behind', [-5.5, 5.5], [5.5, 5.5]),
    ] })).toEqual([10])
    // From a wall to a ball in the field, across a round arena beside its wall, and across the hub of a maze
    const field = [floor('ground', [-60, -60], [60, 60]), ...room('field', [-60, -60], [60, 60])]
    expect(widths({ spawns: { start: spawn(-40, 0) }, primitives: [...field, sphere('ball', 5, [-25, 4, 0])] })).toEqual([])
    const ring = Array.from({ length: 24 }, (_, i) => {
      const at = (k: number): Vec2 => [60 * Math.cos(k * Math.PI / 12), 60 * Math.sin(k * Math.PI / 12)]
      return wall(`r${i}`, at(i), at(i + 1))
    })
    expect(widths({ spawns: { start: spawn(0, 52) }, primitives: [floor('ground', [-70, -70], [70, 70]), ...ring] })).toEqual([])
    expect(widths(radialMaze({ arms: 8, length: 60 }))).toEqual([])
  })

  it('stand on the side of the maze they are measured at', () => {
    // Over the arms; on the left, as nothing speaks for the right; and under the stem
    expect(plan(tMaze()).dimensions.map(d => d.out)).toEqual([[0, -1], [-1, 0], [zero, 1]])
  })

  it('are the size of the floors if the animal gets nowhere, and none without floors', () => {
    // A ball stands over the start
    const held = scene({ primitives: [floor('ground', [-15, -10], [15, 10]), sphere('ball', 3, [0, 3, 0])] })
    expect(walkableMap(held, DEFAULT_RIG).stateAt(10, 5).state).not.toBe('reachable')
    expect(lengths(planDrawing(held))).toEqual([30, 20])
    expect(plan({ primitives: [] })).toMatchObject({ dimensions: [], shapes: [] })
    expect(planDrawing(scene(tMaze()), { dimensions: false }).dimensions).toEqual([])
  })
})

// ---- the SVG ----

interface Element { tag: string, attributes: Record<string, string>, text: string }

/** The elements of a picture; throws if it is not one <svg> with simple elements in it. */
function parse(svg: string): { root: Record<string, string>, elements: Element[] } {
  const attributesOf = (list: string) =>
    Object.fromEntries([...list.matchAll(/ ([\w-]+)="([^"<]*)"/g)].map(m => [m[1]!, m[2]!]))
  const frame = /^<svg((?: [\w-]+="[^"<]*")*)>(.*)<\/svg>$/s.exec(svg)
  if (!frame) throw new Error('no <svg> element')
  const elements: Element[] = []
  let at = 0
  for (const m of frame[2]!.matchAll(/<(\w+)((?: [\w-]+="[^"<]*")*)(?:\/>|>([^<]*)<\/\1>)/g)) {
    if (m.index !== at) throw new Error(`not well-formed at ${frame[2]!.slice(at, at + 60)}`)
    at = m.index + m[0].length
    elements.push({ tag: m[1]!, attributes: attributesOf(m[2]!), text: m[3] ?? '' })
  }
  if (at !== frame[2]!.length) throw new Error(`not well-formed at ${frame[2]!.slice(at, at + 60)}`)
  return { root: attributesOf(frame[1]!), elements }
}

/** The shapes of a path of polygons and full circles, as polygons. */
const shapesOf = (d: string): Vec2[][] => d.split('Z').filter(Boolean).map((part) => {
  const circle = /^M([-\d.]+) ([-\d.]+)a([\d.]+) /.exec(part)
  if (!circle) return part.slice(1).split('L').map(p => p.split(' ').map(Number) as Vec2)
  const [left, z, r] = circle.slice(1).map(Number) as [number, number, number]
  return cornersOf({ kind: 'disc', x: left + r, z, r }, 32)
})
const upwards = (points: Vec2[]) => (areaOf(points) < 0 ? [...points].reverse() : points)

/** Where a text stands: from the foot of its letters to the top of the capitals, 0.55 of the size per letter. */
function boxOf({ attributes: a, text }: Element): Vec2[] {
  const size = Number(a['font-size']), x = Number(a.x), y = Number(a.y), w = 0.275 * size * text.length
  const corners: Vec2[] = [[x - w, y - 0.71 * size], [x + w, y - 0.71 * size], [x + w, y], [x - w, y]]
  const turned = /^rotate\(-90 ([-\d.]+) ([-\d.]+)\)$/.exec(a.transform ?? '')
  if (!turned) return corners
  const [cx, cy] = [Number(turned[1]), Number(turned[2])]
  return corners.map(([px, py]) => [cx + (py - cy), cy - (px - cx)])
}

const STYLES: PlanStyle[] = [
  { style: 'thumbnail' }, { style: 'thumbnail', width: 34, height: 28 },
  { style: 'preview', width: 320, height: 200 }, { style: 'preview', width: 440, height: 330 },
  { style: 'preview', width: 300, height: 600 },
  { style: 'figure' }, { style: 'figure', width: 1200, height: 900 },
]
/** The size of a picture if the style's caller names none. */
const SIZES = { thumbnail: [320, 200], preview: [720, 540], figure: [720, 540] } as const
const textsOf = (elements: Element[]) => elements.filter(e => e.tag === 'text')
const colorsOf = (svg: string) => parse(svg).elements.flatMap(({ attributes: { fill, stroke } }) => [fill, stroke])
  .filter(color => color !== undefined && color !== 'none')

describe('its picture', () => {
  it.each(Object.entries(MAZES))('is well laid out for %s in every style', (_, ir) => {
    const drawing = planDrawing(ir)
    for (const options of STYLES) {
      const svg = planSvg(drawing, options), { root, elements } = parse(svg), style = options.style!
      const [width, height] = [options.width ?? SIZES[style][0], options.height ?? SIZES[style][1]]
      expect(svg).not.toMatch(/NaN|undefined|Infinity|url\(|href|<style|filter|[Gg]radient/)
      expect(root).toMatchObject({
        xmlns: 'http://www.w3.org/2000/svg', width: `${width}`, height: `${height}`,
        viewBox: `0 0 ${width} ${height}`, role: 'img',
      })
      const texts = textsOf(elements).map(t => ({ text: t.text, box: upwards(boxOf(t)) }))
      if (style === 'thumbnail') {
        expect(texts).toEqual([])
        continue
      }
      expect(texts.some(({ text }) => /^[\d.]+ cm$/.test(text))).toBe(true) // the scale bar at least
      const ink = style === 'figure' ? PLAN_PRINT.wall : PLAN_LIGHT.wall
      const walls = elements.filter(({ attributes: { fill, stroke } }) => fill === ink && stroke === ink)
        .flatMap(e => shapesOf(e.attributes.d!)).map(upwards)
      expect(walls.length > 0 || !drawing.shapes.some(s => s.role === 'wall')).toBe(true)
      const covers = (a: Vec2[], b: Vec2[]) => Math.abs(areaOf(clipPolygon(a, b))) > 0.5
      const isInside = ([x, y]: Vec2) => x >= 0 && x <= width && y >= 0 && y <= height
      const faults = texts.flatMap(({ text, box }) => [
        ...box.every(isInside) ? [] : [`${text} leaves the picture`],
        ...walls.some(points => covers(points, box)) ? [`${text} covers a wall`] : [],
        ...texts.filter(t => t.box !== box && covers(t.box, box)).map(t => `${text} covers ${t.text}`),
      ])
      expect(faults).toEqual([])
    }
  })

  it('names the zones and states the sizes of a T-maze where there is room', () => {
    const texts = (style: PlanStyle, units: LengthUnit = 'cm') =>
      textsOf(parse(planSvg(plan({ ...tMaze(), units }), style)).elements).map(e => e.text).sort()
    expect(texts({ style: 'figure', width: 1200, height: 900 }))
      .toEqual(['10 cm', '110 cm', '20 cm', '200 cm', 'goalLeft', 'goalRight', 'start'])
    expect(texts({ style: 'preview', width: 320, height: 200 }))
      .toEqual(['10 cm', '110 cm', '200 cm', '50 cm', 'goalLeft', 'goalRight'])
    expect(texts({ style: 'figure', width: 1200, height: 900, labels: false })).toEqual(['10 cm', '110 cm', '20 cm', '200 cm'])
    expect(texts({ style: 'thumbnail', width: 800, height: 600, scaleBar: true })).toEqual(['20 cm'])
    // Lengths in the unit of the file
    expect(texts({ style: 'figure' }, 'm')).toEqual(expect.arrayContaining(['2 m', '1.1 m', '0.1 m']))
    expect(texts({}, 'mm')).toEqual(expect.arrayContaining(['2000 mm', '1100 mm', '100 mm']))
  })

  it('fills the picture and keeps the maze in it, at the scale of its bar', () => {
    const drawing = { ...plan(tMaze({ stem: 60, arm: 40 })), dimensions: [] }
    for (const [width, height] of [[320, 200], [200, 320], [1200, 900]] as const) {
      const { elements } = parse(planSvg(drawing, { width, height, labels: false }))
      const walls = elements.find(e => e.attributes.fill === PLAN_LIGHT.wall)!
      const { x0, x1, z0: y0, z1: y1 } = boundsOfPoints(shapesOf(walls.attributes.d!).flat())
      expect(Math.min(x0, y0, width - x1, height - y1)).toBeGreaterThan(5)
      expect(Math.max((x1 - x0) / width, (y1 - y0) / height)).toBeGreaterThan(0.7)
      const bars = elements.flatMap(({ attributes: { d = '' } }) =>
        /^M([\d.]+) [\d.]+V[\d.]+H([\d.]+)V[\d.]+$/.exec(d) ?? [])
      const label = Number.parseFloat(textsOf(elements)[0]!.text)
      // The arms with their end walls are 82 cm
      expect((Number(bars[2]) - Number(bars[1])) / label).toBeCloseTo((x1 - x0) / 82, 1)
    }
  })

  it('lays a long track down, and leaves a T standing', () => {
    /** Whether the arrow of the start, whose path goes from its tip by one barb to the notch, points right. */
    const pointsRight = (drawing: PlanDrawing, style: PlanStyle = {}) => {
      const { elements } = parse(planSvg(drawing, { style: 'thumbnail', ...style }))
      const arrow = elements.find(e => e.attributes.fill === PLAN_LIGHT.spawn)!
      const [tip, , notch] = shapesOf(arrow.attributes.d!)[0]!
      return tip![0] - notch![0] > Math.abs(tip![1] - notch![1])
    }
    const hallway = planDrawing(MAZES.Hallway01!)
    expect(pointsRight(hallway)).toBe(true)
    expect(pointsRight(hallway, { width: 200, height: 320 })).toBe(false)
    expect(pointsRight(hallway, { turn: false })).toBe(false)
    expect(pointsRight(plan(tMaze({ stem: 100, arm: 40 })))).toBe(false)
  })

  it('takes every colour from the caller, also as CSS variables', () => {
    const names = Object.keys(PLAN_LIGHT) as Array<keyof PlanColors>
    const colors = Object.fromEntries(names.map(name => [name, `var(--plan-${name})`])) as unknown as PlanColors
    const drawing = plan({ ...tMaze(), primitives: [
      ...tMaze().primitives, plane('cue', [6, 4], [-99.9, 5, -105], { yaw: 90 }),
      box('crate', [3, 2, 3], [50, 1, -105]),
      box('ghost', [3, 6, 3], [-50, 3, -105], { solid: false }), box('beam', [1, 1, 10], [30, 9, -105]),
    ] })
    for (const style of ['thumbnail', 'preview', 'figure'] as const) {
      const used = new Set(colorsOf(planSvg(drawing, { style, colors })))
      for (const color of used) expect(color).toMatch(/^var\(--plan-\w+\)$/)
      // All but that of a floor's open edge, of which there is none
      if (style !== 'thumbnail') expect(used.size).toBeGreaterThanOrEqual(names.length - 1)
    }
    expect(planSvg(drawing, { colors: { paper: 'none' } })).not.toContain('<rect')
    expect(planSvg(drawing, { colors: PLAN_DARK })).toContain(PLAN_DARK.wall)
  })

  it('needs no colour in a figure', () => {
    const colors = colorsOf(planSvg(planDrawing(MAZES.Hallway02!), { style: 'figure' }))
    expect(colors.length).toBeGreaterThan(5)
    expect(colors.filter(color => !/^#(..)\1\1$/.test(color))).toEqual([])
  })

  it('draws all walls as one shape, and escapes what an author writes', () => {
    const drawing = plan(tMaze())
    const svgOf = (title: string) => planSvg({ ...drawing, title }, { style: 'thumbnail' })
    const nameOf = (title: string) => parse(svgOf(title)).root['aria-label']
    const inInk = parse(svgOf('Rats')).elements.filter(e => e.attributes.fill === PLAN_LIGHT.wall)
    expect(inInk).toHaveLength(1)
    expect(nameOf('Rats & "mice" <2')).toBe('Plan of Rats &amp; &quot;mice&quot; &lt;2, 202 cm by 112 cm')
    // A control character would make it no XML at all; the same title gives the same picture
    expect(nameOf('Day\u0000 1\nroom\u0007 2')).toBe('Plan of Day 1 room 2, 202 cm by 112 cm')
    expect(svgOf('Day 1')).toBe(svgOf('Day 1'))
  })

  it('draws the walls of a bend as strong as any other, though they have faces as thin as paper', () => {
    const lineOf = (maze: string) =>
      parse(planSvg(planDrawing(MAZES[maze]!), { width: 500, height: 500 })).elements.find(e => e.attributes.fill === PLAN_LIGHT.wall)!.attributes['stroke-width']
    // Both are 1 cm thick and drawn at much the same scale
    expect(Number(lineOf('sTrack'))).toBeCloseTo(Number(lineOf('tMaze')), 0)
  })

  it('hatches zones and shows steps by their edges', () => {
    const steps = [1, 2, 3].map(k => box(`s${k}`, [8, 0.28 * k, 8 - 2 * k], [0, 0.14 * k, -6 - k]))
    const drawing = plan({
      primitives: [floor('ground', [-10, -10], [10, 10]), ...room('hall', [-10, -10], [10, 10]), ...steps],
      zones: { top: zone([0, 2, -9], [8, 4, 2]) },
    })
    const paths = parse(planSvg(drawing, { style: 'figure' })).elements.map(e => e.attributes)
    const outlines = paths.filter(({ fill, 'stroke-linejoin': join }) => fill === 'none' && join === 'miter')
    expect(outlines).toHaveLength(3)
    // Many strokes and no shape: the hatching
    expect(paths.some(({ d = '' }) => d.split('M').length > 4 && !d.includes('Z'))).toBe(true)
  })
})
