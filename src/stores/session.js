/**
 * The running session as the pages of the control window show it, and what an operator can do to it.
 *
 *   const session = useSessionStore()
 *   session.connect()    // once, in the control window, whatever page it shows. disconnect() switches it off,
 *                        // and the backend then sends nothing to this window
 *
 *   const { description, words } = await session.describe(file)   // before a start: what it would open and give
 *   const { description, words } = await session.describe()       // for the serial monitor: which ports there are
 *
 *   <p v-if="session.state === 'running'">{{ session.status.trials }} trials</p>
 *   <button :disabled="!!session.whyNot.reward" :title="session.whyNot.reward" @click="session.step('reward')">
 *
 * What a session is and does comes from src/console/sessionLink.js, whose header has the fields of a status,
 * an event, a position, a step and a description. A session of v1 comes from the rig runtime
 * (src/console/runtimeLink.ts) and fills the same fields, so that a page need not know which version runs; what it
 * has besides is told below.
 *
 *   link             { state, words }: 'off', 'connecting', 'observing', 'refused' or 'down', and what is wrong
 *   state            'none' as long as none is known, 'starting', 'running', 'failed', 'ended', or 'lost': it was
 *                    starting or running, and nothing has been heard of it for 2.5 s
 *   status           the newest status, a new object every second; null before the first session. The numbers of
 *                    a page come from here. Three of its fields must not be missed, also by who comes back later:
 *                    valve.mayBeOpen, for as long as it is true, window.picture 'lost', with which the animal sees
 *                    black, and endedBy 'window', a session that ended by itself
 *   heardAt          when it came: how old everything is that a page shows of a lost session
 *   trial            the trial that runs, or the one in which the session ended; null before the first:
 *                    { number, startedAt, endedAt, durationS, rewarded, waterMs, manualMs, falls, returns, path }.
 *                    Another object whenever one of these numbers changes, so that a component can be given it.
 *                    `returns`: how often the player went back to the start without the end of the trial.
 *                    `path`: rows of positions, for wayOf() of src/console/plan.ts
 *   trials           the ended ones in the same form, the oldest first, with fewer points in their paths. A
 *                    window that is opened during a session knows those of the last 500 events, without paths
 *   events           what happened, the newest first
 *   steps            the last 50 steps that were sent from this window, the newest first, and those before whose
 *                    outcome is 'unknown', such as a reward without an answer. They stay until the answer comes
 *                    after all, or the event of the step, which then is 'done'
 *   whyNot           for each step why it cannot be done now, in words, or '' if it can:
 *                    reward, teleport, freeze, display, set, run, note, mark, endSession
 *   step(action, args)   does one: resolves to { outcome, words, result }, and never throws. The outcome is
 *                    'done', 'refused', or 'unknown' if no answer came or the step failed in the middle, which
 *                    `steps` may correct later. A teleport is only for the trial that the page shows: this adds its
 *                    number, and the backend refuses it if the trial has ended meanwhile. The end of the session
 *                    also closes its stimulus window
 *   describe(file, rig?)   what a start of the experiment in this file of experiments/ would open and give: the port, and
 *                    those that the computer has, the reward, the settings, the folder of the data and more. `rig`: what is
 *                    chosen for this PC in the place of what the file says (src/control/rest/choice.ts). Resolves
 *                    to { description, words }, where words say why there is none. It opens nothing. Ask when another
 *                    experiment is chosen, when the window gets the focus and when a session is over, and compare
 *                    description.experiment: another one may have been chosen meanwhile
 *   describe()       what holds for the rig alone: description { experiment: null, ports, warnings }. Like the other one
 *                    it is refused while a session runs
 *   walk(on)         in a rehearsal: lets the walker move the animal, or stops it. Resolves to { outcome, words }.
 *                    What moves it now is status.driver
 *   drive(parts)     in a rehearsal: lets keys move it, with attachDrive(window, session.drive) of src/console/drive.js
 *                    as long as status.rehearsal and the session runs. Whoever moves takes over from the walker
 *   closeStimulusWindow()   ends the session without the link, as closing the window by hand does: for a
 *                    session that is lost. Also for a window that is still there after the end, as
 *                    status.window.connected tells: it shows why a session failed, or the end was unknown at
 *                    first. Resolves to whether there was one
 *   showFile(which)  shows status.dataFile or status.operatorFile in its folder; `which` is the field's name
 *
 * Positions come 20 times a second, too often for pages that Vue renders. Vue does not watch what they make,
 * which has to be read anew at each drawing:
 *
 *   track.position   the newest position row
 *   track.speed      of the last minute, four a second: { t, speed } in cm/s; null after a time without positions.
 *                    It ends with the last position. Draw it up to now, or a silent ball looks like a mouse at rest
 *   track.rewards    those of the same minute: { t, ms, manual }
 *   track.licks      in v1, where the rig records them: { t, count }, so many contacts with the spout have begun just then
 *   trial.path       grows with them
 *   trackChanges     rises when one of these has changed, about ten times a second, and in a session without
 *                    positions once a second. Only what draws them may read it:
 *                    watch(() => session.trackChanges, draw)
 *   onPositions(take)   calls take(rows, world) with all that come, for what needs each, such as the live view
 *                    (src/console/liveView.ts). Returns the function that ends it. `world` is that of a session of v1
 *
 * A long session does not fill the memory: the list of trials holds the last 2,000, that of the events what
 * happened in as many, and a path gets fewer points as it grows. The data file has all of it.
 *
 * A session of v1 is there from connectRuntime(runtime) on, { url, token, folder, experiment, animal }, which connect()
 * has the main process call when it has started a rig runtime, and with null when that has gone. In it
 *
 *   status           has fields besides, from isV1 on in sessionLink.js. With `simulated` a page has to say that no water comes
 *                    or that no ball is read, because all the figures are there as if it were real (voice.ts does)
 *   trial            is null between two trials as well, because the task decides when the next one begins. A trial has
 *                    besides: outcome, a name of the experiment's own, or null; block; world, in which it began; rewards,
 *                    how often it got water, which can also come after its end; waterUl, how much that was with a calibrated
 *                    valve; refused, how many rewards of the task the rig did not give; unsure, of how many nobody knows
 *                    whether they came; values, what the task has kept of it; and void, why it does not count, in words, if
 *                    it does not
 *   tally            with what its trials have ended, all of them: { block, world, outcome, trials, rewarded, void } for each
 *                    block, world and outcome that there was, in the order in which they came first (src/console/outcomes.ts).
 *                    Another list whenever a number changes
 *   events           have kinds besides (runtimeLink.ts)
 *   a position       has its world behind the number of its trial, which is 0 while none runs. Such rows are in no path
 *   describe(file)   says of its experiments what the rig file says that somebody has chosen
 */
import { computed, markRaw, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { createEitherLink } from '@/console/eitherLink.ts'
import { tallied } from '@/console/outcomes.ts'
import { bends, isJump } from '@/console/plan.ts'

/** @typedef {import('@/console/sessionLink.js').SessionStatus} SessionStatus */
/** @typedef {import('@/console/sessionLink.js').SessionEvent} SessionEvent */
/** @typedef {import('@/console/sessionLink.js').PositionRow} PositionRow */
/** @typedef {import('@/console/sessionLink.js').Step} Step */

const STEPS = ['reward', 'teleport', 'freeze', 'display', 'set', 'run', 'note', 'mark', 'endSession']

const TRIALS_KEPT = 2000
const EVENTS_KEPT = 3 * TRIALS_KEPT // its end, the water for it and the way back
const STEPS_KEPT = 50
const PATH_MOST = 2000 // rows of the trial that runs; it goes on with half of them
const EARLIER_PATH_MOST = 100
const COARSE_CM = 16 // a path that is right to more than that has not the shape of what the animal did

const MINUTE_MS = 60_000
const SPEED_EVERY_MS = 250
const GAP_MS = 1000 // longer than this without a position: nobody knows the speed
const APART_CM = 0.5 // between two rows of a path

/**
 * The rows that tell the shape of a path, to 0.5 cm or as close as `most` rows can; both ends of a jump stay. Of an animal
 * that has wandered about for long so few would leave a line from its first place to its last: then some of all rows stay
 */
function thinner(path, most) {
  for (let least = 0.5, finer = path; ; least *= 2) {
    const kept = []
    for (let from = 0, i = 1; i <= path.length; i++) {
      if (i < path.length && !isJump(path[i - 1], path[i])) continue
      kept.push(path[from])
      if (i - 1 > from) kept.push(...bends(path, from, i - 1, least))
      from = i
    }
    if (kept.length <= most && least > COARSE_CM) return Array.from({ length: most }, (_, i) => finer[Math.round(i * (finer.length - 1) / (most - 1))])
    if (kept.length <= most || least > 1000) return kept.slice(-most)
    finer = kept
  }
}

const newTrial = (number, startedAt) => ({
  number, startedAt, endedAt: null, durationS: null, rewarded: false, waterMs: 0, manualMs: 0, falls: 0, returns: 0,
  path: /** @type {PositionRow[]} */ ([]),
  // Of v1
  rewards: 0, waterUl: /** @type {number | undefined} */ (undefined), refused: 0, unsure: 0, outcome: /** @type {string | null | undefined} */ (undefined), block: /** @type {string | null | undefined} */ (undefined),
  world: /** @type {string | undefined} */ (undefined), values: /** @type {Record<string, unknown> | undefined} */ (undefined),
  void: /** @type {string | undefined} */ (undefined)
})
/** @typedef {ReturnType<typeof newTrial>} Trial */
/** @typedef {import('@/console/outcomes.ts').Tally} Tally */

export const useSessionStore = defineStore('session', () => {
  const link = shallowRef({ state: 'off', words: '' })
  const state = ref(/** @type {SessionStatus['state'] | 'none' | 'lost'} */ ('none'))
  const status = shallowRef(/** @type {SessionStatus | null} */ (null))
  const heardAt = ref(0)
  const trial = shallowRef(/** @type {Trial | null} */ (null))
  const trials = shallowRef(/** @type {Trial[]} */ ([]))
  const tally = shallowRef(/** @type {Tally[]} */ ([]))
  const events = shallowRef(/** @type {SessionEvent[]} */ ([]))
  const steps = shallowRef(/** @type {Step[]} */ ([]))
  const trackChanges = ref(0)
  const track = markRaw({
    position: /** @type {PositionRow | null} */ (null),
    speed: /** @type {Array<{ t: number, speed: number | null }>} */ ([]),
    rewards: /** @type {Array<{ t: number, ms: number, manual: boolean }>} */ ([]),
    licks: /** @type {Array<{ t: number, count: number }>} */ ([])
  })
  const takers = new Set() // of positions
  const byNumber = new Map() // all trials that are kept
  let run = 0, during = 0 // cm and ms since the last speed

  function forget() {
    byNumber.clear()
    trial.value = null
    trials.value = tally.value = events.value = steps.value = []
    Object.assign(track, { position: null, speed: [], rewards: [], licks: [] })
    run = during = 0
    trackChanges.value++
  }

  function onStatus(news, nowIn, cameAt) {
    if (news.sessionId !== status.value?.sessionId) forget()
    if (nowIn !== 'lost') heardAt.value = cameAt
    status.value = news
    state.value = nowIn
    if (nowIn === 'running') trackChanged(Date.now()) // also if no position comes
  }

  /** The trial with this number, which is the one that runs if it has not ended */
  function trialOf(number, startedAt = status.value.lastTrialAt ?? status.value.startedAt) {
    if (!byNumber.has(number)) {
      byNumber.set(number, newTrial(number, startedAt))
      if (byNumber.size > TRIALS_KEPT) byNumber.delete(byNumber.keys().next().value)
    }
    const found = byNumber.get(number)
    if (!found.endedAt) trial.value = found
    else if (trial.value?.number === number) trial.value = null // the next one of v1 begins when its task says so
    return found
  }

  /**
   * Notes what is new of a trial, in another object with the same path. Vue compares objects: a component that
   * is given a trial would otherwise go on showing, for example, that no water was given by hand
   */
  function change(number, news) {
    if (!number) return // none has begun
    const one = trialOf(number), next = { ...one, ...news(one) }
    byNumber.set(number, next)
    trialOf(number)
    if (status.value.isV1 && next.endedAt) tally.value = tallied(tallied(tally.value, one, -1), next, 1)
  }

  const listTrials = () => { trials.value = [...byNumber.values()].filter(({ endedAt }) => endedAt) }

  /** The minute goes on. If the clock of the PC was set back, what was before lies ahead now, and is of no minute any more */
  function trackChanged(now) {
    for (const list of [track.speed, track.rewards, track.licks]) while (Math.abs(list[0]?.t - now) > MINUTE_MS) list.shift()
    trackChanges.value++
  }

  function onEvents(added) {
    for (const { t, kind, trial: number, ...more } of added) {
      if (kind === 'start' && number) trialOf(number, t)
      else if (kind === 'trial_start') {
        trialOf(number, t)
        change(number, () => ({ block: more.block, world: more.world }))
      } else if (kind === 'trial_end') {
        const { durationS, rewarded, outcome, values } = more
        // The start of one that began before this window was opened is known only from its duration
        // A trial in which the clock was set back can have lasted less than nothing
        change(number, one => ({
          startedAt: Math.min(one.startedAt, t - 1000 * durationS), endedAt: t, durationS: Math.max(0, durationS), rewarded, outcome, values,
          block: one.block ?? more.block, world: more.world ?? one.world
        }))
        if (!status.value.isV1) trialOf(number + 1, t)
      } else if (kind === 'reward') {
        const { ms, manual, ul } = more
        change(number, one => manual ? { manualMs: one.manualMs + ms }
          : { waterMs: one.waterMs + ms, rewards: one.rewards + 1, ...(status.value.isV1 && { rewarded: true }), ...(ul !== undefined && { waterUl: (one.waterUl ?? 0) + ul }) })
        track.rewards.push({ t, ms, manual })
        trackChanged(t)
      } else if (kind === 'world_switch' && more.isAtStart) change(number, () => ({ world: more.to }))
      else if (kind === 'warning' && !more.byHand && more.code === 'NO_WATER') change(number, one => ({ refused: one.refused + 1 }))
      else if (kind === 'warning' && !more.byHand && more.code === 'WATER_UNKNOWN') change(number, one => ({ unsure: one.unsure + 1 }))
      else if (kind === 'trial_void') change(number, () => ({ void: more.why }))
      else if (kind === 'fall') change(number, one => ({ falls: one.falls + 1 }))
      else if (kind === 'reset' && more.cause !== 'trial') change(number, one => ({ returns: one.returns + 1 }))
    }
    events.value = [...added.toReversed(), ...events.value].slice(0, EVENTS_KEPT)
    listTrials()
  }

  function takePositions(rows, world) {
    for (const row of rows) {
      const [t, x, z, , , number] = row, last = track.position
      track.position = row
      const isNew = last?.[5] !== number // most tasks put the player back to the start for a new trial
      if (isNew && last) endPath(last[5])

      const isApart = isNew || isJump(last, row)
      if (number) {
        const one = trialOf(number)
        if (isApart && !isNew && one.path.at(-1) !== last) one.path.push(last)
        const [, x0, z0] = one.path.at(-1) ?? []
        if (isApart || !one.path.length || Math.hypot(x - x0, z - z0) >= APART_CM) one.path.push(row)
        if (one.path.length > PATH_MOST) one.path = thinner(one.path, PATH_MOST / 2)
      }

      const isGap = last && Math.abs(t - last[0]) > GAP_MS
      // The clock of this computer was set back, and the last minute lies ahead of now: it would stay for as long as that
      if (isGap && t < last[0]) Object.assign(track, { speed: [], rewards: [] })
      if (!isGap && !isApart) {
        run += Math.hypot(x - last[1], z - last[2])
        during += t - last[0]
      }
      if (isGap || during >= SPEED_EVERY_MS) {
        track.speed.push({ t, speed: isGap ? null : 1000 * run / during })
        run = during = 0
      }
    }
    if (!rows.length) return
    trackChanged(track.position[0])
    for (const take of takers) take(rows, world)
  }

  function onLicks(count, t) {
    track.licks.push({ t, count })
    trackChanged(t)
  }

  /** @param {(rows: PositionRow[], world?: string) => void} take */
  function onPositions(take) {
    takers.add(take)
    return () => { takers.delete(take) }
  }

  function endPath(number) {
    const one = byNumber.get(number)
    if (!one) return
    byNumber.set(number, { ...one, path: thinner(one.path, EARLIER_PATH_MOST) })
    listTrials()
  }

  function onStep(step) {
    const isNew = step.outcome === 'sent'
    // Water that may have come stays on the list until somebody knows
    steps.value = (isNew ? [step, ...steps.value] : steps.value.map(one => one.id === step.id ? step : one))
      .filter(({ outcome }, i) => i < STEPS_KEPT || outcome === 'unknown')
  }

  const whyNotNow = (action) => {
    if (link.value.state !== 'observing') return link.value.words || 'There is no link to the backend'
    if (state.value === 'none') return 'No session is running'
    if (state.value === 'lost') return 'There is no news of the session'
    if (state.value === 'failed' || state.value === 'ended') return 'The session is over'
    const { steps: offered, valve } = status.value
    if (!offered.includes(action)) {
      if (state.value === 'starting') return 'The session is still starting'
      if (!offered.length) return 'The session is ending'
      if (action === 'reward' && !valve.available) return `There is no water valve${valve.reason ? `: ${valve.reason}` : ''}`
      return 'This experiment does not offer it'
    }
    const isWaiting = steps.value.some(step => step.action === action && step.outcome === 'sent')
    return isWaiting ? 'The answer to the last one has not come yet' : status.value.whyNot?.[action] ?? ''
  }
  const whyNot = computed(() => Object.fromEntries(STEPS.map(action => [action, whyNotNow(action)])))

  const {
    connect: connectBackend, disconnect: disconnectBoth, connectRuntime, step: send, describe, walk, drive
  } = createEitherLink({
    // The text of the experiment that runs, and what there is to know of one that may run next
    design: async () => (await window.electron?.shownScene?.())?.design?.content,
    factsOf: async (file) => ({
      rig: await window.electron?.getRig?.() ?? null,
      content: (await window.electron?.getLibrary?.())?.designs?.find(design => design.file === file)?.content ?? null
    }),
    onLink: (now, words) => { link.value = { state: now, words } }, onStatus, onEvents, onPositions: takePositions, onLicks, onStep
  })
  let stopRuntimes = null

  function connect() {
    connectBackend()
    stopRuntimes ??= window.electron?.onRuntime?.(connectRuntime)
  }

  async function disconnect() {
    stopRuntimes?.()
    stopRuntimes = null
    await disconnectBoth()
  }

  const closeStimulusWindow = async () =>
    await window.electron?.closeStimulusWindow?.(status.value?.experiment) === true

  /** @param {'dataFile' | 'operatorFile'} which */
  const showFile = async (which) => await window.electron?.showSessionFile?.(status.value?.[which]) === true

  /**
   * @param {string} action
   * @param {object} [args]
   * @returns {Promise<Pick<Step, 'outcome' | 'words' | 'result'>>}
   */
  async function step(action, args) {
    const words = whyNot.value[action] ?? 'There is no such step'
    // What the link has against a reward is that nobody knows its size
    const isSized = action === 'reward' && (args?.ms !== undefined || args?.ul !== undefined) && words === status.value?.whyNot?.reward
    if (words && !isSized) return { outcome: 'refused', words, result: null }
    const { sessionId } = status.value
    const done = await send(action, action === 'teleport' ? { trial: trial.value?.number, ...args } : args)
    // The end can take long. A session that has begun meanwhile may be of the same experiment, and goes on
    const isStillThis = status.value.sessionId === sessionId
    if (action === 'endSession' && done.outcome === 'done' && isStillThis) await closeStimulusWindow()
    return done
  }

  return {
    link, state, status, heardAt, trial, trials, tally, events, steps, whyNot, track, trackChanges,
    connect, connectRuntime, disconnect, onPositions, step, describe, walk, drive, closeStimulusWindow, showFile
  }
})
