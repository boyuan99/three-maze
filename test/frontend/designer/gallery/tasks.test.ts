// What the tasks of the ready-made designs with one world are meant to do, told trial by trial: an animal
// that is sent to one zone after the other (tools/gallery/animal.ts), with the physics and the task
// engine of a session, and what the task makes of it. The checks that hold for every design are in
// ./designs.test.ts.
import { describe, expect, it, vi } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import type { Vec2 } from '../../../../src/compiler/ir.ts'
import type { FinishedTrial } from '../../../../src/task/engine.ts'
import { compiled, createAnimal, createRunner, SAMPLE, waysOf } from '../../../../tools/gallery/animal.ts'
import type { Animal } from '../../../../tools/gallery/animal.ts'
import { loadDesign, RAPIER_VERSION } from '../../../../tools/gallery/check.ts'
import { apart, eyeIn, lightOfMaterial, toMouse } from '../../../../tools/gallery/light.ts'
import type { Display } from '../../../../tools/gallery/light.ts'

vi.setConfig({ testTimeout: 60_000 })

/** Runs a design with an animal and frees it; `pace` in cm/s. */
async function play(id: string, pace: number, script: (mouse: Animal) => void): Promise<void> {
  const mouse = createAnimal(await compiled((await loadDesign(id)).build().file), pace)
  try {
    script(mouse)
  } finally {
    mouse.free()
  }
}
const trialsOf = ({ session }: Animal): readonly FinishedTrial[] => session.engine!.trials
/** What was recorded under a name, trial by trial. */
const recorded = (mouse: Animal, name: string) => trialsOf(mouse).map(trial => trial.values[name])
const times = <T>(n: number, item: T): T[] => Array<T>(n).fill(item)
const count = (list: readonly unknown[], item: unknown) => list.filter(other => other === item).length

describe('linear-track', () => {
  it('rewards the ends in turn; a run lasts from leaving one end to reaching the other', () =>
    play('linear-track', 30, (mouse) => {
      for (let i = 0; i < 6; i++) {
        mouse.goTo('farEnd')
        mouse.wait(2) // drinking belongs to no run
        if (i === 2) {
          // Turning back half way and going to the same end again is no new run
          mouse.goTo([0, 0])
          mouse.goTo('farEnd')
        }
        mouse.goTo('nearEnd')
      }
      expect(mouse.outcomes()).toEqual(times(12, 'rewarded'))
      expect(recorded(mouse, 'direction')).toEqual(times(6, ['out', 'back']).flat())
      expect(mouse.session.rewards).toHaveLength(12)
      const seconds = mouse.session.trials.slice(1, 4).map(trial => trial.seconds)
      expect(Math.min(...seconds)).toBeGreaterThan(4)
      expect(Math.max(...seconds)).toBeLessThan(8)
    }))
})

describe.each([
  ['endless-corridor', 'rewardSite', 'lapEnd'],
  ['night-corridor', 'lastLamp', null],
  ['flow-corridor', 'lapEnd', null],
])('%s', (id, site, end) => {
  it('rewards every lap, puts the mouse back in the dark, and gives up on a lap that does not end', () =>
    play(id, 50, (mouse) => {
      const { session } = mouse, isDark = () => [session.engine!.display, session.engine!.frozen]
      for (let lap = 1; lap <= 10; lap++) {
        mouse.goTo(site)
        expect(session.rewards).toHaveLength(lap)
        if (end) {
          expect(mouse.outcomes()).toHaveLength(lap - 1)
          mouse.goTo(end)
        }
        expect(mouse.outcomes()).toHaveLength(lap)
        expect(isDark()).toEqual(['blank', true])
        mouse.wait(4.1)
        expect(isDark()).toEqual(['on', false])
      }
      mouse.wait(95)
      expect(mouse.outcomes()).toEqual([...times(10, 'rewarded'), 'tooSlow'])
      expect(new Set(recorded(mouse, 'interval')).size).toBe(11)
    }))
})

describe('terraces', () => {
  it('lets the mouse climb twice round the hill, rewards it on the summit and takes it down again', () =>
    play('terraces', 60, (mouse) => {
      mouse.goTo([-20, 30]) // the last corner, one of 94 steps below the plateau
      expect(mouse.session.place.feetY).toBeCloseTo(93 * 0.25, 3)
      for (let i = 0; i < 10; i++) {
        mouse.goTo('summit')
        mouse.wait(3.1)
        expect(mouse.session.place.feetY).toBeCloseTo(0, 3)
      }
      expect(mouse.outcomes()).toEqual(times(10, 'summit'))
      mouse.wait(245)
      expect(mouse.outcomes().at(-1)).toBe('gaveUp')
    }))
})

describe('t-maze-alternation', () => {
  it('rewards either side at first, then only the other one, and asks a wrong choice again', () =>
    play('t-maze-alternation', 30, (mouse) => {
      /** Chooses a side, and gives the seconds until the stem is seen again. */
      const go = (side: 'Left' | 'Right'): number => {
        mouse.goTo(`goal${side}`)
        const { seconds } = mouse.session
        while (mouse.session.engine!.display === 'blank') mouse.wait(0.05)
        return Math.round(mouse.session.seconds - seconds)
      }
      for (let i = 0; i < 10; i++) expect(go('Left')).toBe(2)
      expect(mouse.outcomes()).toEqual(times(10, 'correct'))
      // The last one was left, so right is due, until it is taken
      const choices = (['Left', 'Left', 'Right', 'Left', 'Right', 'Right', 'Left'] as const).map(go)
      expect(choices).toEqual([6, 6, 2, 2, 2, 6, 2])
      expect(mouse.outcomes().slice(10).map(outcome => outcome === 'correct'))
        .toEqual([false, false, true, true, true, false, true])
      expect(recorded(mouse, 'correction').slice(10)).toEqual([false, true, true, false, false, false, true])
      expect(mouse.session.rewards).toHaveLength(14)
      for (let i = 0; i < 33; i++) go(i % 2 ? 'Left' : 'Right')
      // The next block has the longer delay
      expect((['Left', 'Left', 'Right'] as const).map(go)).toEqual([5, 15, 5])
      expect(trialsOf(mouse).at(-1)!.block).toBe('delay5')
    }))
})

describe('plus-maze', () => {
  it('rewards the east by its place, then the arm on the right', () =>
    play('plus-maze', 50, (mouse) => {
      const engine = mouse.session.engine!
      const run = (choose: (start: string) => string) => {
        mouse.goTo(choose(String(engine.trial!.factors.startArm)))
        mouse.wait(8.1)
      }
      const right = (start: string) => (start === 'south' ? 'eastEnd' : 'westEnd')
      for (let i = 0; i < 6; i++) run(() => 'eastEnd')
      run(() => 'westEnd')
      run(start => (start === 'south' ? 'northEnd' : 'southEnd'))
      expect(mouse.outcomes()).toEqual([...times(6, 'correct'), 'error', 'error'])
      // Back into the arm it came from, nothing happens
      mouse.goTo([0, 0])
      mouse.goTo(engine.trial!.factors.startArm === 'south' ? 'southEnd' : 'northEnd')
      expect(mouse.outcomes()).toHaveLength(8)
      for (let i = 8; i < 60; i++) run(() => 'eastEnd')
      for (let i = 0; i < 6; i++) run(right)
      run(start => (start === 'south' ? 'westEnd' : 'eastEnd'))
      expect(trialsOf(mouse).map(trial => trial.block)).toEqual([...times(60, 'place'), ...times(7, 'response')])
      expect(mouse.outcomes().slice(8)).toEqual([...times(58, 'correct'), 'error'])
      expect(count(recorded(mouse, 'startArm').slice(0, 60), 'south')).toBe(30)
    }))
})

describe('radial-eight-arm', () => {
  const ends = [1, 2, 3, 4, 5, 6, 7, 8].map(arm => `arm${arm}End`)
  /** The arms that are open now, but for those already named. */
  const open = ({ session }: Animal, but: readonly string[] = []) =>
    ends.filter(end => session.zonesIn(session.world).includes(end) && !but.includes(end))
  const goAndComeBack = (mouse: Animal, end: string) => {
    mouse.goTo(end)
    mouse.goTo('hub')
  }

  it('gives a drop in each of the first four arms, and the reward in the others', () =>
    play('radial-eight-arm', 80, (mouse) => {
      const { session } = mouse, engine = session.engine!
      for (let round = 1; round <= 6; round++) {
        mouse.wait(8.1)
        const first = open(mouse), before = session.rewards.length
        // A closed arm is closed: there is no way in
        const closed = ends.findIndex(end => !first.includes(end)), angle = (closed * Math.PI) / 4
        expect(() => mouse.goTo([40 * Math.sin(angle), -40 * Math.cos(angle)])).toThrow('no way leads to')
        // To come back into one of the first does nothing yet
        for (const end of [first[0]!, ...first.slice(0, 3)]) goAndComeBack(mouse, end)
        expect(session.rewards).toHaveLength(before + 3)
        mouse.goTo(first[3]!)
        expect([engine.display, engine.frozen]).toEqual(['blank', true])
        mouse.wait(5.1)

        const others = open(mouse, first), again = round % 3 === 0 ? first[1]! : null
        expect([others.length, engine.display]).toEqual([4, 'on'])
        for (const end of again === null ? others : [others[0]!, again, ...others.slice(1, 3)]) {
          mouse.goTo(end)
          if (!engine.trial) break
          // To step out of the end of an arm and in again is no return
          const { x, z } = session.place, far = Math.hypot(x, z)
          mouse.goTo([(x * 50) / far, (z * 50) / far])
          mouse.goTo(end)
          mouse.goTo('hub')
        }
        // Four choices are all there are: a wrong one costs a reward
        expect(mouse.outcomes().at(-1)).toBe(again === null ? 'perfect' : 'withReturns')
        expect(session.rewards).toHaveLength(before + (again === null ? 8 : 7))
      }
      expect(recorded(mouse, 'returns')).toEqual([0, 0, 1, 0, 0, 1])
      const pulses = session.rewards.slice(0, 8).map(({ amount }) => amount)
      expect(pulses).toEqual([...times(4, { durationMs: 40 }), ...times(4, { durationMs: 80 })])
    }))
})

describe('hidden-goal-arena', () => {
  it('rewards staying in the goal, longer from block to block, and in a probe only after half a minute', () =>
    play('hidden-goal-arena', 50, (mouse) => {
      const { session } = mouse, engine = session.engine!, starts: string[] = []
      /** The whole block, going to the goal and staying as long as it takes. */
      const learn = (block: string, stay: number, first?: () => void) => {
        for (let i = 0; i < 20; i++) {
          const before = mouse.outcomes().length
          expect(engine.trial!.block).toBe(block)
          starts.push(String(engine.trial!.factors.startPlace))
          expect(Math.hypot(session.place.x, session.place.z)).toBeCloseTo(46, 3)
          if (i === 4) first?.()
          mouse.goTo('goal')
          mouse.wait(stay)
          expect(mouse.outcomes().slice(before)).toEqual(['found'])
          mouse.wait(4.2)
        }
      }
      learn('learning1', 0.4)
      expect(['south', 'west', 'north', 'east'].map(place => count(starts, place))).toEqual([5, 5, 5, 5])
      /** A probe begins in the middle, the goal behind, and for 30 s nothing comes of what the mouse does. */
      const probe = (search: () => void) => {
        const { x, z, yaw } = session.place, from = session.seconds
        const before = [mouse.outcomes().length, session.rewards.length]
        expect(engine.trial!.params.probe).toBe(true)
        expect([x, z, (yaw * 180) / Math.PI]).toEqual([0, 0, expect.closeTo(135, 6)])
        search()
        mouse.wait(from + 29.5 - session.seconds)
        expect([mouse.outcomes().length, session.rewards.length]).toEqual(before)
      }
      probe(() => {
        mouse.goTo('southWest')
        mouse.wait(10)
        mouse.goTo('goal')
      })
      // Who is at the goal then, and stays there as long as in the trials before, has the reward
      mouse.wait(1)
      expect([mouse.outcomes().at(-1), session.rewards.length]).toEqual(['found', 21])
      mouse.wait(4.2)
      learn('learning2', 1.1)
      // Who comes there later, too; but another place ends a probe now like any trial
      probe(() => mouse.goTo('southEast'))
      mouse.goTo([0, 0])
      mouse.goTo('northWest')
      mouse.wait(1.1)
      expect([mouse.outcomes().at(-1), session.rewards.length]).toEqual(['wrongPlace', 41])
      mouse.wait(4.2)
      learn('learning3', 2.6, () => {
        // To go in and turn round is not enough, neither in the goal nor in another quarter
        const before = mouse.outcomes().length
        for (const place of ['goal', 'northWest']) {
          mouse.goTo(place)
          mouse.goTo([0, 0])
          mouse.wait(2)
        }
        expect([engine.state, mouse.outcomes().length]).toEqual(['search', before])
      })
      // Who sits down in a probe gets nothing
      probe(() => {})
      mouse.wait(31)
      expect([mouse.outcomes().at(-1), session.rewards.length]).toEqual(['notFound', 61])
    }))

  it('ends the trial for staying as long at the same place in another quarter, but for the first block', () =>
    play('hidden-goal-arena', 50, (mouse) => {
      const { session } = mouse
      mouse.goTo('southEast')
      mouse.wait(30)
      expect(mouse.outcomes()).toEqual([])
      while (session.engine!.trial?.block !== 'learning2') mouse.wait(1)
      expect(mouse.outcomes()).toEqual(times(21, 'notFound'))
      for (const place of ['northWest', 'southWest', 'southEast']) {
        while (session.frozen) mouse.wait(0.1)
        mouse.goTo(place)
        mouse.wait(1)
      }
      expect(mouse.outcomes().slice(21)).toEqual(times(3, 'wrongPlace'))
      expect(session.rewards).toEqual([])
    }))

  it('has mountains all round that a mouse can see against the sky', async () => {
    const { file, images } = (await loadDesign('hidden-goal-arena')).build()
    const eye = eyeIn((await compiled(file)).worlds.arena!.ir!, images), [width, height] = [96, 88]
    for (const heading of [0, 90, 180, 270]) {
      const view = eye.look({ x: 0, z: 0, heading }, [width, height])
      for (const display of ['whiteLeds', 'evenWhite'] satisfies Display[]) {
        const light = view.map(point => toMouse(point, display))
        /** The greatest step of light in a column, from one point to the second below it, down to the wall. */
        const step = (x: number) => Math.max(...Array.from({ length: height / 2 - 6 }, (_, y) => {
          const a = light[y * width + x]!, b = light[(y + 2) * width + x]!
          return Math.abs(a - b) / (a + b)
        }))
        const plain = Array.from({ length: width }, (_, x) => step(x)).filter(value => value > 0.25)
        // All but the valley in the north, which lies behind the wall
        expect(plain.length, `heading ${heading}`).toBeGreaterThan(0.7 * width)
      }
    }
  })
})

describe('object-field', () => {
  it('gives a crumb in the square that was drawn, and never moves or holds the mouse', () =>
    play('object-field', 50, (mouse) => {
      const { session } = mouse, crumb = () => String(session.engine!.trial!.factors.crumb), found: string[] = []
      for (let i = 0; i < 16; i++) {
        const square = crumb()
        // A square counts when the mouse runs into it: out of the one it is in, first
        if (session.zones.includes(square)) mouse.goTo([0, -10])
        if (session.zones.includes(square)) mouse.goTo([40, 0])
        if (i === 3) {
          expect(square).not.toBe('d1')
          mouse.goTo('d1')
        }
        if (mouse.outcomes().length === i) mouse.goTo(square)
        expect(mouse.outcomes()).toEqual(times(i + 1, 'found'))
        found.push(square)
      }
      expect(new Set(found).size).toBeGreaterThan(8)
      expect([session.epoch, session.rewards.length]).toEqual([0, 16])
    }))
})

describe('figure-eight', () => {
  it('rewards the corners in turn, and only on whole laps: up the stem and round by a way back', () =>
    play('figure-eight', 50, (mouse) => {
      const engine = mouse.session.engine!
      const lap = (side: 'Left' | 'Right') => {
        for (const zone of ['stemTop', `reward${side}`, `return${side}`, 'stemFoot']) mouse.goTo(zone)
      }
      for (let i = 0; i < 10; i++) lap('Left') // shaping: either side
      lap('Left')
      lap('Right')
      // From one corner to the other and back down the stem is no lap; one of the ways back makes it one
      const upAndDown = ['stemTop', 'rewardLeft', 'rewardRight', 'stemTop', 'stemFoot', 'stemTop', 'rewardRight']
      for (const zone of upAndDown) mouse.goTo(zone)
      expect([engine.state, engine.trial]).toEqual(['comeBack', null])
      mouse.goTo('returnRight')
      mouse.goTo('stemFoot')
      expect(mouse.outcomes()).toEqual([...times(10, 'correct'), 'error', 'correct', 'correct'])
      expect([mouse.session.epoch, mouse.session.rewards.length]).toEqual([0, 12])

      // Out of the foot of the stem and up a way back to a corner is none either, also after a look at the top
      for (const start of [['returnRight'], ['stemTop', 'stemFoot', 'returnRight']]) {
        for (const zone of [...start, 'rewardRight', 'returnRight', 'stemFoot']) mouse.goTo(zone)
      }
      expect(mouse.outcomes().slice(13)).toEqual(['turnedBack', 'turnedBack'])
      expect(mouse.session.rewards).toHaveLength(12)
      lap('Right') // the last whole lap was to the left
      expect(mouse.outcomes().slice(15)).toEqual(['correct'])
    }))

  it('is no test of memory, and says so: the swing of its run alone makes a mouse alternate', async () => {
    const { about, build } = await loadDesign('figure-eight'), result = await compiled(build().file)
    expect(about).toContain('It is no test of memory')
    const mouse = createRunner(result, waysOf(result), { body: true }), { engine } = mouse, pace = 30 * SAMPLE
    let heading = 0 // rad, 0 up the stem and positive to the left
    /** Runs towards a point until something holds; it turns by 200 degrees a second at most. */
    const run = (to: () => Vec2, isEnough: (x: number, z: number) => boolean) => {
      for (let n = 0; n < 300 && !engine.ended && !isEnough(...mouse.place()); n++) {
        const [x, z] = mouse.place(), [tx, tz] = to(), most = ((200 * Math.PI) / 180) * SAMPLE
        const off = Math.atan2(x - tx, z - tz) - heading, turn = Math.atan2(Math.sin(off), Math.cos(off))
        heading += Math.max(-most, Math.min(most, turn))
        mouse.sample(-Math.sin(heading) * pace, -Math.cos(heading) * pace)
      }
    }
    while (!engine.ended) {
      // Straight up the stem from where the swing has carried it, and round by the side on which it is
      run(() => [mouse.place()[0], -100], (_, z) => z < -38)
      const side = mouse.place()[0] < 0 ? -1 : 1
      run(() => [side * 60, -46], x => side * x > 34)
      run(() => [side * 44, 60], (_, z) => z > 36)
      run(() => [-side * 60, 46], x => side * x < 7)
      run(() => [mouse.place()[0], -100], () => Math.abs(heading) < 0.05)
    }
    const alternation = engine.trials.filter(({ block }) => block === 'alternation')
    expect(alternation).toHaveLength(150)
    expect(alternation.filter(({ outcome }) => outcome === 'correct').length).toBeGreaterThan(140)
  })

  it('has two loops that are equally light to a mouse', async () => {
    const { file, images } = (await loadDesign('figure-eight')).build()
    const { ir } = (await compiled(file)).worlds.maze!
    const [left, right] = ['leftLoopWalls', 'rightLoopWalls'].map(id => lightOfMaterial(ir!, images, id))
    expect(apart(left!, right!)).toBeLessThan(0.03)
  })
})

describe('grid-labyrinth', () => {
  it('rewards the goal, and gives up after five minutes', () =>
    play('grid-labyrinth', 60, (mouse) => {
      for (let i = 0; i < 10; i++) {
        mouse.goTo('goal')
        mouse.wait(5.1)
      }
      expect(mouse.outcomes()).toEqual(times(10, 'found'))
      mouse.wait(301)
      expect(mouse.outcomes().at(-1)).toBe('notFound')
    }))
})

describe('s-track', () => {
  it('rewards the ends in turn; a run lasts from leaving one end to reaching the other', () =>
    play('s-track', 40, (mouse) => {
      for (let i = 0; i < 3; i++) {
        mouse.goTo('farEnd')
        mouse.wait(2)
        if (i === 1) {
          // Turning back in the middle and going to the same end again is no new run
          mouse.goTo([0, 0])
          mouse.goTo('farEnd')
        }
        mouse.goTo('nearEnd')
      }
      expect(mouse.outcomes()).toEqual(times(6, 'rewarded'))
      expect(recorded(mouse, 'direction')).toEqual(times(3, ['out', 'back']).flat())
      expect(mouse.session.rewards).toHaveLength(6)
    }))

  it('is the same track when it is turned by half a circle, with another landmark at each of the spots', async () => {
    const { ir } = (await compiled((await loadDesign('s-track')).build().file)).worlds.track!
    const { primitives, zones } = ir!.world, at = ({ position: [x, , z] }: { position: readonly number[] }): Vec2 => [x!, z!]
    /** Whether something stands where this comes to stand when the world is turned, to a tenth of a millimetre. */
    const hasPartner = ([x, z]: Vec2, all: Vec2[]) => all.some(([ox, oz]) => Math.hypot(ox + x, oz + z) < 0.01)
    const track = primitives.filter(p => !p.groups.includes('landmarks')).map(at)
    expect(track.length).toBeGreaterThan(200)
    expect(track.filter(place => !hasPartner(place, track))).toEqual([])
    expect(hasPartner(at(zones.farEnd!), [at(zones.nearEnd!)])).toBe(true)
    // The middle one stands for a landmark of several parts
    const middle = (id: string) => at(primitives.find(p => p.id === id)!)
    for (const [one, other] of [['stripedColumn', 'ball'], ['column2', 'gateBeam']] as const) {
      expect(hasPartner(middle(one), [middle(other)])).toBe(true)
    }
  })
})

describe('s-winding', () => {
  it('pays for a slab once, and not after the rock on the way there; and gives up on a lap that does not end', async () => {
    const result = await compiled((await loadDesign('s-winding')).build().file)
    const run = createRunner(result, waysOf(result)).ready(), begun = new Set<unknown>()
    /** Runs a lap by some of its zones, slabs and rocks as they come in a lap to the right, and gives the reward, ms. */
    const lap = (...zones: string[]) => {
      const { firstBend } = run.engine.trial!.factors, later = firstBend === 'right' ? 0 : 1
      begun.add(firstBend)
      for (const zone of zones) run.to(zone.replace(/\d/, n => String(Number(n) + later)))
      run.to(later ? 'endLeft' : 'endRight')
      expect([run.engine.display, run.isHeld]).toEqual(['blank', true])
      run.ready()
      return run.rewards.at(-1)
    }
    const [one, two, three, four] = ['slab1', 'slab2', 'slab3', 'slab4']
    for (let i = 0; i < 6; i++) {
      // All of them; none, by the shortest way; to and fro over the same two; and back to one that was left out
      expect([lap(one, two, three, four), lap(), lap(one, two, one, two, three, four), lap(three, one, four)])
        .toEqual([90, 30, 90, 60])
      // Against the rock before the second one; and against it where that one has been already
      expect([lap(one, 'rock2', two, three, four), lap(one, two, 'rock2', three, four)]).toEqual([75, 90])
    }
    expect(begun).toEqual(new Set(['right', 'left']))
    expect(run.engine.trials.map(trial => trial.values.slabs)).toEqual(times(6, [4, 0, 4, 2, 3, 4]).flat())
    run.wait(90.1)
    expect(run.outcomes()).toEqual([...times(36, 'rewarded'), 'tooSlow'])
    expect(run.rewards).toHaveLength(36)
  })

  it('looks the same at the end of a lap as at its start, whichever way the mouse turns', async () => {
    const { file, images } = (await loadDesign('s-winding')).build()
    const { ir } = (await compiled(file)).worlds.canyon!, eye = eyeIn(ir!, images)
    expect(Object.keys(ir!.world.spawns)).toEqual(['start', 'startLeft'])
    for (const { position: [x, , z] } of Object.values(ir!.world.spawns)) {
      for (const heading of [0, 120, -120]) {
        const [start, end] = [z, z - 172].map(at => eye.look({ x, z: at, heading }, [32, 20]).flat())
        expect(Math.max(...start!.map((light, i) => Math.abs(light - end![i]!)))).toBeLessThan(1e-3)
      }
    }
  })
})

describe('valve-calibration', () => {
  it.each([[undefined, 100, 70, 0.5], [{ pulses: 7, pulseMs: 300, intervalS: 0.2 }, 7, 300, 0.2]] as const)(
    'gives as many pulses as are set, as long and as far apart, on a black screen, and ends by itself: %j', async (variables, pulses, ms, apart) => {
      const { file } = (await loadDesign('valve-calibration')).build()
      await compiled(file) // loads Rapier
      const result = compileExperiment(file, { rapierVersion: RAPIER_VERSION, variables }), run = createRunner(result, waysOf(result))
      expect(run.engine.display).toBe('blank')
      for (let i = 0; !run.engine.ended && i < 2000; i++) run.wait(SAMPLE)
      expect([run.engine.ended, run.shown.some(change => change.display === 'on'), run.records('fault')]).toEqual(['endSession', false, []])
      expect(run.rewards).toEqual(times(pulses, ms))
      // Each is a trial of its own: so the record has a row for it, which says what came of it
      const at = run.records('action').flatMap(({ action, trial, t_dev_us }) => ('reward' in action ? [{ trial, s: t_dev_us / 1e6 - SAMPLE }] : []))
      expect(at.map(({ trial }) => trial)).toEqual(times(pulses, 0).map((_, i) => i + 1))
      at.forEach(({ s }, i) => expect(s).toBeCloseTo(3 + i * apart, 6))
      // The runtime lets a pulse wait for the valve for 1 s, and the end of a session closes the valve
      expect(run.seconds - at.at(-1)!.s).toBeGreaterThan(1 + ms / 1000)
    })
})
