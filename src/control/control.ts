// What the components of the control window share. ControlWindow.vue makes it once; every component gets it with useControl().
//
//   const { session, voice, view, steps, now } = useControl()
//
//   session     the session on the page, or null at rest: the fields of the store (src/stores/session.js), also from the press on Run
//               until the backend tells of it (course.ts). isOn, isRunning; entry, its id in the list, and next, what comes after it
//   last        the one that has just ended, until somebody closes the line about it (closeLast()) or the next one starts; lastEntry, lastVoice
//   results     the window of the results (results/openResults.ts): open(sessionId), shownId
//   voice       how it stands, in words: the same on both pages, in the title and in the band. alarms, parts, canBeSmall; windowState is what
//               the functions of src/console/voice.ts take (said.ts)
//   now         the time that the page shows: every second, in step with the clock of the session. While it ends it stands
//   view        what a person has chosen, opened, written or seen: read and set it directly (view.ts)
//   steps       what an operator can do to a running session: water, back, pause, black, mark, notes, actions, settings (steps.ts)
//   screens     the screens, and the one for the stimulus (screens.ts)
//   rest        what is chosen in the list, and what a look at the rig says (rest/rest.ts)
//   flush       fills the line of the valve while no session is on (rest/flush.ts)
//   valve       tests the valve meanwhile (valve/test.ts)
//   choose()    chooses something in the list
//   run(), again(), cancel(), askEnd(), keep(), end(), close()     the course of a session: what is chosen, or what has failed or ended
//               once more. Nothing else starts or ends one
//   answer(), seen()    what a person does about an alarm
//   goTo(), openList(), openProblems(), tell(), focus(), openDesigner(), size        the window
//
// What the keys do says useKeys() (keyboard.ts).
import { computed, inject, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { InjectionKey } from 'vue'
import { IS_DESIGN } from '../console/designStart.ts'
import { nextOf, verdictOf, voiceOf } from '../console/voice.ts'
import type { Act, WindowState } from '../console/voice.ts'
import { wakeIn } from '../console/wake.ts'
import { createWatch } from '../console/watch.ts'
import type { SessionStore } from '../console/watch.ts'
import { useSessionStore } from '../stores/session.js'
import { createCourse } from './course.ts'
import type { Start } from './course.ts'
import { createMessage } from './message.ts'
import { createFlush } from './rest/flush.ts'
import { createRest } from './rest/rest.ts'
import { createResults } from './results/openResults.ts'
import { createSaid } from './said.ts'
import { createScreens } from './screens.ts'
import { useSerialPort } from './serial/port.ts'
import { createSteps } from './steps.ts'
import { createValveTest } from './valve/test.ts'
import { clearForStart, createView } from './view.ts'
import type { PageId, View } from './view.ts'

/** How long a note may keep the end of the session waiting, and its record the end of the window */
const NOTE_MS = 1000, RECORD_MS = 3000
/** A backend that starts, or starts again, is given so long before it is said that it does not answer */
const GRACE_MS = 10_000
const REST_TICK_MS = 20_000, START_TICK_MS = 100

/** What comes of it, or `late` if it takes longer than so many ms */
const within = <T, L>(ms: number, done: Promise<T>, late: L): Promise<T | L> => Promise.race([done, new Promise<L>(resolve => setTimeout(resolve, ms, late))])

export function createControl() {
  const store = useSessionStore(), serial = useSerialPort()
  const view = createView(), screens = createScreens(), rest = createRest(view), { message, tell } = createMessage()

  // ---- what is known of the session: what the backend tells, and what the window notices by itself ----
  const watcher = createWatch(), seen = shallowRef(watcher.see(store as SessionStore, Date.now()))
  /** What is told cannot be understood, and why: then nothing on the page is true any more (shell/Guard.vue) */
  const trouble = ref('')
  function look(): void {
    try {
      seen.value = watcher.see(store as SessionStore, Date.now())
      trouble.value = ''
    } catch (error) {
      const words = String(error instanceof Error ? error.message : error)
      if (trouble.value !== words) console.error('What the backend tells of the session cannot be understood:', error)
      trouble.value = words
    }
  }
  // Each status counts, also if several come at once: it tells for how long something was wrong
  watch([() => store.status, () => store.state], look, { flush: 'sync' })
  watch([() => store.events, () => store.steps, () => store.trial, () => store.trials, () => store.whyNot], look)

  const course = createCourse(store, watcher, seen, look), { newest, session, last, isOn, isRunning } = course
  const isRehearsal = computed(() => !!session.value?.status.rehearsal)
  const steps = createSteps(store, view, () => isRunning.value && !view.asking && !view.closing)

  // ---- time ----
  const now = ref(Date.now())
  let stopTick = () => {}, isGone = false
  function tick(): void {
    stopTick()
    if (isGone) return
    now.value = view.closing?.since ?? Date.now()
    look()
    const { state, status } = session.value ?? {}
    const pause = state === 'starting' ? START_TICK_MS : isRunning.value ? 1000 - (Date.now() - status!.startedAt) % 1000 : REST_TICK_MS
    // Alarms hang on it, also while nobody sees the window
    stopTick = wakeIn(pause + 4, tick)
  }
  watch([() => session.value?.state, () => store.status, () => view.closing], tick, { immediate: true })

  // ---- the backend ----
  /** Since when nobody answers there; null while somebody does */
  const downSince = ref<number | null>(Date.now())
  watch(() => store.link.state, (state) => { downSince.value = state === 'observing' ? null : downSince.value ?? Date.now() }, { flush: 'sync', immediate: true })
  const isConnected = computed(() => downSince.value === null)
  /** false once it has not answered for a while: then somebody has to do something */
  const answers = computed(() => downSince.value === null || now.value - downSince.value < GRACE_MS)
  watch(isConnected, (is) => { if (!is) setTimeout(tick, GRACE_MS) }, { immediate: true })

  // ---- the water ----
  // Whether the valve of the last session may be open is kept beyond this page: a window that is loaded again, or a program that was
  // closed and opened, must not forget it
  const wasOpen = ref(view.valveOpen), flush = createFlush(() => { wasOpen.value = 'flush' })
  /** One pulse of it by hand, or a series, with which nothing else has to do with the valve */
  const valve = createValveTest({
    rig: () => rest.rig.now.value, outputOfPc: () => rest.choice.now.value?.waterOutput ?? null, inDoubt: () => { wasOpen.value = 'test' },
    isInTheWay: () => isOn.value ? `It belongs to the ${isRehearsal.value ? 'rehearsal' : 'session'} that is on. Test it when that is over.` : flush.isOn.value ? 'Its line is being flushed. Test it when that is over.'
      : view.valveOpen ? 'It may be open. First shut off the water by hand, and say so above.' : ''
  })
  if (view.waterShutAt !== null) watcher.water('shut', view.waterShutAt)
  watch([seen, wasOpen], () => {
    const { session: its, waterShutAt, valveOpen } = seen.value, { rehearsal, valve } = its?.status ?? {}
    // A session with this valve knows better how it stands; a rehearsal has another one
    if (its?.state === 'running' && !rehearsal && valve?.available) wasOpen.value = false
    Object.assign(view, { waterShutAt, valveOpen: valveOpen || wasOpen.value })
  }, { flush: 'sync' })
  look()
  function tellWater(what: 'shut' | 'on', words: string): void {
    watcher.water(what, Date.now())
    wasOpen.value = false
    look()
    void steps.write(words)
  }

  const said = createSaid(computed((): WindowState => {
    const { known, asking, closing, note, tries, valveOpen, cancelledAt } = view
    return { ...seen.value, session: session.value, known, asking, closing, note, tries, valveOpen, cancelledAt, backend: answers.value, chosen: rest.chosen.value, look: rest.look.value }
  }), now, last)
  /** How the one that has just ended stands: with what went wrong in it, if something did */
  const lastVoice = computed(() => last.value && voiceOf({ session: last.value, waterShutAt: view.waterShutAt }, [], now.value))
  /** Of the window, which the task bar shows, too. No time of the session goes on there when nothing on the page is true any more */
  const title = computed(() => trouble.value ? 'Nothing can be seen here - three-maze' : valve.isOn.value && !view.valveOpen ? 'Testing the valve - three-maze'
    : lastVoice.value && !view.valveOpen ? `${lastVoice.value.text} - three-maze` : said.title.value)
  const entryOf = ({ value: its }: typeof newest) => its && (course.entry.value || rest.entryOf(its.status))
  /** What is on the page, by its id in the list: not always what is chosen there. null at rest, or if nobody knows. And the same of the one that has just ended */
  const entry = computed(() => entryOf(session)), lastEntry = computed(() => entryOf(last))
  /** What was chosen for the next animal while this one runs, or since */
  const next = computed(() => nextOf(said.windowState.value, entry.value))
  // As long as nobody has chosen something, nothing was prepared: it is what runs, also if this window has not started it
  watch(entry, (id) => { if (id && !view.chosen.id) view.chosen = { kind: 'experiment', id } })

  // ---- the window ----
  const readSize = () => ({ width: window.innerWidth, height: window.innerHeight }), size = shallowRef(readSize())
  const tellLost = (note: string) => tell(`The last note was not kept: ${note}`)
  /** Brings the keyboard to what has this data-key, or to the field in it, once the page is drawn */
  async function focus(key: string): Promise<void> {
    await nextTick()
    const its = `.control [data-key="${CSS.escape(key)}"]`, target = document.querySelector<HTMLElement>(`${its} input`) ?? document.querySelector<HTMLElement>(its)
    target?.focus()
    if (target instanceof HTMLInputElement && key !== 'note') target.select()
  }
  function openList(id: View['lower']): void {
    Object.assign(view, { lower: id, page: 'experiments', query: '', typing: null })
  }
  /** What is wrong with the choice, at the words that say so (rest/ProblemPanel.vue) */
  const problemsAt = shallowRef<HTMLElement | null>(null)
  watch(() => rest.chosen.value?.id, () => { problemsAt.value = null })
  async function openProblems(): Promise<void> {
    if (problemsAt.value) return void (problemsAt.value = null)
    if (rest.maze.value) view.picture = 'above' // where they are
    await nextTick()
    problemsAt.value = document.querySelector<HTMLElement>('.control :is([data-key="fact problems"], [data-key="act problems"])')
  }
  /** The page that one is on already, while a session runs: back to the session */
  function goTo(page: PageId): void {
    if (view.page !== page) Object.assign(view, { page, asking: '' })
    else if (page === 'experiments' && isOn.value) openList('console')
  }
  /** While an animal looks at the stimulus nothing else draws */
  const isBusy = computed(() => isOn.value && !isRehearsal.value)
  /** Opens the scene designer in its own window, with a file if one is given */
  function openDesigner(file?: string): void {
    if (isBusy.value) return
    if (window.electron?.openDesigner) void window.electron.openDesigner(file ? { file } : undefined)
    else window.open('#/designer') // in a browser
  }

  // ---- the course of a session ----
  /** The backend was lost under the last one: nobody knows whether it has let go of the ball and the valve. Each session of v1 has a runtime of its own, and with
   *  that all is let go of */
  const isUnsettled = computed(() => last.value?.endedBy === 'unknown' && !last.value.status.isV1)
  async function start(what: Start | null): Promise<void> {
    if (isOn.value || view.closing) return
    if (!what) return tell('This is no longer on the list.')
    if (view.valveOpen) return tell('First shut off the water by hand, and say so above.')
    if (isUnsettled.value) return tell('First see to the session that was lost, and close what stands of it above.')
    if (flush.isOn.value) return tell('The line of the valve is being flushed. Start when that is over.')
    if (valve.isOn.value) return tell('The valve is being tested. Start when that is over.')
    // A session of v1 brings a runtime of its own
    if (!isConnected.value && !IS_DESIGN.test(what.experiment)) return tell('The backend does not answer yet.')
    if (what.trouble) return explain(what)
    clearForStart(view)
    view.chosen = { kind: 'experiment', id: what.entry }
    void focus('name')
    // The serial monitor and the session cannot both have the port; a rehearsal opens none
    await course.begin(what, async () => {
      if (!what.rehearsal && await serial.close('for the session')) tell(`The serial monitor has closed ${serial.name} for the session.`)
    })
  }
  /** What is to be done first is on the page at rest */
  function explain({ entry: id, trouble }: Start): void {
    Object.assign(view, { chosen: { kind: 'experiment', id }, page: 'experiments', lower: 'experiments' })
    void course.close()
    void (trouble!.inProblems ? openProblems() : focus(trouble!.focus))
    tell(trouble!.words)
    trouble!.told?.()
  }
  async function cancel(): Promise<void> {
    if (session.value?.state !== 'starting') return
    Object.assign(view, { cancelledAt: Date.now(), lower: 'experiments' })
    void focus('name')
    setTimeout(tick, 4050) // the page says it for four seconds
    await course.cancel()
  }
  function askEnd(from: 'button' | 'window' = 'button'): void {
    if (!isRunning.value || view.closing) return
    view.asking = from
    void focus('keep')
  }
  function keep(): void {
    if (!view.asking) return
    view.asking = ''
    void focus('ask-end')
  }
  /** The window closes, and with it the program: nothing opens any more */
  let isLeaving = false
  async function end(): Promise<void> {
    if (!isRunning.value || view.closing) return
    const closing = { since: Date.now(), closesWindow: view.asking === 'window' }, text = view.note?.trim()
    Object.assign(view, { closing, asking: '', typing: null, left: null, note: null })
    let why = '', isKept = true
    try {
      // The reason for ending is what one has typed last: it is kept as the last note
      if (text) isKept = await within(NOTE_MS, store.step('note', { text }).then(({ outcome }) => outcome === 'done'), false)
      why = await course.end()
    } catch (error) {
      why = String(error instanceof Error ? error.message : error)
    }
    // The X may have been pressed meanwhile
    const isLast = isLeaving = (view.closing as View['closing'])?.closesWindow === true
    view.closing = null
    void focus('name')
    if (isRunning.value) {
      isLeaving = false
      tell(`It still runs. ${why}`)
    }
    else if (!isKept) tellLost(text!)
    else if (isLast) {
      // With this window the whole program ends, and the record of the session may not be on the disk yet
      await within(RECORD_MS, filed, null)
      void window.electron?.closeWindow?.()
    }
  }
  /** The window's X, while a session or a rehearsal has its window open */
  function closeAsked(): void {
    if (view.closing) view.closing.closesWindow = true
    else if (isRunning.value) askEnd('window')
    else if (session.value?.state === 'starting') void cancel()
    else void window.electron?.closeWindow?.()
  }

  // This page may have been loaded again in the middle of a start
  watch(isConnected, async () => {
    const shown = await window.electron?.shownScene?.()
    if (shown) course.found(shown)
  }, { once: true })

  const results = createResults({ course, lastEntry, rest, view, tell })
  /** What was added to the record of the last session, until it is on the disk */
  let filed: Promise<unknown> = Promise.resolve()
  /** After a rehearsal the key of Run rehearses again, until somebody chooses something or says which animal is next: it must not open the valve by habit */
  const keyRehearses = ref(false)
  watch(() => JSON.stringify([view.chosen, rest.animal.typed.isNobody, rest.animal.typed.values]), () => { keyRehearses.value = false }, { flush: 'sync' })
  watch(last, (is) => { if (!is) keyRehearses.value = false })
  /** What follows from a change of the session, whoever has made it */
  watch(() => [newest.value?.state, newest.value?.status.sessionId] as const, ([state, id], [before, idBefore]) => {
    if (state === before && id === idBefore) return
    if (id !== idBefore) view.known = {} // what somebody has seen was a warning of the one before
    // This window may have been opened, or loaded again, while it runs
    if ((state === 'running' && before === undefined) || (state === 'starting' && before !== 'starting')) view.lower = 'console'
    if (state === 'failed') {
      const error = session.value!.error ?? '', { tries } = view
      view.tries = { error, at: Date.now(), count: tries?.error === error ? tries.count + 1 : 1 }
      Object.assign(view, { page: 'experiments', lower: 'experiments' }) // only this page says why
    } else if (state === 'running') {
      view.tries = null
      // The animal of a rehearsal stands until somebody moves it: the walker does, until somebody takes it over with the keys
      if (before === 'starting' && isRehearsal.value) void store.walk(true)
    } else if (state === 'ended') {
      const its = last.value!, ran = lastEntry.value, text = view.note?.trim()
      if (text) tellLost(text) // it ended by itself while somebody was writing: one that is ended takes its last note along
      // The page is at rest again, and only this one tells of what has ended
      Object.assign(view, { page: 'experiments', lower: 'experiments', asking: '', note: null, picked: null, pointed: null, outcomes: {} })
      // What was prepared for the next animal stays chosen
      if (ran && !nextOf({ session: its, chosen: rest.chosen.value }, ran)) view.chosen = { kind: 'experiment', id: ran }
      keyRehearses.value = its.status.rehearsal === true
      // Not to the button that runs the next one: the key that has ended this one may still be down
      if (!view.closing) void focus('name')
      if (its.endedBy !== 'operator') askAttention()
      // One that was over before this window knew it is no news, and somebody else has written it down
      if (before === undefined) return
      const verdict = verdictOf(its, view.waterShutAt)
      // Its events go with this window: what v1 says of its end stays with the record
      filed = rest.file(id!, verdict && { tone: verdict.tone, text: verdict.mark, ...its.status.isV1 && { why: verdict.why } }).catch(() => {})
      void course.freeStimulus(its).then(() => {
        // Somebody may have begun the next one meanwhile
        if (last.value?.status.sessionId === id && !isLeaving && !view.closing?.closesWindow) void results.open(id!, false)
      })
    }
  })

  // ---- alarms ----
  const isKeyListOpen = ref(false)
  const askAttention = () => { void window.electron?.askAttention?.(true) }
  said.onAlarm(() => {
    isKeyListOpen.value = false // no list of keys lies over an alarm
    askAttention()
  })

  // In a rehearsal no animal looks at the stimulus, and on one screen the two windows lie over each other. A page that is loaded again hears that
  // it is covered before it knows what runs
  const hidden = ref<'covered' | 'minimised' | null>(null)
  watch(() => session.value === null || isRehearsal.value ? null : hidden.value, (how) => {
    watcher.cover(how !== null, Date.now(), how)
    look()
  })
  const ends = [window.electron?.onCloseAsked?.(closeAsked), window.electron?.onStimulusCovered?.((is, how) => { hidden.value = is ? how ?? 'covered' : null })]
  onScopeDispose(() => {
    isGone = true
    for (const end of ends) end?.()
    steps.end()
    stopTick()
  })

  return {
    store, session, isOn, isRunning, isRehearsal, isBusy, isConnected, answers, trouble, ...said, title, entry, next, now, view, steps, screens, rest, flush, valve,
    last, lastEntry, lastVoice, closeLast: course.closeLast, results, keyRehearses,
    /** What is chosen in the list; as a rehearsal, without ball and valve */
    async run(rehearsal = false): Promise<void> {
      if (rest.choice.typing.size && !await rest.choice.isTyped()) return
      if (rest.chosen.value?.kind === 'tool') return tell('A test of the valve begins with One pulse or Series.')
      await start(rest.startOf(rest.chosen.value?.id ?? '', rehearsal))
    },
    /** The start on the page, or what has just ended, once more, as it was: a rehearsal is rehearsed again. What is chosen may be another one */
    again: () => start(rest.startOf(entryOf(newest) ?? '', newest.value?.status.rehearsal === true)),
    start, cancel, askEnd, keep, end,
    /** Of a failed start: back to rest */
    async close(): Promise<void> {
      view.lower = 'experiments'
      const closing = course.close()
      void focus('name')
      await closing
    },
    /** In the list. One that runs stays on the page, and what is chosen comes next; a failed start gives its place to it */
    choose(what: View['chosen']): void {
      Object.assign(view, { chosen: what, lower: 'experiments' })
      void course.close() // which leaves one that runs
    },
    /** Of the page, CSS pixels, for what has to know how much room there is */
    size,
    onResize: () => { size.value = readSize() },
    goTo, openList, openProblems, problemsAt, openDesigner, tell, focus, message, isKeyListOpen,

    // ---- what a person answers to an alarm ----
    /** It stands in the facts only, until it gets worse. No red one can be made small so */
    seen(id: string): void {
      const alarm = said.alarms.value.find(one => one.id === id)
      if (alarm) view.known[id] = alarm.level
    },
    /** Does what an alarm asks for (voice.act; parts/ActButton.vue) */
    answer(what: Act['run']): void {
      // The alarm stays small until the water is on again. It is the tap that is open then: a valve that has not closed since is as it was
      if (what === 'water-shut') tellWater('shut', 'The water is shut off by hand')
      else if (what === 'water-on') tellWater('on', 'The water is on again')
      // On one screen this window goes behind the stimulus
      else void window.electron?.showStimulus?.().then((isThere) => { if (isThere) tell('The stimulus comes to the front, over this window. Alt Tab brings the window back.') })
    },
  }
}
export type Control = ReturnType<typeof createControl>

export const CONTROL: InjectionKey<Control> = Symbol('the control window')
export function useControl(): Control {
  const control = inject(CONTROL)
  if (!control) throw new Error('useControl() outside the control window')
  return control
}
