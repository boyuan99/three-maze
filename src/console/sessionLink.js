/**
 * The control window's end of the link to the backend. It watches the running session and sends the steps
 * with which the operator steps in. It draws nothing and knows nothing of Vue: src/stores/session.js keeps
 * what it brings for the pages.
 *
 *   const link = createSessionLink({ onLink, onStatus, onEvents, onPositions, onStep })
 *   link.connect()
 *   const { description, words } = await link.describe('hallway04_experiment.py')   // before a start, or
 *   const { description, words } = await link.describe()    // for the rig alone: which ports there are
 *   const { outcome, words } = await link.step('reward', { ms: 40 })
 *   await link.walk(true)                                   // in a rehearsal; attachDrive(window, link.drive) too
 *
 * After each connection it sends `observe` with the token that the main process gives to the control window
 * only (electron/main.js), because whoever observes can open the valve. The backend answers `observing`
 * with the session so far, its status and its last events, and sends from then on by itself
 * (docs/operator-console.md):
 *
 *   session_status      at each change of the session's state, ten a second while it starts, then
 *                       at least one                                                             -> onStatus
 *   session_event       what happens, at once                                                    -> onEvents
 *   session_positions   the positions of the player, up to 20 a second in up to ten messages     -> onPositions
 *
 * What it takes care of:
 * - Old news is not taken for new. A session that starts or runs is 'lost' when no status has come for
 *   2.5 s, whether the connection broke or the backend hangs, until the next one comes.
 * - A lost connection is made again every second and the session observed again. Events that happened
 *   meanwhile are given on then, each once.
 * - A step is sent once and never again by itself. If its answer does not come, or says that the step failed in
 *   the middle or was cut short by the end of the session, nobody knows whether the valve has opened: its outcome
 *   is 'unknown', which is not 'refused'. An answer that comes late corrects it, and so does the event of the step,
 *   which comes also if the connection broke before the answer. The backend does no step that comes more than 3 s
 *   late.
 *
 * Times are ms since 1970, lengths scene units (cm), angles rad.
 *
 * @typedef {object} SessionStatus
 * @property {'starting' | 'running' | 'failed' | 'ended'} state
 * @property {string} sessionId
 * @property {string} experiment the name of its file in experiments/
 * @property {string | null} maze the one that the experiment names, in public/mazes/
 * @property {Start | null} start where the trial that runs has begun: an experiment can move it for the next one
 * @property {number} startedAt
 * @property {number} [endedAt]
 * @property {'operator' | 'window' | 'task' | 'program'} [endedBy] what ended it: a step; or its stimulus window, which has
 *   left. A session that has ended without it: the backend was shut down. In v1 also its task, which has come to its end, or
 *   the program three-maze, as when that was closed
 * @property {string} [error] what went wrong, in words
 * @property {object} [summary] what the experiment says at its end
 * @property {number | null} trials ended ones; null, as the next ones: the experiment does not say
 * @property {number | null} rewards given by the experiment
 * @property {number} manualRewards given by an operator
 * @property {number | null} waterMs all pulses added up
 * @property {number} [lastTrialAt]
 * @property {number} [lastRewardAt] of one that the experiment gave
 * @property {number} [falls] for a maze with open edges
 * @property {{ count: number, perSecond: number, ageMs: number | null, lost?: number, unread?: number }} samples from the
 *   ball. In v1 `lost`: so many never came; missing for a ball of which nobody can tell. `unread`: so many of its lines made
 *   no sense
 * @property {string | null} port the serial port of the ball
 * @property {{ available: boolean, reason?: string, mayBeOpen?: boolean }} valve mayBeOpen: it could not be closed, and
 *   the water may be running. Somebody has to shut it off by hand
 * @property {string} [dataFile]
 * @property {number} [dataBytes]
 * @property {string} [operatorFile] the steps of operators, once there is one
 * @property {{ connected: boolean, ageMs: number | null, fps?: number, lateFrames: number,
 *   warnings: string[], picture: 'shown' | 'lost' }} window the stimulus window: the age of its last position, its frames
 *   a second, how many have come late since the start, and what is wrong with them. `picture` is 'lost' as long as its
 *   graphics context is gone: the animal sees black, and all else goes on
 * @property {{ x: number, z: number, y: number, heading: number, speed: number }} position
 * @property {boolean} frozen the ball does not move the player
 * @property {boolean} blank the stimulus is black
 * @property {string[]} steps the names of the steps that can be done now
 * @property {Array<{ name: string, label: string, unit: string, min: number, max: number, value: number,
 *   waiting?: number, values?: readonly number[], applies?: 'nextTrial' }>} settings `waiting`: the value from the next trial on. `applies`, in
 *   v1: a change counts from there on, and not at once; in v0.3 every one does. `values`: it can be
 *   one of these only
 * @property {Array<{ name: string, label: string }>} actions what the experiment can do besides
 * @property {string} [animal] which one it is, as somebody has typed it before the start; missing if nobody has
 * @property {true} [rehearsal] there is no ball, no valve and no animal: water is counted and not given
 * @property {'keys' | 'walker' | null} [driver] in a rehearsal, what moves the player: a person's keys and mouse,
 *   the walker that goes by itself, or nothing
 *
 * Of a session of v1 (runtimeLink.ts, whose header has its events) there is besides, as far as its runtime says it:
 * @property {true} [isV1]
 * @property {import('./offers.ts').Offers} [offers] what the file of the experiment says of its task, once this window has read it: how
 *   trials can end, the blocks, and what can be set. The same object each time
 * @property {import('../protocol/linkTypes.ts').MotionDevice} [ball] what it promises of its samples: whether one that is lost
 *   is counted, guessed or not noticed (completeness), and more
 * @property {string[]} [simulated] what of the rig is only simulated, by its role in the rig file. With 'motion' no ball is read;
 *   with 'reward' no valve opens, and the rewards are counted all the same
 * @property {boolean} [isArmed] the ball and the valve have answered, and the files are open. Samples come only once it runs
 * @property {'absent' | 'loading' | 'ready' | 'gone'} [scene] how far its stimulus window is. Once its pictures are there the
 *   frame clock is checked for 5 s, and then the session begins
 * @property {string} [endReason] why it has ended, in words, if that says more than endedBy
 * @property {{ mark: string, todo: string }} [ending] of an end that neither an operator nor the task has made: the same in a few words, for
 *   the list of sessions, and what to do before the next one
 * @property {string} [world] the one that the animal is in
 * @property {string} [block] that of the trial, if it is a planned one
 * @property {string} [taskState] the state that the task is in, by its name in the experiment
 * @property {string} [spawn] the place in this world on which the animal was put last, by its name; missing if it still goes on from `start`
 * @property {string[]} [heldBy] who holds the animal: 'operator', 'task', or 'transition' while the worlds change
 * @property {string[]} [blackBy] who keeps the stimulus black: 'operator', 'task'
 * @property {Record<string, string | number | boolean | null>} [variables] the task's variables as they are now
 * @property {{ ms?: number, ul?: number }} [reward] what one reward is: by the setting that says it, or as much as the task has given last
 * @property {number} [waterUl] how much water that was, by the calibration of the valve
 * @property {number} [waterUnmeasured] of so many pulses nobody has measured the length: waterMs has them as long as they
 *   were to be
 * @property {number} [waterRefused] so many rewards of the task were refused: no water came. Without those of a trial that does not
 *   count, which gets none, and without one that the end of the session has cut off
 * @property {number} [waterCut] of so many pulses the valve was closed early. They are in waterMs, and neither in rewards nor in manualRewards
 * @property {number} [waterUnsure] of so many rewards of the task, or of a button, nobody knows how much water came. They are in no other figure
 * @property {{ longestMs: number, gapMs: number, mostMs: number, leftMs: number, ul?: [number, number] }} [waterLimits] what the rig file
 *   allows: the longest pulse, the time between two, how long the valve may be open in the whole session and how much of that is left; and the
 *   least and the most that one can give, where the valve is calibrated
 * @property {{ count: number, level: 0 | 1 }} [licks] so many contacts with the spout have begun; `level` is 1 while there is
 *   one. Missing if the rig records none
 * @property {string[]} [unwritten] what of the data is no longer written, a sentence for each file, the last one first
 * @property {number} [distance] the way of the animal through the maze, cm: less than it ran on the ball where a wall held it
 * @property {{ [step: string]: string }} [whyNot] why a step that may be on offer else cannot be done now
 *
 * @typedef {{ x: number, z: number, heading: number }} Start cm, and rad to the left. Null for an experiment that does
 *   not say it
 *
 * @typedef {object} RigDescription what holds for the rig alone
 * @property {null} experiment
 * @property {Array<{ name: string, description: string }> | null} ports those that the computer has now
 * @property {string[]} warnings
 *
 * @typedef {object} ExperimentDescription what a start of an experiment would open and give; null is not known
 * @property {string} experiment the name of its file in experiments/
 * @property {string | null} maze
 * @property {Start | null} start where its first trial begins
 * @property {string | null} port the serial port of the ball
 * @property {Array<{ name: string, description: string }> | null} ports those that the computer has now
 * @property {string | null} output that of the card, which opens the valve
 * @property {{ ms: number | null, variable: boolean }} reward variable: the experiment has a rule of its own, and may
 *   give another length, or none
 * @property {Array<Omit<SessionStatus['settings'][number], 'value'> & { value: number | null }>} settings
 * @property {SessionStatus['actions']} actions
 * @property {{ path: string | null, isThere: boolean | null, canWrite: boolean | null, freeBytes: number | null }} folder
 *   that of the data. A start makes one that is not there, and until then nobody knows whether files can be written into
 *   it. If canWrite is false a start fails: also if there is no such disk, which has no freeBytes, or if it is full
 * @property {{ ballPort: boolean | null, waterOutput: boolean | null, dataFolder: boolean | null }} [canChoose] whether what is
 *   chosen for this PC counts for it: it may open something with code of its own. null: that shows at the start
 * @property {{ ballPort?: string | null, waterOutput?: string | null, dataFolder?: string | null }} [inFile] what the file has where
 *   something else is chosen, and holds; null for what it decides in its code
 * @property {{ available: boolean, reason?: string }} rehearsal
 * @property {string[]} warnings sentences for whoever starts it
 *
 * @typedef {{ t: number, kind: string, trial: number, [more: string]: any }} SessionEvent trial: the one that
 *   runs, 1 for the first; its end, the reward for it and the way back to the start still belong to it. Kinds:
 *   start | trial_end { durationS, rewarded } | reward { n, ms, manual } | reset { cause: 'trial' | 'fall' |
 *   'operator' | 'abort' } | fall | operator { action, ..., result, sentAt }, a step that was done | note { text } |
 *   mark | warning { text, code?: 'VALVE_MAY_BE_OPEN' | 'PICTURE_LOST' } | failed { error } | end { summary, endedBy? }.
 *   Those that v1 has besides are in runtimeLink.ts
 *
 * @typedef {[t: number, x: number, z: number, height: number, heading: number, trial: number, world?: string]} PositionRow
 *
 * @typedef {object} Step
 * @property {number} id
 * @property {string} action and its args: reward { ms? } | teleport { to: 'start', trial? } | freeze { on } |
 *   display { blank } | set { name, value } | run { name } | note { text } | mark | endSession
 * @property {object} args
 * @property {number} sentAt
 * @property {'sent' | 'done' | 'refused' | 'unknown'} outcome 'sent': the answer has not come yet. 'refused': the
 *   backend says that it did not do it
 * @property {string} words why it was refused, or why nobody knows; else empty
 * @property {any} result what the backend says of a step that is done: reward { ms, n }, set { fromTrial },
 *   run { returned }, endSession { summary }
 */
import { MinimalBackendClient } from '../services/MinimalBackendClient.js'
import { wakeIn } from './wake.ts'

const OLD_AFTER_MS = 2500
const ANSWER_WITHIN_MS = 5000
const END_WITHIN_MS = 20000 // closing the valve, the port and the files can take long
const DESCRIPTION_WITHIN_MS = 10000 // a sleeping disk has 3 s to say what room it has, and the file may read a table
const SAME_STEP_MS = 100 // between the time at which a step was sent and that in its event

const isGoingOn = (status) => status?.state === 'starting' || status?.state === 'running'

/**
 * Why a request failed (MinimalBackendClient.js), or what is wrong by the answer to it
 * @param {{ code?: string, message?: string }} error
 * @returns {string}
 */
export const wordsOf = ({ code, message }) => ({
  NOT_SENT: 'There is no link to the backend',
  TIMEOUT: 'The backend has not answered',
  CLOSED: 'The connection broke before the answer came',
  INTERNAL_ERROR: /^The session ended/.test(message) ? message : `The backend failed: ${message}`
}[code] ?? message)

/**
 * What became of a step whose request failed so: its outcome, and words
 * @param {{ code?: string, message?: string }} error
 * @returns {[outcome: 'unknown' | 'refused', words: string]}
 */
export const failed = (error) => ['TIMEOUT', 'CLOSED', 'INTERNAL_ERROR'].includes(error.code)
  ? ['unknown', `${wordsOf(error)}. It may have been done all the same: look at the events before you repeat it`]
  : ['refused', wordsOf(error)]

/**
 * @param {object} on what is called with the news; each is optional
 * @param {(state: 'off' | 'connecting' | 'observing' | 'refused' | 'down', words: string) => void} [on.onLink]
 *   the state of the link itself, 'off' before connect() and after disconnect(), and what is wrong
 * @param {(status: SessionStatus, state: SessionStatus['state'] | 'lost') => void} [on.onStatus] called again
 *   with the same status when it has become old. The status of a new session has another sessionId
 * @param {(events: SessionEvent[]) => void} [on.onEvents] new ones, in order, after the status of their session
 * @param {(rows: PositionRow[]) => void} [on.onPositions]
 * @param {(step: Step) => void} [on.onStep] a step that was sent, and again when more is known of it
 */
export function createSessionLink({ onLink, onStatus, onEvents, onPositions, onStep }) {
  let client = null
  let status = null // the newest one
  let heardAt = 0 // when it came
  let stopWaiting = () => {} // for the next one
  let lastEvent = null // the newest one that was given on
  let steps = 0
  const open = new Set() // the steps of which it is not known yet whether they were done

  function takeStatus(news) {
    stopWaiting()
    if (news.sessionId !== status?.sessionId) lastEvent = null // of another session every event is new
    status = news
    heardAt = Date.now()
    if (isGoingOn(news)) stopWaiting = wakeIn(OLD_AFTER_MS, () => onStatus?.(news, 'lost'))
    onStatus?.(news, news.state)
  }

  function takeEvents(events) {
    if (!events.length) return
    lastEvent = events.at(-1)
    onEvents?.(events)
    for (const event of events) takeStep(event)
  }

  /** The event of a step tells that it was done. Only that of the end comes before the end */
  function takeStep({ kind, action = kind, t, sentAt = t, result = {} }) {
    if (!['operator', 'note', 'mark'].includes(kind) || action === 'endSession') return
    for (const step of open) if (step.action === action && Math.abs(step.sentAt - sentAt) < SAME_STEP_MS) step.wasDone(result)
  }

  function takeLateAnswer(connection, requestId, ...outcome) {
    for (const step of open) if (step.connection === connection && step.requestId === requestId) step.finish(...outcome)
  }

  /** Those of the last events that came after the last one given on: this may not be the first connection */
  const missed = (events) => events.slice(1 + events.findLastIndex(({ t, kind }) => t === lastEvent?.t && kind === lastEvent.kind))

  function takeSession({ session, events }) {
    onLink?.('observing', '')
    if (session) {
      takeStatus(session)
      takeEvents(missed(events))
    } else if (isGoingOn(status)) {
      // Another backend, which knows nothing of the session: the one that ran it is gone
      takeStatus({
        ...status,
        state: 'failed',
        endedAt: heardAt,
        error: 'The backend stopped during this session and was started again. The data file has what was written until then.'
      })
    }
  }

  async function observe(connection) {
    const token = await window.electron?.getOperatorToken?.()
    await connection.request('observe', { token }).then(takeSession, ({ code, message }) => {
      // A lost connection has its own event, and an answer that comes late is taken all the same
      if (!['NOT_SENT', 'CLOSED', 'TIMEOUT'].includes(code)) onLink?.('refused', message)
    })
  }

  /** The answer to a request */
  const ask = (...request) => client ? client.request(...request) : Promise.reject({ code: 'NOT_SENT' })

  return {
    /** Connects and stays connected until disconnect() */
    connect() {
      if (client) return
      const connection = new MinimalBackendClient(null, { keepAlive: true })
      client = connection
      onLink?.('connecting', '')
      connection.on('connected', () => observe(connection))
      connection.on('observing', takeSession)
      connection.on('observe_error', ({ error }) => onLink?.('refused', error))
      connection.on('connection_lost', () => onLink?.('down', 'The backend does not answer'))
      connection.on('session_status', takeStatus)
      connection.on('session_event', (event) => takeEvents([event]))
      connection.on('session_positions', ({ rows }) => onPositions?.(rows))
      connection.on('operator_done', ({ result }, id) => takeLateAnswer(connection, id, 'done', '', result))
      connection.on('operator_error', ({ error, code }, id) => takeLateAnswer(connection, id, ...failed({ code, message: error })))
      connection.connect().catch(() => {}) // it tries again by itself
    },

    /** Leaves the session as it is. What is known of it becomes old */
    async disconnect() {
      const connection = client
      client = null
      onLink?.('off', '')
      await connection?.disconnect()
    },

    /**
     * Sends a step and waits for its outcome. It never throws.
     * @param {string} action
     * @param {object} [args]
     * @returns {Promise<Step>}
     */
    async step(action, args = {}) {
      let step = { id: ++steps, action, args, sentAt: Date.now(), outcome: 'sent', words: '', result: null }
      let told = null // the result by its event, which can be here when the answer does not come
      const finish = (outcome, words, result = null) => {
        if (outcome === 'unknown' && told) return finish('done', '', told)
        if (outcome !== 'unknown') open.delete(waiting)
        step = { ...step, outcome, words, result }
        onStep?.(step)
        return step
      }
      const wasDone = (result) => {
        told = result
        if (step.outcome === 'unknown') finish('done', '', result)
      }
      const waiting = { action, sentAt: step.sentAt, connection: client, requestId: null, finish, wasDone }
      if (!client) return finish('refused', wordsOf({ code: 'NOT_SENT' }))
      open.add(waiting)
      onStep?.(step)
      try {
        const { result } = await ask('operator', { ...args, action }, action === 'endSession' ? END_WITHIN_MS : ANSWER_WITHIN_MS)
        return finish('done', '', result)
      } catch (error) {
        waiting.requestId = error.requestId // of an answer that can still come
        return finish(...failed(error))
      }
    },

    /**
     * What a start of an experiment would open and give, or without a file what holds for the rig alone; it opens
     * nothing. It never throws. As long as a session is running it is refused, because that comes first.
     * @overload
     * @param {string} file the name of its file in experiments/
     * @param {{ [name: string]: string }} [rig] what is chosen for this PC in the place of what the file says, by its names there
     *   (`constants` of window.electron.getRigChoice)
     * @returns {Promise<{ description: ExperimentDescription | null, words: string }>} words: why there is none, such
     *   as the mistake in the file with which a start would fail
     */
    /**
     * @overload
     * @returns {Promise<{ description: RigDescription | null, words: string }>}
     */
    /** @param {string} [file] @param {{ [name: string]: string }} [rig] */
    async describe(file, rig) {
      const given = Object.keys(rig ?? {}).length ? { filename: file, rig } : { filename: file }
      try {
        return { description: await ask('describe', given, DESCRIPTION_WITHIN_MS), words: '' }
      } catch (error) {
        return { description: null, words: wordsOf(error) }
      }
    },

    /**
     * In a rehearsal: lets the walker move the player, or stops it. The status says as `driver` what moves it. It never
     * throws.
     * @param {boolean} on
     * @returns {Promise<{ outcome: 'done' | 'refused' | 'unknown', words: string }>}
     */
    async walk(on) {
      try {
        await ask('walker', { on }, ANSWER_WITHIN_MS)
        return { outcome: 'done', words: '' }
      } catch (error) {
        return { outcome: failed(error)[0], words: wordsOf(error) } // it has no event that one could look for
      }
    },

    /**
     * In a rehearsal: how the ball rolls for the next half second, in parts of its full speed from -1 to 1. For
     * attachDrive() of drive.js, which sends it again and again; without a link it is lost.
     * @param {{ forward?: number, left?: number, turn?: number }} parts
     */
    drive(parts) {
      if (client?.connected) client.send('drive', parts)
    }
  }
}
