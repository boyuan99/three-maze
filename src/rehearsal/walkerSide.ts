// The walker of a rehearsal: that of the scene designer (src/designer/walk/walker.ts), which goes for the reward, with the ball of the
// rig runtime under its feet. It runs in a worker of its own (./walkerWorker.ts), because its thoughts take their time: the map of a large
// world some tenths of a second, a new way some ms. The motion worker, whose poses are what the animal sees, only tells it after each
// sample how things stand (./witness.ts) and takes the answer. So the picture of a rehearsal keeps its time as that of a session does.
//
// It walks in what it is told, and not in a copy of its own: whatever an operator does, and however late the ball rolls, it sees where the
// animal is and goes on from there. What it wants for the next sample comes some ms late, and rolls the ball during that one and the next.
import type { CompiledExperiment } from '../compiler/ir.ts'
import { sceneOf, worldWith } from '../compiler/ir.ts'
import { rigFacts } from '../designer/analysis/rig.ts'
import { walkableMap } from '../designer/analysis/walkable.ts'
import type { TaskView } from '../designer/walk/prospects.ts'
import { createWalker } from '../designer/walk/walker.ts'
import type { Trouble, Walked, Walker } from '../designer/walk/walker.ts'
import { createWays } from '../designer/walk/ways.ts'
import type { Ways } from '../designer/walk/ways.ts'
import type { Id } from '../experiment/types.ts'
import { FULL_SPEED, FULL_TURN } from './port.ts'
import type { FromWalker, Parts, Sight, ToWalker } from './port.ts'

/** cm/s, as the walker of v0.3 */
const PACE = 30
/** Now and then it goes past the reward on purpose: a rehearsal is to show what comes of that, too */
const MISTAKES = 0.15

/** So many troubles at most come of one sample. */
const RECENT = 8

const part = (speed: number, full: number): number => Math.max(-1, Math.min(1, speed / full))

export interface WalkerOptions { experiment: CompiledExperiment, eyeHeight: number, seed: number, mistakes?: number }

/** Gives what takes the messages of the motion worker; `answer` gets those for it. */
export function createWalkerSide(
  { experiment, eyeHeight, seed, mistakes = MISTAKES }: WalkerOptions, answer: (message: FromWalker) => void,
): (message: ToWalker) => void {
  const { task, worlds } = experiment
  let engine: TaskView | null = null
  /** The worlds with their zones where the settings have them by now */
  const bodiesNow = () => Object.fromEntries(Object.entries(worlds).map(([id, world]) => [id, { world: worldWith(world, engine?.variables ?? {}) }]))
  let bodies = bodiesNow()
  const known = new Map<Id, Ways>()
  let periodS = 0
  let walker: Walker | null = null
  let sight: Sight | null = null
  let samples = 0
  let isOn = false
  /** What was told since it was sent: the same trouble again is no news. */
  let told = new Set<string>()
  let heard = new WeakSet<Trouble>()

  function waysOf(world: Id): Ways {
    let ways = known.get(world)
    if (!ways) {
      const rig = rigFacts({ eyeHeight, samplePeriodS: periodS }), scene = sceneOf(experiment, world)
      // The task can put the animal on any of the spawns
      ways = createWays(scene.world, walkableMap(scene, rig, { from: Object.keys(scene.world.spawns) }), rig)
      known.set(world, ways)
    }
    return ways
  }

  /** What the last message said, as the walker asks for it. */
  const session: Walked = {
    task,
    get bodies() { return bodies },
    get engine() { return engine },
    get world() { return sight!.world },
    get place() { return sight! },
    get airborne() { return sight!.airborne },
    get frozen() { return sight!.frozen },
    get samples() { return samples },
    get seconds() { return sight!.seconds },
    get epoch() { return sight!.epoch },
    get steps() { return sight!.steps },
    get zones() { return sight!.zones },
    get events() { return [{ n: sight!.news }] },
    zonesIn: world => Object.keys(worlds[world]!.zones),
  }

  function send(): void {
    told = new Set()
    heard = new WeakSet(walker!.troubles.slice(-RECENT))
    walker!.send({ kind: 'task' })
  }

  /** It gives up some seconds after its last trouble, if nothing has come of waiting, or at once after a fall. */
  function tellTroubles(wasLost: boolean): void {
    const { troubles, lost } = walker!, last = troubles.at(-1), givesUp = lost && !wasLost
    const tell = ({ reason, zone }: Trouble, gaveUp: boolean) => answer({ type: 'trouble', trouble: reason, zone, gaveUp })
    for (const one of troubles.slice(-RECENT)) {
      if (heard.has(one)) continue
      const sign = `${one.reason} ${one.zone}`
      if (!told.has(sign) && !(givesUp && one === last)) tell(one, false)
      heard.add(one)
      told.add(sign)
    }
    if (givesUp && last) tell(last, true)
  }

  function look(next: Sight): void {
    sight = next
    samples++
    if (next.task !== undefined) {
      engine = next.task
      bodies = bodiesNow()
    }
    if (!isOn || !periodS) return
    walker ??= createWalker(session, waysOf, periodS, { pace: PACE, mistakes, seed, turning: FULL_TURN })
    // Somebody has put it elsewhere: what it could not do before it tries again from there
    if (!walker.errand || (walker.lost && next.steps === 0)) send()
    const wasLost = walker.lost, [forward, left, turn] = walker.sample()
    const parts: Parts = { forward: part(forward / periodS, FULL_SPEED), left: part(left / periodS, FULL_SPEED), turn: part(turn / periodS, FULL_TURN) }
    answer({ type: 'drive', parts })
    tellTroubles(wasLost)
  }

  return (message) => {
    if (message.type === 'sight') look(message.sight)
    else if (message.type === 'walk') {
      isOn = message.on
      walker?.send(null)
    } else {
      periodS = message.periodUs / 1e6
      // Before the first sample, while the frame clock is checked: later the animal would stand and wait
      for (const world of Object.keys(worlds)) waysOf(world)
    }
  }
}
