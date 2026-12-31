// Walk mode without its interface: it gets the experiment ready (pictures, physics, ways), then goes on
// frame by frame. The clock asks for samples, somebody gives them (the author's hands, the walker or a
// recording), the session walks them, and the stage shows where that leads.
//
// Everything of a walk begins and ends here: dispose() frees the pictures, the graphics context and the
// physics, and after it no callback of the frame timer is left.
import type { CompileResult } from '../../compiler/ir.ts'
import type { Action, Id } from '../../experiment/types.ts'
import type { Rapier } from '../../motion/instantiate.ts'
import type { Press } from '../../task/actions.ts'
import { walkableMap } from '../analysis/walkable.ts'
import type { RigFacts } from '../analysis/rig.ts'
import { reasonOf } from '../core/words.ts'
import { createWalkClock } from './clock.ts'
import type { WalkClock } from './clock.ts'
import { createHands } from './hands.ts'
import type { Hands } from './hands.ts'
import { awaitedZones } from './reading.ts'
import { createWalkSession, stepAgain } from './session.ts'
import type { Recording, Standpoint, Step, WalkSession } from './session.ts'
import { createStage, MissingImages } from './stage.ts'
import type { MissingImage, ShownFrame, Stage, StageOptions } from './stage.ts'
import { createTrialRun } from './trialRun.ts'
import type { TrialRun } from './trialRun.ts'
import { createWalker } from './walker.ts'
import type { Errand, Walker, WalkerSettings } from './walker.ts'
import { createWays } from './ways.ts'
import type { Ways } from './ways.ts'

export type Phase =
  /** `images`: the ones being read now. */
  | { name: 'loading', world: Id | null, images: readonly string[] }
  /** Images that cannot be read; one can go on without them. */
  | { name: 'missing', images: readonly MissingImage[] }
  /** It could not begin, or could not go on. */
  | { name: 'broken', message: string }
  | { name: 'walking' }

/** The frame timer of the window. */
export interface Frames {
  request(callback: (ms: number) => void): number
  cancel(handle: number): void
}

export interface WalkOptions extends Omit<StageOptions, 'experiment' | 'rig' | 'onImage'> {
  /** A compiled experiment without errors. */
  result: CompileResult
  rig: RigFacts
  /** Where to begin; `ways` finds the nearest place to stand. Called before the first picture. */
  begin(waysOf: (world: Id) => Ways): Standpoint
  /** Gives Rapier, initialised. */
  rapier(): Promise<Rapier>
  frames: Frames
  /** Something of the phase, the settings or the session changed that the interface shows. */
  onChange(): void
  /** After every frame that was drawn. */
  onFrame(frame: ShownFrame): void
}

/** Who gives the samples. */
export type Leader = 'author' | 'walker' | 'recording'

export interface Walk {
  readonly phase: Phase
  /** Null until the walk begins. */
  readonly session: WalkSession | null
  readonly stage: Stage
  readonly clock: WalkClock
  readonly hands: Hands
  readonly walker: Walker | null
  readonly leader: Leader
  /** How far a recording has been walked again, 0 to 1. */
  readonly replayed: number
  /** Gets everything ready and begins; `without`: also without the images that cannot be read. */
  start(options?: { without?: boolean }): Promise<void>
  /** Begins again, from the same place or from another. */
  restart(from?: Standpoint): void
  /** Takes the trial back to its start. */
  again(): void
  /** Puts the animal somewhere at once. */
  put(place: Standpoint): void
  /** Does what an operator can do; the answer says why nothing has happened, or is null. */
  perform(action: Action | Press): Promise<string | null>
  setPaused(paused: boolean): void
  /** One sample, in a pause. */
  step(): void
  /** Lets the walker do something, or takes the walk back from it (null). */
  send(errand: Errand | null): void
  setWalker(settings: Partial<WalkerSettings>): void
  /** Walks a recording from its beginning, by default the walk so far. */
  replay(of?: Recording): void
  /** A session of many trials that the walker runs without a picture; this walk is not touched. */
  trialRun(trials: number, settings: WalkerSettings): TrialRun
  waysOf(world: Id): Ways
  /**
   * The zone the walker is going to (`isGoal`), or else the nearest that the present state waits for, and how
   * far it is to walk there; null while unknown.
   */
  readonly next: { zone: Id, distance: number, isGoal: boolean } | null
  resize(width: number, height: number, pixelRatio: number): void
  /** Draws a frame soon although nothing moves: something that is shown was switched. */
  redraw(): void
  dispose(): void
}

/** The interface is told at most this often that numbers have changed, ms. */
const TELL_MS = 80
/** Time per frame for finding ways ahead of their use, and per sample for one the walker waits for, ms. */
const WAYS_MS = 4
const THINKING_MS = 7

export function createWalk(options: WalkOptions): Walk {
  const { result, rig, frames, onFrame } = options
  const experiment = result.ir!, worlds = Object.keys(experiment.worlds)
  const images = new Set<string>()
  let phase: Phase = { name: 'loading', world: null, images: [] }
  const stage = createStage({
    ...options, experiment, rig,
    onImage(path, done) {
      if (done) images.delete(path)
      else images.add(path)
      if (phase.name === 'loading') setPhase({ ...phase, images: [...images] })
    },
  })
  const hands = createHands(rig)
  const clock = createWalkClock({
    periodMs: rig.samplePeriodS * 1000, delayMs: stage.delayMs, latestMs: () => stage.latestMs,
  })
  const ways = new Map<Id, Ways>()
  let R: Rapier | null = null
  let from: Standpoint | null = null
  let session: WalkSession | null = null
  let walker: Walker | null = null
  let recording: Recording | null = null
  let next: Walk['next'] = null
  let disposed = false
  let handle = 0
  let lastMs: number | null = null
  /** The moment that the picture shows; NaN: something of it was changed, it has to be drawn again. */
  let drawn = NaN
  /** When the interface was told last, up to which event, and what `next` was. */
  let toldMs = -Infinity, toldEvent = 0, toldNext = ''

  /** Asks for the next frame. In a pause in which nothing changes nobody does: a walk that is left alone costs nothing. */
  function wake(): void {
    if (handle || phase.name !== 'walking') return
    lastMs = null
    handle = frames.request(loop)
  }
  function onChange(): void {
    wake()
    options.onChange()
  }

  function setPhase(to: Phase): void {
    phase = to
    onChange()
  }

  function waysOf(world: Id): Ways {
    let found = ways.get(world)
    if (!found) {
      const ir = result.worlds[world]!.ir!
      // The task can put the animal on any of the spawns
      const map = walkableMap(ir, rig, { from: Object.keys(ir.world.spawns) })
      ways.set(world, found = createWays(ir.world, map, rig))
    }
    return found
  }

  // ---- beginning ----

  async function start({ without = false }: { without?: boolean } = {}): Promise<void> {
    images.clear()
    setPhase({ name: 'loading', world: null, images: [] })
    const missing = new Map<string, MissingImage>()
    /** Loads a world; what it lacks is noted, once for all the worlds that share it, and told with the rest. */
    const prepare = (world: Id) => stage.prepare(world, { without }).catch((error: unknown) => {
      if (!(error instanceof MissingImages)) throw error
      for (const image of error.images) if (!missing.has(image.path)) missing.set(image.path, image)
    })
    try {
      const starting = options.rapier()
      starting.catch(() => {}) // reported below, once it is waited for
      from ??= options.begin(waysOf)
      await prepare(from.world)
      if (disposed) return
      if (!missing.size) {
        await stage.ready()
        R = await starting
        if (disposed) return
        // After a second start without the images that another world lacks, this one has begun already
        if (!session) begin(from)
        stage.frame(stage.latestMs)
      }
      // The other worlds behind the first picture, before the clock starts: no change of world waits then
      for (const world of worlds) {
        if (world === from.world) continue
        setPhase({ name: 'loading', world, images: [] })
        await prepare(world)
        if (disposed) return
      }
      if (missing.size) return setPhase({ name: 'missing', images: [...missing.values()] })
      await stage.ready()
      if (disposed) return
      worlds.forEach(waysOf)
      setPhase({ name: 'walking' })
    } catch (error) {
      if (!disposed) fail(error)
    }
  }

  function fail(error: unknown): void {
    console.warn('Walk mode has stopped:', error)
    setPhase({ name: 'broken', message: reasonOf(error) })
  }

  function begin(at: Standpoint): void {
    session?.free()
    session = createWalkSession({ R: R!, result, rig, from: at })
    walker = createWalker(session, waysOf, rig.samplePeriodS, walker?.settings)
    recording = null
    next = null
    hands.letGo()
    // The first sample is a standing one: the task starts with it, and there is a pose to show
    show(session.step([0, 0, 0]))
    clock.settle()
    clock.paused = false
  }

  /** A sample, and the zones where the settings have them since. */
  function show(step: Step): void {
    stage.show(step)
    stage.moveZones(Object.fromEntries(Object.entries(session!.bodies).map(([id, { world }]) => [id, world])))
  }

  // ---- going on ----

  /**
   * The author has stepped in, and may have moved the animal: a standing sample shows it at its new place, and the
   * task that begins a trial again with it is in its state, also in a pause, where no other sample would come. What
   * the walker could not do before it tries again from there.
   */
  function moved(): void {
    recording = null
    next = null
    show(session!.step([0, 0, 0]))
    walker!.send(walker!.errand)
    clock.settle()
    onChange()
  }

  function sample(): void {
    if (hands.active) {
      // The author goes on from here
      recording = null
      if (walker!.errand || walker!.lost) walker!.send(null)
    }
    const step = recording ? stepAgain(session!, recording)
      : session!.step(walker!.errand ? walker!.sample(THINKING_MS) : hands.sample())
    if (step) return show(step)
    // A recording ends where the walk ended, in a pause: the author decides how to go on
    recording = null
    clock.paused = true
    onChange()
  }

  function loop(ms: number): void {
    const passed = lastMs === null ? 0 : ms - lastMs
    lastMs = ms
    handle = 0
    let goesOn = !passed // the first frame after a rest: only the next one takes the picture on
    try {
      clock.advance(passed, sample)
      if (!lookAhead() || !clock.paused) goesOn = true
      // In a pause the picture stands: it is drawn again only if something of it was changed
      if (clock.shownMs !== drawn) {
        onFrame(stage.frame(drawn = clock.shownMs))
        goesOn = true
      }
    } catch (error) {
      return fail(error) // a mistake of this program, or the graphics driver: say so rather than stand still
    }
    // Of an event at once, of the numbers that change all the time now and then; in a pause only `next` can
    // still come to be known
    const event = session!.events.at(-1)?.n ?? 0, now = JSON.stringify(next)
    if (event !== toldEvent || (ms - toldMs >= TELL_MS && (!clock.paused || now !== toldNext))) {
      toldMs = ms
      toldEvent = event
      toldNext = now
      options.onChange()
    }
    if (goesOn || now !== toldNext) handle ||= frames.request(loop)
  }

  /** Finds the ways to the zones the state waits for, a little per frame, and which of them is nearest; false while it looks. */
  function lookAhead(): boolean {
    const { engine, task, world, zones, place: { x, z } } = session!
    const { goal } = walker!, there = session!.zonesIn(world), isGoal = goal !== null && 'zone' in goal && !goal.outside
    const wanted = isGoal ? [goal.zone] : !task ? there : engine!.ended ? [] : awaitedZones(task, engine!.state!)
    next = null
    const found = wanted.filter(zone => there.includes(zone) && !zones.includes(zone))
      .map(zone => ({ zone, way: waysOf(world).to({ zone }, session!.bodies[world]!.world.zones) }))
    for (const { way } of found) if (!way.advance(WAYS_MS)) return false // the rest in the next frames
    for (const { zone, way } of found) {
      const distance = way.distance(x, z)
      if (!next || distance < next.distance) next = { zone, distance, isGoal }
    }
    return true
  }

  return {
    get phase() { return phase },
    get session() { return session },
    stage, clock, hands,
    get walker() { return walker },
    get leader() { return recording ? 'recording' : walker?.errand ? 'walker' : 'author' },
    get replayed() { return recording ? (3 * session!.samples) / recording.samples.length : 1 },
    start,
    restart(at = from!) {
      const errand = walker!.errand
      from = at
      begin(at)
      if (errand?.kind === 'task') walker!.send(errand)
      onChange()
    },
    again() {
      if (!session!.canRepeat) return
      session!.again()
      moved()
    },
    put(place) {
      session!.put(place)
      moved()
    },
    async perform(action) {
      const refused = await session!.perform(action)
      if (refused !== null) return refused
      // Who steps in goes on from here. In a pause no other sample would come that shows what it has done
      recording = null
      if (clock.paused) moved()
      else onChange()
      return null
    },
    setPaused(paused) {
      clock.paused = paused
      onChange()
    },
    step() {
      clock.paused = true
      clock.step(sample)
      onChange()
    },
    send(errand) {
      recording = null
      walker!.send(errand)
      onChange()
    },
    setWalker(change) {
      Object.assign(walker!.settings, change)
      onChange()
    },
    replay(of = session!.recording()) {
      begin(of.from)
      recording = of
      onChange()
    },
    trialRun: (trials, chosen) => createTrialRun({ R: R!, result, rig, waysOf, trials, walker: chosen }),
    waysOf,
    get next() { return next },
    resize(width, height, pixelRatio) {
      stage.resize(width, height, pixelRatio)
      drawn = NaN
      wake()
    },
    redraw() {
      drawn = NaN
      wake()
    },
    dispose() {
      disposed = true
      frames.cancel(handle)
      stage.dispose()
      session?.free()
      session = null
      walker = null
    },
  }
}
