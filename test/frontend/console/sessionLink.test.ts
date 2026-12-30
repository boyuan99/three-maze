// The control window's end of the link to the backend (src/console/sessionLink.js) against a stand-in for
// the backend, in virtual time: what it gives on, what it does when the connection breaks, and what becomes
// of a step.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSessionLink } from '../../../src/console/sessionLink.js'
import { sessionBackend, START } from './sessionBackend.ts'
import type { ExperimentDescription } from '../../../src/console/sessionLink.js'
import type { AskedStep } from './sessionBackend.ts'

/** After a break: the wait before it connects again, and the way there */
const AGAIN_MS = 1010

let backend: ReturnType<typeof sessionBackend>['backend']
beforeEach(() => {
  ({ backend } = sessionBackend())
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** A link that observes, and what it gives on, in order */
async function observing() {
  const news = { links: [] as string[], states: [] as string[], statuses: [] as any[], events: [] as any[], rows: [] as any[], steps: [] as any[] }
  const link = createSessionLink({
    onLink: (state, words) => { news.links.push(words ? `${state}: ${words}` : state) },
    onStatus: (status, state) => { news.states.push(state); news.statuses.push(status) },
    onEvents: events => { news.events.push(...events) },
    onPositions: rows => { news.rows.push(...rows) },
    onStep: step => { news.steps.push(step) }
  })
  link.connect()
  await vi.advanceTimersByTimeAsync(0)
  return { link, news, state: () => news.states.at(-1), kinds: () => news.events.map(({ kind }) => kind) }
}

describe('the link to a session', () => {
  it('observes with the token of the main process, and then gives on everything that comes', async () => {
    const { news, link } = await observing()
    expect(news.links).toEqual(['connecting', 'observing'])
    expect(backend.received.map(({ type }) => type)).toEqual(['connect', 'observe'])
    expect(backend.received[1]!.data).toEqual({ token: 'token 1' })
    expect(news.states).toEqual([])

    backend.begin()
    backend.positions([START, 0, 0, 2, 0, 1], [START + 50, 0, -1, 2, 0.1, 1])
    backend.happens('note', 1, { text: 'Licks well' })
    expect(news.states).toEqual(['starting', 'running'])
    expect(news.statuses.at(-1)).toMatchObject({ experiment: 'hallway04_experiment.py', valve: { available: true } })
    expect(news.rows).toEqual([[START, 0, 0, 2, 0, 1], [START + 50, 0, -1, 2, 0.1, 1]])
    expect(news.events).toEqual([{ t: START, kind: 'start', trial: 1 }, { t: START, kind: 'note', trial: 1, text: 'Licks well' }])
    link.connect() // it is already
    await vi.advanceTimersByTimeAsync(0)
    expect(backend.sockets).toHaveLength(1)
  })

  it('gives on the session so far when it comes in the middle of one', async () => {
    backend.begin()
    backend.happens('trial_end', 1, { durationS: 3, rewarded: true })
    const { news, kinds, state } = await observing()
    expect([state(), kinds()]).toEqual(['running', ['start', 'trial_end']])
    expect(news.links).toEqual(['connecting', 'observing'])
  })

  it('calls a session lost that has given no status for 2.5 s, until one comes', async () => {
    backend.begin()
    const { news, state } = await observing()
    await backend.goOn(3)
    expect(state()).toBe('running')
    await vi.advanceTimersByTimeAsync(2499)
    expect(state()).toBe('running')
    await vi.advanceTimersByTimeAsync(1)
    expect(state()).toBe('lost')
    expect(news.statuses.at(-1)).toBe(news.statuses.at(-2))
    backend.positions([START, 0, 0, 2, 0, 1]) // of a session whose numbers are old
    expect(state()).toBe('lost')
    backend.say()
    expect(state()).toBe('running')

    backend.say({ state: 'ended', endedAt: Date.now() })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state()).toBe('ended') // which it stays
  })

  it('takes a session that hangs while it starts for lost too', async () => {
    const { state } = await observing()
    backend.begin()
    backend.say({ state: 'starting' })
    await vi.advanceTimersByTimeAsync(2500)
    expect(state()).toBe('lost')
  })
})

describe('a connection that breaks', () => {
  it('is made again every second, and the session observed again: what happened meanwhile comes once', async () => {
    backend.begin()
    const { news, state, kinds } = await observing()
    backend.happens('mark', 1)
    backend.breakOff({ stop: true })
    expect(news.links.at(-1)).toBe('down: The backend does not answer')
    expect(state()).toBe('running') // for 2.5 s since the last news
    await vi.advanceTimersByTimeAsync(2500)
    expect(state()).toBe('lost')
    backend.happens('trial_end', 1, { durationS: 3, rewarded: true })
    backend.happens('mark', 2)

    backend.isUp = true
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(news.links.at(-1)).toBe('observing')
    expect(state()).toBe('running')
    expect(kinds()).toEqual(['start', 'mark', 'trial_end', 'mark'])
    backend.breakOff()
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(kinds()).toHaveLength(4)
    backend.happens('mark', 2)
    expect(kinds()).toHaveLength(5)
  })

  it('leaves no gap in the events that the backend still has if it lasts long', async () => {
    backend.begin()
    const { news } = await observing()
    backend.breakOff()
    for (let i = 0; i < 599; i++) {
      vi.setSystemTime(Date.now() + 1)
      backend.happens('mark', i)
    }
    backend.happens('note', 599, { t: START - 1, text: 'It was sent before, and has waited' })
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(news.events.map(({ trial }) => trial)).toEqual([1, ...Array.from({ length: 500 }, (_, i) => 100 + i)])
  })

  it('shows the end of a session that ended meanwhile', async () => {
    backend.begin()
    const { state, kinds, news } = await observing()
    backend.breakOff()
    backend.happens('end', 1, { summary: { trialNumber: 0 } })
    backend.say({ state: 'ended', endedAt: Date.now() })
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect([state(), kinds()]).toEqual(['ended', ['start', 'end']])
    expect(news.states).toEqual(['running', 'ended'])
  })

  it.each([['', 60_000], [', even if the clock of the computer was set back', -60_000]])('shows all of a session that began meanwhile%s', async (_, later) => {
    backend.begin()
    const { state, kinds, news } = await observing()
    const [{ sessionId }] = news.statuses
    backend.breakOff()
    vi.setSystemTime(START + later)
    backend.begin()
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(news.statuses.at(-1).sessionId).not.toBe(sessionId)
    expect([state(), kinds()]).toEqual(['running', ['start', 'start']])
  })

  it('asks the main process again: a backend that was started again has another port and token', async () => {
    backend.begin()
    const { news, state } = await observing()
    await backend.goOn(5)
    backend.breakOff({ stop: true })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(state()).toBe('lost')
    backend.startAgain()
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(news.links.at(-1)).toBe('observing')
    expect(backend.received.at(-1)).toEqual({ type: 'observe', data: { token: 'token 8765' } })
    expect(backend.sockets.at(-1)!.url).toBe('ws://localhost:8766')
    // It knows nothing of the session, which therefore is over
    expect(state()).toBe('failed')
    expect(news.statuses.at(-1)).toMatchObject({ endedAt: START + 5000, error: expect.stringContaining('The backend stopped during this session') })
  })

  it('leaves an ended session as it was if the backend is started again after it', async () => {
    backend.begin()
    const { state } = await observing()
    backend.say({ state: 'ended', endedAt: START })
    backend.breakOff({ stop: true })
    backend.startAgain()
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(state()).toBe('ended')
  })
})

describe('observing', () => {
  it('says in words that it is refused', async () => {
    backend.begin()
    vi.stubGlobal('window', { electron: { getWsPort: async () => backend.port, getOperatorToken: async () => null } })
    const { news } = await observing()
    expect(news.links).toEqual(['connecting', 'refused: The token is wrong'])
    expect(news.states).toEqual([])
    backend.breakOff()
    vi.stubGlobal('window', { electron: { getWsPort: async () => backend.port, getOperatorToken: async () => backend.token } })
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(news.links.at(-1)).toBe('observing')
  })

  it('takes an answer that comes late: the backend may be busy opening the ball and the valve', async () => {
    let answer = () => {}
    backend.observe = (later) => { answer = later }
    const { news, kinds } = await observing()
    backend.begin()
    await vi.advanceTimersByTimeAsync(20_000)
    expect([news.links, news.states, kinds()]).toEqual([['connecting'], [], []])
    answer()
    expect([news.links, news.states, kinds()]).toEqual([['connecting', 'observing'], ['running'], ['start']])

    // A refusal too
    backend.breakOff()
    backend.token = 'another'
    vi.stubGlobal('window', { electron: { getWsPort: async () => backend.port, getOperatorToken: async () => 'token 1' } })
    await vi.advanceTimersByTimeAsync(AGAIN_MS + 20_000)
    expect(news.links.at(-1)).toBe('down: The backend does not answer')
    answer()
    expect(news.links.at(-1)).toBe('refused: The token is wrong')
  })
})

describe('a step', () => {
  it('is sent once, and its answer is given', async () => {
    backend.begin()
    const { link, news } = await observing()
    backend.onStep = ({ data: { action, ms }, answer }) => answer('operator_done', { action, result: { ms, n: 1 } })
    const step = await link.step('reward', { ms: 40 })
    expect(step).toEqual({ id: 1, action: 'reward', args: { ms: 40 }, sentAt: START, outcome: 'done', words: '', result: { ms: 40, n: 1 } })
    expect(backend.steps()).toEqual([{ action: 'reward', ms: 40 }])
    expect(news.steps.map(({ outcome }) => outcome)).toEqual(['sent', 'done'])
    expect(await link.step('mark')).toMatchObject({ id: 2, action: 'mark', args: {} })
    await link.step('mark', { action: 'reward' })
    expect(backend.steps().slice(1)).toEqual([{ action: 'mark' }, { action: 'mark' }])
  })

  it('that is refused says why', async () => {
    backend.begin()
    const { link } = await observing()
    backend.onStep = ({ answer }) => answer('operator_error', { action: 'reward', error: 'The valve is open already' })
    expect(await link.step('reward')).toMatchObject({ outcome: 'refused', words: 'The valve is open already', result: null })
    backend.onStep = ({ answer }) => answer('error', { code: 'UNKNOWN_MESSAGE_TYPE', message: 'Unknown message type: operator' })
    expect(await link.step('reward')).toMatchObject({ outcome: 'refused', words: 'Unknown message type: operator' })
  })

  it('without an answer is unknown, and never sent again', async () => {
    backend.begin()
    const { link, news } = await observing()
    const asked: AskedStep[] = []
    backend.onStep = step => { asked.push(step) }
    const outcomes: string[] = []
    link.step('reward').then(({ outcome, words }) => { outcomes.push(outcome, words) })
    await vi.advanceTimersByTimeAsync(4999)
    expect(outcomes).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(outcomes).toEqual(['unknown', expect.stringMatching(/^The backend has not answered\. It may have been done all the same/)])

    // An answer that comes after all corrects it, once
    await vi.advanceTimersByTimeAsync(60_000)
    asked[0]!.answer('operator_done', { action: 'reward', result: { ms: 70, n: 1 } })
    asked[0]!.answer('operator_done', { action: 'reward', result: { ms: 70, n: 1 } })
    expect(news.steps.map(({ outcome, result }) => [outcome, result])).toEqual([['sent', null], ['unknown', null], ['done', { ms: 70, n: 1 }]])
    const late = link.step('teleport', { to: 'start' })
    await vi.advanceTimersByTimeAsync(5000)
    expect(await late).toMatchObject({ outcome: 'unknown' })
    asked[1]!.answer('operator_error', { action: 'teleport', error: 'No position came' })
    expect(news.steps.at(-1)).toMatchObject({ id: 2, outcome: 'refused', words: 'No position came' })
    expect(backend.steps()).toHaveLength(2)

    // Unless it says that nobody knows
    const failing = link.step('reward')
    await vi.advanceTimersByTimeAsync(5000)
    expect((await failing).words).toMatch(/^The backend has not answered/)
    asked[2]!.answer('operator_error', { action: 'reward', error: 'the card does not answer', code: 'INTERNAL_ERROR' })
    expect(news.steps.at(-1)).toMatchObject({ id: 3, outcome: 'unknown', words: expect.stringMatching(/^The backend failed: the card does not answer\. It may have been done/) })
  })

  it('is unknown at once if the connection breaks, and stays so on the next one', async () => {
    backend.begin()
    const { link, news } = await observing()
    backend.onStep = () => {}
    const step = link.step('reward')
    backend.breakOff()
    expect(await step).toMatchObject({ outcome: 'unknown', words: expect.stringMatching(/^The connection broke before the answer came/) })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(news.links.at(-1)).toBe('observing')
    expect(backend.steps()).toHaveLength(1)
  })

  it('without an answer is done after all when its event comes, also on the next connection', async () => {
    backend.begin()
    const { link, news } = await observing()
    const asked: AskedStep[] = []
    backend.onStep = step => { asked.push(step) }
    const outcomes = () => news.steps.map(({ id, outcome }) => `${id} ${outcome}`)
    const reward = link.step('reward', { ms: 40 })
    const another = link.step('freeze', { on: true })
    backend.breakOff()
    expect([(await reward).outcome, (await another).outcome]).toEqual(['unknown', 'unknown'])
    vi.setSystemTime(Date.now() + 500) // another one, from another window
    backend.happens('operator', 1, { action: 'reward', result: { ms: 70, n: 1 }, sentAt: Date.now() })
    backend.happens('operator', 1, { action: 'reward', ms: 40, result: { ms: 40, n: 2 }, sentAt: asked[0]!.sentAt })
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(news.links.at(-1)).toBe('observing')
    expect(outcomes()).toEqual(['1 sent', '2 sent', '1 unknown', '2 unknown', '1 done'])
    expect(news.steps.at(-1)).toMatchObject({ action: 'reward', words: '', result: { ms: 40, n: 2 } })

    // A mark and a note have events of their own, whose time is that at which they were sent
    const mark = link.step('mark')
    await vi.advanceTimersByTimeAsync(5000)
    expect((await mark).outcome).toBe('unknown')
    backend.happens('mark', 1, { t: asked[2]!.sentAt })
    expect(outcomes().slice(-2)).toEqual(['3 unknown', '3 done'])
    asked[2]!.answer('operator_done', { action: 'mark', result: {} }) // it is known already
    expect(outcomes()).toHaveLength(8)
  })

  it('whose event came just before the connection broke is done', async () => {
    backend.begin()
    const { link } = await observing()
    backend.onStep = ({ sentAt }) => {
      backend.happens('operator', 1, { action: 'reward', result: { ms: 70, n: 1 }, sentAt })
      backend.breakOff()
    }
    expect(await link.step('reward')).toMatchObject({ outcome: 'done', words: '', result: { ms: 70, n: 1 } })
    // That of the end comes before the end, which may still have failed
    backend.onStep = ({ sentAt }) => {
      backend.happens('operator', 1, { action: 'endSession', result: {}, sentAt })
      backend.breakOff()
    }
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(await link.step('endSession')).toMatchObject({ outcome: 'unknown' })
  })

  it('is not corrected by an answer that has the same number on a new connection', async () => {
    backend.begin()
    const { link, news } = await observing()
    const asked: AskedStep[] = []
    backend.onStep = step => { asked.push(step) }
    for (const action of ['reward', 'mark']) {
      link.step(action)
      await vi.advanceTimersByTimeAsync(5000)
      link.disconnect()
      link.connect()
      await vi.advanceTimersByTimeAsync(0)
    }
    asked[1]!.answer('operator_done', { action: 'mark', result: {} }) // to nobody any more
    link.step('teleport')
    await vi.advanceTimersByTimeAsync(5000)
    asked[2]!.answer('operator_error', { action: 'teleport', error: 'No position came' })
    expect(news.steps.slice(-2).map(({ action, outcome }) => [action, outcome])).toEqual([['teleport', 'unknown'], ['teleport', 'refused']])
  })

  it('is refused if the answer says so, whatever another window did in the same moment', async () => {
    backend.begin()
    const { link, news } = await observing()
    backend.onStep = ({ sentAt, answer }) => {
      backend.happens('operator', 1, { action: 'reward', result: { ms: 70, n: 1 }, sentAt: sentAt - 5 })
      answer('operator_error', { action: 'reward', error: 'The valve is open already' })
    }
    expect(await link.step('reward')).toMatchObject({ outcome: 'refused', words: 'The valve is open already' })
    expect(news.steps.map(({ outcome }) => outcome)).toEqual(['sent', 'refused'])
  })

  it('is unknown if the end of the session has cut it short: some of the water may have come', async () => {
    backend.begin()
    const { link } = await observing()
    backend.onStep = ({ answer }) => answer('operator_error', { action: 'reward', error: 'The session ended before this was done', code: 'INTERNAL_ERROR' })
    expect(await link.step('reward')).toMatchObject({
      outcome: 'unknown', words: 'The session ended before this was done. It may have been done all the same: look at the events before you repeat it'
    })
  })

  it('is unknown if the backend failed while it did it', async () => {
    backend.begin()
    const { link } = await observing()
    for (const [type, words] of [['error', { message: 'boom' }], ['operator_error', { error: 'boom' }]] as const) {
      backend.onStep = ({ answer }) => answer(type, { code: 'INTERNAL_ERROR', ...words })
      expect(await link.step('reward')).toMatchObject({ outcome: 'unknown', words: expect.stringMatching(/^The backend failed: boom\. It may have been done/) })
    }
  })

  it('has 20 s if it ends the session', async () => {
    backend.begin()
    const { link } = await observing()
    backend.onStep = ({ answer }) => { setTimeout(() => answer('operator_done', { action: 'endSession', result: { summary: {} } }), 19_000) }
    const step = link.step('endSession')
    await vi.advanceTimersByTimeAsync(19_000)
    expect(await step).toMatchObject({ outcome: 'done', result: { summary: {} } })
  })

  it('is refused and not kept for later while there is no connection', async () => {
    backend.begin()
    const { link, news } = await observing()
    backend.breakOff({ stop: true })
    expect(await link.step('reward')).toMatchObject({ outcome: 'refused', words: 'There is no link to the backend' })
    backend.isUp = true
    await vi.advanceTimersByTimeAsync(60_000)
    expect(news.links.at(-1)).toBe('observing')
    expect(backend.steps()).toEqual([])
    link.disconnect()
    expect(await link.step('reward')).toMatchObject({ outcome: 'refused', words: 'There is no link to the backend' })
  })
})

describe('what a start would give', () => {
  const FILE = 'hallway04_experiment.py'

  it('is asked of the backend, which can take a while', async () => {
    const { link } = await observing()
    const about = { experiment: FILE, port: 'COM3', reward: { ms: 70, variable: false } }
    backend.onAsk = ({ answer }) => { setTimeout(() => answer('description', about), 9000) }
    const asked = link.describe(FILE)
    await vi.advanceTimersByTimeAsync(9000)
    expect(await asked).toEqual({ description: about, words: '' })
    expect(backend.received.at(-1)).toEqual({ type: 'describe', data: { filename: FILE } })
  })

  it('is asked for the rig alone without a file', async () => {
    const { link } = await observing()
    const rig = { experiment: null, ports: [{ name: 'COM3', description: 'USB Serial Device (COM3)' }], warnings: [] }
    backend.onAsk = ({ answer }) => answer('description', rig)
    const { description, words } = await link.describe()
    expect([description, words, backend.received.at(-1)]).toEqual([rig, '', { type: 'describe', data: {} }])
    // @ts-expect-error nothing is known of an experiment
    expect(description!.settings).toBeUndefined()
  })

  it('makes a page think of settings that nobody knows before a start', () => {
    const { settings } = { settings: [{ name: 'gain', label: 'Gain', unit: '', min: 0, max: 5, value: null }] } as Pick<ExperimentDescription, 'settings'>
    // @ts-expect-error the value can be null: the code of the experiment decides it
    expect(() => settings[0]!.value.toFixed()).toThrow()
  })

  it('or why nobody can say it', async () => {
    const { link } = await observing()
    const error = "NameError in hallway04_experiment.py, line 9: name 'COM3' is not defined"
    backend.onAsk = ({ answer }) => answer('describe_error', { error })
    expect(await link.describe(FILE)).toEqual({ description: null, words: error })
    backend.onAsk = () => {}
    const silent = link.describe(FILE)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await silent).toEqual({ description: null, words: 'The backend has not answered' })
    backend.onAsk = () => backend.breakOff({ stop: true })
    expect(await link.describe(FILE)).toEqual({ description: null, words: 'The connection broke before the answer came' })
    expect(await link.describe(FILE)).toEqual({ description: null, words: 'There is no link to the backend' })
    link.disconnect()
    expect(await link.describe(FILE)).toEqual({ description: null, words: 'There is no link to the backend' })
  })
})

describe('a rehearsal', () => {
  it('is walked by the walker, or why it is not', async () => {
    const { link } = await observing()
    backend.onAsk = ({ data, answer }) => answer('walker_done', data)
    expect(await link.walk(true)).toEqual({ outcome: 'done', words: '' })
    expect(backend.received.at(-1)).toEqual({ type: 'walker', data: { on: true } })
    backend.onAsk = ({ answer }) => answer('walker_error', { error: 'No rehearsal is running' })
    expect(await link.walk(false)).toEqual({ outcome: 'refused', words: 'No rehearsal is running' })
    backend.onAsk = () => {}
    const silent = link.walk(false)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await silent).toEqual({ outcome: 'unknown', words: 'The backend has not answered' })
  })

  it('is driven by keys, which nobody waits for', async () => {
    const { link } = await observing()
    link.drive({ forward: 0.6 })
    expect(backend.received.at(-1)).toEqual({ type: 'drive', data: { forward: 0.6 } })
    backend.breakOff({ stop: true })
    const { length } = backend.received
    link.drive({ forward: 0.6 })
    link.disconnect()
    link.drive({ forward: 0.6 })
    expect(backend.received).toHaveLength(length)
  })
})

it('disconnect() ends the link and not the session, of which there is no news then; connect() makes a new one', async () => {
  backend.begin()
  const { link, news, state } = await observing()
  link.disconnect()
  await vi.advanceTimersByTimeAsync(60_000)
  backend.say() // which nobody is there to hear
  expect([backend.sockets.length, news.links.at(-1), state(), backend.status!.state]).toEqual([1, 'off', 'lost', 'running'])
  link.connect()
  await vi.advanceTimersByTimeAsync(0)
  expect([backend.sockets.length, news.links.at(-1), state()]).toEqual([2, 'observing', 'running'])
})
