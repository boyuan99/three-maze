// The bridge between a walk (src/designer/walk) and its components: it makes the walk for the screen it
// is shown on, mirrors what they show (a reading some ten times a second, the phase, the settings of the
// view) and gives them the few things one can do. The walk itself stays plain, as the model does.
import { inject, onBeforeUnmount, provide, reactive, shallowRef } from 'vue'
import type { InjectionKey, ShallowRef } from 'vue'
import type { Action, Id } from '../../../experiment/types.ts'
import type { Rapier } from '../../../motion/instantiate.ts'
import type { Press } from '../../../task/actions.ts'
import { reasonOf } from '../../core/words.ts'
import { placeInView, viewOf, worldsToBegin } from '../../walk/beginnings.ts'
import { RATES } from '../../walk/clock.ts'
import { eventsText } from '../../walk/events.ts'
import { offersOf, readWalk, troubleNow } from '../../walk/reading.ts'
import type { Offers, Reading } from '../../walk/reading.ts'
import { startOf } from '../../walk/session.ts'
import type { Recording, Standpoint } from '../../walk/session.ts'
import type { ShownFrame } from '../../walk/stage.ts'
import { createWalk } from '../../walk/walk.ts'
import type { Leader, Phase, Walk } from '../../walk/walk.ts'
import type { Trouble } from '../../walk/walker.ts'
import { createFrames } from '../../viewport/frames.ts'
import { useDesigner } from '../context.ts'
import type { Act } from './keys.ts'

export interface WalkState {
  phase: Phase
  paused: boolean
  rate: number
  leader: Leader
  /** Of the author and of the walker, cm/s. */
  pace: number
  walkerPace: number
  mistakes: number
  replayed: number
  next: Walk['next']
  /** What the walker could not do, and whether it has given up over it. */
  trouble: Trouble | null
  lost: boolean
  canRepeat: boolean
  world: Id
  // The view
  zones: boolean
  folded: boolean
  /** Width by height of the picture; 0: as the window. */
  shape: number
  /** The list of events has every step. */
  every: boolean
  /** The card of keys: a few at the start of a walk, all of them when asked for. */
  keys: 'short' | 'full' | null
  trials: boolean
  /** The mouse belongs to the picture. */
  looking: boolean
}

export interface WalkUi {
  readonly walk: ShallowRef<Walk | null>
  /** Components may set what belongs to the view. */
  state: WalkState
  reading: ShallowRef<Reading | null>
  /** The worlds a walk can begin in; more than one if the edited one is not the first. */
  worlds: Id[]
  /** What the operator of a session can change and press; null if nothing. */
  offers: Offers | null
  /** Called after every frame that was drawn. */
  frames: Set<(frame: ShownFrame) => void>
  open(canvas: HTMLCanvasElement, size: { width: number, height: number }): void
  /** What a key does, or a button that has one. */
  act(what: Act): void
  /** Who uses the keys has read the short card of them. */
  closeShortCard(): void
  setRate(rate: number): void
  changePace(by: -1 | 1): void
  setPace(pace: number): void
  /** From the start of a world. */
  beginIn(world: Id): void
  /** Does what the operator of a session could do; if it cannot be done, a message says why. */
  perform(action: Action | Press): Promise<void>
  toggleWalker(): void
  watch(recording?: Recording): void
  setEvery(every: boolean): void
  /** Puts the whole list of events on the clipboard. */
  copyEvents(): Promise<void>
  leave(): void
  /** Leaves, with the 3D view looking at a place, by default where the animal stands. */
  leaveHere(place?: Standpoint): void
}

const WALK: InjectionKey<WalkUi> = Symbol('walk')

export function useWalk(): WalkUi {
  const walk = inject(WALK)
  if (!walk) throw new Error('useWalk() outside walk mode')
  return walk
}

/** Rapier is loaded when somebody walks for the first time: the editor itself needs none. */
let loaded: Promise<Rapier> | null = null
const rapier = (): Promise<Rapier> => loaded ??= import('@dimforge/rapier3d-compat').then(async ({ default: R }) => {
  await R.init()
  return R
})

export function provideWalk(): WalkUi {
  const ui = useDesigner()
  const { bench, model } = ui
  const { result, rig } = model
  const walk = shallowRef<Walk | null>(null)
  const reading = shallowRef<Reading | null>(null)
  const frames = new Set<(frame: ShownFrame) => void>()
  const worlds = worldsToBegin(result, model.doc.worldId)
  const state = reactive<WalkState>({
    phase: { name: 'loading', world: null, images: [] }, paused: false, rate: 1, leader: 'author', pace: 0,
    walkerPace: 0, mistakes: 0, replayed: 0, next: null, trouble: null, lost: false, canRepeat: false, world: model.doc.worldId,
    zones: false, folded: false, shape: 0, every: false, keys: 'short', trials: false, looking: false,
  }) as WalkState

  function mirror(): void {
    const now = walk.value
    if (!now) return
    const { session, clock, hands, walker } = now
    Object.assign(state, {
      phase: now.phase, paused: clock.paused, rate: clock.rate, leader: now.leader, pace: hands.pace,
      walkerPace: walker?.settings.pace ?? 0, mistakes: walker?.settings.mistakes ?? 0, replayed: now.replayed,
      next: now.next, trouble: walker && session ? troubleNow(walker, session) : null, lost: walker?.lost ?? false,
      canRepeat: session?.canRepeat ?? false, world: session?.world ?? state.world,
    } satisfies Partial<WalkState>)
    if (session) reading.value = readWalk(session, state)
  }

  const api: WalkUi = {
    walk, state, reading, worlds, frames, offers: offersOf(result.ir?.task ?? null),
    open(canvas, { width, height }) {
      try {
        walk.value = createWalk({
          canvas, width, height, pixelRatio: devicePixelRatio, result, rig, rapier,
          url: path => model.assets.url(path),
          begin(waysOf) {
            const { view } = model.notes, { worldId } = model.doc
            const seen = bench.walkFrom === 'view' && view ? placeInView(worldId, view, waysOf(worldId)) : null
            return seen ?? startOf(result)
          },
          frames: createFrames(),
          onChange: mirror,
          onFrame: (frame) => { for (const see of frames) see(frame) },
        })
      } catch (error) {
        state.phase = { name: 'broken', message: reasonOf(error) }
        return
      }
      mirror()
      void walk.value.start()
    },
    act(what) {
      if (what !== 'keys') api.closeShortCard()
      const now = walk.value!
      switch (what) {
        case 'pause': return now.setPaused(!state.paused)
        case 'step': return now.step()
        case 'slower': case 'faster':
          return api.setRate(RATES[RATES.indexOf(state.rate) + (what === 'faster' ? 1 : -1)] ?? state.rate)
        case 'restart': return now.restart()
        case 'again': return now.again()
        case 'walker': return api.toggleWalker()
        case 'zones': state.zones = !state.zones; return
        case 'fold': state.folded = !state.folded; return
        // From the short card to the whole one, and away
        case 'keys': state.keys = state.keys === 'full' ? null : 'full'; return
        case 'here': return api.leaveHere()
      }
    },
    closeShortCard() { if (state.keys === 'short') state.keys = null },
    setRate(rate) {
      walk.value!.clock.rate = rate
      mirror()
    },
    changePace(by) {
      walk.value!.hands.changePace(by)
      mirror()
    },
    setPace(pace) {
      walk.value!.hands.pace = pace
      mirror()
    },
    beginIn: world => walk.value!.restart(startOf(result, world)),
    async perform(action) {
      const refused = await walk.value!.perform(action)
      if (refused !== null) ui.notify(refused, { tone: 'bad' })
    },
    toggleWalker() {
      const now = walk.value!
      now.send(now.leader === 'walker' ? null : { kind: 'task' })
    },
    watch(recording) {
      state.keys = null
      walk.value!.replay(recording)
    },
    setEvery(every) {
      state.every = every
      mirror()
    },
    async copyEvents() {
      const events = walk.value?.session?.events ?? []
      await navigator.clipboard.writeText(eventsText(events))
      ui.notify(`${events.length} events copied as a table`)
    },
    leave() { bench.screen = 'edit' },
    leaveHere(place = walk.value?.session?.place) {
      if (place) {
        model.doc.enter(place.world)
        model.rememberView(viewOf(place))
        Object.assign(bench, { workspace: 'world', view: 'perspective' })
        ui.notify('The place is in the middle of the view')
      }
      api.leave()
    },
  }
  onBeforeUnmount(() => {
    walk.value?.dispose()
    walk.value = null
  })
  provide(WALK, api)
  return api
}
