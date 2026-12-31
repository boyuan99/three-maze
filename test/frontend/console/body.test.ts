// The animal's body (src/console/body.ts) in the real physics engine. At ordinary speed it moves to the last bit as the
// engine alone moved it in every session so far; and it gets through no wall at any speed, angle or frame rate.
import RAPIER from '@dimforge/rapier3d-compat'
import type { Vector } from '@dimforge/rapier3d-compat'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Euler, Quaternion, Vector3 } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { v0Physics } from '../../../src/compat/v0/index.ts'
import type { V0Object, V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { createBody } from '../../../src/console/body.ts'
import type { AnimalBody } from '../../../src/console/body.ts'
import { allMazes, readMaze, REPO_ROOT } from '../v0Reference/harness.ts'
import type { LoaderRecord } from '../v0Reference/harness.ts'

beforeAll(() => RAPIER.init())

type Body = Pick<AnimalBody, 'place' | 'run' | 'step' | 'put' | 'free'>

/** The world that v0.3's own code gave the engine (v0Reference/golden), and the engine alone in it */
function engineAlone(name: string): Body {
  const file = path.join(REPO_ROOT, 'test', 'frontend', 'v0Reference', 'golden', `${name}.json`)
  const { gravity, bodies, colliders } = (JSON.parse(readFileSync(file, 'utf8')) as LoaderRecord).physics
  const vector = ([x, y, z]: number[]): Vector => ({ x: x!, y: y!, z: z! })
  const world = new RAPIER.World(vector(gravity))
  const made = bodies.map(({ type, translation, linearDamping, angularDamping }) => {
    const { x, y, z } = vector(translation), description = type === 'Dynamic' ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed()
    return world.createRigidBody(description.setTranslation(x, y, z).setLinearDamping(linearDamping).setAngularDamping(angularDamping))
  })
  for (const { body, shape, friction, restitution } of colliders) {
    const { type, halfExtents, radius, halfHeight } = shape as { type: string, halfExtents: number[], radius: number, halfHeight: number }
    const description = type === 'Cuboid' ? RAPIER.ColliderDesc.cuboid(...halfExtents as [number, number, number])
      : type === 'Ball' ? RAPIER.ColliderDesc.ball(radius) : RAPIER.ColliderDesc.cylinder(halfHeight, radius)
    world.createCollider(description.setRestitution(restitution).setFriction(friction), made[body])
  }
  const animal = made.at(-1)!
  return {
    get place() { return animal.translation() },
    run: ({ x, z }) => animal.setLinvel({ x: x!, y: animal.linvel().y, z: z! }, true),
    step: () => world.step(),
    put(place) {
      animal.setTranslation(place, true)
      animal.setLinvel({ x: 0, y: 0, z: 0 }, true)
    },
    free: () => world.free()
  }
}

/** Numbers from 0 to 1, the same in every run (mulberry32) */
const numbers = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
}

const RATES = [30, 60, 75, 120, 144]
interface Run { from: readonly [x: number, z: number], heading: number, speed: number, hz: number, seconds: number, turn?: () => number }

/** A run as a session makes it: 20 samples a second, a step of the engine for each frame. Gives the places */
function go(bodies: readonly Body[], { from: [x, z], heading, speed, hz, seconds, turn }: Run): Vector[][] {
  for (const body of bodies) body.put({ x, y: 0.5, z })
  const places: Vector[][] = bodies.map(() => [])
  for (let frame = 0, due = 0; frame < hz * seconds; frame++) {
    if (frame / hz >= due) {
      due += 0.05
      heading += turn?.() ?? 0
      for (const body of bodies) body.run({ x: -speed * Math.sin(heading), y: null, z: -speed * Math.cos(heading) })
    }
    bodies.forEach((body, i) => {
      body.step()
      places[i]!.push(body.place)
    })
  }
  return places
}

/** How far a place is from the nearest solid, as it is drawn, cm; below 0 inside */
function apart(maze: V0SceneConfig, { x, y, z }: Vector): number {
  return Math.min(...v0Physics(maze).solids.filter(({ body }) => body === 'fixed').map(({ shape, position, meshRotation }) => {
    const at = new Vector3(x, y, z).sub(new Vector3(...position)).applyQuaternion(new Quaternion().setFromEuler(new Euler(...meshRotation)).invert())
    if (shape.kind === 'ball') return at.length() - shape.radius
    const off = shape.kind === 'cuboid' ? at.toArray().map((v, axis) => Math.abs(v) - shape.halfExtents[axis]!)
      : [Math.hypot(at.x, at.z) - shape.radius, Math.abs(at.y) - shape.halfHeight]
    return Math.max(...off) <= 0 ? Math.max(...off) : Math.hypot(...off.map(v => Math.max(v, 0)))
  }))
}

const mazes = new Map(allMazes().map(maze => [maze.name, readMaze(maze)]))
const SHIPPED = ['Example01', 'Hallway01', 'Hallway02', 'Hallway04', 'HallwaySerialMigrated', 'Hallway_fog', 'LCorridor']
/** Where the middle of the animal may be, in the mazes that have walls all round */
const CLOSED: Record<string, (x: number, z: number) => boolean> = {
  Hallway01: (x, z) => Math.abs(x) < 10 && Math.abs(z) < 100,
  Hallway04: (x, z) => Math.abs(x) < 20 && Math.abs(z) < 100,
  HallwaySerialMigrated: (x, z) => Math.abs(x) < 10 && Math.abs(z) < 100,
  LCorridor: (x, z) => x > -10 && z > -80 && (x < 10 ? z < 10 : x < 70 && z < -60)
}

describe('at ordinary speed', () => {
  // From where a run soon gets to a wall, or to the edge of a maze without walls
  it.each(SHIPPED)('it moves in %s as the engine alone, to the last bit', async (name) => {
    const maze = mazes.get(name)!, next = numbers(name.length)
    const bodies = [engineAlone(name), await createBody(maze)] as const
    const width = name === 'Example01' ? 4 : /01|Migrated|LC/.test(name) ? 9 : 19
    let touched = 0
    for (let i = 0; i < 40; i++) {
      const [alone, own] = go(bodies, {
        from: [(next() < 0.5 ? -1 : 1) * (width - 2 * next()), name === 'Example01' ? 4 * next() : -4 - 60 * next()],
        heading: 2 * Math.PI * next(), speed: 10 + 35 * next(), hz: RATES[i % 5]!, seconds: 1.5, turn: i % 3 ? () => next() - 0.5 : undefined
      })
      expect(own, `run ${i}`).toEqual(alone)
      if (alone!.some(place => apart(maze, place) < 0.3)) touched++
    }
    // Deep enough in a wall for the body to look after itself
    if (CLOSED[name]) expect(touched).toBeGreaterThan(5)
    for (const body of bodies) body.free()
  })
})

// Three walls meet there, and the engine needs some steps to get the ball out of all of them
it('and a little faster, in a corner that the engine alone holds it in', async () => {
  for (const [heading, speed, hz] of [[-0.2, 50, 144], [-0.2, 55, 60], [-0.5, 55, 30], [-0.5, 60, 30]] as const) {
    const bodies = [engineAlone('HallwaySerialMigrated'), await createBody(mazes.get('HallwaySerialMigrated')!)] as const
    const [alone, own] = go(bodies, { from: [7, -70], heading, speed, hz, seconds: 40 / speed * 60 / hz })
    expect(own).toEqual(alone)
    for (const body of bodies) body.free()
  }
})

// The middle of the ball gets into the wall there, and the engine alone gets it out again within three steps
it.each([
  ['Hallway04', [17.7, -69.91], -1.52, 39, 144], ['Hallway04', [16.6, -69.38], -1.37, 33, 144],
  ['Hallway01', [6.6, -69.72], -1.47, 34, 75], ['Hallway01', [7.1, -69.73], -1.47, 34, 144]
] as const)('and where two pieces of a wall of %s meet, from %j', async (name, from, heading, speed, hz) => {
  const maze = mazes.get(name)!, bodies = [engineAlone(name), await createBody(maze)] as const
  const [alone, own] = go(bodies, { from, heading, speed, hz, seconds: 0.5 })
  expect(own).toEqual(alone)
  expect(alone!.some(place => apart(maze, place) < 0)).toBe(true)
  for (const body of bodies) body.free()
})

it('gets up stairs, and stands wherever it is put', async () => {
  const body = await createBody({
    objects: Array.from({ length: 12 }, (_, i): V0Object => ({
      geometry: { type: 'box', width: 20, height: 5, depth: i < 11 ? 10 : 200 }, position: { y: 0.3 * i - 2.5, z: i < 11 ? -10 * i : -205 }, physics: { enabled: true }
    }))
  })
  for (const speed of [20, 40, 60]) {
    go([body], { from: [0, 0], heading: 0, speed, hz: 60, seconds: 180 / speed })
    expect(body.place.y, `${speed} cm/s`).toBeGreaterThan(3.5)
  }
  // On the floor at the bottom, and then on the one at the top, also beside its edge
  for (const x of [0, 9.8]) {
    body.put({ x: 0, y: 0.5, z: 0 })
    body.step()
    body.put({ x, y: 5, z: -150 })
    for (let step = 0; step < 60; step++) body.step()
    expect(Math.hypot(body.place.x - x, body.place.y - 3.8)).toBeLessThan(0.2)
  }
  body.free()
})

it('looks for walls between its steps as well if the maze asks for it, as those of the scene designer do, and only then', async () => {
  const maze = mazes.get('Hallway04')!, run: Run = { from: [0, -97.3], heading: 0, speed: 60, hz: 60, seconds: 0.2 }
  const [plain, asked] = [await createBody(maze), await createBody({ ...maze, _ccd: true })].map((body) => {
    const [places] = go([body], run)
    body.free()
    return Math.min(...places!.map(place => apart(maze, { ...place, y: 1 })))
  })
  expect(plain).toBeLessThan(0)
  expect(asked).toBeGreaterThan(0.4)
})

it('gets up a ramp that the engine gets it up, however steep it is', async () => {
  const angle = Math.PI / 3, up = 40 * Math.sin(angle), body = await createBody({
    objects: [
      { geometry: { type: 'box', width: 20, height: 1, depth: 30 }, position: { y: -0.5, z: 5 }, physics: { enabled: true } },
      // Its top begins where the floor ends
      { geometry: { type: 'box', width: 20, height: 1, depth: 40 }, position: { y: up / 2 - 0.25, z: -20 - 0.5 * up / 40 }, rotation: { x: angle }, physics: { enabled: true } }
    ]
  })
  go([body], { from: [0, 0], heading: 0, speed: 60, hz: 60, seconds: 1 })
  expect(body.place.y).toBeGreaterThan(15)
  body.free()
})

describe('no wall lets it through', () => {
  /** The runs that end where the animal may not be, or in a wall, or in which its middle is in one for long. It has a second to come to rest */
  function lost(name: string, body: Body, runs: readonly Run[]): Run[] {
    return runs.filter((run) => {
      const places = go([body], run)[0]!, isIn = places.map(place => place.y > 0 && apart(mazes.get(name)!, place) < 0)
      if (isIn.some((_, step) => step > 12 && isIn.slice(step - 12, step + 1).every(Boolean))) return true
      for (let step = 0; step < 60; step++) {
        if (step % 3 === 0) body.run({ x: 0, y: null, z: 0 })
        body.step()
      }
      const { x, y, z } = body.place
      // The faster it runs, the deeper the engine lets it sink into the floor: at 100 cm/s its middle is at 0.15
      return !CLOSED[name]!(x, z) || apart(mazes.get(name)!, { x, y, z }) < 0.4 || places.some(place => place.y < -0.5)
    })
  }

  /** Runs from about here at every speed and frame rate, each time a little farther, so that a step ends anywhere at the wall */
  const from = (x: number, z: number, heading: number, seconds = 0.4): Run[] => [50, 60, 80, 100, 150].flatMap(speed =>
    [30, 60, 144].flatMap(hz => [0, 1, 2, 3, 4].map((i): Run => {
      const back = (i / 5) * speed / 60
      return { from: [x + back * Math.sin(heading), z + back * Math.cos(heading)], heading, speed, hz, seconds }
    })))
  const LEFT = Math.PI / 2

  it.each<[string, string, Run[]]>([
    ['head-on, a wall 1 cm thick', 'Hallway01', from(3, -97, 0)],
    ['head-on, a wall 3 cm thick', 'LCorridor', from(3, -77, 0)],
    ['at an angle', 'Hallway04', [...from(5, -97, 0.6), ...from(-17, 20, LEFT - 0.5)]],
    ['into a corner', 'Hallway01', [...from(-8, -98, LEFT / 2), ...from(7, 97, -LEFT * 1.6)]],
    ['into a corner of walls 3 cm thick', 'LCorridor', [...from(-8, 8, LEFT * 1.5), ...from(68, -78, -LEFT / 2)]],
    ['for long into a corner of walls 3 cm thick', 'LCorridor', [...from(8, 8, 2.5, 1.5), ...from(8, 8, 2.7, 1.5), ...from(68, -78, -0.6, 1.5)]],
    ['where two pieces of a wall meet', 'HallwaySerialMigrated', [...from(-8, 0, LEFT), ...from(-8.5, 99.7, LEFT)]],
    ['exactly where two pieces of a wall meet', 'Hallway01', [...from(-8, -70, LEFT), ...from(8, 70, -LEFT)]],
    ['at the end of a wall', 'LCorridor', [...from(8, -59.8, -LEFT, 0.2), ...from(8, -59.4, -LEFT, 0.2), ...from(20, -62, LEFT + 0.6, 0.15)]],
    ['along a wall into the next', 'Hallway01', from(9.4, -92, -0.3)]
  ])('%s (%s)', async (_what, name, runs) => {
    const body = await createBody(mazes.get(name)!), alone = engineAlone(name)
    expect(lost(name, body, runs)).toEqual([])
    // Which the engine alone does not manage
    expect(lost(name, alone, runs).length).toBeGreaterThan(runs.length / 50)
    body.free()
    alone.free()
  })

  it.each(Object.keys(CLOSED))('however an animal runs about in %s', async (name) => {
    const body = await createBody(mazes.get(name)!), next = numbers(7), inside = CLOSED[name]!
    const start = (): [number, number] => {
      for (;;) {
        const [x, z] = [80 * next() - 11, 200 * next() - 100]
        if (inside(x, z) && apart(mazes.get(name)!, { x, y: 0.5, z }) > 0.45) return [x, z]
      }
    }
    const runs = Array.from({ length: 40 }, (_, i): Run => ({
      from: start(), heading: 2 * Math.PI * next(), speed: 50 + 100 * next(), hz: RATES[i % 5]!, seconds: 2, turn: i % 2 ? () => next() - 0.5 : undefined
    }))
    expect(lost(name, body, runs)).toEqual([])
    body.free()
  })

  /** Two walls with this much between them, across the way of the animal */
  const gate = (gap: number, thickness: number): V0SceneConfig => ({
    objects: [
      { geometry: { type: 'box', width: 40, height: 1, depth: 40 }, position: { y: -0.5 }, physics: { enabled: true } },
      ...[-1, 1].map((side): V0Object => ({
        geometry: { type: 'box', width: 15, height: 10, depth: thickness }, position: { x: side * (7.5 + gap / 2), y: 5, z: -5 }, physics: { enabled: true }
      }))
    ]
  })

  it('not even a thin one, nor a gap that holds a slow animal', async () => {
    for (const [gap, thickness] of [[0, 0.1], [0.3, 1], [0.5, 0.2]] as const) {
      const body = await createBody(gate(gap, thickness))
      for (const run of [...from(0, -3, 0, 0.2), ...from(0.2, -3, 0.1, 0.2)]) {
        go([body], run)
        for (let step = 0; step < 12; step++) body.step() // at that speed it can be in the wall for a moment
        expect(body.place.z, JSON.stringify({ gap, thickness, ...run })).toBeGreaterThan(-5)
      }
      body.free()
    }
  })

  it('nor a wall 1.5 cm high, though a fast ball climbs what it runs against', async () => {
    const body = await createBody({
      objects: [
        { geometry: { type: 'box', width: 100, height: 1, depth: 100 }, position: { y: -0.5 }, physics: { enabled: true } },
        { geometry: { type: 'box', width: 100, height: 1.5, depth: 1 }, position: { y: 0.75, z: -20.5 }, physics: { enabled: true } }
      ]
    })
    let highest = 0
    for (const run of [...from(0, 20, 0), ...from(10, 20, 0.4)]) {
      const [places] = go([body], { ...run, seconds: 60 / run.speed * 60 / run.hz })
      highest = Math.max(highest, ...places!.map(({ y }) => y))
      for (let step = 0; step < 60; step++) {
        if (step % 3 === 0) body.run({ x: 0, y: null, z: 0 })
        body.step()
      }
      expect(body.place.z, JSON.stringify(run)).toBeGreaterThan(-20)
    }
    expect(highest).toBeGreaterThan(2)
    body.free()
  })

  it('but it glides along a wall, however fast it runs against it', async () => {
    const body = await createBody(mazes.get('Hallway04')!)
    for (const run of [0.3, 0.8, 1.1].flatMap(heading => from(-17, 60, heading))) {
      const [places] = go([body], run), first = places!.findIndex(({ x }) => x < -19), rest = places!.slice(first)
      expect(first, JSON.stringify(run)).toBeGreaterThan(-1)
      expect((rest[0]!.z - rest.at(-1)!.z) / (rest.length - 1) * 60, JSON.stringify(run)).toBeGreaterThan(0.6 * run.speed * Math.cos(run.heading))
    }
    // It gets to the wall so deep in the floor that the core touches that, too
    for (const [x, speed, hz] of [[-7.9, 120, 30], [-1.6, 150, 144], [-0.2, 150, 60], [0.5, 120, 60]] as const) {
      const [places] = go([body], { from: [x, 95], heading: 1.2, speed, hz, seconds: 0.6 })
      const steps = places!.slice(1).map(({ z }, i) => places![i]!.z - z)
      expect(steps.every((_, i) => Math.max(...steps.slice(i, i + 5)) > 0.1), JSON.stringify({ x, speed, hz })).toBe(true)
    }
    body.free()
  })

  it('nor two thin walls with less room between them than the ball needs', async () => {
    const wall = (z: number): V0Object => ({ geometry: { type: 'box', width: 40, height: 10, depth: 0.2 }, position: { y: 5, z }, physics: { enabled: true } })
    const body = await createBody({ objects: [{ geometry: { type: 'box', width: 40, height: 1, depth: 40 }, position: { y: -0.5 }, physics: { enabled: true } }, wall(-5), wall(-6)] })
    for (const run of from(0, -3, 0, 0.2)) {
      go([body], run)
      for (let step = 0; step < 12; step++) body.step()
      expect(body.place.z, JSON.stringify(run)).toBeGreaterThan(-5)
    }
    body.free()
  })

  /** A wall of two pieces that point at the animal, so that there is a notch between them; and three pillars side by side */
  const BEND: V0Object[] = [-1, 1].map(side => ({
    geometry: { type: 'box', width: 8.06, height: 10, depth: 1 }, position: { x: side * 4, y: 5, z: -5.5 }, rotation: { y: side * 0.1244 }, physics: { enabled: true }
  }))
  const PILLARS: V0Object[] = [-0.65, 0.65, 1.95].map(x => ({
    geometry: { type: 'cylinder', radiusTop: 0.6, radiusBottom: 0.6, height: 10 }, position: { x, y: 5, z: -5 }, physics: { enabled: true }
  }))

  it.each([
    ['the notch between two pieces of a wall', BEND, [[-0.04, -2.3, 36, 30], [0.03, -2.1, 40, 60], [-0.04, -2.4, 35, 60], [0, -2.2, 40, 144], [-0.03, -3, 95, 75]]],
    ['the slit between two pillars', PILLARS, [[0.17, -2.6, 71, 60], [-0.11, -2.9, 62, 60], [-0.02, -2.4, 77, 120], [-0.06, -2.2, 55, 30]]]
  ] as const)('nor does it stay in %s, when it runs on along the wall', async (_what, objects, runs) => {
    const floor: V0Object = { geometry: { type: 'box', width: 200, height: 1, depth: 200 }, position: { y: -0.5 }, physics: { enabled: true } }
    for (const [x, z, speed, hz] of runs) {
      const body = await createBody({ objects: [floor, ...objects] })
      let sample = 0
      const [places] = go([body], { from: [x, z], heading: 0, speed, hz, seconds: 1.4, turn: () => sample++ === 8 ? 1.2 : 0 })
      expect(places!.at(-1)!.x, JSON.stringify([x, z, speed, hz])).toBeLessThan(-3)
      body.free()
    }
  })

  it('and through an open door it gets', async () => {
    const body = await createBody(gate(3, 1))
    expect(go([body], { from: [0, -3], heading: 0, speed: 100, hz: 60, seconds: 0.2 })[0]!.at(-1)!.z).toBeLessThan(-15)
    body.free()
  })
})

describe('a turned wall', () => {
  /** A floor, and a wall across the way that is turned by some angle about the vertical axis */
  const turned = (angle: number): V0SceneConfig => ({
    objects: [
      { geometry: { type: 'box', width: 80, height: 1, depth: 80 }, position: { y: -0.5 }, physics: { enabled: true } },
      { geometry: { type: 'box', width: 40, height: 10, depth: 1 }, position: { y: 5, z: -10 }, rotation: { x: 0, y: angle, z: 0 }, physics: { enabled: true } }
    ]
  })

  it.each([0, 0.4, -0.7, 1.2])('holds the animal where it is drawn, and lets it glide along (turned by %f)', async (angle) => {
    const maze = turned(angle), body = await createBody(maze)
    for (const speed of [20, 40, 80, 150]) {
      const [places] = go([body], { from: [0, 0], heading: 0, speed, hz: 60, seconds: Math.min(1, 25 / speed) }), { x, z } = places!.at(-1)!
      // Behind the wall the sum changes its sign
      expect(places!.map(place => place.x * Math.sin(angle) + (place.z + 10) * Math.cos(angle)).every(before => before > 0)).toBe(true)
      expect(apart(maze, { x, y: 0.5, z })).toBeGreaterThan(0.15)
      if (angle) expect(Math.sign(x)).toBe(Math.sign(angle))
    }
    body.free()
  })

  it('is in none of the shipped mazes, whose solids stand as they always did', () => {
    const isTurned = ({ meshRotation }: { meshRotation: readonly number[] }) => meshRotation.some(Boolean)
    expect(SHIPPED.filter(name => v0Physics(mazes.get(name)!).solids.some(isTurned))).toEqual([])
    expect([...mazes.keys()].filter(name => SHIPPED.includes(name))).toHaveLength(SHIPPED.length)
  })
})

it.each([[45, 0], [80, 0], [100, 0.4], [150, -0.5]])('falls off an open edge as with the engine alone, at %i cm/s (turned by %f)', async (speed, turn) => {
  const bodies = [engineAlone('Hallway02'), await createBody(mazes.get('Hallway02')!)] as const
  for (const x of [-15, -14.6, -14.2, -13.8, -13.4]) {
    for (const hz of [30, 60, 144]) {
      const [alone, own] = go(bodies, { from: [x, 0], heading: -Math.PI / 2 + turn, speed, hz, seconds: 60 / speed * 60 / hz })
      expect(own).toEqual(alone)
      expect(bodies[1].place.y).toBeLessThan(-1)
    }
  }
  for (const body of bodies) body.free()
})

it('stands still where it is put, and falls where no floor is', async () => {
  const body = await createBody(mazes.get('Hallway02')!)
  body.run({ x: 5, y: null, z: -40 })
  for (let step = 0; step < 30; step++) body.step()
  body.put({ x: 0, y: 2, z: 0 })
  const { x, y, z } = body.place
  expect([x, y, z]).toEqual([0, 2, 0])
  go([body], { from: [19, 0], heading: -Math.PI / 2, speed: 40, hz: 60, seconds: 0.5 })
  expect(body.place.y).toBeLessThan(-5)
  body.free()
})
