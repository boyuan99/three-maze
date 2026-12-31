// The scene checks (src/designer/analysis/lints.ts): for every code a scene that has the fault and one
// that comes close to it and has not; what the message says and where it points; repairs applied to
// real files, which must then compile and be clean; and silence on what is good: the ADR's example, the
// shipped mazes but for their true faults, and every maze the generators make.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrateV0 } from '../../../../src/compat/v0/index.ts'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { DEFAULT_RIG, rigFacts } from '../../../../src/designer/analysis/rig.ts'
import { lintScene } from '../../../../src/designer/analysis/lints.ts'
import { GENERATORS, generateExperiment } from '../../../../src/designer/generators/index.ts'
import { applyPatch } from '../../../../src/experiment/index.ts'
import type {
  Diagnostic, ExperimentFile, LengthUnit, Vec2, Vec3, World,
} from '../../../../src/experiment/index.ts'
import { readMaze, REPO_ROOT, shippedMazes } from '../../v0Reference/harness.ts'
import {
  box, compiled, cylinder, euler, floor, material, plane, random, room, spawn, sphere, tMaze, turn, wall, zone,
} from './scenes.ts'
import type { SceneParts } from './scenes.ts'

const lint = (parts: SceneParts, options?: Parameters<typeof compiled>[1]) =>
  lintScene(compiled(parts, options), DEFAULT_RIG)
const codes = (list: Diagnostic[]) => list.map(d => d.code)

/** A closed hall 40 by 100 cm with more in it: clean by itself. */
const hall = (more: SceneParts['primitives'] = [], rest: Partial<SceneParts> = {}): SceneParts => ({
  fall: 'gravity', ...rest,
  primitives: [floor('ground', [-20, -50], [20, 50]), ...room('hall', [-20, -50], [20, 50]), ...more],
})
/** The hall with a wall across it at z = -30 that has a gap, and a zone behind it. */
const beyond = (gap: number, more: SceneParts['primitives'] = []) => hall(
  [wall('left', [-20, -30], [-gap / 2, -30]), wall('right', [gap / 2, -30], [20, -30]), ...more],
  { zones: { goal: zone([0, 5, -45], [40, 10, 10]) } })
/** A deck 5 cm above a walled ground. */
const deck = (more: SceneParts['primitives'] = [], rest: Partial<SceneParts> = {}): SceneParts => ({
  fall: 'gravity', spawns: { start: spawn(0, 0, 5) }, ...rest, primitives: [
    floor('deck', [-10, -10], [10, 10], 5), floor('ground', [-30, -30], [30, 30]),
    ...room('hall', [-30, -30], [30, 30]), ...more,
  ],
})
/** Eighteen steps of 0.28 from the ground up to the deck. */
const stair = Array.from({ length: 18 }, (_, k) =>
  box(`s${k}`, [2, 0.28 * (k + 1), 1], [0, 0.14 * (k + 1), 28.5 - k]))
const RED = { red: material({ color: '#ff0000' }) }
const LAMP: SceneParts['lights'] = [{ type: 'ambient', color: '#ffffff', intensity: 1 }]
const start = (...at: Parameters<typeof spawn>) => ({ spawns: { start: spawn(...at) } })
const goal = (...at: Parameters<typeof zone>) => ({ zones: { goal: zone(...at) } })

/** One fault, a scene without it that is as near to it as the limit allows, and what must be said. */
const CASES: Array<{
  code: string, what: string, severity: Diagnostic['severity'], at: string
  bad: SceneParts, good: SceneParts, says: RegExp[], unused?: Parameters<typeof compiled>[1]
}> = [
  {
    code: 'TM410', what: 'a start in a platform', severity: 'error', at: '/worlds/main/spawns/start',
    bad: hall([box('platform', [10, 5, 10], [0, 2.5, 0])]),
    good: hall([box('platform', [10, 0.28, 10], [0, 0.14, 0])]),
    says: [/"start"/, /"platform"/, /5 cm below the top/],
  },
  {
    code: 'TM410', what: 'a start in reach of a wall', severity: 'error', at: '/worlds/main/spawns/start',
    bad: hall([], start(-19.6, 0)), good: hall([], start(-19.49, 0)),
    says: [/0\.4 cm from "hallWest"/, /0\.5 cm/, /0\.52 cm/],
  },
  {
    code: 'TM410', what: 'a start under a lintel', severity: 'error', at: '/worlds/main/spawns/start',
    bad: hall([box('lintel', [4, 1, 4], [0, 4.6, 0])]), good: hall([box('lintel', [4, 1, 4], [0, 4.68, 0])]),
    says: [/under "lintel"/, /4\.1 cm above the floor/, /4\.17 cm/],
  },
  {
    code: 'TM410', what: 'a spawn over nothing', severity: 'error', at: '/worlds/main/spawns/other',
    bad: hall([], { spawns: { start: spawn(0, 0), other: spawn(100, 0) } }),
    good: hall([], { spawns: { start: spawn(0, 0), other: spawn(5, 0) } }),
    says: [/"other" has no floor under it/, /falls out of the world/],
  },
  {
    code: 'TM410', what: 'a spawn in the air of a world without falls', severity: 'error',
    at: '/worlds/main/spawns/start',
    bad: hall([], { fall: 'none', ...start(0, 0, 0.5) }), good: hall([], { fall: 'none', ...start(0, 0, 0.3) }),
    says: [/0\.5 cm above "ground"/, /cannot move there/],
  },
  {
    code: 'TM410', what: 'a spawn in the air', severity: 'warning', at: '/worlds/main/spawns/start',
    bad: hall([], start(0, 0, 3)), good: hall([], start(0, 0, -0.3)),
    says: [/3 cm above "ground"/, /falls each time/],
  },
  {
    code: 'TM411', what: 'a flat zone on the floor', severity: 'warning', at: '/worlds/main/zones/goal',
    bad: hall([], goal([0, 0.5, -40], [40, 1, 20])), good: hall([], goal([0, 0.6, -40], [40, 1.2, 20])),
    says: [/"goal"/, /1\.15 cm above its feet/, /from 0 to 1 cm above "ground"/, /Raise it by 0\.65 cm/],
  },
  {
    code: 'TM411', what: 'a zone over the head', severity: 'warning', at: '/worlds/main/zones/goal',
    bad: hall([], goal([0, 8, -40], [40, 10, 20])), good: hall([], goal([0, 6, -40], [40, 9.8, 20])),
    says: [/from 3 to 13 cm above "ground"/, /Lower it by 3 cm/],
  },
  {
    // An agent on top of the walls, 10 cm up, would be in it: nobody means that
    code: 'TM411', what: 'a zone over the head that reaches into the walls', severity: 'warning',
    at: '/worlds/main/zones/goal',
    bad: hall([], goal([0, 8, -40], [42, 10, 20])), good: hall([], goal([0, 6, -40], [42, 9.8, 20])),
    says: [/from 3 to 13 cm above "ground"/, /Lower it by 3 cm/],
  },
  {
    code: 'TM412', what: 'a zone a run can skip', severity: 'warning', at: '/worlds/main/zones/goal',
    bad: hall([], goal([0, 5, -20], [40, 10, 7])), good: hall([], goal([0, 5, -20], [40, 10, 7.1])),
    says: [/only 7 cm deep/, /7\.05 cm between two samples/, /141 cm\/s, 20 samples\/s/],
  },
  {
    // As deep as the one above, but the end wall holds the agent in it
    code: 'TM412', what: 'a zone one can skip because it ends before the wall', severity: 'warning',
    at: '/worlds/main/zones/goal',
    bad: hall([], goal([0, 5, -46], [40, 10, 6])), good: hall([], goal([0, 5, -47], [40, 10, 6])),
    says: [/only 6 cm deep/],
  },
  {
    code: 'TM412', what: 'a zone a fall can skip', severity: 'warning', at: '/worlds/main/zones/net',
    bad: { ...tMaze({ walls: false, fall: 'gravity' }), zones: { net: zone([0, -30, -50], [260, 5, 180]) } },
    good: { ...tMaze({ walls: false, fall: 'gravity' }), zones: { net: zone([0, -30, -50], [260, 20, 180]) } },
    says: [/5 cm high/, /falls through it moves 12\.26 cm/],
  },
  {
    code: 'TM413', what: 'a zone behind a closed wall', severity: 'warning', at: '/worlds/main/zones/goal',
    bad: hall([wall('across', [-20, -30], [20, -30])], goal([0, 5, -45], [40, 10, 10])),
    good: hall([wall('across', [-20, -30], [18, -30])], goal([0, 5, -45], [40, 10, 10])),
    says: [/cannot get to zone "goal" from "start"/, /No way leads there/],
  },
  {
    // The zone is right where it is, and the way is what is missing
    code: 'TM413', what: 'a zone on a platform without steps', severity: 'warning', at: '/worlds/main/zones/goal',
    bad: hall([box('platform', [20, 5, 20], [0, 2.5, -35])], goal([0, 10, -35], [22, 10, 22])),
    good: hall([box('platform', [20, 0.28, 20], [0, 0.14, -35])], goal([0, 5.28, -35], [22, 10, 22])),
    says: [/No way leads there/, /a step over 0\.28 cm/],
  },
  {
    code: 'TM413', what: 'a zone with no floor under it', severity: 'warning', at: '/worlds/main/zones/goal',
    bad: hall([], goal([60, 5, 0], [10, 10, 30])), good: hall([], goal([20, 5, 0], [10, 10, 30])),
    says: [/There is no floor under it/],
  },
  {
    code: 'TM413', what: "a zone nearer to a wall than the agent's middle", severity: 'warning',
    at: '/worlds/main/zones/goal',
    bad: hall([], goal([-19.75, 5, 0], [0.5, 10, 30])), good: hall([], goal([-19.7, 5, 0], [0.6, 10, 30])),
    says: [/no room in it/, /0\.52 cm off every wall/],
  },
  {
    code: 'TM414', what: 'a floor without walls', severity: 'warning', at: '/worlds/main/objects/1',
    bad: tMaze({ walls: false, fall: 'gravity' }), good: tMaze({ walls: false, fall: 'none' }),
    says: [/fall off "armFloor" and "stemFloor"/, /620 cm of their edges/, /nothing below/, /stay at an open edge \("fall": "none"\)/],
  },
  {
    code: 'TM414', what: 'a deck one cannot get back onto', severity: 'warning', at: '/worlds/main/objects/0',
    bad: deck(), good: deck(stair), says: [/fall off "deck"/, /80 cm/, /5 cm above "ground"/, /no way leads back/],
  },
  {
    code: 'TM415', what: 'a step too high', severity: 'info', at: '/worlds/main/objects/5',
    bad: hall([box('podium', [20, 0.5, 20], [0, 0.25, -35])]),
    good: hall([box('podium', [20, 0.5, 20], [0, 0.25, -35]), box('step', [20, 0.25, 4], [0, 0.125, -23])]),
    says: [/"podium" is 0\.5 cm above the floor/, /at most 0\.28 cm/],
  },
  {
    code: 'TM416', what: 'a doorway too narrow', severity: 'info', at: '/worlds/main/objects/5',
    bad: beyond(1), good: beyond(1.1), says: [/between "left" and "right" is 1 cm wide/, /1\.04 cm/],
  },
  {
    code: 'TM416', what: 'a doorway too low', severity: 'info', at: '/worlds/main/objects/7',
    bad: beyond(4, [box('lintel', [4, 6, 1], [0, 7.1, -30])]),
    good: beyond(4, [box('lintel', [4, 6, 1], [0, 7.2, -30])]),
    says: [/under "lintel" is 4\.1 cm high/, /4\.17 cm/],
  },
  {
    code: 'TM417', what: 'a wall just beyond a ledge', severity: 'warning', at: '/worlds/main/objects/6',
    bad: deck([box('rail', [20, 12, 1], [0, 6, -11.3])]), good: deck([box('rail', [20, 12, 1], [0, 6, -11.6])]),
    says: [/"rail" stands 0\.8 cm beyond the edge of "deck"/, /0\.52 cm/, /1\.04 cm/],
  },
  {
    code: 'TM418', what: 'a cue panel exactly on a wall', severity: 'warning', at: '/worlds/main/objects/5',
    bad: hall([plane('cue', [8, 6], [-20, 5, 0], { yaw: 90, material: 'red' })], { materials: RED }),
    good: hall([plane('cue', [8, 6], [-19.99, 5, 0], { yaw: 90, material: 'red' })], { materials: RED }),
    says: [/"cue" and "hallWest"/, /same plane/, /0\.1 cm/],
  },
  {
    code: 'TM418', what: 'two floors that overlap', severity: 'warning', at: '/worlds/main/objects/5',
    bad: hall([floor('patch', [-5, -50], [5, -30], 0, { material: 'red' })], { materials: RED }),
    good: hall([floor('patch', [-5, -50], [5, -30], 0.05, { material: 'red' })], { materials: RED }),
    says: [/"patch" and "ground"/],
  },
  {
    code: 'TM419', what: 'an object twice', severity: 'warning', at: '/worlds/main/objects/6',
    bad: hall([box('one', [2, 6, 3], [5, 3, 5]), box('two', [3, 6, 2], [5, 3, 5], { yaw: 90 })]),
    good: hall([box('one', [2, 6, 3], [5, 3, 5]), box('two', [3, 6, 2], [5, 3, 5.01], { yaw: 90 })]),
    says: [/"two" and "one" are the same shape in the same place/],
  },
  {
    code: 'TM501', what: 'a lit material without a light', severity: 'warning', at: '/worlds/main/materials/lit',
    bad: hall([box('post', [2, 6, 2], [5, 3, 5], { material: 'lit' })],
      { materials: { lit: material({ shading: 'lambert' }) } }),
    good: hall([box('post', [2, 6, 2], [5, 3, 5], { material: 'lit' })],
      { materials: { lit: material({ shading: 'lambert' }) }, lights: LAMP }),
    says: [/"lit" is drawn black/, /"lambert"/, /"unlit"/],
  },
  {
    code: 'TM502', what: 'lights on unlit materials', severity: 'info', at: '/worlds/main/lights',
    bad: hall([], { lights: LAMP }), good: hall(), says: [/a light, but every material in use looks the same in any light/, /matt \("lambert"\)/],
  },
  {
    code: 'TM503', what: 'a material nothing uses', severity: 'info', at: '/worlds/main/materials/old',
    unused: { unused: { materials: ['old'] } }, bad: hall(), good: hall(), says: [/No object uses material "old"/],
  },
  {
    code: 'TM503', what: 'a texture nothing shows', severity: 'info', at: '/worlds/main/textures/old',
    unused: { unused: { textures: ['old'] } }, bad: hall(), good: hall(), says: [/No object shows texture "old"/],
  },
]

describe('the scene checks', () => {
  it.each(CASES)('$code: $what', ({ code, bad, good, severity, at, says, unused }) => {
    const found = lint(bad, unused).filter(d => d.code === code)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ severity, pointer: at })
    for (const pattern of says) expect(found[0]!.message).toMatch(pattern)
    expect(codes(lint(good))).not.toContain(code)
  })

  it('covers every code of docs/scene-designer.md that is about the compiled scene', () => {
    const table = readFileSync(path.join(REPO_ROOT, 'docs/scene-designer.md'), 'utf8')
    const documented = [...table.matchAll(/^\| (TM(?:41\d|50[1-3]|701)) \| (error|warning|info) \|/gm)]
      .map(m => `${m[1]} ${m[2]}`)
    // TM410 is a warning too where the animal merely begins with a fall
    const tested = new Set([...CASES.map(c => `${c.code} ${c.severity}`), 'TM701 warning'])
    expect(documented.length).toBeGreaterThanOrEqual(14)
    expect(documented.filter(entry => !tested.has(entry))).toEqual([])
  })

  it('reports nothing else beside a fault, but what follows from it', () => {
    const more: Record<string, string[]> = {
      'a doorway too narrow': ['TM413', 'TM416'], 'a doorway too low': ['TM413', 'TM416'],
      'a wall just beyond a ledge': ['TM414', 'TM417'],
    }
    expect(CASES.map(({ what, bad, unused }) => [what, ...codes(lint(bad, unused))]))
      .toEqual(CASES.map(({ what, code }) => [what, ...more[what] ?? [code]]))
  })
})

describe('checks that ask whether it matters', () => {
  it('says nothing of an edge above a zone that waits for the fall', () => {
    const open = tMaze({ walls: false, fall: 'gravity' })
    expect(codes(lint({ ...open, zones: { net: zone([0, -30, -50], [260, 20, 180]) } }))).toEqual([])
    // A net under the stem only leaves the arms open, all round
    const half = lint({ ...open, zones: { net: zone([0, -30, -48], [30, 20, 104]) } })
    expect(codes(half)).toEqual(['TM414'])
    expect(half[0]!.message).toMatch(/fall off "armFloor"/)
    // A zone on the floor catches nothing
    expect(codes(lint({ ...open, zones: { arms: zone([0, 5, -105], [200, 10, 10]) } }))).toEqual(['TM414'])
  })

  it('says nothing of a deck one falls from into a zone', () => {
    expect(codes(lint(deck([], { zones: { landed: zone([20, 3, 0], [10, 6, 40]) } })))).toEqual([])
  })

  it('joins the open edges of one opening and tells several openings apart', () => {
    // A corridor open at both ends: two openings, each named by its floor
    const ends = lint({
      fall: 'gravity', primitives: [floor('near', [-5, 0], [5, 40]), floor('far', [-5, -40], [5, 0]),
        wall('left', [-5.5, 40], [-5.5, -40]), wall('right', [5.5, 40], [5.5, -40])],
    }).filter(d => d.code === 'TM414')
    expect(ends.map(d => d.pointer).sort()).toEqual(['/worlds/main/objects/0', '/worlds/main/objects/1'])
    expect(ends[0]!.message).toMatch(/8\.96 cm of its edge/)
  })

  it('lets two pillars stand as close as they like in the open', () => {
    const pillars = [cylinder('a', 2, 8, [-2.4, 4, -20]), cylinder('b', 2, 8, [2.4, 4, -20])]
    expect(codes(lint(hall(pillars)))).toEqual([])
    expect(codes(lint(hall([box('beam', [10, 1, 2], [0, 3, -20])])))).toEqual([])
  })

  it('finds a tunnel that is too low by the zone at its end', () => {
    const tunnel = (height: number) => lint(hall([
      wall('left', [-3.5, -20], [-3.5, -50]), wall('right', [3.5, -20], [3.5, -50]),
      box('roof', [8, 1, 30], [0, height + 0.5, -35]),
    ], goal([0, 2, -45], [6, 4, 10])))
    expect(codes(tunnel(4))).toEqual(['TM413', 'TM416'])
    expect(tunnel(4)[1]!.message).toMatch(/under "roof" is 4 cm high/)
    expect(codes(tunnel(4.2))).toEqual([])
  })

  it('gives the size of a passage as one that something smaller than the agent gets through', () => {
    // Rooms full of walls at any angle, some leaning, and beams, whose floors fall apart
    const sizes = { wide: [] as number[], high: [] as number[] }
    for (let seed = 1; seed <= 40; seed++) {
      const next = random(seed), about = (width: number) => width * (next() - 0.5)
      const things = Array.from({ length: 22 }, (_, i) => {
        const x = about(38), z = 25 + about(48), to: Vec2 = [x + about(30), z + about(30)]
        return i % 4 === 0 ? box(`b${i}`, [24, 1, 2], [x, 2 + 3 * next(), z], { yaw: 180 * next() })
          : i % 4 === 1 ? box(`l${i}`, [12, 14, 1], [x, 4, z], { rotation: euler(20, 180 * next(), 0) })
            : wall(`w${i}`, [x, z], to)
      })
      for (const { code, message } of lint(hall(things, start(0, -40)))) {
        const [, size, way] = /is ([\d.e-]+) cm (wide|high)/.exec(code === 'TM416' ? message : '') ?? []
        if (way) sizes[way as 'wide' | 'high'].push(Number(size))
      }
    }
    expect([sizes.wide.length > 10, sizes.high.length > 10]).toEqual([true, true])
    expect(sizes.wide.filter(size => size < 0.49 || size >= 1.04)).toEqual([])
    expect(sizes.high.filter(size => size < 1 || size >= 4.17)).toEqual([])
  })

  it('takes a kerb and a plinth for walls, not for steps', () => {
    expect(codes(lint(hall([box('kerb', [30, 1, 1], [0, 0.5, -20])])))).toEqual([])
    const plinth = [box('plinth', [30, 1, 3], [0, 0.5, -20]), box('onIt', [30, 9, 1], [0, 5.5, -20])]
    expect(codes(lint(hall(plinth)))).toEqual([])
    expect(codes(lint(hall([box('crate', [6, 5, 6], [0, 2.5, -20])])))).toEqual([])
  })

  it('tells of a step too high, whatever else is wrong in the world', () => {
    // A podium across the hall with a higher block behind it, and at the other end a doorway to a zone
    const scene = (doorway: number): SceneParts => ({
      ...goal([0, 5, -45], [40, 10, 10]), primitives: [
        floor('ground', [-20, -50], [20, 35]), ...room('hall', [-20, -50], [20, 50]),
        wall('left', [-20, -30], [-doorway / 2, -30]), wall('right', [doorway / 2, -30], [20, -30]),
        box('podium', [40, 0.5, 20], [0, 0.25, 35]), box('block', [40, 0.7, 5], [0, 0.35, 47.5]),
      ],
    })
    expect(codes(lint(scene(3)))).toEqual(['TM415'])
    expect(codes(lint(scene(1)))).toEqual(['TM413', 'TM416', 'TM415'])
  })

  it('takes a platform of several pieces for the floor of the zone on it', () => {
    const tiles = [-7.5, -2.5, 2.5, 7.5].map((x, i) => box(`tile${i}`, [5, 5, 20], [x, 2.5, -35]))
    const found = lint(hall(tiles, goal([0, 10, -35], [20, 10, 20])))
    expect(found.map(d => [d.code, /No way leads there/.test(d.message)])).toEqual([['TM413', true]])
  })

  it('knows that a second spawn leads to a second room', () => {
    const rooms = (spawns: SceneParts['spawns']) => lint({
      fall: 'none', spawns, zones: { there: zone([30, 5, 0], [10, 10, 10]) }, primitives: [
        floor('ground', [-20, -20], [40, 20]), ...room('home', [-20, -20], [0, 20]),
        ...room('away', [10, -20], [40, 20]),
      ],
    })
    expect(codes(rooms({ start: spawn(-10, 0) }))).toEqual(['TM413'])
    expect(codes(rooms({ start: spawn(-10, 0), second: spawn(20, 0) }))).toEqual([])
  })

  it('reports faces that flicker only where the animal sees them', () => {
    const materials = { ...RED, blue: material({ color: '#0000ff' }) }
    const textures: SceneParts['textures'] = { stripes: { image: 'a.png', period: [2, 2], filter: 'trilinear' } }
    /** Two slabs 4 cm long whose middles are `apart`, and perhaps something else. */
    const slabs = (apart: number, z: number, looks: [string, string], more: SceneParts['primitives'] = []) => [
      box('one', [4, 6, 1], [0, 3, z], { material: looks[0] }),
      box('two', [4, 6, 1], [apart, 3, z], { material: looks[1] }), ...more,
    ]
    // Two walls run into one another: both long faces are shared; the tops are above the eye
    expect(codes(lint(hall(slabs(2, -20, ['red', 'blue']), { materials })))).toEqual(['TM418'])
    // Behind the end wall nobody sees them
    expect(codes(lint(hall(slabs(2, -60, ['red', 'blue']), { materials })))).toEqual([])
    // Alike and plain, nobody can tell which is drawn; with a texture one can
    const alike = (texture: string | null) => codes(lint(hall(slabs(2, -20, ['m', 'm']),
      { materials: { m: material({ texture }) }, textures: texture ? textures : {} })))
    expect([alike(null), alike('stripes')]).toEqual([[], ['TM418']])
    // Back to back, or side by side without overlapping, faces do not fight
    const behind = box('three', [4, 6, 1], [0, 3, -19])
    expect(codes(lint(hall(slabs(4, -20, ['red', 'blue'], [behind]), { materials })))).toEqual([])
    // The round top of a drum below the eye, and a panel lying at its height
    const drum = cylinder('drum', 3, 3, [0, 1.5, -20])
    const mark = plane('mark', [2, 2], [0, 3, -20], { rotation: euler(-90, 0, 0), material: 'red' })
    expect(codes(lint(hall([drum, mark], { materials: RED })))).toEqual(['TM418'])
  })

  it('lets the sky and a material of its own light do without lamps', () => {
    const post = (look: Parameters<typeof material>[0], skybox: SceneParts['skybox'] = null) => codes(lint(hall(
      [box('post', [2, 6, 2], [5, 3, 5], { material: 'm' })], { materials: { m: material(look) }, skybox })))
    expect(post({ shading: 'standard' }, { image: 'sky.exr', lighting: false })).toEqual(['TM501'])
    expect(post({ shading: 'standard' }, { image: 'sky.exr', lighting: true })).toEqual([])
    expect(post({ shading: 'lambert' }, { image: 'sky.exr', lighting: true })).toEqual(['TM501'])
    expect(post({ shading: 'lambert', emissive: '#404040' })).toEqual([])
  })

  it('does not guess about ways while a spawn is broken', () => {
    const parts = hall([wall('across', [-20, -30], [20, -30])], goal([0, 5, -45], [40, 10, 10]))
    expect(codes(lint(parts))).toEqual(['TM413'])
    expect(codes(lint({ ...parts, ...start(-19.9, 0) }))).toEqual(['TM410'])
    expect(lintScene({ ir: null, sources: {} }, DEFAULT_RIG)).toEqual([])
  })

  it('goes by the rig: a slower one skips nothing, a higher eye needs more room', () => {
    const thin = compiled(hall([], goal([0, 5, -20], [40, 10, 5])))
    expect(codes(lintScene(thin, DEFAULT_RIG))).toEqual(['TM412'])
    expect(codes(lintScene(thin, rigFacts({ maxSpeed: 90 })))).toEqual([])
    expect(codes(lintScene(thin, rigFacts({ samplePeriodS: 0.004 })))).toEqual([])
    const low = compiled(beyond(4, [box('lintel', [4, 6, 1], [0, 7.5, -30])]))
    expect(codes(lintScene(low, DEFAULT_RIG))).toEqual([])
    expect(codes(lintScene(low, rigFacts({ eyeHeight: 4.5 })))).toEqual(['TM413', 'TM416'])
  })

  it('survives a solid of every kind, turned every way', () => {
    const things = [
      box('tilted', [8, 6, 1], [5, 3, 5], { rotation: euler(40, 20, 0) }),
      box('onSide', [6, 1, 6], [-8, 3, 5], { rotation: turn(0, 90) }),
      cylinder('log', 1, 8, [-8, 1, -20], { rotation: euler(0, 40, 90) }),
      cylinder('mast', 1, 9, [8, 4, -20], { rotation: turn(2, 45) }), sphere('ball', 3, [0, 2, 30]),
    ]
    expect(codes(lint(hall(things)))).toEqual([])
  })
})

// ---- real files, compiled ----

const RAPIER_VERSION = '0.14.0'
/** Everything wrong with a file: what the compiler finds and what the checks find in each of its worlds. */
function check(file: ExperimentFile): Diagnostic[] {
  const result = compileExperiment(file, { rapierVersion: RAPIER_VERSION })
  return [...result.diagnostics, ...Object.values(result.worlds).flatMap(world => lintScene(world, DEFAULT_RIG))]
}

/** The hall as a file, its numbers `scale` times as large. */
const hallFile = (
  more: World['objects'], rest: Partial<World> = {}, scale = 1, length: LengthUnit = 'cm',
): ExperimentFile => {
  const s = (v: number) => v * scale
  const side = (id: string, [x0, z0]: Vec2, [x1, z1]: Vec2): World['objects'][number] =>
    ({ type: 'wall', id, from: [s(x0), s(z0)], to: [s(x1), s(z1)], height: s(10), thickness: s(1) })
  const main: World = {
    fall: 'none', objects: [
      { type: 'box', id: 'ground', size: [s(40), s(1), s(100)], position: [0, s(-0.5), 0] },
      side('west', [-20.5, -50], [-20.5, 50]), side('east', [20.5, 50], [20.5, -50]),
      side('north', [-21, -50.5], [21, -50.5]), side('south', [21, 50.5], [-21, 50.5]), ...more,
    ],
    spawns: { start: { position: [0, 0, 0] } }, ...rest,
  }
  return {
    format: 'three-maze-experiment', version: '1.0', units: { length }, worlds: { main }, initialWorld: 'main',
  }
}
const platform = (scale = 1): World['objects'] =>
  [{ type: 'box', id: 'platform', size: [10 * scale, 5 * scale, 10 * scale], position: [0, 2.5 * scale, 0] }]
const startAt = (...position: Vec3): Partial<World> => ({ spawns: { start: { position } } })
const goalAt = (position: Vec3, size: Vec3): Partial<World> => ({ zones: { goal: { position, size } } })
const ball = (id: string): World['objects'][number] => ({ type: 'sphere', id, radius: 2, position: [5, 3, 5] })

describe('repairs', () => {
  const broken: Array<[string, ExperimentFile, string, unknown?]> = [
    ['lifts a start onto the platform it is in', hallFile(platform()), 'TM410', 5],
    ['the same in millimetres', hallFile(platform(10), {}, 10, 'mm'), 'TM410', 50],
    ['the same in metres', hallFile(platform(0.01), {}, 0.01, 'm'), 'TM410', 0.05],
    ['puts a floating start on the floor', hallFile([], startAt(0, 2, 0)), 'TM410', 0],
    ['moves a start off a wall', hallFile([], startAt(19.8, 0, 7)), 'TM410', 19.48],
    ['moves a start out of a corner', hallFile([], startAt(-19.7, 0, -49.9)), 'TM410', -19.48],
    ['raises a flat zone', hallFile([], goalAt([0, 0.5, -30], [40, 1, 20])), 'TM411', 1.15],
    ['lowers a zone', hallFile([], goalAt([0, 80, -300], [400, 100, 200]), 10, 'mm'), 'TM411', 50],
    ['lowers a zone that reaches into the walls', hallFile([], goalAt([0, 8, -30], [42, 10, 20])), 'TM411', 5],
    ['moves a panel off a wall', hallFile(
      [{ type: 'plane', id: 'cue', size: [8, 6], position: [-20, 5, 0], yaw: 90, material: 'red' }],
      { materials: { red: { color: '#ff0000' } } }), 'TM418', [-19.9, 5, 0]],
    ['removes the second of two alike', hallFile([ball('one'), ball('two')]), 'TM419'],
    ['removes a material nothing uses', hallFile([], { materials: { old: { color: '#123456' } } }), 'TM503'],
    ['removes a texture nothing shows', hallFile([], { textures: { old: { image: 'assets/old.png' } } }), 'TM503'],
    ['reads numbers in cm that were called metres', hallFile([], {}, 1, 'm'), 'TM701', 'cm'],
  ]

  it.each(broken)('%s', (_, before, code, value) => {
    // Read as metres, the slabs are also too large for the partitioner (TM404), until the unit is right
    const found = check(before).filter(d => d.code !== 'TM404')
    expect(codes(found)).toEqual([code])
    const { fix } = found[0]!
    expect(fix).toBeDefined()
    if (value !== undefined) expect('value' in fix!.patch[0]! && fix!.patch[0]!.value).toEqual(value)
    const after = applyPatch(structuredClone(before), fix!.patch)
    expect(check(after)).toEqual([])
  })

  it('offers none where there is more than one right answer, or none', () => {
    // Two floors at different heights under one zone
    const low: World['objects'] = [{ type: 'box', id: 'low', size: [10, 0.28, 10], position: [0, 0.14, -30] }]
    const twoFloors = hallFile(low, goalAt([0, 0.4, -30], [40, 0.8, 20]))
    expect(check(twoFloors).map(d => [d.code, d.fix])).toEqual([['TM411', undefined]])
    // A start in a slot too narrow for the agent, and one under a roof on the platform it is in
    const slot: World['objects'] = [-0.95, 0.95].map((x, i) =>
      ({ type: 'box', id: `side${i}`, size: [1, 8, 30], position: [x, 4, 0] }))
    expect(check(hallFile(slot)).map(d => [d.code, d.fix])).toEqual([['TM410', undefined]])
    const roof: World['objects'] = [{ type: 'box', id: 'roof', size: [10, 1, 10], position: [0, 7.5, 0] }]
    expect(check(hallFile([...platform(), ...roof])).map(d => [d.code, d.fix])).toEqual([['TM410', undefined]])
  })

  it('leaves a texture alone as long as an unused material may still name it', () => {
    const looks = hallFile([], {
      materials: { old: { texture: 'stripes' } }, textures: { stripes: { image: 'assets/a.png' } },
    })
    expect(check(looks).map(d => [d.message, !!d.fix]))
      .toEqual([['No object uses material "old".', true], ['No object shows texture "stripes".', false]])
    const once = applyPatch(structuredClone(looks), check(looks)[0]!.fix!.patch)
    expect(check(applyPatch(once, check(once)[0]!.fix!.patch))).toEqual([])
  })

  it('tells sizes in the wrong unit, and leaves unusual ones alone', () => {
    const advice = (scale: number, unit: LengthUnit) => check(hallFile([], {}, scale, unit))
      .filter(d => d.code === 'TM701').map(d => d.fix!.patch[0]!).map(op => 'value' in op && op.value)
    // The numbers of a hall in mm, cm and m, each called every other unit
    expect([advice(10, 'cm'), advice(10, 'm')]).toEqual([['mm'], ['mm']])
    expect([advice(1, 'mm'), advice(1, 'm')]).toEqual([['cm'], ['cm']])
    expect([advice(0.01, 'cm'), advice(0.01, 'mm')]).toEqual([['m'], ['m']])
    expect([advice(10, 'mm'), advice(1, 'cm'), advice(0.01, 'm')]).toEqual([[], [], []])
    expect([advice(3, 'cm'), advice(0.5, 'cm')]).toEqual([[], []])
  })

  it('tells it of mazes whose walls have the usual thickness, which is 1 cm in every unit', () => {
    for (const { id } of GENERATORS.filter(({ kind }) => kind === 'maze')) {
      const file = generateExperiment(id)
      const told = (['mm', 'm'] as const).map((unit) => {
        file.units.length = unit
        const [first] = check(file).filter(({ severity }) => severity === 'warning')
        return first?.code === 'TM701' ? first.fix!.patch.map(op => 'value' in op && op.value) : null
      })
      // A maze with wide corridors keeps room for the animal at a tenth of its size: then that may be meant
      expect(told, id).toEqual([['plusMaze', 'radialArm'].includes(id) ? null : ['cm'], ['cm']])
    }
    // An arena with nothing but a low rim round it may well be meant
    const arena = (length: LengthUnit, scale: number) => {
      const file = hallFile([], {}, scale, length)
      for (const node of file.worlds.main!.objects) {
        if (node.type !== 'wall') continue
        node.height = scale
        delete node.thickness
      }
      return check(file)
    }
    expect([arena('cm', 1), arena('mm', 10)].map(codes)).toEqual([[], []])
  })
})

describe('good scenes', () => {
  const adr = readFileSync(path.join(REPO_ROOT, 'docs/adr/0005-experiment-file-format.md'), 'utf8')
  const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(adr)![1]!) as ExperimentFile

  it("finds nothing in ADR-0005's example, in any unit", () => {
    expect(check(example)).toEqual([])
  })

  it('finds in the shipped mazes what is wrong with them and nothing else', () => {
    const found = Object.fromEntries(shippedMazes().map((maze) => {
      const { file: migrated } = migrateV0(readMaze(maze), { units: 'cm' })
      return [maze.name, check(migrated!).map(d => `${d.code} ${d.message}`)]
    }))
    const open = [expect.stringMatching(/^TM414 .*"mainFloor", "frontBlueFloor" and "backBlueFloor": 480 cm/)]
    expect(found).toEqual({
      // A floor without walls; its start stands beside the ball that hangs over the origin
      Example01: [expect.stringMatching(/^TM414 .*"floor": 40 cm/)],
      Hallway01: [], Hallway02: open, Hallway04: [], HallwaySerialMigrated: [], Hallway_fog: open,
    })
  })

  it.each(GENERATORS.map(({ id }) => id))('finds nothing in the generated %s', (id) => {
    expect(check(generateExperiment(id))).toEqual([])
  })
})
