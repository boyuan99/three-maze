// The control window without pages, on the store of the running session: it looks at the store as src/control/ does, after each change and
// once a second, and says what its plain modules make of it (voice.ts, events.ts). The time may be virtual or real.
import { watch } from 'vue'
import { inShort, linesOf } from '../../../src/console/events.ts'
import type { EventLine } from '../../../src/console/events.ts'
import { alarmsOf, partsOf, startFacts, sumFacts, titleOf, voiceOf } from '../../../src/console/voice.ts'
import type { WindowState } from '../../../src/console/voice.ts'
import { createWatch } from '../../../src/console/watch.ts'
import type { SessionStore } from '../../../src/console/watch.ts'
import type { useSessionStore } from '../../../src/stores/session.js'

export function windowOf(store: ReturnType<typeof useSessionStore>) {
  const watcher = createWatch(), page: Partial<WindowState> = { known: {} }
  let seen = watcher.see(store as SessionStore, Date.now())
  const look = (): void => { seen = watcher.see(store as SessionStore, Date.now()) }
  const stop = watch([() => store.status, () => store.state, () => store.events, () => store.steps, () => store.trial, () => store.trials], look, { flush: 'sync' })
  const ticks = setInterval(look, 1000), tone = (it: { tone?: string | undefined }) => it.tone ? ` (${it.tone})` : ''
  const inWords = (line: EventLine) => `${line.byHand ? '*' : ''}${line.text}${line.more && ` | ${line.more}`}${tone(line)}`
  const now = () => Date.now(), state = (): WindowState => ({ ...seen, ...page })
  return {
    watcher, page, look,
    get session() { return seen.session! },
    /** 'bad: The valve may be open. Shut off the water ...' */
    get voice(): string {
      const { tone, text, why } = voiceOf(state(), alarmsOf(state(), now()), now())
      return `${tone}: ${text}${why ? `. ${why}` : ''}`
    },
    get alarms(): string[] { return alarmsOf(state(), now()).map(({ text, why, tone }) => `${tone}: ${text}. ${why}`) },
    /** Somebody has seen what is wrong now, and wants to hear no more of it */
    seen(): void { page.known = Object.fromEntries(alarmsOf(state(), now()).map(({ id }) => [id, Infinity])) },
    get title(): string { return titleOf(state(), voiceOf(state(), alarmsOf(state(), now()), now()), now()) },
    /** The line of facts: while it starts, while it runs, and when it is over */
    get facts(): string[] {
      const its = seen.session!
      if (its.state === 'starting') return startFacts(its, now(), 'on screen 2').map(({ text }) => text)
      if (its.state === 'ended') return sumFacts(its, voiceOf(state(), [], now()), now()).map(fact => fact.text + tone(fact))
      return partsOf(state(), alarmsOf(state(), now()), now()).map(({ name, text, tone: is }) => `${name} ${text}${tone({ tone: is })}`)
    },
    /** The lines of the list of events, in short, the newest first: '*' for what a person did */
    get lines(): string[] { return inShort(linesOf(seen.session!, now())).map(inWords) },
    /** ... with one for every trial */
    get allLines(): string[] { return linesOf(seen.session!, now()).map(inWords) },
    close(): void {
      stop()
      clearInterval(ticks)
    }
  }
}
