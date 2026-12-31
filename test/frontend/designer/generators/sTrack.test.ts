// The S-shaped track (src/designer/generators/mazes/sTrack.ts): that its values are the lengths one measures in
// it, that no combination of them gives a file with an error or a warning, what it says about values that do
// not fit, that both bends are equally dark, and that the scene designer's walker runs it from end to end in
// every form, there and back as well. The walls themselves are measured in ./bends.test.ts, and
// ./generators.test.ts proves of this generator what it proves of all.
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_RIG, lintScene } from '../../../../src/designer/analysis/index.ts'
import { placeOn, seenFrom } from '../../../../src/designer/generators/bends.ts'
import type { Way } from '../../../../src/designer/generators/bends.ts'
import { checkParameters, generatorById, renderPattern } from '../../../../src/designer/generators/index.ts'
import type { ParameterValues, PatternSpec } from '../../../../src/designer/generators/index.ts'
import { createRandom } from '../../../../src/designer/generators/random.ts'
import { createTrialRun } from '../../../../src/designer/walk/trialRun.ts'
import { createWalker, DEFAULT_WALKER } from '../../../../src/designer/walk/walker.ts'
import { maze, PERIOD_S, RAPIER, walk, waysOf } from '../walk/fixture.ts'
import { clearance, footprints, obstacles, widthAt } from './plan.ts'
import type { Point } from './plan.ts'

beforeAll(() => RAPIER.init())

const track = generatorById('sTrack')
const build = (values: ParameterValues = {}) => track.build(values)
const texts = (values: ParameterValues) => build(values).dimensions.map(d => d.text)
/** What it says about its values, but for the length of the way. */
const remarks = (values: ParameterValues) => build(values).notes.slice(1)
/** Where the start and the goal are, [x, z]. */
function ends(values: ParameterValues = {}): { start: Point, goal: Point } {
  const { spawns: { start }, zones: { goal } } = build(values)
  const [a, b] = [start!.position, goal!.position]
  return { start: [a[0], a[2]], goal: [b[0], b[2]] }
}

describe('the folded track', () => {
  it('is the letter S by itself: three lanes, round to the left and then to the right', () => {
    const plan = obstacles(footprints(maze('sTrack').ir!)), { start: [x, z], goal } = ends()
    // To the east, and 5 cm off the wall behind the start; round the bend the way is 30 cm farther north
    expect(build().spawns.start!.heading).toBe(-90)
    expect(clearance(plan, [x, z], 90)).toBeCloseTo(5, 3)
    for (const [lane, heading] of [[0, -90], [30, 90], [60, -90]] as const) {
      expect(widthAt(plan, [x + 25, z - lane], heading), `lane at ${lane}`).toBeCloseTo(10, 3)
      // Straight on from the middle of a lane: 30 cm to its end, and there a wall, or a bend 20 cm wide at its outside
      const beyond = clearance(plan, [x + 25, z - lane], heading) - 30
      expect(Math.abs(beyond - (lane === 60 ? 0 : Math.sqrt(20 ** 2 - 15 ** 2))), `lane at ${lane}`).toBeLessThan(0.08)
    }
    // The goal zone, 10 cm long, ends at the wall over the first bend
    expect(goal).toEqual([x + 50, z - 60])
    expect(build().notes).toEqual(['From end wall to end wall the way is 274.2 cm long, measured in the middle.'])
  })

  it('has as many lanes as bends and one more, the other way round if one likes', () => {
    for (const bends of [1, 2, 5, 10]) {
      const left = ends({ bends, radius: 9 }), right = ends({ bends, radius: 9, firstBend: 'right' })
      expect(left.start[1] - left.goal[1]).toBeCloseTo(18 * bends, 3)
      expect(right.goal[1] - right.start[1]).toBeCloseTo(18 * bends, 3)
      expect(left.goal[0] - left.start[0]).toBeCloseTo(bends % 2 ? 0 : 50, 3)
      const { objects } = build({ bends }), [, walls] = objects
      expect(walls).toMatchObject({ type: 'group', id: 'leftWalls' })
      expect('children' in walls! && walls.children.map(node => node.id)).toEqual(
        Array.from({ length: 2 * bends + 1 }, (_, i) => (i % 2 ? `bend${(i + 1) / 2}Left` : `lane${i / 2 + 1}Left`)))
    }
  })
})

describe('the winding track', () => {
  const winding = (values: ParameterValues = {}) => ({ form: 'winding', ...values })

  it('leads straight ahead in the end, as far to the side as its swing makes it', () => {
    // Bends by a, 2a, ..., 2a, a with a radius r: each turns r sin(a) or twice that ahead, and the ends lie in one
    // line after an odd number of them, else 2 r (1 - cos a) apart
    for (const [swings, swing, radius] of [[5, 60, 15], [2, 30, 40], [6, 90, 12]] as const) {
      const a = (swing * Math.PI) / 180, { start, goal } = ends(winding({ swings, swing, radius }))
      expect(goal[0] - start[0]).toBeCloseTo(40 - 5 + 2 * (swings - 1) * radius * Math.sin(a) + 40 - 5, 2)
      expect(start[1] - goal[1]).toBeCloseTo(swings % 2 ? 0 : 2 * radius * (1 - Math.cos(a)), 2)
      expect(build(winding({ swings, swing, radius })).zones.goal!.yaw).toBe(-90)
    }
    // Straight stretches between the bends go by sin(a) to the side
    const { start, goal } = ends(winding({ swings: 2, swing: 30, straight: 20 }))
    expect(start[1] - goal[1]).toBeCloseTo(30 * (1 - Math.cos(Math.PI / 6)) + 10, 2)
    expect(build(winding()).notes[0]).toContain('205.7 cm')
  })

  it('without straight stretches is one smooth line, with the walls of one bend beside those of the next', () => {
    const names = (values: ParameterValues) => {
      const [, walls] = build(winding(values)).objects
      return 'children' in walls! ? walls.children.map(node => node.id) : []
    }
    expect(names({ swings: 2 })).toEqual(['straight1Left', 'bend1Left', 'bend2Left', 'straight2Left'])
    expect(names({ swings: 2, straight: 12 }))
      .toEqual(['straight1Left', 'bend1Left', 'straight2Left', 'bend2Left', 'straight3Left'])
  })
})

describe('its values', () => {
  it('are what the plan measures', () => {
    expect(texts({})).toEqual(['60 cm', '15 cm', '10 cm'])
    expect(texts({ firstBend: 'right', laneLength: 35, radius: 9, width: 7 })).toEqual(['35 cm', '9 cm', '7 cm'])
    expect(texts({ form: 'winding' })).toEqual(['40 cm', '183.92 cm', '10 cm'])
    expect(texts({ form: 'winding', swings: 1 })).toEqual(['40 cm', '10 cm']) // it ends in another direction
  })

  it('give a file that no check has a word about, at every limit and in any mixture', () => {
    const random = createRandom(11), cases: ParameterValues[] = [{}]
    for (const spec of track.parameters) {
      const shown = Object.fromEntries((spec.visibleWhen ?? []).map(({ key, is }) => [key, is[0]!]))
      const values = 'min' in spec ? [spec.min, spec.max] : spec.type === 'choice' ? spec.options.map(o => o.value) : []
      for (const value of values) cases.push({ ...shown, [spec.key]: value })
    }
    for (let i = 0; i < 30; i++) {
      cases.push(Object.fromEntries(track.parameters.flatMap((spec): Array<[string, string | number]> => {
        if (spec.type === 'choice') return [[spec.key, spec.options[random.below(spec.options.length)]!.value]]
        // Small values as often as large ones; lengths up to 100 cm
        const most = 'max' in spec ? Math.min(spec.max, 100) : 0, least = 'min' in spec ? Math.max(spec.min, 0.1) : 0
        return 'min' in spec ? [[spec.key, Number((least * (most / least) ** random.fraction()).toFixed(1))]] : []
      })))
    }
    for (const values of cases) {
      const { worlds, diagnostics } = maze('sTrack', checkParameters(track, values).values)
      expect(diagnostics, JSON.stringify(values)).toEqual([])
      expect(lintScene(worlds.maze!, DEFAULT_RIG).map(d => d.message), JSON.stringify(values)).toEqual([])
    }
  })

  it('are corrected where they do not fit each other, and that is said', () => {
    const messages = (values: ParameterValues) => checkParameters(track, values).messages.map(m => `${m.key}: ${m.message}`)
    expect(messages({ radius: 3, width: 8, wallThickness: 0.5 }))
      .toEqual(['radius: In a tighter bend the walls would run into each other; 4.5 cm is used.'])
    expect(messages({ goalLength: 90 })).toEqual(['goalLength: A longer zone would reach into the last bend; 60 cm is used.'])
    expect(messages({ goalLength: 90, rewards: 'both' }))
      .toEqual(['goalLength: A longer zone would reach the start; 53 cm is used.'])
    expect(messages({ form: 'winding', ends: 20, goalLength: 30 }))
      .toEqual(['goalLength: A longer zone would reach into the last bend; 20 cm is used.'])
  })

  it('are told of where a pattern is cut', () => {
    const bars = (period: number) => ({ kind: 'grating', period }) satisfies PatternSpec
    // Bars of 4 cm go on through bends of 15 cm, as they are on the straight walls
    expect(remarks({ rightLook: bars(4), leftLook: { kind: 'checker', period: 4 } })).toEqual([])
    const both = 'wall, 2.62 cm long outside and 2.24 cm inside.', advice = 'Level stripes and plain walls run on without a cut.'
    expect(remarks({ leftLook: bars(9) }))
      .toEqual([`In the bends to the left the pattern is cut at every piece of ${both} ${advice}`])
    expect(remarks({ leftLook: bars(9), rightLook: { kind: 'dots', period: 20, diameter: 2 } }), 'said once for all of them')
      .toEqual([`In the bends the pattern is cut at every piece of ${both} ${advice}`])
    // The inner wall of a tight bend is one round post
    expect(remarks({ rightLook: bars(9), radius: 6 }))
      .toEqual([`In the bends to the right the pattern is cut at every piece of the outer wall, 2.04 cm long. ${advice}`])
    expect(remarks({ bends: 1, rightLook: bars(9) }), 'no bend goes to the right').toEqual([])
    expect(remarks({ laneLength: 62 })).toEqual([
      'The patterns on the two walls of the lanes do not mirror each other: 62 cm is not a whole number of periods of 4 cm.',
    ])
  })

  it('leave no look unused that a file would have to carry', () => {
    const materials = (values: ParameterValues) => Object.keys(build(values).materials).sort()
    expect(materials({})).toEqual(['floor', 'goalWall', 'leftBends', 'rightBends', 'startWall', 'straightWalls'])
    expect(materials({ bends: 1 })).toEqual(['floor', 'goalWall', 'leftBends', 'startWall', 'straightWalls'])
  })

  it('make both bends equally dark by themselves', () => {
    /** The share of dark in the lowest 10 cm of a wall. */
    const dark = (look: PatternSpec): number => {
      const { height, width, palette, pixels, period: [, up] } = renderPattern(look)
      const rows = Array.from({ length: 5000 }, (_, i) => Math.floor((1 - (((i + 0.5) / 500) % up) / up) * height))
      return rows.filter(row => palette[pixels[row * width]!]![0] < 128).length / rows.length
    }
    const looks = Object.fromEntries(track.parameters.map(p => [p.key, p.default])) as Record<string, PatternSpec>
    expect(dark(looks.rightLook!)).toBeCloseTo(0.4, 2)
    expect(dark(looks.leftLook!)).toBeCloseTo(0.4, 2)
  })
})

describe('a walk', () => {
  const run = (values: ParameterValues, trials: number, pace = DEFAULT_WALKER.pace) => {
    const result = maze('sTrack', values)
    return createTrialRun({
      R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), trials, walker: { ...DEFAULT_WALKER, mistakes: 0, pace },
    }).advance()!
  }

  it.each<[ParameterValues, number]>([
    [{}, 30], [{}, 10], [{}, DEFAULT_RIG.maxSpeed], [{ form: 'winding' }, 30], [{ form: 'winding' }, DEFAULT_RIG.maxSpeed],
    [{ bends: 10, radius: 6 }, 60], [{ width: 2, radius: 2 }, DEFAULT_RIG.maxSpeed],
    [{ form: 'winding', width: 2, radius: 2, swing: 90, swings: 10, ends: 10 }, DEFAULT_RIG.maxSpeed],
    [{ radius: 40, width: 60, wallThickness: 5 }, 60],
  ])('of the %j at %d cm/s ends with the reward each time', (values, pace) => {
    expect(run(values, 3, pace)).toMatchObject({
      outcomes: [{ outcome: 'rewarded', count: 3 }], rewards: { count: 3, durationMs: 210 }, stuck: [], fault: null, ended: '',
    })
  })

  it('from end to end takes as long as the way is', () => {
    // 5 cm off the start wall, and 10 cm before the other: by the inner side of the bends it is a little shorter
    const { perTrial, apart } = run({}, 4)
    expect(perTrial!.median).toBeGreaterThan((0.85 * (274.2 - 15)) / 30)
    expect(perTrial!.median).toBeLessThan((1.15 * (274.2 - 15)) / 30)
    expect(apart! - perTrial!.median).toBeCloseTo(2, 0)
  })

  it('there and back is rewarded at either end, without a pause between two runs', () => {
    for (const form of ['folded', 'winding']) {
      const summary = run({ form, rewards: 'both', trials: 6 }, 6)
      expect(summary).toMatchObject({ outcomes: [{ outcome: 'rewarded', count: 6 }], stuck: [], fault: null })
      expect(summary.apart! - summary.perTrial!.median, form).toBeLessThan(1)
    }
  })

  it('along a wall, leaning on it all the way, catches on none of its corners', () => {
    const lane = { straight: 60 }, legs = [lane, { turn: 180, radius: 15 }, lane, { turn: -180, radius: 15 }, lane]
    for (const [lean, pace] of [[25, 40], [-25, 40], [40, DEFAULT_RIG.maxSpeed], [-40, DEFAULT_RIG.maxSpeed]] as const) {
      const session = walk(maze('sTrack')), { start: [x, z] } = ends()
      const way: Way = { start: [x - 5, z], heading: -90, legs }
      let along = 5
      while (session.trials.length === 0 && session.seconds < 60) {
        // It looks a little to the side of where the way goes, and runs on
        const { x: px, z: pz, yaw } = session.place
        while (seenFrom(placeOn(way, along), [px, pz]).ahead > 0) along += 0.05
        const wanted = ((placeOn(way, along).heading + lean) * Math.PI) / 180
        session.step([pace * PERIOD_S, 0, Math.atan2(Math.sin(wanted - yaw), Math.cos(wanted - yaw))])
      }
      // What it runs against the wall is lost, and no more
      const least = (274.2 - 15) / (pace * Math.cos((lean * Math.PI) / 180))
      expect(session.rewards.length, `${lean} degrees at ${pace} cm/s`).toBe(1)
      expect(session.seconds, `${lean} degrees at ${pace} cm/s`).toBeLessThan(1.25 * least)
      session.free()
    }
  })

  it('back to the end visited last gives nothing', () => {
    const result = maze('sTrack', { rewards: 'both', trials: 3 }), session = walk(result)
    const walker = createWalker(session, waysOf(result), PERIOD_S, { pace: 60 })
    /** Goes to a zone, or to a place, and gives how many rewards there were by then. */
    const goTo = (to: { zone: string } | { x: number, z: number }): number => {
      walker.send({ kind: 'go', to })
      while (walker.errand && !walker.lost && !session.ended) session.step(walker.sample())
      walker.send(null)
      return session.rewards.length
    }
    const { start: [x, z] } = ends({ rewards: 'both' }), secondLane = { x: x + 20, z: z - 30 }
    expect(session.zones, 'it starts beside the zone').toEqual([])
    expect(goTo({ zone: 'home' }), 'home, before it has been away').toBe(0)
    expect(goTo({ zone: 'goal' })).toBe(1)
    expect(goTo(secondLane)).toBe(1)
    expect(goTo({ zone: 'goal' }), 'back to the goal').toBe(1)
    expect(goTo({ zone: 'home' })).toBe(2)
    expect(goTo(secondLane)).toBe(2)
    expect(goTo({ zone: 'home' }), 'back home').toBe(2)
    expect(goTo({ zone: 'goal' })).toBe(3)
    expect(session.engine!.trials.map(trial => [trial.outcome, trial.values.direction]))
      .toEqual([['rewarded', 'out'], ['rewarded', 'back'], ['rewarded', 'out']])
    expect(session.ended).toBe('maxTrials')
    session.free()
  })
})
