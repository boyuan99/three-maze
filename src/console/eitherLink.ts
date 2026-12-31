// The control window's link to whatever runs: the backend of v0.3, which is always there (sessionLink.js), or the rig runtime of v1, which is
// there for one session (runtimeLink.ts). It has the interface of these two, so that src/stores/session.js sees one link and one session,
// and no page has to know of which version that is.
//
//   const link = createEitherLink({ design, factsOf, onLink, onStatus, onEvents, onPositions, onLicks, onStep })
//   link.connect()
//   link.connectRuntime(access)       // the main process has started a session of v1 (window.electron.onRuntime): { url, token, ... }
//   link.connectRuntime(null)         // ... and its runtime has gone
//
// It tells of one session at a time, and the steps go to that one. A session of v1 is shown from the first word of its runtime on, and
// stays when it is over, until another one begins, of either version: what the backend goes on telling of its own last session is left out
// meanwhile. One that goes on never makes way for one that does not.
//
// The state of the link is that of the runtime as long as its session goes on, and else that of the backend.
//
// describe() asks the backend about an experiment of v0.3. One of v1 is described by its file and the rig file, which `factsOf(file)` gets.
import { describeDesign, IS_DESIGN } from './designStart.ts'
import type { DesignFacts } from './designStart.ts'
import type { PositionRow } from './plan.ts'
import { createRuntimeLink } from './runtimeLink.ts'
import type { RuntimeAccess, RuntimeLink, RuntimeLinkOptions } from './runtimeLink.ts'
import { createSessionLink } from './sessionLink.js'
import type { SessionStatus } from './sessionLink.js'

type Side = 'backend' | 'runtime'
type State = SessionStatus['state'] | 'lost'
type LinkState = Parameters<NonNullable<RuntimeLinkOptions['onLink']>>
export interface EitherLinkOptions extends Omit<RuntimeLinkOptions, keyof RuntimeAccess | 'onPositions'> {
  /** `world`: of v1, the one that all of them lie in */
  onPositions?(rows: PositionRow[], world?: string): void
  factsOf?(file: string): Promise<DesignFacts>
}

const isGoingOn = (state?: State): boolean => state === 'starting' || state === 'running'
const isOver = (state?: State): boolean => state === 'ended' || state === 'failed'

export function createEitherLink({ design, factsOf, onLink, onStatus, onEvents, onPositions, onLicks, onStep }: EitherLinkOptions) {
  let shown: Side = 'backend'
  const states: Partial<Record<Side, State>> = {}, links: Record<Side, LinkState> = { backend: ['off', ''], runtime: ['off', ''] }
  let linkTold = String(links.backend)
  let runtime: RuntimeLink | null = null, runtimes = 0
  /** The runtime that is there, as the main process has told it */
  let access: RuntimeAccess | null = null

  function tellLink(): void {
    const now = shown === 'runtime' && !isOver(states.runtime) ? links.runtime : links.backend
    if (String(now) === linkTold) return
    linkTold = String(now)
    onLink?.(...now)
  }

  /** What one of the two calls with its news. `isStill`: whether it is the runtime that was given last */
  function newsOf(side: Side, isStill = () => true) {
    const other = side === 'backend' ? 'runtime' : 'backend'
    const ifShown = <A extends unknown[]>(take?: (...news: A) => void) => (...news: A): void => { if (isStill() && shown === side) take?.(...news) }
    return {
      onEvents: ifShown(onEvents), onPositions: ifShown(onPositions), onLicks: ifShown(onLicks), onStep: ifShown(onStep),
      onLink(...now: LinkState): void {
        if (!isStill()) return
        links[side] = now
        tellLink()
      },
      onStatus(status: SessionStatus, state: State, cameAt = Date.now()): void {
        if (!isStill()) return
        // A runtime has just one session, which may have failed when this window hears of it
        const isNews = isGoingOn(state) || (side === 'runtime' && states.runtime === undefined)
        states[side] = state
        if (isNews && !isGoingOn(states[other])) shown = side
        if (shown === side) onStatus?.(status, state, cameAt)
        tellLink()
      }
    }
  }
  const backend = createSessionLink(newsOf('backend'))
  const isSeen = () => shown === 'runtime' && runtime !== null

  return {
    connect: () => backend.connect(),

    connectRuntime(given: RuntimeAccess | null): void {
      if (!given) {
        access = null
        runtime?.leave()
        return
      }
      if (given.url === access?.url && given.token === access.token) return // it may be told more than once
      access = given
      void runtime?.disconnect()
      delete states.runtime
      const own = ++runtimes
      runtime = createRuntimeLink({ ...given, design, ...newsOf('runtime', () => own === runtimes) })
      runtime.connect()
    },

    /** Leaves the session as it is. What is known of it becomes old */
    async disconnect(): Promise<void> {
      access = null
      await Promise.all([backend.disconnect(), runtime?.disconnect()])
    },

    step: (action: string, args?: object) => isSeen() ? runtime!.step(action, args) : backend.step(action, args),
    async describe(file?: string, rig?: Record<string, string>): ReturnType<RuntimeLink['describe']> {
      // A session of v1 comes first, too, also while its runtime is only starting
      if (access && !isOver(states.runtime)) return runtime!.describe(file)
      if (!factsOf || !file || !IS_DESIGN.test(file)) return backend.describe(file!, rig)
      // Which ports there are the backend knows, if it answers
      try {
        const [facts, { description }] = await Promise.all([factsOf(file), backend.describe(undefined as never)])
        return describeDesign(file, facts, description?.ports ?? null)
      } catch (error) {
        return { description: null, words: `The rig file could not be looked at: ${error instanceof Error ? error.message : error}` }
      }
    },
    walk: (on: boolean) => isSeen() ? runtime!.walk(on) : backend.walk(on),
    drive(parts: { forward?: number, left?: number, turn?: number }): void {
      if (isSeen()) runtime!.drive(parts)
      else backend.drive(parts)
    }
  }
}
export type EitherLink = ReturnType<typeof createEitherLink>
