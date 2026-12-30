// The course of a session or rehearsal in this window, from the press on Run to the last look at its summary. What the backend tells of
// it, and since when something is wrong with it, src/console/watch.ts puts together; here is what a person does: start, cancel, end,
// close. Nothing else in the window starts or ends one.
//
// A session that runs is never hidden, whatever somebody has pressed: nobody shall believe that it has stopped.
import { computed, ref, shallowRef, watch } from 'vue'
import type { ShallowRef } from 'vue'
import { pastOf } from '../console/past.ts'
import type { PastRecord } from '../console/past.ts'
import type { SessionStatus } from '../console/sessionLink.js'
import type { Seen, SeenSession, Watch } from '../console/watch.ts'
import type { ShownScene } from '../electron.d.ts'
import type { useSessionStore } from '../stores/session.js'

/** What is to be started: rest.startOf() makes it of an entry of the list */
export interface Start {
  /** Its id in the list, and its file in experiments/ */
  entry: string
  experiment: string
  maze: string | null
  rehearsal: boolean
  /** With what it will begin: it stands on the page until the backend tells its own */
  settings: SessionStatus['settings']
  /** Of v1: which animal it will be with, if somebody has said it */
  animal?: string
  /** Why it cannot be started yet, in words, and what on the page at rest helps, by its data-key; the list that has more of it; and whom to tell that
   *  somebody has read it */
  trouble?: { words: string, focus: string, list?: 'problems', told?(): void }
  /** Opens its window, or says why not: library.start(entry, { rehearsal }). `isWanted`: whether nobody has given it up since */
  open(isWanted: () => boolean): Promise<{ isOpen: boolean, why: string }>
}
/** A kept record of a session; `entry` is the id in the list of what was started, '' if nobody knows */
export type KeptRecord = PastRecord & { entry?: string }

/** How long the backend may take to tell that a session is over, after it has ended it, and to let go of a start that was cancelled, ms */
const TOLD_WITHIN_MS = 3000, FREE_WITHIN_MS = 10_000
/** Of so many sessions that have ended the paths and events are kept, which take some megabytes each */
const MOST_KEPT = 20

/** Resolves as soon as it is so, or to false if that takes too long */
const when = (is: () => boolean, ms: number) => new Promise<boolean>((resolve) => {
  const end = (answer: boolean) => {
    stop()
    clearTimeout(late)
    resolve(answer)
  }
  const late = setTimeout(end, ms, false), stop = watch(is, (now) => { if (now) end(true) }, { flush: 'sync' })
  if (is()) end(true)
})

/** `look` sees anew what `seen` holds: after everything that a person has done */
export function createCourse(store: ReturnType<typeof useSessionStore>, watcher: Watch, seen: ShallowRef<Seen>, look: () => void) {
  /** The last start that this page knows of, from the press on Run or from the window that it has found, and why its window did not open */
  let lastStart: Omit<Start, 'open'> | null = null
  /** The session that it is of, if the backend knew that one before this page did */
  let foundId = ''
  const refused = ref('')
  /** The start whose window is on its way */
  let opening: Start | null = null
  /** What was asked of the main process: it opens no window as long as the one before is there, also one that shows why a start has failed */
  let settled: Promise<unknown> = Promise.resolve()
  function closeStimulus(file: string): Promise<unknown> {
    const work = Promise.resolve(window.electron?.closeStimulusWindow?.(file)).catch((error: unknown) => { console.error('The window of the stimulus could not be closed:', error) })
    settled = Promise.all([settled, work])
    return work
  }
  function ask(start: Omit<Start, 'open'>): void {
    lastStart = start
    watcher.ask({ file: start.experiment, maze: start.maze, isRehearsal: start.rehearsal, settings: start.settings, ...start.animal !== undefined && { animal: start.animal } }, Date.now())
    look()
  }
  /** Summaries that nobody wants to see any more, by the ids of their sessions */
  const closed = shallowRef<ReadonlySet<string>>(new Set())
  const forget = (id = '') => { closed.value = new Set([...closed.value, id]) }
  /** An earlier one, whose summary was opened again, and the session that was the last one then: it lies over nothing that is newer */
  const past = shallowRef<{ session: SeenSession, entry: string, last: string | undefined } | null>(null)

  /** Those that ended while this window was open, with all that it has seen of them: a record has no paths and no events */
  const ended = new Map<string, SeenSession>()
  watch(seen, ({ session: its }) => {
    if (its?.state !== 'ended') return
    const { sessionId } = its.status
    ended.delete(sessionId)
    ended.set(sessionId, { ...its, track: { position: null, speed: [], rewards: [] } }) // the store goes on with its track
    if (ended.size > MOST_KEPT) ended.delete(ended.keys().next().value!)
  }, { flush: 'sync', immediate: true })

  /**
   * Until it has loaded the experiment the backend knows no more of a start than the file, also of one that fails there: the page goes on
   * with what was started. Above all it stays a rehearsal: to try that again must not begin a session, which opens the valve
   */
  function asStarted(its: SeenSession | null): SeenSession | null {
    const isUnknown = (its?.state === 'starting' || its?.state === 'failed') && its.status.maze === null
    if (!isUnknown || its.status.experiment !== lastStart?.experiment) return its
    const { maze, settings, rehearsal } = lastStart
    return { ...its, status: { ...its.status, maze, settings, ...rehearsal && { rehearsal, driver: null } } }
  }

  /** The one on the page; null at rest */
  const session = computed<SeenSession | null>(() => {
    const its = asStarted(seen.value.session)
    if (its?.state === 'starting' && refused.value) return { ...its, state: 'failed', error: refused.value }
    const isOver = !its || its.state === 'ended' || its.state === 'failed'
    if (isOver && past.value && past.value.last === its?.status.sessionId) return past.value.session
    return isOver && its && closed.value.has(its.status.sessionId) ? null : its
  })
  /** It is an earlier one, which was opened again */
  const isPast = computed(() => past.value !== null && session.value === past.value.session)
  const isIn = (...states: Array<SeenSession['state']>) => computed(() => session.value !== null && states.includes(session.value.state))
  const isOn = isIn('starting', 'running', 'lost')

  /**
   * The backend takes no other start as long as it has one, and tells it only to the window of the stimulus. One that was cancelled it lets go
   * of when its window has gone. But as long as it opens a port that does not answer it hears of nothing
   */
  async function untilFree(): Promise<void> {
    const isFree = () => store.state !== 'starting' && store.state !== 'running'
    if (isFree()) return
    forget(store.status!.sessionId) // it may run for a moment, but nobody wants to see its summary
    if (!await when(isFree, FREE_WITHIN_MS)) throw new Error('The backend is still busy with the start before this one')
  }

  /** Of a summary, or of a start that failed, with the window that shows why. One that runs stays */
  async function close(): Promise<void> {
    if (isPast.value) {
      past.value = null
      return
    }
    const { state, status } = session.value ?? {}
    if ((state !== 'ended' && state !== 'failed') || !status) return
    if (refused.value) watcher.cancel(Date.now())
    refused.value = ''
    forget(status.sessionId)
    look()
    await closeStimulus(status.experiment)
  }

  return {
    session,
    isPast,
    /** It starts or runs, or did when it was heard of last */
    isOn,
    isRunning: isIn('running', 'lost'),
    /** What was started, by its id in the list; '' if neither this window nor the record knows it */
    entry: computed(() => {
      if (isPast.value) return past.value!.entry
      const { askedAt, status } = session.value ?? {}
      return typeof askedAt === 'number' || status?.sessionId === foundId ? lastStart?.entry ?? '' : ''
    }),
    close,
    openPast(record: KeptRecord): void {
      void close()
      past.value = { session: ended.get(record.sessionId) ?? pastOf(record), entry: record.entry ?? '', last: seen.value.session?.status.sessionId }
    },
    /** Whether anything speaks against it is for the caller to know (control.ts). `prepare`: what has to be done before its window opens */
    async begin(start: Start, prepare: () => Promise<unknown>): Promise<void> {
      void close()
      opening = start
      ask(start)
      const work = settled.then(prepare).then(untilFree).then(async () => {
        // Somebody may have cancelled it, and begun another one: then nothing opens any more, or it closes again
        if (opening !== start) return
        ask(start) // the one before may have run for a moment, and been taken for this one
        const { isOpen, why } = await start.open(() => opening === start)
        if (opening === start) refused.value = isOpen ? '' : why || 'The window of the stimulus did not open'
        else if (isOpen) await closeStimulus(start.experiment)
      }).catch((error: unknown) => { if (opening === start) refused.value = String(error instanceof Error ? error.message : error) })
      settled = work
      await work
    },
    /**
     * This page was loaded again, and there is the window of a session. Unless it is that of the one on the page, it is in the middle of its
     * start, and the backend has not heard of it yet
     */
    found({ id, experimentFile, rehearsal }: ShownScene): void {
      const start = { entry: id, experiment: experimentFile, maze: null, rehearsal, settings: [] }
      const isKnown = session.value !== null && (isOn.value || session.value.status.window.connected)
      if (!isKnown) return ask(start)
      ;[lastStart, foundId] = [start, session.value!.status.sessionId]
      look()
    },
    /** Of a start: its window closes, and with it whatever has begun in it */
    async cancel(): Promise<void> {
      if (session.value?.state !== 'starting') return
      const { experiment } = session.value.status
      opening = null
      watcher.cancel(Date.now())
      look()
      await closeStimulus(experiment)
    },
    /**
     * The backend closes the valve, the port and the file, and then the stimulus window goes. If it does not answer, or does not do it,
     * the window goes all the same, which ends the session, too. Tells what the backend said if it was not done, or ''
     */
    async end(): Promise<string> {
      const { outcome, words } = await store.step('endSession')
      if (outcome !== 'done') await store.closeStimulusWindow()
      // The word that it is over can come a moment later
      await when(() => store.state !== 'running', TOLD_WITHIN_MS)
      if (store.state === 'lost') watcher.leave(Date.now())
      look()
      return words
    },
  }
}
