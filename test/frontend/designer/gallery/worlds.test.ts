// The ready-made designs with several worlds (tools/gallery/designs, format 1.1), told change by change. An
// animal runs each of them from the first trial to the end of the session on the task engine of the v1
// runtime, and every run proves that the worlds change exactly when the design says so: after which trial
// or minute, into which world, how the change is seen, what happens when the same comes twice in a row,
// and that nothing changes any more at the end. The checks that hold for every design are in
// ./designs.test.ts, where the same animal as in walk mode runs them all; how light the worlds are to a mouse
// that a design compares, in ./light.test.ts.
//
// Whole sessions are long, so here the animal has no body: it goes by the shortest way over the walkable
// map, which keeps it off the walls. Where a wall is what matters (the closed gate), and once to every
// zone of every world, it has the body of a session and walks on the colliders.
import RAPIER from '@dimforge/rapier3d-compat'
import { Raycaster, Texture, Vector3 } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import type { CompileResult } from '../../../../src/compiler/ir.ts'
import { DEFAULT_RIG } from '../../../../src/designer/analysis/index.ts'
import { createRandom } from '../../../../src/designer/generators/random.ts'
import { createTrialRun } from '../../../../src/designer/walk/trialRun.ts'
import { DEFAULT_WALKER } from '../../../../src/designer/walk/walker.ts'
import type { Ways } from '../../../../src/designer/walk/ways.ts'
import type { ExperimentFile, Id, Scalar, SceneNode, World } from '../../../../src/experiment/types.ts'
import { instantiate } from '../../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../../src/motion/mover.ts'
import { createZones } from '../../../../src/motion/zones.ts'
import { buildScene } from '../../../../src/render/index.ts'
import { compiled, createRunner, SAMPLE, waysOf } from '../../../../tools/gallery/animal.ts'
import type { Runner as Run } from '../../../../tools/gallery/animal.ts'
import { loadDesign } from '../../../../tools/gallery/check.ts'
import { eyeIn } from '../../../../tools/gallery/light.ts'

const IDS = [
  'radial-eight-arm', 'context-a-b-a', 'familiar-novel', 'context-random', 'y-maze-gratings', 'evidence-towers',
  'rule-reversal', 'longer-corridor', 'detour', 'cue-rotation', 'object-moved', 'three-rooms', 'day-to-night', 's-mirrored',
] as const
type DesignId = (typeof IDS)[number]

interface Ready {
  file: ExperimentFile
  images: Record<string, Uint8Array>
  result: CompileResult
  ways(world: Id): Ways
}
const designs = new Map<DesignId, Ready>()
beforeAll(async () => {
  for (const id of IDS) {
    const { file, images } = (await loadDesign(id)).build(), result = await compiled(file)
    designs.set(id, { file, images, result, ways: waysOf(result) })
  }
})

const worldsOf = (id: DesignId) => designs.get(id)!.file.worlds
const compiledWorlds = (id: DesignId) => designs.get(id)!.result.ir!.worlds

// ---- the animal ----

/** How far the runner gets from one sample of the ball to the next, cm: 40 cm/s. */
const STEP = 40 * SAMPLE

type Point = [number, number]
const start = (id: DesignId, body: 'none' | 'real' = 'none'): Run =>
  createRunner(designs.get(id)!.result, designs.get(id)!.ways, { body: body === 'real' })

const repeat = <T>(n: number, value: T): T[] => Array<T>(n).fill(value)
/** Runs of equal values with their lengths: [['A', 15], ['B', 15]]. */
const runsOf = <T>(list: readonly T[]): Array<[T, number]> => list.reduce<Array<[T, number]>>((runs, value) => {
  const last = runs.at(-1)
  if (last && last[0] === value) last[1]++
  else runs.push([value, 1])
  return runs
}, [])

/** Every blank interval: how long it was dark, and how many changes of world there were in it. */
function intervals({ log }: Run): Array<{ seconds: number, switches: number }> {
  const found: Array<{ seconds: number, switches: number }> = []
  let since: number | null = null, switches = 0
  for (const r of log) {
    if (r.type === 'world' && r.edge === 'switch') switches++
    if (r.type !== 'action' || !('display' in r.action)) continue
    if (r.action.display === 'blank') {
      since = r.t_dev_us
      switches = 0
    } else if (since !== null) {
      found.push({ seconds: (r.t_dev_us - since) / 1e6, switches })
      since = null
    }
  }
  return found
}

/** In which world every trial took place. */
const worldsOfTrials = ({ engine }: Run): Id[] => engine.trials.map(trial => trial.world)

/** Nothing went wrong on the way: no fault of the task, no fall, no undone movement. */
function clean(run: Run): void {
  expect(run.records('fault')).toEqual([])
  expect(run.records('world').filter(r => r.edge !== 'switch')).toEqual([])
  expect(run.accidents).toEqual([])
}

/**
 * A design whose worlds are drawn: every trial was in the world its factor names, unless it asks again what
 * went wrong in the one before (`correction`); then it stays in that one's. There is no change after the last
 * trial. `blocks`: the trials of each block; `named`: the world by what is drawn, if that is not its name.
 */
function checkDrawn(
  run: Run, id: DesignId, blocks: number[], named = ({ drawnWorld }: Record<Id, Scalar>) => drawnWorld as Id,
): void {
  const { trials } = run.engine, names = trials.map(trial => named(trial.factors))
  const isAgain = (i: number) => trials[i]!.values.correction === true
  if ('correction' in trials[0]!.values) {
    const errors = run.outcomes().slice(0, -1).map(outcome => outcome === 'error')
    expect(trials.map((_, i) => isAgain(i))).toEqual([false, ...errors])
  }
  // The trial starts right before the switch into its world, and counts as one of that world
  const worldsOfAll = names.reduce<Id[]>((all, name, i) => [...all, isAgain(i) ? all.at(-1)! : name], [])
  expect(worldsOfTrials(run)).toEqual(worldsOfAll)
  expect(run.switches().map(({ after, to }) => [after, to]))
    .toEqual(names.flatMap((world, i) => (isAgain(i) ? [] : [[i, world]])))
  // Also twice in a row, which is a change into the world the animal is in, and not for ever the same
  expect(run.switches().some(({ from, to }, i) => i > 0 && from === to)).toBe(true)
  expect(Math.max(...runsOf(names).map(([, n]) => n))).toBeLessThanOrEqual(4)
  // Everything that is drawn comes equally often in every block
  for (const [factor, how] of Object.entries(designs.get(id)!.file.task!.trials!.factors!)) {
    const { balancedShuffle: values } = how as { balancedShuffle: Scalar[] }, rest = trials.map(trial => trial.factors[factor])
    for (const size of blocks) {
      const block = rest.splice(0, size), times = values.map(value => block.filter(other => other === value).length)
      expect(times).toEqual(repeat(values.length, size / values.length))
    }
    expect(rest).toEqual([])
  }
  expect(run.engine.ended).toBe('whenBlocksDone')
}

describe('radial-eight-arm', () => {
  it('opens four arms first, others in every round, and all eight after a delay', () => {
    const run = start('radial-eight-arm').ready(), first: string[] = [], faced: number[] = []
    const zonesOf = (world: Id) => Object.keys(compiledWorlds('radial-eight-arm')[world]!.zones)
    const ends = zonesOf('allOpen').filter(zone => zone !== 'hub')
    expect(ends).toHaveLength(8)
    while (!run.engine.ended) {
      const open = zonesOf(run.world).filter(zone => zone !== 'hub'), { factors } = run.engine.trial!
      expect([open.length, run.world]).toEqual([4, factors.firstArms])
      first.push(...open)
      for (const end of open) run.to(end).to('hub')
      run.ready()
      expect([run.world, run.engine.trial!.factors]).toEqual(['allOpen', factors])
      faced.push(run.yaw)
      expect(run.place()).toEqual([0, 0])
      for (const end of ends.filter(zone => !open.includes(zone))) run.to(end).to('hub')
      run.ready()
    }
    expect(run.outcomes()).toEqual(repeat(28, 'perfect'))
    expect(run.rewards).toEqual(repeat(28, [...repeat(4, 40), ...repeat(4, 80)]).flat())
    // Every arm is as often among the first as among the others, and every way of facing comes as often
    for (const end of ends) expect(first.filter(zone => zone === end)).toHaveLength(14)
    for (const yaw of new Set(faced)) expect(faced.filter(other => other === yaw)).toHaveLength(4)
    // But never the way it faced before the delay, or what it knows of its turns would do in that round
    expect([new Set(faced).size, faced.filter(yaw => Math.abs(yaw) < 0.1)]).toEqual([7, []])
    const drawn = run.engine.trials.map(trial => trial.factors.firstArms as Id)
    expect(run.switches().map(({ after, to }) => [after, to]))
      .toEqual(drawn.flatMap((world, i) => [[i, world], [i, 'allOpen']]))
    expect(intervals(run)).toEqual(repeat(28, [{ seconds: 8, switches: 1 }, { seconds: 5, switches: 1 }]).flat())
    expect(run.engine.ended).toBe('whenBlocksDone')
    clean(run)
  })

  it('has no rule in its sets of arms: what is known of two arms says nothing special of a third', () => {
    const sets = Object.entries(compiledWorlds('radial-eight-arm')).filter(([id]) => id !== 'allOpen')
      .map(([, { zones }]) => Object.keys(zones).filter(zone => zone !== 'hub'))
    const arms = [...new Set(sets.flat())].sort()
    expect([sets.length, arms.length]).toEqual([14, 8])
    // Any three arms are open together in one set, and closed together in one: as often as in all seventy sets
    const threes = arms.flatMap((a, i) => arms.slice(i + 1).flatMap((b, k) =>
      arms.slice(i + k + 2).map(c => [a, b, c])))
    expect(threes).toHaveLength(56)
    for (const three of threes) {
      expect(sets.filter(set => three.every(arm => set.includes(arm))), String(three)).toHaveLength(1)
      expect(sets.filter(set => !three.some(arm => set.includes(arm))), String(three)).toHaveLength(1)
    }
  })
})

describe('context-a-b-a', () => {
  it('has 15 laps in A, 15 in B and 15 in A, and changes in the dark between two laps', () => {
    const run = start('context-a-b-a')
    while (!run.engine.ended) run.to('reward').ready()
    expect(runsOf(worldsOfTrials(run))).toEqual([['contextA', 15], ['contextB', 15], ['contextA', 15]])
    expect(run.switches()).toMatchObject([
      { after: 15, from: 'contextA', to: 'contextB' }, { after: 30, from: 'contextB', to: 'contextA' },
    ])
    expect(run.outcomes()).toEqual(repeat(45, 'rewarded'))
    expect(run.engine.trials.map(t => t.values.laps)).toEqual(Array.from({ length: 45 }, (_, i) => (i % 15) + 1))
    expect(run.engine.ended).toBe('maxTrials')
    // An interval with a change in it is as long and as dark as any other
    const dark = intervals(run)
    expect(dark.map(({ seconds }) => seconds)).toEqual(repeat(44, 2))
    expect(dark.flatMap(({ switches }, i) => (switches ? [[i + 1, switches]] : []))).toEqual([[15, 1], [30, 1]])
    clean(run)
  })

  it('has a tower on the one side where the other context has it on the other', () => {
    const { contextA, contextB } = compiledWorlds('context-a-b-a')
    const sides = ({ primitives }: typeof contextA) => primitives.filter(p => p.groups.includes('towers'))
      .map(({ position: [x, , z] }) => [Math.sign(x), z])
    expect(sides(contextA!)).toEqual([[-1, 45], [1, 0], [-1, -45]])
    expect(sides(contextB!)).toEqual([[1, 45], [-1, 0], [1, -45]])
  })
})

describe('familiar-novel', () => {
  it('goes to the new path after the 15th lap, once, in a dark interval like any other', () => {
    const run = start('familiar-novel')
    while (!run.engine.ended) run.to('reward').ready()
    expect(runsOf(worldsOfTrials(run))).toEqual([['park', 15], ['desert', 25]])
    expect(run.switches()).toMatchObject([{ after: 15, from: 'park', to: 'desert' }])
    expect(run.outcomes()).toEqual(repeat(40, 'rewarded'))
    expect(run.engine.ended).toBe('maxTrials')
    // Nothing announces the new path: every lap ends in two dark seconds, and there it is a cut
    expect(intervals(run)).toEqual(Array.from({ length: 39 }, (_, i) => ({ seconds: 2, switches: i === 14 ? 1 : 0 })))
    expect(run.shown.flatMap(c => (c.world === undefined ? [] : [c.transition]))).toEqual([{ type: 'cut' }])
    clean(run)
  })

  it('goes there also when an operator has counted on during a lap, whose end counts once more', async () => {
    const run = start('familiar-novel')
    run.to('reward').ready()
    await run.engine.perform({ set: { laps: 15 } }, { source: 'operator' })
    while (!run.engine.ended) run.to('reward').ready()
    expect(runsOf(worldsOfTrials(run))).toEqual([['park', 2], ['desert', 38]])
    expect(run.switches()).toHaveLength(1)
  })

  it('has one path in two landscapes', () => {
    const { park, desert } = worldsOf('familiar-novel')
    const path = ({ objects, spawns, zones }: World) => ({ spawns, zones, path: objects.find(o => o.id === 'path') })
    expect(path(desert!)).toEqual(path(park!))
    const things = ({ objects }: World) => shapesOf([objects.find(o => o.id === 'landmarks')!]).map(o => o.id)
    expect(things(desert!).filter(id => things(park!).includes(id))).toEqual([])
  })

  it('has either landscape as the new one, by the world in which the session starts', async () => {
    const { file } = designs.get('familiar-novel')!, result = await compiled({ ...file, initialWorld: 'desert' })
    const run = createRunner(result, waysOf(result))
    while (!run.engine.ended) run.to('reward').ready()
    expect(runsOf(worldsOfTrials(run))).toEqual([['desert', 15], ['park', 25]])
    clean(run)
  })
})

describe('context-random', () => {
  it('draws a context for every lap and has the reward at another place in each', () => {
    const run = start('context-random').ready()
    const rewardedAt: Record<Id, number[]> = { dots: [], bars: [] }, expected: string[] = []
    while (!run.engine.ended) {
      const { trial, block, factors } = run.engine.trial!, before = run.rewards.length
      expect(run.world).toBe(factors.drawnWorld)
      run.to('reward')
      // In the guided laps the reward comes by itself; after them only to an animal that stays for 2.5 s
      const guided = block === 'guided', stays = trial % 3 !== 0
      if (guided) run.wait(0.1)
      else if (stays) {
        run.wait(2.4)
        expect(run.rewards.length).toBe(before)
        run.wait(0.2)
      }
      if (run.rewards.length > before) rewardedAt[run.world]!.push(100 - run.place()[1])
      run.to('trackEnd')
      expect(run.rewards.length).toBe(before + (guided || stays ? 1 : 0))
      expected.push(guided || stays ? 'rewarded' : 'missed')
      run.ready()
    }
    checkDrawn(run, 'context-random', [20, 80])
    expect(run.outcomes()).toEqual(expected)
    // Cm from the start, within the zone of 16 cm
    for (const at of rewardedAt.dots!) expect(Math.abs(at - 70)).toBeLessThanOrEqual(8)
    for (const at of rewardedAt.bars!) expect(Math.abs(at - 140)).toBeLessThanOrEqual(8)
    expect(intervals(run)).toEqual(repeat(100, { seconds: 2, switches: 1 }))
    clean(run)
  })

  it('ends the lap for a stop at the place of the other context, and then stays dark for longer', () => {
    const run = start('context-random').ready()
    while (run.engine.trial!.block === 'guided') {
      // As long as the reward comes by itself, the other place does nothing
      run.to('otherPlace').wait(3)
      expect(run.outcomes()).toHaveLength(run.engine.trial!.trial - 1)
      run.to('reward').wait(0.1).to('trackEnd').ready()
    }
    for (let lap = 0; lap < 8; lap++) {
      // It takes 0.4 s more to run out of the zone of 16 cm
      run.to('otherPlace').wait(lap % 2 ? 2.6 : 2)
      if (lap % 2 === 0) run.to('trackEnd')
      run.ready()
    }
    expect(run.outcomes().slice(20)).toEqual(repeat(4, ['missed', 'wrongPlace']).flat())
    expect(run.rewards).toHaveLength(20)
    expect(intervals(run).slice(21).map(({ seconds }) => seconds)).toEqual(repeat(4, [2, 8]).flat())
    clean(run)
  })

  it('gives a lap up after a minute', () => {
    const run = start('context-random').ready()
    run.wait(59.9)
    expect(run.outcomes()).toEqual([])
    run.wait(0.2)
    expect(run.outcomes()).toEqual(['missed'])
  })
})

/** Before every trial it is dark for so many seconds, longer after an error, and then the world stays. */
function checkPauses(run: Run, afterCorrect: number, afterError: number): void {
  const isRight = ['correct', ...run.outcomes().slice(0, -1)].map(outcome => outcome === 'correct')
  expect(intervals(run)).toEqual(isRight.map(right =>
    (right ? { seconds: afterCorrect, switches: 1 } : { seconds: afterError, switches: 0 })))
}

describe('y-maze-gratings', () => {
  it('has the upright bars on the side that was drawn, and after an error waits longer and asks again', () => {
    const run = start('y-maze-gratings').ready(), sides = new Set<string>()
    while (!run.engine.ended) {
      const right = run.engine.trial!.trial % 4 !== 0, { world } = run
      run.to(right ? 'upright' : 'level')
      expect(run.outcomes().at(-1)).toBe(right ? 'correct' : 'error')
      if (right) sides.add(`${world} ${run.place()[0] < 0 ? 'left' : 'right'}`)
      run.ready()
    }
    expect(sides).toEqual(new Set(['left left', 'right right', 'leftNegative left', 'rightNegative right']))
    checkDrawn(run, 'y-maze-gratings', repeat(5, 40), ({ side, isNegative }) => `${side}${isNegative ? 'Negative' : ''}`)
    expect(Math.max(...runsOf(run.engine.trials.map(trial => trial.factors.side)).map(([, n]) => n))).toBe(4)
    expect(run.rewards).toEqual(repeat(150, 70))
    checkPauses(run, 2, 6)
    clean(run)
  })

  it('is one maze, its mirror image and the negatives of both, and shows what the zones are called', () => {
    const { left, right, leftNegative, rightNegative } = compiledWorlds('y-maze-gratings')
    expect([right!.zones.level, right!.zones.upright]).toEqual([left!.zones.upright, left!.zones.level])
    const [lx, , lz] = left!.zones.upright!.position
    expect(right!.zones.upright!.position).toEqual([-lx, 4.5, lz])
    const bars = (world: typeof left) =>
      ['leftGrating', 'rightGrating'].map(id => world!.primitives.find(p => p.id === id)!.material)
    expect([bars(left), bars(right)]).toEqual([['uprightBars', 'levelBars'], ['levelBars', 'uprightBars']])
    // In their negatives nothing else differs than the two pictures
    for (const [world, negative] of [[left, leftNegative], [right, rightNegative]] as const) {
      const same = ({ primitives, zones, spawns, lights, materials }: NonNullable<typeof left>) =>
        ({ primitives, zones, spawns, lights, materials })
      expect(same(negative!)).toEqual(same(world!))
      const other = Object.keys(world!.textures).filter(id =>
        world!.textures[id]!.image !== negative!.textures[id]!.image)
      expect(other.sort()).toEqual(['uprightBars', 'levelBars'].map(id => world!.materials[id]!.texture).sort())
    }
  })
})

/** How many towers stand on each side of the stem, counted in the scene and not in the name of the world. */
function towersIn(world: Id): { left: number, right: number } {
  const towers = compiledWorlds('evidence-towers')[world]!.primitives.filter(p => p.material === 'towers')
  return { left: towers.filter(p => p.position[0] < 0).length, right: towers.filter(p => p.position[0] > 0).length }
}

describe('evidence-towers', () => {
  it('rewards the side with more towers in the world that was drawn, over the whole session', () => {
    const run = start('evidence-towers').ready()
    while (!run.engine.ended) {
      const { left, right } = towersIn(run.world), wrong = run.engine.trial!.trial % 5 === 0
      run.to((left > right) !== wrong ? 'goalLeft' : 'goalRight')
      expect(run.outcomes().at(-1)).toBe(wrong ? 'error' : 'correct')
      run.ready()
    }
    checkDrawn(run, 'evidence-towers', repeat(12, 20))
    expect(run.engine.trials.map(t => t.values.choice)).toEqual(run.engine.trials.map((t) => {
      const { left, right } = towersIn(t.world)
      return (left > right) === (t.outcome === 'correct') ? 'left' : 'right'
    }))
    checkPauses(run, 3, 12)
    clean(run)
  })

  it('has seven towers in every world, named by their numbers, and a mirror image of each', () => {
    const worlds = compiledWorlds('evidence-towers'), ids = Object.keys(worlds)
    expect(ids).toHaveLength(20)
    const places = (world: Id, mirror = 1) => worlds[world]!.primitives.filter(p => p.material === 'towers')
      .map(p => `${mirror * p.position[0]} ${p.position[2]}`).sort()
    for (const id of ids) {
      const { left, right } = towersIn(id), letter = /[a-e]?$/.exec(id)![0]
      expect([id, left + right]).toEqual([`left${left}right${right}${letter}`, 7])
      expect(places(id)).toEqual(places(`left${right}right${left}${letter}`, -1))
    }
  })

  it('cannot be solved by some of the towers, neither by their count nor by heart: only by all of them', () => {
    /** The side that is right in a world, and those of its towers as they are met: 1 for the left, -1 the right. */
    const worlds = Object.entries(compiledWorlds('evidence-towers')).map(([id, { primitives }]) => ({
      right: worldsOf('evidence-towers')[id]!.taskParams!.side === 'left' ? 1 : -1,
      row: primitives.filter(p => p.material === 'towers').sort((p, q) => q.position[2] - p.position[2])
        .map(({ position: [x, , z] }) => ({ z, side: x < 0 ? 1 : -1 })),
    }))
    const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0)
    const sidesOf = ({ row }: (typeof worlds)[number], seen: readonly number[]) => seen.map(i => row[i]!.side)
    /** In how many worlds the count of some of the towers is right; if they are divided, a coin decides. */
    const byCount = (seen: readonly number[]) =>
      sum(worlds.map(world => (1 + Math.sign(world.right * sum(sidesOf(world, seen)))) / 2))
    /** The same for an animal that sees these towers alone, and knows by heart which side is mostly right then. */
    const byHeart = (seen: readonly number[]) => {
      const known = new Map<string, { worlds: number, left: number }>()
      for (const world of worlds) {
        const key = sidesOf(world, seen).join(), { worlds: n, left } = known.get(key) ?? { worlds: 0, left: 0 }
        known.set(key, { worlds: n + 1, left: left + world.right })
      }
      return sum([...known.values()].map(({ worlds: n, left }) => (n + Math.abs(left)) / 2))
    }

    const all = [0, 1, 2, 3, 4, 5, 6], pairs = all.flatMap(a => all.slice(a + 1).map(b => [a, b] as const))
    const threes = pairs.flatMap(([a, b]) => all.slice(b + 1).map(c => [a, b, c] as const))
    expect([worlds.length, pairs.length, threes.length]).toEqual([20, 21, 35])
    // One tower or two are right in seven worlds of ten at most, three in eight; and to know what follows from
    // them by heart is no better than to count them
    for (const tower of all) expect(byCount([tower]), `tower ${tower + 1}`).toBeLessThanOrEqual(14)
    for (const few of [[0, 1], [0, 1, 2], [2, 3, 4], [4, 5, 6], [5, 6]]) {
      expect(byCount(few), `the towers ${few.map(i => i + 1).join()}`).toBeLessThanOrEqual(14)
    }
    expect(Math.max(...pairs.map(byHeart))).toBe(14)
    expect([Math.max(...threes.map(byCount)), Math.max(...threes.map(byHeart))]).toEqual([16, 16])
    expect([byCount(all), byHeart(all)]).toEqual([20, 20])
    // Nor do the first two on one side one after the other tell it, nor the last two
    for (const towers of [all, [...all].reverse()]) {
      const isRight = (world: (typeof worlds)[number]) => {
        const sides = sidesOf(world, towers)
        return sides.find((side, i) => side === sides[i + 1]) === world.right
      }
      expect(worlds.filter(isRight).length).toBeLessThanOrEqual(14)
    }

    // The towers stand at the same places in every world, evenly apart, and on neither side farther on
    const places = worlds.map(({ row }) => row.map(({ z }) => z))
    expect(new Set(places.map(String)).size).toBe(1)
    expect(new Set(places[0]!.slice(1).map((z, i) => places[0]![i]! - z))).toEqual(new Set([26]))
    const isFartherOn = ({ right, row }: (typeof worlds)[number]) => {
      const middle = (of: number) => {
        const list = row.filter(({ side }) => side === of)
        return sum(list.map(({ z }) => z)) / list.length
      }
      return middle(right) < middle(-right)
    }
    expect(worlds.filter(isFartherOn)).toHaveLength(10)
  })
})

describe('rule-reversal', () => {
  it('turns the rule with the right choice that makes 8 of the last 10, and counts anew', () => {
    const run = start('rule-reversal').ready(), random = createRandom(7)
    const expected: Array<Record<string, string | number>> = []
    let rule = 'A', lately: boolean[] = []
    while (!run.engine.ended) {
      const side = worldsOf('rule-reversal')[run.world]!.taskParams![`sideIn${rule}`]
      // Right in seven trials of ten: so the count goes up and down, and often ends one short of eight
      const isRight = random.below(10) < 7, choice = (side === 'left') === isRight ? 'left' : 'right'
      run.to(choice === 'left' ? 'goalLeft' : 'goalRight')
      expect(run.outcomes().at(-1)).toBe(isRight ? 'correct' : 'error')
      lately = [...lately, isRight].slice(-10)
      const correctLately = lately.filter(right => right).length
      expected.push({ rule, choice, correctLately })
      if (correctLately >= 8) [rule, lately] = [rule === 'A' ? 'B' : 'A', []]
      run.ready()
    }
    checkDrawn(run, 'rule-reversal', repeat(12, 20))
    const { trials } = run.engine
    expect(trials.map(({ values }) => values)).toEqual(expected)
    // It turned after 8 trials, after more than 20, and after some between
    const held = runsOf(expected.map(trial => trial.rule)).map(([, n]) => n)
    expect([Math.min(...held.slice(0, -1)), held.some(n => n === 9 || n === 10), Math.max(...held) > 20]).toEqual([8, true, true])
    const outcomes = run.outcomes()
    expect(run.rewards).toEqual(repeat(outcomes.filter(outcome => outcome === 'correct').length, 70))
    // A new print comes in every dark pause, also after an error: nothing tells what was right
    expect(intervals(run)).toEqual(['correct', ...outcomes.slice(0, -1)].map(outcome =>
      ({ seconds: outcome === 'correct' ? 2 : 4, switches: 1 })))
    clean(run)
  })

  it('is one maze with two prints; each means one side under one rule, and the other side under the other', () => {
    const { reeds, waves } = compiledWorlds('rule-reversal'), meaning = worldsOf('rule-reversal')
    expect(meaning.reeds!.taskParams).toEqual({ sideInA: 'right', sideInB: 'left' })
    expect(meaning.waves!.taskParams).toEqual({ sideInA: 'left', sideInB: 'right' })
    const maze = ({ id, primitives, zones, spawns, lights, environment }: typeof reeds & object) => ({
      primitives: primitives.map(p => (p.material === id ? { ...p, material: 'print' } : p)),
      zones, spawns, lights, environment,
    })
    expect(maze(waves!)).toEqual(maze(reeds!))
    // On both sides of the stem and of the arms
    expect(waves!.primitives.filter(p => p.material === 'waves').map(p => p.id).sort())
      .toEqual(['leftArmInner', 'leftArmOuter', 'rightArmInner', 'rightArmOuter', 'stemLeft', 'stemRight'])
  })
})

describe('longer-corridor', () => {
  it('grows after five rewards in a row, counts anew after a run that took too long, and stops at 240 cm', () => {
    const run = start('longer-corridor')
    const laps = (n: number) => { for (let i = 0; i < n; i++) run.to('reward').ready() }
    const tooLate = () => run.wait(45.1).ready()
    laps(5)
    expect(run.world).toBe('corridor120')
    // Four rewards and one run too late, twice: never five in a row
    laps(4)
    tooLate()
    laps(4)
    tooLate()
    expect(run.world).toBe('corridor120')
    laps(5)
    expect(run.world).toBe('corridor240')
    while (!run.engine.ended) laps(1)
    expect(run.switches()).toMatchObject([
      { after: 5, from: 'corridor60', to: 'corridor120' }, { after: 20, from: 'corridor120', to: 'corridor240' },
    ])
    expect(runsOf(worldsOfTrials(run))).toEqual([['corridor60', 5], ['corridor120', 15], ['corridor240', 130]])
    expect(run.outcomes().flatMap((outcome, i) => (outcome === 'tooLate' ? [i + 1] : []))).toEqual([10, 15])
    expect(run.rewards).toEqual([...repeat(5, 40), ...repeat(13, 55), ...repeat(130, 70)])
    expect(new Set(intervals(run).map(({ seconds }) => seconds))).toEqual(new Set([2]))
    expect(run.engine.ended).toBe('maxTrials')
    clean(run)
  })

  it('keeps the 60 cm before the reward and grows at the start', () => {
    const { corridor60, corridor120, corridor240 } = worldsOf('longer-corridor')
    /** What the animal sees of the last stretch: where its walls run, up to 60 cm from the end, and their look. */
    const last = ({ objects, materials, zones }: World) => {
      const walls = shapesOf([objects.find(o => o.id === 'last')!]).flatMap(o => (o.type === 'wall' ? [o] : []))
      expect(walls).toHaveLength(2)
      const seen = walls.map(({ from, to }) => [from, to].map(([x, z]) => [x, Math.min(60, z)]))
      return { zones, look: materials!.last, seen }
    }
    expect(last(corridor120!)).toEqual(last(corridor60!))
    expect(last(corridor240!)).toEqual(last(corridor60!))
    const starts = [corridor60, corridor120, corridor240].map(world => world!.spawns.start!.position[2])
    expect(starts).toEqual([54, 114, 234])
  })
})

describe('detour', () => {
  it('closes the short way after ten trials, in the garden and in its mirror image, and tells the way taken', () => {
    const run = start('detour', 'real')
    // Every way counts as a trial, whichever it is
    const ways = ['short', 'short', 'middle', 'short', 'long', 'short', 'short', 'short', 'short', 'short']
    for (const way of ways) run.to(`${way}Way`).to('goal').ready()
    expect(run.world).toBe('closed')
    // Up to the closed gate, against it, and round the middle way; then twice up to it, and round the long one
    run.to('shortWay')
    for (let i = 0; i < 20; i++) run.sample(0, -STEP)
    expect(run.place()[1]).toBeGreaterThan(-17.5)
    expect(run.place()[1]).toBeLessThan(-16.9)
    run.to('middleWay').to('goal').ready()
    run.to('shortWay').to('middleWay').to('shortWay').to('longWay').to('goal').ready()
    for (let i = 0; i < 8; i++) run.to('middleWay').to('goal').ready()
    expect(run.world).toBe('openMirrored')
    for (let i = 0; i < 10; i++) run.to('shortWay').to('goal').ready()
    while (!run.engine.ended) run.to('middleWay').to('goal').ready()
    const { trials } = run.engine
    expect(run.switches()).toMatchObject([
      { after: 10, from: 'open', to: 'closed' }, { after: 20, from: 'closed', to: 'openMirrored' },
      { after: 30, from: 'openMirrored', to: 'closedMirrored' },
    ])
    expect(runsOf(worldsOfTrials(run)).map(([, n]) => n)).toEqual([10, 10, 10, 10])
    expect(trials.map(t => t.values.way))
      .toEqual([...ways, 'middle', 'long', ...repeat(8, 'middle'), ...repeat(10, 'short'), ...repeat(10, 'middle')])
    expect(trials.slice(9, 13).map(t => t.values.triesShort)).toEqual([1, 1, 2, 0])
    // Who went back from the middle way and round by the long one had tried the middle one first
    const tried = ways.map(way => (way === 'short' ? 'none' : way))
    expect(trials.map(t => t.values.firstTried)).toEqual(
      [...tried, ...repeat(10, 'middle'), ...repeat(10, 'none'), ...repeat(10, 'middle')])
    expect(run.outcomes()).toEqual(repeat(40, 'rewarded'))
    expect(new Set(intervals(run).map(({ seconds }) => seconds))).toEqual(new Set([3]))
    expect(run.engine.ended).toBe('maxTrials')
    clean(run)
  })

  it('says which way round was tried first, also if the animal turns back at the corner', () => {
    const run = start('detour')
    for (let i = 0; i < 10; i++) run.to('shortWay').to('goal').ready()
    run.to('shortWay').to('longTurn').to([0, 45]).to('middleWay').to('goal').ready()
    const { values } = run.engine.trials.at(-1)!
    expect([run.engine.trials.at(-1)!.world, values.firstTried, values.way]).toEqual(['closed', 'long', 'middle'])
  })

  it('has two gardens that differ in the leaf of the gate alone', () => {
    const { open, closed } = worldsOf('detour')
    const { planks, ...materials } = closed!.materials!, planksTexture = planks!.texture!
    const { [planksTexture]: _, ...textures } = closed!.textures!
    expect([materials, textures]).toEqual([open!.materials, open!.textures])
    expect(shapesOf(closed!.objects).filter(o => o.id !== 'gateLeaf')).toEqual(shapesOf(open!.objects))
    expect(shapesOf(closed!.objects)).toHaveLength(shapesOf(open!.objects).length + 1)
    expect([closed!.zones, closed!.spawns, closed!.lights]).toEqual([open!.zones, open!.spawns, open!.lights])
  })

  it('has either way round on the other side in the mirror image: who always turns left takes both', () => {
    const worlds = compiledWorlds('detour')
    for (const [name, mirror] of [['open', 'openMirrored'], ['closed', 'closedMirrored']] as const) {
      const [a, b] = [worlds[name]!, worlds[mirror]!], across = ([x, y, z]: readonly number[]) => [-x! + 0, y, z]
      const places = (list: readonly { id: string, position: readonly number[] }[]) => list.map(p => [p.id, ...p.position])
      expect(places(b.primitives)).toEqual(places(a.primitives.map(p => ({ id: p.id, position: across(p.position) }))))
      for (const zone of Object.keys(a.zones)) expect(b.zones[zone]!.position).toEqual(across(a.zones[zone]!.position))
      expect([a.zones.middleWay!.position[0], b.zones.middleWay!.position[0]].map(Math.sign)).toEqual([-1, 1])
      expect(b.spawns).toEqual(a.spawns)
    }
    /** How far it is from the first junction to the goal by one way round, cm. */
    const far = (world: Id, way: Id) => {
      const [x, , z] = compiledWorlds('detour')[world]!.zones[way]!.position, ways = designs.get('detour')!.ways(world)
      return ways.to({ x, z }).distance(0, 45) + ways.to({ zone: 'goal' }).distance(x, z)
    }
    for (const world of ['closed', 'closedMirrored']) {
      expect(far(world, 'middleWay')).toBeLessThan(far(world, 'longWay') - 30)
      expect(Math.abs(far(world, 'middleWay') - far('closed', 'middleWay'))).toBeLessThan(2)
    }
  })

  it('shows the same on either side of the junction, but for larger trees on the side of the long way', () => {
    for (const world of ['closed', 'closedMirrored']) {
      const { ir } = designs.get('detour')!.result.worlds[world]!, { primitives, zones } = ir!.world
      const blank = new Map(Object.keys(ir!.world.textures).map(id => [id, new Texture()]))
      const { scene } = buildScene(ir!, blank, null), eye = new Vector3(0, DEFAULT_RIG.eyeHeight, 45)
      scene.updateMatrixWorld(true)
      /** How far one sees from the middle of the junction, `heading` degrees to a side. */
      const sight = (side: number, heading: number) => {
        const angle = (heading * Math.PI) / 180, way = new Vector3(side * Math.sin(angle), 0, -Math.cos(angle))
        return new Raycaster(eye, way).intersectObjects(scene.children)[0]!.distance
      }
      // Ahead to where the paths lead back, in steps of two degrees: no path ends farther off than the other
      for (let heading = 60; heading <= 120; heading += 2) {
        expect(sight(-1, heading), `${world}, ${heading} degrees`).toBeCloseTo(sight(1, heading), 6)
      }
      expect(sight(1, 90)).toBeCloseTo(42, 6)
      const largest = primitives.filter(p => p.material === 'crowns' && p.shape.kind === 'sphere')
        .sort((a, b) => (b.shape as { radius: number }).radius - (a.shape as { radius: number }).radius)
      const long = Math.sign(zones.longWay!.position[0])
      expect(largest.slice(0, 4).map(({ position: [x] }) => Math.sign(x))).toEqual(repeat(4, long))
    }
  })
})

/** Finds one reward after the other, drinks for ten seconds, and goes on until the session is over. */
function searchToTheEnd(id: DesignId): Run {
  const run = start(id)
  while (!run.engine.ended) {
    if (run.engine.state !== 'search') run.sample()
    else {
      const { trial, factors } = run.engine.trial!, spot = factors.spot as Id
      // If the next one lies where the animal is, it has to come from outside
      if (run.zones.includes(spot)) run.to(farthestFrom(id, run.world, spot))
      else run.to(spot)
      if (run.engine.trial?.trial === trial) continue
      for (let i = 0; i < 100 && run.engine.state === 'search' && !run.engine.ended; i++) run.sample(0, 0, 0.1)
    }
  }
  return run
}
/** The middle of the zone that is farthest from another one. */
function farthestFrom(id: DesignId, world: Id, zone: Id): Point {
  const { zones } = compiledWorlds(id)[world]!
  const middle = (of: Id): Point => [zones[of]!.position[0], zones[of]!.position[2]]
  const [x, z] = middle(zone), far = ([ox, oz]: Point) => Math.hypot(ox - x, oz - z)
  return Object.keys(zones).map(middle).sort((a, b) => far(b) - far(a))[0]!
}

/** The open spaces: every world lasts as long as it says, the change looks as it should, and the last ends all. */
function checkStays(run: Run, worlds: Id[], transition: { type: string, duration: number, motion?: string }): void {
  const seconds = 600, { trials } = run.engine, switches = run.switches()
  expect(switches.map(s => [s.from, s.to])).toEqual(worlds.slice(1).map((world, i) => [worlds[i], world]))
  // Every stay is counted from the moment the world can be seen. A timer fires at the next sample: a tenth
  // of a second later at most, for every stay and every transition
  const near = (value: number, wanted: number) => {
    expect(value).toBeGreaterThanOrEqual(wanted - 1e-6)
    expect(value).toBeLessThanOrEqual(wanted + 0.5)
  }
  switches.forEach(({ at }, i) => near(at, (i + 1) * seconds + i * transition.duration))
  near(run.seconds, worlds.length * seconds + (worlds.length - 1) * transition.duration)
  expect(run.shown.flatMap(c => (c.world === undefined ? [] : [c.transition])))
    .toEqual(worlds.slice(1).flatMap(() => [{ color: '#000000', motion: 'freeze', ...transition }, null]))
  expect(runsOf(worldsOfTrials(run)).map(([world]) => world)).toEqual(worlds)
  expect(runsOf(trials.map(t => t.values.stay)).map(([stay]) => stay)).toEqual(worlds.map((_, i) => i + 1))
  // Every reward was found but those that lay out when the time was up
  expect(run.outcomes().filter(outcome => outcome === 'timeUp')).toHaveLength(worlds.length)
  expect(run.outcomes().filter(outcome => outcome === 'found')).toHaveLength(run.rewards.length)
  expect(run.rewards.length).toBeGreaterThan(30 * worlds.length)
  expect(run.outcomes().at(-1)).toBe('timeUp')
  expect(run.engine.ended).toBe('endSession')
  clean(run)
}

describe('the open spaces', () => {
  // The walker of the designer turns round at the edge of a spot, so it finds the next one sooner than the animal above
  it.each([['cue-rotation', 3], ['object-moved', 2], ['day-to-night', 4]] as const)(
    '%s has more trials than the walker finds in the time of its %i worlds', (id, stays) => {
      const { result, ways } = designs.get(id)!
      const { trials, switches } = createTrialRun({
        R: RAPIER, result, rig: DEFAULT_RIG, waysOf: ways, trials: Infinity, walker: DEFAULT_WALKER,
      }).advance()!
      expect(switches).toBe(stays - 1)
      expect(trials.filter(({ outcome }) => outcome === 'timeUp')).toHaveLength(stays)
    })
})

describe('cue-rotation', () => {
  it('turns the card after ten minutes and back after ten more, each time in ten dark seconds', () => {
    const run = searchToTheEnd('cue-rotation')
    checkStays(run, ['cardAhead', 'cardLeft', 'cardAhead'], { type: 'blank', duration: 10 })
  })

  it('has the card ahead in one world and on the left in the other, and everything else keeps its place to it', () => {
    const { cardAhead, cardLeft } = compiledWorlds('cue-rotation')
    const middleOfCard = (world: typeof cardAhead) => {
      const card = world!.primitives.filter(p => p.material === 'card')
      expect(card).toHaveLength(9)
      return [0, 2].map(axis => card.reduce((sum, p) => sum + p.position[axis]!, 0) / 9) as Point
    }
    const [ax, az] = middleOfCard(cardAhead), [lx, lz] = middleOfCard(cardLeft)
    expect(az).toBeLessThan(-40)
    expect([ax, lx, lz].map(v => Math.round(1e3 * v) + 0)).toEqual([0, Math.round(1e3 * az), 0])
    // One number is another: the arena, with its floor, its card and its wall, is turned as a whole
    const { cardAhead: a, cardLeft: b } = worldsOf('cue-rotation')
    expect(b!.objects).toEqual([{ ...a!.objects[0]!, yaw: 90 }])
    const { objects: _, taskParams, ...rest } = a!
    expect(b).toMatchObject(rest)
    const names = (world: typeof cardAhead) => world!.primitives.map(p => p.id)
    expect([names(cardLeft), names(cardLeft).includes('floor')]).toEqual([names(cardAhead), true])
  })
})

describe('object-moved', () => {
  it('moves the ball after ten minutes, in a dark half minute, and leaves it there', () => {
    const run = searchToTheEnd('object-moved')
    checkStays(run, ['before', 'after'], { type: 'blank', duration: 30 })
    // The log says when the animal was at the ball and at its old place, though the task does nothing with it
    const visits = run.records('event').filter(r => /^enter:(atBall|oldPlace)$/.test(r.event) && r.cause === 'move')
    expect(new Set(visits.map(r => r.event))).toEqual(new Set(['enter:atBall', 'enter:oldPlace']))
    expect(visits.every(r => r.transition === null)).toBe(true)
  })

  it('has two fields that differ in the place of the ball alone', () => {
    const { before, after } = worldsOf('object-moved')
    const without = ({ objects, taskParams, zones, ...rest }: World) =>
      ({ ...rest, objects: objects.filter(o => o.id !== 'ballOnFoot') })
    expect(without(after!)).toEqual(without(before!))
    const ballOf = ({ objects }: World) => shapesOf(objects).find(o => o.id === 'ball')
    expect([ballOf(before!), ballOf(after!)])
      .toMatchObject([{ position: [21, 8, -20] }, { position: [-21, 8, -20] }])
    expect(after!.zones!.oldPlace).toEqual(before!.zones!.atBall)
  })

  it('moves the ball to the mirror image of its place: no way or reward leads to it more or less often', () => {
    const { before, after } = compiledWorlds('object-moved')
    const across = ([x, y, z]: readonly number[]) => [-x! + 0, y!, z!].join()
    const isOwnMirror = (places: readonly (readonly number[])[]) =>
      expect(places.map(across).sort()).toEqual(places.map(place => place.map(v => v + 0).join()).sort())
    for (const world of [before!, after!]) {
      const { zones, primitives, spawns } = world
      isOwnMirror(Object.entries(zones).filter(([id]) => /^spot/.test(id)).map(([, { position }]) => position))
      const wall = (id: Id) => primitives.find(p => p.id === id)!.position
      expect(wall('leftWall')[0]).toBe(-wall('rightWall')[0])
      isOwnMirror([wall('cueCard'), spawns.start!.position, zones.atTower!.position])
      isOwnMirror([zones.atColumn!.position, zones.atCube!.position])
    }
    expect(after!.zones.atBall!.position.join()).toBe(across(before!.zones.atBall!.position))
  })

  it('has an animal that remembers nothing at the ball for as long after the move as before', () => {
    // It runs from one place with reward to the next, whichever, and never looks at the objects
    const run = start('object-moved'), random = createRandom(3)
    const spots = Object.keys(compiledWorlds('object-moved').before!.zones).filter(zone => zone.startsWith('spot'))
    while (!run.engine.ended) {
      const spot = spots[random.below(spots.length)]!
      if (run.isHeld || run.zones.includes(spot)) run.sample()
      else run.to(spot, 25)
    }
    const seconds: Record<Id, number> = { before: 0, after: 0 }
    let world = 'before', since: number | null = null
    for (const r of run.log) {
      const leave = () => {
        if (since !== null) seconds[world]! += (r.t_dev_us - since) / 1e6
        since = null
      }
      if (r.type === 'world' && r.edge === 'switch') {
        leave()
        world = r.to
      } else if (r.type === 'event' && r.event === 'enter:atBall') since = r.t_dev_us
      else if (r.type === 'event' && r.event === 'exit:atBall') leave()
    }
    expect(seconds.before).toBeGreaterThan(30)
    expect(Math.abs(seconds.after! / seconds.before! - 1)).toBeLessThan(0.25)
  })
})

describe('three-rooms', () => {
  it('leads through the doors from room to room and back, with one reward in every visit', () => {
    const run = start('three-rooms', 'real')
    const round = [
      ['farDoor', 'blueRoom'], ['farDoor', 'redRoom'], ['nearDoor', 'blueRoom'], ['nearDoor', 'greyRoom'],
    ] as const
    for (const [door, room] of repeat(3, round).flat()) {
      run.to('reward').to(door)
      expect(run.world).toBe(room)
    }
    const rooms = ['greyRoom', 'blueRoom', 'redRoom', 'blueRoom']
    expect(worldsOfTrials(run)).toEqual(repeat(3, rooms).flat())
    expect(run.outcomes()).toEqual(repeat(12, 'rewarded'))
    expect(run.rewards).toEqual(repeat(12, 70))
    expect(run.switches().slice(0, 4).map(({ from, to, spawn }) => [from, to, spawn])).toEqual([
      ['greyRoom', 'blueRoom', 'nearDoor'], ['blueRoom', 'redRoom', 'nearDoor'],
      ['redRoom', 'blueRoom', 'farDoor'], ['blueRoom', 'greyRoom', 'farDoor'],
    ])

    // Through a door, round on the spot and back: two visits without a reward, and it stands where it came from
    run.to('farDoor')
    expect([run.world, run.place()]).toEqual(['blueRoom', [0, 40]])
    for (let i = 0; i < 2; i++) run.sample(0, STEP)
    expect(run.world).toBe('blueRoom') // a step back is not enough
    run.sample(0, STEP)
    expect([run.world, run.place()]).toEqual(['greyRoom', [0, -35]])
    expect(run.outcomes().slice(12)).toEqual(['noReward', 'noReward'])

    // The animal is never held, and the screen never goes black
    expect(run.records('action').filter(r => 'freeze' in r.action || 'display' in r.action)).toEqual([])
    expect(run.shown.map(c => c.transition)).toEqual(repeat(14, { type: 'cut' }))
    clean(run)
  })

  it('lasts 45 minutes, also for an animal that only runs through the doors', () => {
    const run = start('three-rooms')
    while (!run.engine.ended) run.to(run.world === 'redRoom' ? 'nearDoor' : 'farDoor')
    expect([run.engine.ended, Math.round(run.seconds / 60)]).toEqual(['maxDuration', 45])
    expect(run.engine.trials.length).toBeGreaterThan(500)
    expect(run.rewards).toEqual([])
  })

  it('gives one reward in a visit, however often the animal comes back to the place', () => {
    const run = start('three-rooms').to('reward')
    for (let i = 0; i < 15; i++) run.sample(STEP)
    run.to('reward')
    expect(run.rewards).toHaveLength(1)
    run.to('farDoor').to('nearDoor').to('reward')
    expect(run.rewards).toHaveLength(2)
  })
})

describe('day-to-night', () => {
  it('fades from day to dusk, to night and to day again, ten minutes each', () => {
    const run = searchToTheEnd('day-to-night')
    checkStays(run, ['day', 'dusk', 'night', 'day'], { type: 'fade', duration: 6, motion: 'continue' })
    // The mouse is nowhere put back to
    expect(run.switches().map(({ spawn }) => spawn)).toEqual([null, null, null])
  })

  it('changes the light around the mouse, which runs on through the clearing', () => {
    const run = start('day-to-night', 'real'), { zones } = compiledWorlds('day-to-night').day!
    const places = Object.keys(zones), at = (i: number) => places[i % places.length]!
    /** The last stretches before a change and the first after it, sample by sample. */
    const steps: Array<{ world: Id, length: number }> = []
    let i = 0
    while (run.switches().length < 1) if (!run.zones.includes(at(++i))) run.to(at(i))
    const [x, z] = run.place()
    for (let last: Point = [x, z], n = 0; n < 6 / SAMPLE; n++) {
      run.sample(0.8 * Math.cos(n / 40), 0.8 * Math.sin(n / 40))
      const [nx, nz] = run.place()
      steps.push({ world: run.world, length: Math.hypot(nx - last[0], nz - last[1]) })
      last = [nx, nz]
    }
    expect(run.world).toBe('dusk')
    expect(Math.hypot(x, z)).toBeGreaterThan(10)
    // Nothing holds it while the light goes and comes, and nothing moves it
    for (const { world, length } of steps) expect([world, length]).toEqual(['dusk', expect.closeTo(0.8, 2)])
    clean(run)
  })

  it('is one place in three lights', () => {
    const { day, dusk, night } = worldsOf('day-to-night')
    const place = ({ objects, materials, spawns, zones }: World) => ({ objects, materials, spawns, zones })
    expect(place(dusk!)).toEqual(place(day!))
    expect(place(night!)).toEqual(place(day!))
    expect(new Set([day, dusk, night].map(world => JSON.stringify(world!.lights))).size).toBe(3)
  })
})

describe('s-mirrored', () => {
  it('becomes its own mirror image after 15 laps with a reward, in the dark between two laps, and back again', () => {
    const run = start('s-mirrored')
    while (!run.engine.ended) run.to('reward').ready()
    expect(runsOf(worldsOfTrials(run))).toEqual(repeat(3, [['original', 15], ['mirrored', 15]]).flat())
    expect(run.outcomes()).toEqual(repeat(90, 'rewarded'))
    expect(run.engine.ended).toBe('maxTrials')
    expect(intervals(run)).toEqual(Array.from({ length: 89 }, (_, i) => ({ seconds: 2, switches: i % 15 === 14 ? 1 : 0 })))
    clean(run)
  })

  it('ends a lap that takes more than 90 s, and does not count it', () => {
    const run = start('s-mirrored')
    for (let lap = 1; lap <= 14; lap++) run.to('reward').ready()
    run.wait(90.1).ready()
    expect([run.outcomes().at(-1), run.world]).toEqual(['tooSlow', 'original'])
    run.to('reward').ready()
    expect(run.world).toBe('mirrored')
  })

  it('shows in the one world to the last point what a mirror would show of the other', () => {
    const { images, result: { worlds: { original, mirrored } } } = designs.get('s-mirrored')!
    expect(mirrored!.ir!.world.spawns).toEqual(original!.ir!.world.spawns)
    const [one, other] = [original, mirrored].map(world => eyeIn(world!.ir!, images)), [across, up] = [48, 30]
    // In the first lane, half way round the first bend, and in the lanes and the bend after it
    const along = [[-24, 0, -90], [20, 0, -90], [49.1, -19.1, 0], [0, -38.2, 90], [-49.1, -57.3, 0], [0, -76.4, -90]]
    for (const [x, z, heading] of along as Array<[number, number, number]>) {
      const there = one!.look({ x, z, heading }, [across, up])
      const here = other!.look({ x, z: -z, heading: 180 - heading }, [across, up])
      const inAMirror = here.map((_, i) => here[i - (i % across) + across - 1 - (i % across)]!)
      const off = there.flatMap((light, i) => light.map((l, c) => Math.abs(l - inAMirror[i]![c]!)))
      expect(Math.max(...off), `from ${x}, ${z}`).toBeLessThan(1e-3)
    }
  })
})

/** The shapes of a tree of objects without their groups. */
function shapesOf(nodes: readonly SceneNode[]): SceneNode[] {
  return nodes.flatMap(node => (node.type === 'group' ? shapesOf(node.children) : [node]))
}

describe.each(IDS)('%s', (id) => {
  it('lets an animal with a body walk from every spawn to every zone', () => {
    const { result } = designs.get(id)!
    for (const [world, { ir, manifest }] of Object.entries(result.worlds)) {
      const { spawns, zones, gravity, fall } = ir!.world
      for (const [spawn, { position: [x, feetY, z] }] of Object.entries(spawns)) {
        const queries = instantiate(RAPIER, manifest!), sensor = createZones(RAPIER, queries)
        const mover = createHoverMover(RAPIER, queries.world, { x, z, feetY, gravity, fall })
        const accidents: string[] = [], emit = ({ type }: { type: string }) => { accidents.push(type) }
        for (const [zone, { position: [zx, , zz] }] of Object.entries(zones)) {
          const way = designs.get(id)!.ways(world).to({ zone })
          for (let steps = 0; !sensor.inside.includes(zone); steps++) {
            const [tx, tz] = way.ahead(mover.x, mover.z, 4) ?? [zx, zz], dx = tx - mover.x, dz = tz - mover.z
            if (steps > 800) throw new Error(`${world}: stuck at ${mover.x}, ${mover.z} from ${spawn} to ${zone}`)
            const share = Math.min(1, 1 / Math.hypot(dx, dz))
            for (let i = 0; i < 2; i++) mover.subStep(dx * share, dz * share, 2, emit)
            mover.endSample(0.02, emit)
            sensor.update(mover.x, mover.feetY, mover.z)
          }
        }
        expect(accidents).toEqual([])
        queries.world.free()
      }
    }
  })
})
