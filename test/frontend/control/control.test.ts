// The course of a session in the control window (src/control/control.ts and course.ts), from the press on Run to the end: what a person does,
// and what the backend tells, or does not tell any more.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DESIGN } from '../console/bothStandIns.ts'
import type { Flushed, ValveTested } from '../../../src/electron.d.ts'
import { START } from '../console/sessionBackend.ts'
import { controlRig, runtimeRig } from './controlRig.ts'

let rig: ReturnType<typeof controlRig>
afterEach(() => rig.end())
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
async function open(kept = {}) {
  rig = controlRig(kept)
  return rig.connect()
}
async function running(more = {}) {
  const control = await open()
  rig.backend.begin(more)
  await pass(5)
  return control
}

/** The backend has ended it, because an operator wanted it */
function endsIt(): void {
  rig.backend.happens('operator', 1, { action: 'endSession', result: {} })
  rig.backend.say({ state: 'ended', endedAt: Date.now(), steps: [] })
}

/** The backend has taken a start, and nothing comes of it */
function fails(sessionId: string, error = 'No COM3'): void {
  if (!rig.backend.status) rig.backend.begin()
  Object.assign(rig.backend, { events: [], status: { ...rig.backend.status!, sessionId, startedAt: Date.now(), state: 'starting', steps: [] } })
  rig.backend.say()
  rig.backend.say({ state: 'failed', error })
}

describe('a start', () => {
  it('is on the page from the press on, and only once', async () => {
    const control = await open(), start = rig.start()
    control.view.note = 'Of the one before'
    void control.start(start)
    void control.start(start)
    expect([control.session.value!.state, control.session.value!.status.maze, control.isOn.value, control.view.note]).toEqual(['starting', 'Hallway04', true, null])
    await pass(500)
    expect(start.open).toHaveBeenCalledTimes(1)
    expect([control.voice.value.text, control.view.lower, rig.focused.at(-1)]).toEqual(['Starting', 'console', 'name'])
    rig.backend.begin()
    await pass(5)
    expect([control.session.value!.state, control.session.value!.status.sessionId]).toEqual(['running', rig.backend.status!.sessionId])
  })

  it('takes the port from the serial monitor first, which a rehearsal leaves', async () => {
    const control = await open(), { useSerialPort } = await import('../../../src/control/serial/port.ts'), port = useSerialPort(), order: string[] = []
    let wasOpen = true
    vi.spyOn(port, 'close').mockImplementation(async () => { order.push('closed'); return wasOpen })
    const open_ = async () => { order.push(`opened, ${control.message.value}`); return { isOpen: false, why: 'Not now' } }
    await control.start(rig.start({ rehearsal: true, open: open_ }))
    await control.close()
    await control.start(rig.start({ open: open_ }))
    expect(order).toEqual(['opened, ', 'closed', 'opened, The serial monitor has closed COM3 for the session.'])
    await pass(5000)
    await control.close()
    wasOpen = false
    await control.start(rig.start({ open: open_ }))
    expect(order.at(-1)).toBe('opened, ')
  })

  it.each([
    ['its window does not open', async () => ({ isOpen: false, why: 'A window is open already' }), 'A window is open already'],
    ['the main process fails', async () => { throw new Error('No such channel') }, 'No such channel'],
  ])('says why when %s, and goes with Close', async (_, open_, why) => {
    const control = await open()
    await control.start(rig.start({ open: open_ }))
    expect([control.session.value!.state, control.session.value!.error, control.isOn.value]).toEqual(['failed', why, false])
    void control.again()
    expect(control.session.value!.state).toBe('starting')
    await control.cancel()
    await control.start(rig.start({ open: open_ }))
    await control.close()
    expect([control.session.value, control.view.lower]).toEqual([null, 'experiments'])
  })

  it('that is cancelled closes its window, and what is still told of it stays off the page', async () => {
    const control = await open()
    void control.start(rig.start())
    await pass(200)
    await control.cancel()
    expect([control.session.value, control.voice.value.text]).toEqual([null, 'Start cancelled'])
    expect(rig.closeStimulusWindow).toHaveBeenCalledWith('hallway04_experiment.py')
    rig.backend.begin({ state: 'starting' })
    rig.backend.events = []
    rig.backend.say({ state: 'failed', error: 'The window has left' })
    await pass(3000)
    expect([control.session.value, control.voice.value.text]).toEqual([null, 'Start cancelled'])
    await pass(1100)
    expect(control.voice.value.text).not.toBe('Start cancelled')
  })

  it('that runs all the same is shown, whatever was pressed', async () => {
    const control = await open()
    void control.start(rig.start())
    await pass(200)
    await control.cancel()
    rig.backend.begin()
    await pass(5)
    expect(control.session.value!.state).toBe('running')
    // As when somebody presses Cancel in the moment in which it begins
    await control.cancel()
    expect([control.session.value!.state, control.view.lower, rig.closeStimulusWindow.mock.calls.length]).toEqual(['running', 'console', 1])
    await control.close()
    expect(control.session.value!.state).toBe('running')
  })

  it('that somebody has cancelled is no failure when its window does not open afterwards, nor is the next one', async () => {
    const control = await open(), open_ = (ms: number) => () => new Promise<{ isOpen: boolean, why: string }>(resolve => setTimeout(resolve, ms, { isOpen: false, why: 'It was closed' }))
    void control.start(rig.start({ open: open_(300) }))
    await pass(100)
    await control.cancel()
    void control.start(rig.start({ open: open_(5000) }))
    await pass(400)
    expect(control.session.value!.state).toBe('starting')
    await pass(5000)
    expect(control.session.value!.state).toBe('failed')
  })

  it('waits until the backend has let go of one that was cancelled, however long that takes', async () => {
    const control = await open(), next = rig.start({ experiment: 'hallway01_experiment.py', maze: 'Hallway01' }), seen: string[] = []
    void control.start(rig.start())
    await pass(5)
    rig.backend.begin({ sessionId: 'the first', state: 'starting' })
    await pass(200)
    await control.cancel()
    void control.start(next)
    const watching = setInterval(() => { seen.push(`${control.session.value?.state} ${control.session.value?.status.experiment}`) }, 10)
    await pass(1500)
    expect([next.open, control.session.value!.state, control.entry.value]).toEqual([expect.not.objectContaining({ mock: { calls: [[]] } }), 'starting', 'hallway04'])
    // It has run for a moment
    rig.backend.say({ state: 'running' })
    await pass(3)
    rig.backend.say({ state: 'ended', endedAt: Date.now(), endedBy: 'window', steps: [] } as object)
    await pass(100)
    clearInterval(watching)
    expect(next.open).toHaveBeenCalledTimes(1)
    expect([control.session.value!.state, control.session.value!.status.experiment]).toEqual(['starting', 'hallway01_experiment.py'])
    expect([new Set(seen), vi.mocked(control.rest.file).mock.calls.length]).toEqual([new Set(['starting hallway01_experiment.py']), 0])
  })

  it('fails with a reason if the backend does not let go of the one before', async () => {
    const control = await open(), next = rig.start()
    void control.start(rig.start())
    await pass(5)
    rig.backend.begin({ sessionId: 'the first', state: 'starting' })
    await pass(5)
    await control.cancel()
    void control.start(next)
    await rig.backend.goOn(11)
    expect([control.session.value!.state, control.session.value!.error]).toEqual(['failed', 'The backend is still busy with the start before this one'])
    expect(next.open).not.toHaveBeenCalled()
  })

  it('keeps the maze and the settings on the page while the backend knows only the file', async () => {
    const control = await open(), settings = [{ name: 'WATER_DURATION_MS', label: 'Reward', unit: 'ms', min: 40, max: 300, value: 70 }]
    void control.start(rig.start({ settings }))
    await pass(5)
    rig.backend.begin({ state: 'starting', maze: null, settings: [] })
    await pass(5)
    expect(control.session.value!.status).toMatchObject({ sessionId: rig.backend.status!.sessionId, maze: 'Hallway04', settings })
    rig.backend.say({ maze: 'Hallway04', settings: [] })
    expect(control.session.value!.status.settings).toEqual([])
  })

  it('of a rehearsal is one from the press on, and is tried again as one, whatever the backend knows of it', async () => {
    const control = await running()
    endsIt()
    void control.start(rig.start({ rehearsal: true }))
    await pass(5)
    // It says that it is one only once it has loaded the file, and this file it cannot load
    rig.backend.events = []
    for (const state of ['starting', 'failed'] as const) {
      rig.backend.say({ sessionId: 'the rehearsal', startedAt: Date.now(), state, maze: null, settings: [], error: 'invalid syntax' })
      expect([control.session.value!.state, control.isRehearsal.value, control.session.value!.status.maze]).toEqual([state, true, 'Hallway04'])
    }
    void control.again()
    expect(control.rest.startOf).toHaveBeenLastCalledWith('hallway04', true)
  })

  it('of a rehearsal lets the walker go when it runs, and only then', async () => {
    const control = await open(), walks = () => rig.backend.received.filter(({ type }) => type === 'walker').map(({ data }) => data)
    for (const rehearsal of [false, true]) {
      void control.start(rig.start({ rehearsal }))
      await pass(5)
      expect(walks()).toEqual([])
      rig.backend.begin({ sessionId: `rehearsal: ${rehearsal}`, ...rehearsal && { rehearsal, driver: null } })
      await pass(5)
      expect(walks()).toEqual(rehearsal ? [{ on: true }] : [])
      endsIt()
      await pass(5)
    }
    // One that runs already when the page is loaded again may be steered by somebody
    rig.end()
    rig = controlRig()
    rig.backend.begin({ rehearsal: true, driver: 'keys' })
    await rig.connect()
    expect(walks()).toEqual([])
  })

  it('that somebody has cancelled opens no window any more, and closes one that opens all the same', async () => {
    const control = await open(), { useSerialPort } = await import('../../../src/control/serial/port.ts')
    vi.spyOn(useSerialPort(), 'close').mockImplementation(() => new Promise(resolve => setTimeout(resolve, 300)))
    const first = rig.start(), second = rig.start({ rehearsal: true, open: () => new Promise(resolve => setTimeout(resolve, 300, { isOpen: true, why: '' })) })
    void control.start(first)
    await pass(100)
    await control.cancel()
    await pass(500)
    expect(first.open).not.toHaveBeenCalled()
    void control.start(second)
    await pass(100)
    await control.cancel()
    rig.closeStimulusWindow.mockClear()
    await pass(500)
    expect(rig.closeStimulusWindow).toHaveBeenCalledWith('hallway04_experiment.py')
  })

  it('opens its window once the one of a start that failed, or was cancelled, has gone', async () => {
    const control = await open(), order: string[] = []
    rig.closeStimulusWindow.mockImplementation(() => new Promise((resolve) => {
      setTimeout(() => {
        order.push('gone')
        resolve(true)
      }, 200)
    }))
    const next = () => control.start(rig.start({ open: async () => { order.push('opened'); return { isOpen: true, why: '' } } }))
    void next()
    await pass(5)
    fails('the first')
    await pass(5)
    void next()
    await pass(300)
    expect([order, control.session.value!.state]).toEqual([['opened', 'gone', 'opened'], 'starting'])
    void control.cancel()
    void next()
    await pass(300)
    expect(order).toEqual(['opened', 'gone', 'opened', 'gone', 'opened'])
    // Also if it opens only after somebody has cancelled it
    void control.cancel()
    await pass(300)
    order.length = 0
    void control.start(rig.start({ open: () => new Promise(resolve => setTimeout(() => { order.push('late'); resolve({ isOpen: true, why: '' }) }, 500)) }))
    await pass(100)
    void control.cancel()
    void next()
    await pass(1000)
    expect(order).toEqual(['gone', 'late', 'gone', 'opened'])
  })

  it.each([
    ['does not open', (done: (answer: { isOpen: boolean, why: string }) => void) => done({ isOpen: false, why: 'It was closed' })],
    ['fails to open', (_: unknown, fail: (error: Error) => void) => fail(new Error('It was closed'))],
  ])('that somebody has cancelled, and whose window %s, says nothing of one that begins without this window', async (_, ends) => {
    const control = await open()
    void control.start(rig.start({ open: () => new Promise((resolve, reject) => { setTimeout(ends, 300, resolve, reject) }) }))
    await pass(100)
    await control.cancel()
    await pass(5000)
    rig.backend.begin({ state: 'starting' })
    await pass(5)
    expect([control.session.value!.state, control.session.value!.error]).toEqual(['starting', null])
  })

  it('whose window is said not to be open is shown all the same when it runs', async () => {
    const control = await open()
    await control.start(rig.start({ open: async () => ({ isOpen: false, why: 'The page did not load' }) }))
    rig.backend.begin()
    await pass(5)
    expect(control.session.value!.state).toBe('running')
  })

  it('that fails does not bring back the line about the one before', async () => {
    const control = await running()
    endsIt()
    await pass(3000)
    await control.start(rig.start({ open: async () => ({ isOpen: false, why: 'Not now' }) }))
    expect([control.session.value!.state, control.last.value]).toEqual(['failed', null])
    await control.close()
    expect([control.session.value, control.last.value]).toEqual([null, null])
  })

  describe('is found by a page that was loaded again in the middle of it', () => {
    const shown = { id: 'hallway01', experimentFile: 'hallway01_experiment.py', rehearsal: true, config: {}, basePath: null, size: { width: 1, height: 1 } }
    const over = { state: 'ended' as const, endedAt: START, steps: [] }, isOpen = (connected: boolean) => ({ window: { ...rig.backend.status!.window, connected } })
    async function loadedAgain(before: () => void) {
      rig = controlRig()
      rig.shown = shown
      before()
      return rig.connect()
    }

    it.each([
      ['the backend knows no session yet', () => {}],
      ['the one that it knows is over', () => { rig.backend.begin(); rig.backend.say({ ...over, ...isOpen(false) }) }],
    ])('when %s, and can be cancelled', async (_, before) => {
      const control = await loadedAgain(before), { session, entry, voice, view } = control
      expect([session.value!.state, entry.value, voice.value.text, view.lower]).toEqual(['starting', 'hallway01', 'Starting the rehearsal', 'console'])
      // In its first second the backend does not say that it is a rehearsal
      rig.backend.begin({ state: 'starting', experiment: 'hallway01_experiment.py', maze: null })
      expect(voice.value.text).toBe('Starting the rehearsal')
      await control.cancel()
      expect(rig.closeStimulusWindow).toHaveBeenCalledWith('hallway01_experiment.py')
    })

    it.each([
      ['it runs', () => { rig.backend.begin({ experiment: 'hallway01_experiment.py' }) }, 'running', 'console'],
      ['it is over, and its window is still there', () => { rig.backend.begin(); rig.backend.say({ ...over, ...isOpen(true) }) }, 'ended', 'experiments'],
    ])('but not when the backend tells of it already: %s', async (_, before, state, list) => {
      const { session, last, view } = await loadedAgain(before), its = session.value ?? last.value!
      expect([its.state, its.askedAt, view.lower]).toEqual([state, null, list])
      // That of one that is over goes: no other could open. Its end is no news, and no window comes for it by itself
      await pass(5)
      expect([rig.closeStimulusWindow.mock.calls.length, rig.results]).toEqual([state === 'ended' ? 1 : 0, []])
    })

    it('also when it has failed since: a rehearsal is tried again as one', async () => {
      const control = await loadedAgain(() => {
        rig.backend.begin({ experiment: 'hallway01_experiment.py' })
        rig.backend.events = []
        rig.backend.say({ state: 'failed', error: 'invalid syntax', maze: null, steps: [] })
      })
      expect(control.session.value!.state).toBe('failed')
      void control.again()
      expect(control.rest.startOf).toHaveBeenLastCalledWith('hallway01', true)
    })
  })

  it('is not made while the backend is away', async () => {
    rig = controlRig()
    const { control } = rig, start = rig.start()
    await control.start(start)
    expect([control.session.value, control.message.value]).toEqual([null, 'The backend does not answer yet.'])
    expect(start.open).not.toHaveBeenCalled()
  })

  it('of a session of v1 needs no backend: that has a runtime of its own', async () => {
    rig = runtimeRig()
    const { control } = rig, start = rig.start({ entry: `design:${DESIGN}`, experiment: DESIGN, maze: null, animal: 'M0417' })
    void control.start(start)
    await pass(5)
    expect([control.isConnected.value, control.message.value, control.session.value!.state, control.session.value!.status.animal]).toEqual([false, '', 'starting', 'M0417'])
    expect(start.open).toHaveBeenCalledTimes(1)
  })

  it('that fails while the serial monitor is shown leads to the page that says why', async () => {
    const control = await open()
    void control.start(rig.start({ open: () => new Promise(resolve => setTimeout(resolve, 500, { isOpen: false, why: 'Not now' })) }))
    control.goTo('serial')
    await pass(400)
    expect(control.view.page).toBe('serial')
    await pass(200)
    expect([control.session.value!.state, control.view.page]).toEqual(['failed', 'experiments'])
  })

  it('that fails counts how often it has failed for the same reason', async () => {
    const control = await open(), counts: number[] = []
    for (const [i, error] of ['No COM3', 'No COM3', 'Another'].entries()) {
      vi.setSystemTime(START + 60_000 * (i + 1))
      fails(`try ${i}`, error)
      await pass(5)
      counts.push(control.view.tries!.count)
    }
    expect(counts).toEqual([1, 2, 1])
    expect(control.view.tries!.error).toBe('Another')
    rig.backend.begin({ sessionId: 'it runs' })
    await pass(5)
    expect(control.view.tries).toBe(null)
  })
})

describe('the end', () => {
  it('is asked for first, and Escape or another page takes the question back', async () => {
    const control = await running()
    control.askEnd()
    await pass(0)
    expect([control.view.asking, rig.focused.at(-1)]).toEqual(['button', 'keep'])
    control.keep()
    expect(control.view.asking).toBe('')
    control.askEnd()
    control.goTo('serial')
    expect(control.view.asking).toBe('')
    expect(rig.backend.steps()).toEqual([])
    // Once more to the page that one is on: back to the session
    control.goTo('experiments')
    control.openList('experiments')
    control.goTo('experiments')
    expect(control.view.lower).toBe('console')
  })

  it('is not asked for where nothing runs', async () => {
    const control = await open()
    control.askEnd()
    void control.start(rig.start())
    control.askEnd()
    expect(control.view.asking).toBe('')
  })

  it('waits for the word that it is over, which can come after the answer', async () => {
    const control = await running()
    rig.backend.onStep = ({ answer }) => { answer('operator_done', { result: {} }); setTimeout(endsIt, 600) }
    void control.end()
    await pass(500)
    expect(control.voice.value.text).toBe('Ending')
    await pass(300)
    expect([control.lastVoice.value!.text, control.message.value]).toEqual(['Ended', ''])
  })

  it('is over on the page as soon as the backend says so, but nothing begins before everything is closed', async () => {
    const control = await running(), start = rig.start()
    rig.backend.onStep = ({ answer }) => { endsIt(); setTimeout(() => answer('operator_done', { result: {} }), 500) }
    void control.end()
    await pass(300)
    void control.start(start)
    expect([control.isOn.value, control.lastVoice.value!.text]).toEqual([false, 'Ended'])
    await pass(300)
    void control.start(start)
    expect(control.session.value!.state).toBe('starting')
  })

  it.each([
    ['was not kept', 100, (answer: (type: string, data: object) => void) => answer('operator_error', { error: 'Too long' })],
    ['got no answer, for which it does not wait long', 1100, () => {}],
  ])('says so when the last note %s', async (_, ms, onNote) => {
    const control = await running()
    rig.backend.onStep = ({ data, answer }) => {
      if (data.action === 'note') return onNote(answer)
      endsIt()
      answer('operator_done', { result: {} })
    }
    control.view.note = 'Stopped licking'
    void control.end()
    await pass(ms)
    expect([control.last.value!.state, control.message.value]).toEqual(['ended', 'The last note was not kept: Stopped licking'])
  })

  it('keeps what stood in the field of the note, then ends it and closes its window', async () => {
    const control = await running()
    rig.backend.onStep = ({ data, answer }) => {
      if (data.action === 'endSession') endsIt()
      answer('operator_done', { action: data.action, result: {} })
    }
    control.view.note = ' Stopped licking '
    control.askEnd()
    void control.end()
    void control.end()
    control.askEnd()
    expect([control.view.closing !== null, control.view.asking, control.voice.value.text]).toEqual([true, '', 'Ending'])
    await pass(100)
    expect(rig.backend.steps()).toEqual([{ action: 'note', text: 'Stopped licking' }, { action: 'endSession' }])
    expect(rig.closeStimulusWindow).toHaveBeenCalledWith('hallway04_experiment.py')
    expect([control.session.value, control.last.value!.state, control.view.closing, control.view.lower, control.view.note]).toEqual([null, 'ended', null, 'experiments', null])
    expect(rig.closeWindow).not.toHaveBeenCalled()
    expect(rig.askAttention).not.toHaveBeenCalled()
  })

  it('stands while it is on its way, and does not stand for ever', async () => {
    const control = await running()
    await pass(3000 - 5)
    rig.backend.say()
    rig.backend.onStep = () => {}
    void control.end()
    await pass(5)
    const { value } = control.now
    await rig.backend.goOn(5)
    expect([control.now.value, control.view.closing !== null]).toEqual([value, true])
    await rig.backend.goOn(19)
    // Nobody has answered: its window was closed, and as it still runs, the page says so
    expect(rig.closeStimulusWindow).toHaveBeenCalled()
    expect([control.view.closing, control.session.value!.state]).toEqual([null, 'running'])
    expect(control.message.value).toMatch(/^It still runs\. The backend has not answered/)
  })

  it('does not hang when the main process fails', async () => {
    const control = await running()
    rig.backend.onStep = ({ answer }) => answer('operator_error', { error: 'The valve is stuck' })
    rig.closeStimulusWindow.mockRejectedValue(new Error('No such window'))
    void control.end()
    await pass(100)
    expect([control.view.closing, control.message.value]).toEqual([null, 'It still runs. No such window'])
  })

  it('of a session of which nothing is heard closes its window, and nobody knows the rest', async () => {
    const control = await running()
    await pass(4000)
    expect([control.session.value!.state, control.isOn.value]).toEqual(['lost', true])
    await control.end()
    expect(rig.backend.steps()).toEqual([])
    expect(rig.closeStimulusWindow).toHaveBeenCalled()
    expect([control.session.value, control.last.value!.endedBy, control.title.value]).toEqual([null, 'unknown', expect.stringMatching(/^Ended, backend lost at .* - three-maze$/)])
    // Nobody knows whether it has let go of the ball and the valve: first somebody has to see to that, and say so
    const start = rig.start()
    await control.start(start)
    expect([vi.mocked(start.open).mock.calls.length, control.message.value]).toEqual([0, 'First see to the session that was lost, and close what stands of it above.'])
    control.closeLast()
    void control.start(start)
    expect([control.view.lower, control.last.value]).toEqual(['console', null])
  })

  it('by the X asks the same, and closes the window afterwards', async () => {
    const control = await running()
    rig.heard.closeAsked()
    expect([control.view.asking, rig.closeWindow.mock.calls.length]).toEqual(['window', 0])
    expect(control.voice.value.why).toMatch(/then this window closes\.$/)
    rig.backend.onStep = ({ answer }) => { endsIt(); answer('operator_done', { result: {} }) }
    await Promise.all([control.end(), pass(100)])
    expect(rig.closeWindow).toHaveBeenCalledTimes(1)
  })

  it('by the X closes at once when nothing runs, also while it is on its way, but not when a start is only cancelled', async () => {
    const control = await open()
    rig.heard.closeAsked()
    expect(rig.closeWindow).toHaveBeenCalledTimes(1)
    void control.start(rig.start())
    await pass(5)
    rig.heard.closeAsked()
    await pass(5)
    expect([control.session.value, rig.closeWindow.mock.calls.length]).toEqual([null, 1])
    rig.backend.begin()
    await pass(5)
    rig.backend.onStep = ({ answer }) => { setTimeout(() => { endsIt(); answer('operator_done', { result: {} }) }, 1000) }
    void control.end()
    await pass(500)
    rig.heard.closeAsked()
    await pass(1000)
    expect(rig.closeWindow).toHaveBeenCalledTimes(2)
  })

  it('that comes by itself calls somebody, one that was asked for does not', async () => {
    const control = await running()
    control.view.note = 'Licks at the '
    rig.backend.say({ state: 'ended', endedAt: Date.now(), endedBy: 'window', steps: [] } as object)
    await pass(5)
    expect(rig.askAttention).toHaveBeenCalledWith(true)
    expect([control.last.value!.endedBy, control.view.page]).toEqual(['window', 'experiments'])
    // Whoever was writing a note just then has not written it in vain without a word
    expect([control.message.value, control.view.note]).toEqual(['The last note was not kept: Licks at the', null])
  })

  it('leaves the page at rest with one line, which goes with Close and does not come back', async () => {
    const control = await running()
    endsIt()
    await pass(5)
    expect([control.session.value, control.isOn.value, control.last.value!.state, control.view.lower, control.title.value]).toEqual([null, false, 'ended', 'experiments', 'Ended - three-maze'])
    control.closeLast()
    rig.backend.say()
    await pass(5)
    expect([control.last.value, control.title.value]).toEqual([null, 'three-maze'])
    // Also not after a start that fails
    await control.start(rig.start({ open: async () => ({ isOpen: false, why: 'Not now' }) }))
    await control.close()
    expect([control.session.value, control.last.value]).toEqual([null, null])
  })

  it('has a valve that may be open: for that somebody is called, whoever has ended it', async () => {
    const control = await running()
    rig.backend.happens('operator', 1, { action: 'endSession', result: {} })
    rig.backend.say({ state: 'ended', endedAt: Date.now(), steps: [], valve: { available: true, mayBeOpen: true } } as object)
    await pass(5)
    expect([control.last.value!.endedBy, control.voice.value.text, control.voice.value.act!.run, control.title.value]).toEqual(['operator', 'The valve may be open', 'water-shut', 'The valve may be open - three-maze'])
    expect(rig.askAttention).toHaveBeenCalledWith(true)
  })
})

describe('what runs next', () => {
  /** How the window was started last: entry, and whether as a rehearsal */
  const asked = () => vi.mocked(rig.control.rest.startOf).mock.lastCall
  const end = async () => {
    endsIt()
    await pass(5)
  }

  it('is what is chosen in the list, which a start chooses, and which waits meanwhile', async () => {
    const control = await open()
    control.choose({ kind: 'experiment', id: 'hallway01' })
    void control.run(true)
    expect([asked(), control.session.value!.status.experiment, control.next.value]).toEqual([['hallway01', true], 'hallway01_experiment.py', null])
    await pass(5)
    rig.backend.begin({ experiment: 'hallway01_experiment.py', maze: 'Hallway01', rehearsal: true })
    await pass(5)
    control.choose({ kind: 'experiment', id: 'pair' })
    expect([control.session.value!.state, control.next.value!.id, control.view.lower]).toEqual(['running', 'pair', 'experiments'])
    await end()
    // It is still chosen, and the one that has ended can be done again, as it was
    expect([control.view.chosen.id, control.lastEntry.value, control.view.lower]).toEqual(['pair', 'hallway01', 'experiments'])
    void control.again()
    expect([asked(), control.view.chosen.id, control.next.value]).toEqual([['hallway01', true], 'hallway01', null])
  })

  it('begins once a port that somebody was still typing is taken, and not at all if it is none', async () => {
    const control = await open(), { choice } = control.rest
    Object.assign(choice.typing, { size: 1 })
    vi.mocked(choice.isTyped).mockResolvedValueOnce(false)
    await control.run()
    expect([control.session.value, asked()]).toEqual([null, undefined])
    await Promise.all([control.run(), control.run()]) // an impatient hand
    expect([control.session.value!.state, vi.mocked(control.rest.startOf).mock.calls.length]).toEqual(['starting', 2])
  })

  it('is again the one that ran if nothing that can run was chosen meanwhile', async () => {
    const control = await open()
    void control.start(rig.start({ entry: 'pair', maze: 'TMaze' }))
    await pass(5)
    rig.backend.begin({ maze: 'TMaze' })
    await pass(5)
    control.choose({ kind: 'maze', id: 'Zigzag' })
    await end()
    expect(control.view.chosen).toEqual({ kind: 'experiment', id: 'pair' })
  })

  it('is known of a session, too, that this window has not started', async () => {
    const control = await open()
    void control.start(rig.start({ entry: 'twin' }))
    await pass(5)
    rig.backend.begin()
    await pass(5)
    expect(control.entry.value).toBe('twin')
    await end()
    rig.backend.begin({ sessionId: 'the next', maze: 'TMaze' })
    await pass(5)
    expect([control.entry.value, control.session.value!.askedAt]).toEqual(['pair', null])
    await end()
    void control.again()
    expect(asked()).toEqual(['pair', false])
  })

  it('is nothing as long as nobody has chosen something', async () => {
    const control = await running({ maze: 'TMaze' })
    expect([control.view.chosen.id, control.next.value]).toEqual(['pair', null])
    // Something was chosen before it began: that comes next
    rig.end()
    const again = await open()
    again.choose({ kind: 'experiment', id: 'hallway01' })
    rig.backend.begin()
    await pass(5)
    expect(again.next.value!.id).toBe('hallway01')
  })

  it('leaves the line about the last one when something is chosen', async () => {
    const control = await running()
    await end()
    control.choose({ kind: 'experiment', id: 'hallway01' })
    expect([control.last.value!.state, control.view.chosen.id]).toEqual(['ended', 'hallway01'])
  })

  it('is a rehearsal again after a rehearsal, by the key, until somebody does something for a session', async () => {
    const control = await running({ rehearsal: true }), { keyRehearses, rest } = control
    const ends = [
      () => { rest.animal.typed.values.id = `M${Math.random()}` }, () => { rest.animal.typed.isNobody = !rest.animal.typed.isNobody }, () => control.choose({ kind: 'experiment', id: `another ${Math.random()}` }), () => control.closeLast()
    ]
    for (const [i, act] of ends.entries()) {
      expect(keyRehearses.value).toBe(false)
      await end()
      expect(keyRehearses.value).toBe(true)
      act()
      await pass(5)
      expect(keyRehearses.value).toBe(false)
      rig.backend.begin({ sessionId: `the next ${i}`, rehearsal: true })
      await pass(5)
    }
    rig.backend.begin({ sessionId: 'a session' })
    await pass(5)
    await end()
    expect([keyRehearses.value, control.last.value!.state]).toEqual([false, 'ended'])
  })

  it('that is on the list no longer is said to be so', async () => {
    const control = await running({ experiment: 'gone_experiment.py' })
    await end()
    await control.again()
    expect([control.lastEntry.value, control.message.value, control.isOn.value]).toEqual([null, 'This is no longer on the list.', false])
  })
})

describe('the results of a session', () => {
  const end = async () => { endsIt(); await pass(5) }

  it('open by themselves when one has ended, once its stimulus has gone, with all that this window has seen of it', async () => {
    const control = await running()
    rig.backend.happens('trial_end', 1, { durationS: 4, rewarded: true })
    let hasGone = (_: boolean): void => {}
    rig.closeStimulusWindow.mockImplementation(() => new Promise((resolve) => { hasGone = resolve }))
    await end()
    expect([rig.closeStimulusWindow.mock.calls, rig.results]).toEqual([[['hallway04_experiment.py']], []])
    hasGone(true)
    await pass(5)
    const { sessionId } = rig.backend.status!, [{ given, isAsked }] = rig.results as [typeof rig.results[0]]
    expect([given.name, given.maze, given.seen!.status.sessionId, given.seen!.trials.length, isAsked, control.results.shownId.value]).toEqual(['hallway04', 'Hallway04', sessionId, 1, false, sessionId])
  })

  it('come no more when somebody has begun the next one meanwhile', async () => {
    const control = await running()
    let hasGone = (_: boolean): void => {}
    rig.closeStimulusWindow.mockImplementationOnce(() => new Promise((resolve) => { hasGone = resolve }))
    await end()
    void control.start(rig.start())
    hasGone(true)
    await pass(5)
    expect(rig.results).toEqual([])
  })

  it('open again with a press, also when others have run since: with trials and events as long as this window is open, and calls nobody', async () => {
    const control = await running()
    rig.backend.happens('trial_end', 1, { durationS: 4, rewarded: true })
    rig.backend.say({ state: 'ended', endedAt: Date.now(), endedBy: 'window', steps: [] } as object)
    await pass(5)
    const { sessionId } = rig.backend.status!, { calls } = rig.askAttention.mock, before = calls.length
    rig.backend.begin({ sessionId: 'the next' })
    await pass(5)
    expect(control.results.shownId.value).toBe('') // the main process has closed it
    await end()
    await control.results.open(sessionId)
    const { given: { seen }, isAsked } = rig.results.at(-1)!
    expect([seen!.status.sessionId, seen!.trials.length, seen!.events.some(({ kind }) => kind === 'trial_end'), isAsked]).toEqual([sessionId, 1, true, true])
    expect([before, calls.length, vi.mocked(control.rest.file).mock.calls.length]).toEqual([1, 1, 2])
    rig.heard.resultsClosed()
    expect(control.results.shownId.value).toBe('')
  })

  it('has a note written there kept with the record, and says so here if that has failed and nobody sees it there any more', async () => {
    const control = await running(), { say } = control.rest.sessions
    await end()
    const { sessionId } = rig.backend.status!
    expect(await rig.heard.said(sessionId, 'Ran well')).toBe('')
    expect(say).toHaveBeenCalledWith(sessionId, 'note', 'Ran well')
    vi.mocked(say).mockResolvedValue('It is not kept')
    expect([await rig.heard.said(sessionId, 'Ran well'), control.message.value]).toEqual(['It is not kept', ''])
    rig.heard.resultsClosed()
    expect([await rig.heard.said(sessionId, 'Ran well'), control.message.value]).toEqual(['It is not kept', 'It is not kept'])
  })

  it('are only those of its record once twenty others have run, and none of a session that nobody has kept', async () => {
    const control = await open(), record = { sessionId: 'the 1', entry: 'twin', experiment: 'hallway04_experiment.py', maze: 'Hallway04' }
    for (let i = 1; i <= 21; i++) {
      rig.backend.begin({ sessionId: `the ${i}` })
      await pass(5)
      await end()
    }
    rig.results.length = 0
    await control.results.open('the 1')
    vi.mocked(control.rest.sessions.recordOf).mockImplementation(id => (id === 'the 1' ? record : null) as never)
    for (const i of [1, 2, 21]) await control.results.open(`the ${i}`)
    expect(rig.results.map(({ given, told }) => [given.name, given.seen?.status.sessionId, told.record?.sessionId])).toEqual([['twin', undefined, 'the 1'], ['hallway04_experiment.py', 'the 2', undefined], ['hallway04', 'the 21', undefined]])
  })
})

describe('the record of a session', () => {
  it('is told what went wrong in it, once it is over', async () => {
    const control = await running(), { file } = control.rest
    rig.backend.say({ state: 'ended', endedAt: Date.now(), endedBy: 'window', steps: [] } as object)
    await pass(5)
    expect(file).toHaveBeenCalledWith(rig.backend.status!.sessionId, { tone: 'bad', text: 'ended by itself' })
    rig.backend.begin({ sessionId: 'the next' })
    await pass(5)
    endsIt()
    await pass(5)
    expect(file).toHaveBeenLastCalledWith('the next', null)
    // One that was over before this window came is another one's to write down
    rig.end()
    rig = controlRig()
    rig.backend.begin()
    rig.backend.say({ state: 'ended', endedAt: Date.now(), endedBy: 'window', steps: [] } as object)
    const { last, rest } = await rig.connect()
    expect([last.value!.state, vi.mocked(rest.file).mock.calls.length]).toEqual(['ended', 0])
  })

  it('is on the disk before the window goes, or it takes too long', async () => {
    const control = await running()
    rig.backend.onStep = ({ answer }) => { endsIt(); answer('operator_done', { result: {} }) }
    let isOnDisk = () => {}
    vi.mocked(control.rest.file).mockImplementation(() => new Promise(resolve => { isOnDisk = resolve }))
    rig.heard.closeAsked()
    void control.end()
    await pass(1000)
    expect([control.last.value!.state, rig.closeWindow.mock.calls.length]).toEqual(['ended', 0])
    isOnDisk()
    await pass(0)
    // Nor does another one open for a moment, that of the results
    expect([rig.closeWindow.mock.calls.length, rig.results]).toEqual([1, []])
    rig.backend.begin({ sessionId: 'the next' })
    await pass(5)
    rig.heard.closeAsked()
    void control.end()
    await pass(3100)
    expect(rig.closeWindow).toHaveBeenCalledTimes(2)
  })
})

describe('the water', () => {
  const isOpenNow = { valve: { available: true, mayBeOpen: true } } as object

  it('that may still run is not forgotten at rest, and no session begins until somebody has shut it off', async () => {
    const control = await running(isOpenNow)
    expect(control.voice.value.text).toBe('The valve may be open')
    rig.backend.say({ state: 'ended', endedAt: Date.now(), steps: [] })
    await pass(5)
    control.closeLast()
    expect([control.view.valveOpen, control.voice.value.text]).toEqual([true, 'The valve may be open'])
    for (const rehearsal of [false, true]) {
      const start = rig.start({ rehearsal })
      await control.start(start)
      expect(start.open).not.toHaveBeenCalled()
    }
    control.answer('water-shut')
    expect([control.view.valveOpen, control.view.waterShutAt]).toEqual([false, Date.now()])
    void control.start(rig.start())
    expect(control.session.value!.state).toBe('starting')
  })

  it('is not forgotten by a page that is loaded again either, until a session with that valve knows better', async () => {
    const control = await running(isOpenNow), text = rig.storage.get('three-maze-control')!
    rig.end()
    const again = await open(JSON.parse(text))
    expect([control === again, again.view.valveOpen, again.voice.value.text]).toEqual([false, true, 'The valve may be open'])
    rig.backend.begin({ rehearsal: true })
    await pass(5)
    expect(again.view.valveOpen).toBe(true)
    rig.backend.begin({ sessionId: 'the next' })
    await pass(5)
    expect(again.view.valveOpen).toBe(false)
    rig.end()
    const third = await open(JSON.parse(text))
    third.answer('water-shut')
    expect(third.view.valveOpen).toBe(false)
  })

  it('runs through the line for a flush, and nothing starts until the valve is closed again', async () => {
    const control = await open(), start = rig.start(), asked: Array<number | 'stop'> = []
    let close = (_: Flushed): void => {}
    Object.assign(window.electron!, { flushLine: (ms: number) => { asked.push(ms); return new Promise(resolve => { close = resolve }) }, stopFlush: async () => { asked.push('stop') } })
    control.flush.stop() // there is none
    void control.flush.start(1500)
    void control.flush.start(700)
    await control.start(start)
    expect([asked, control.flush.isOn.value, control.message.value]).toEqual([[1500], true, 'The line of the valve is being flushed. Start when that is over.'])
    expect(start.open).not.toHaveBeenCalled()
    control.flush.stop()
    close({ outcome: 'truncated', ms: null, why: 'It was closed early.', mayBeOpen: false })
    await pass(5)
    expect([asked, control.flush.isOn.value, control.flush.said.value, control.view.valveOpen]).toEqual([[1500, 'stop'], false, { text: 'It was closed early.', isBad: false }, false])
    void control.start(start)
    expect(control.session.value!.state).toBe('starting')
  })

  it('may still run after a flush of which nobody knows the end: that is an alarm, also for a page that is loaded again', async () => {
    const control = await open()
    Object.assign(window.electron!, { flushLine: async () => { throw new Error('the main process is gone') } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await control.flush.start(1500)
    const said = { text: 'The valve may be open', why: 'Shut off the water by hand now. The flush of its line could not close it.' }
    expect([control.flush.isOn.value, control.voice.value]).toEqual([false, expect.objectContaining(said)])
    const text = rig.storage.get('three-maze-control')!
    rig.end()
    const again = await open(JSON.parse(text)), start = rig.start()
    expect(again.voice.value).toMatchObject(said)
    await again.start(start)
    expect(start.open).not.toHaveBeenCalled()
    again.answer('water-shut')
    expect(again.view.valveOpen).toBe(false)
  })

  it('runs in a test of the valve only while nothing else is on, and nothing starts until the valve is closed again', async () => {
    const control = await open(), start = rig.start(), { valve } = control
    let close = (_: Partial<ValveTested>): void => {}
    Object.assign(window.electron!, { testValve: () => new Promise(resolve => { close = resolve as typeof close }), stopValveTest: async () => {} })
    valve.chosen.value = 'simulated'
    valve.isClear.value = true
    void valve.start(false)
    await control.start(start)
    expect([control.message.value, control.title.value]).toEqual(['The valve is being tested. Start when that is over.', 'Testing the valve - three-maze'])
    expect(start.open).not.toHaveBeenCalled()
    close({ outcome: 'failed', given: 0, why: 'The card has gone.', mayBeOpen: true })
    await pass(5)
    const said = { text: 'The valve may be open', why: 'Shut off the water by hand now. The test of it could not close it.' }
    expect([control.view.valveOpen, control.voice.value, valve.state.value.isInTheWay]).toEqual(['test', expect.objectContaining(said), 'It may be open. First shut off the water by hand, and say so above.'])
    const text = rig.storage.get('three-maze-control')!
    rig.end()
    const again = await open(JSON.parse(text))
    expect(again.voice.value).toMatchObject(said)
    again.answer('water-shut')
    expect(again.valve.state.value.isInTheWay).toBe('')
    void again.start(rig.start())
    expect(again.valve.state.value.isInTheWay).toBe('It belongs to the session that is on. Test it when that is over.')
  })

  it('that was shut off by hand is written into the record, and stays shut off for a page that is loaded again', async () => {
    const control = await running(isOpenNow)
    control.answer('water-shut')
    await pass(5)
    expect(rig.backend.steps()).toEqual([{ action: 'note', text: 'The water is shut off by hand' }])
    expect(control.voice.value.text).toBe('Running without water')
    const text = rig.storage.get('three-maze-control')!, { waterShutAt } = control.view
    rig.end()
    expect((await open(JSON.parse(text))).view.waterShutAt).toBe(waterShutAt)
  })
})

describe('the window', () => {
  it('calls somebody when a red alarm begins, once for each, and takes the list of keys away', async () => {
    const control = await running()
    control.isKeyListOpen.value = true
    rig.backend.say({ samples: { count: 9, perSecond: 0, ageMs: 4000 } })
    await pass(5)
    expect([control.voice.value.tone, control.isKeyListOpen.value, rig.askAttention.mock.calls.length]).toEqual(['bad', false, 1])
    await rig.backend.goOn(3)
    expect(rig.askAttention).toHaveBeenCalledTimes(1)
  })

  it('goes on with the time of the session, second by second', async () => {
    const control = await running({ startedAt: START - 300 })
    await pass(3000)
    expect((control.now.value - (START - 300)) % 1000).toBeLessThan(20)
    const { value } = control.now
    await pass(1000)
    expect(control.now.value - value).toBe(1000)
  })

  it('gives a backend that starts some time before it says that it does not answer', async () => {
    rig = controlRig()
    rig.backend.isUp = false
    const control = await rig.connect()
    await pass(9000)
    expect([control.isConnected.value, control.answers.value]).toEqual([false, true])
    await pass(1500)
    expect([control.answers.value, control.voice.value.text]).toEqual([false, 'The backend does not answer'])
    rig.backend.isUp = true
    await pass(1500)
    expect([control.isConnected.value, control.answers.value]).toEqual([true, true])
  })

  it('says when what the backend tells cannot be understood, until it can', async () => {
    const control = await running()
    rig.backend.say({ window: undefined })
    expect(control.trouble.value).not.toBe('')
    rig.backend.say({ window: { connected: true, ageMs: 0, lateFrames: 0, warnings: [], picture: 'shown' } })
    expect(control.trouble.value).toBe('')
  })

  it('lets no time run on in its title while nothing can be seen on it', async () => {
    const control = await running()
    expect(control.title.value).toBe('Running 0:00 - three-maze')
    rig.backend.say({ window: undefined })
    expect(control.title.value).toBe('Nothing can be seen here - three-maze')
  })

  it('knows when it lies over the stimulus, which it does not mind in a rehearsal', async () => {
    const control = await running()
    rig.heard.covered(true)
    await pass(5)
    expect(control.voice.value).toMatchObject({ text: 'Stimulus covered', act: { run: 'show-stimulus' } })
    // Minimised it is worse: the ball hardly moves the animal then
    rig.heard.covered(true, 'minimised')
    await pass(5)
    expect(control.voice.value).toMatchObject({ tone: 'bad', text: 'Stimulus minimised' })
    rig.heard.covered(false)
    rig.backend.begin({ sessionId: 'a rehearsal', rehearsal: true, driver: 'walker' })
    await pass(5)
    rig.heard.covered(true)
    await pass(5)
    expect(control.voice.value.text).toBe('Rehearsal')
    // Nor if it hears of it before it knows of the rehearsal, as a page does that is loaded again
    rig.end()
    rig = controlRig()
    rig.backend.begin({ rehearsal: true, driver: 'walker' })
    rig.heard.covered(true)
    const again = await rig.connect()
    expect([again.voice.value.text, again.session.value!.alarms(Date.now())]).toEqual(['Rehearsal', []])
  })

  it('lets nothing else draw while an animal looks at the stimulus', async () => {
    const control = await running()
    control.openDesigner()
    expect(rig.openDesigner).not.toHaveBeenCalled()
    rig.backend.begin({ sessionId: 'a rehearsal', rehearsal: true, driver: 'walker' })
    await pass(5)
    control.openDesigner('maze.json')
    expect(rig.openDesigner).toHaveBeenCalledWith({ file: 'maze.json' })
  })

  it('makes a warning small that somebody has seen, but no red alarm', async () => {
    const control = await running({ valve: { available: false, reason: 'No card' } })
    expect([control.voice.value.text, control.canBeSmall.value]).toEqual(['Running without water', true])
    control.seen(control.voice.value.id!)
    expect(control.voice.value.text).toBe('Running')
    rig.backend.say({ samples: { count: 9, perSecond: 0, ageMs: 4000 } })
    control.seen(control.voice.value.id!)
    expect(control.voice.value.tone).toBe('bad')
    // In the next session it is large again, whoever has begun that
    rig.backend.begin({ sessionId: 'the next', valve: { available: false, reason: 'No card' } })
    await pass(5)
    expect(control.voice.value.text).toBe('Running without water')
  })

  it('makes one small only as long as it is as bad as it was then', async () => {
    const control = await running()
    for (const time of ['first', 'second']) {
      rig.backend.happens('warning', 1, { text: 'The light gate is blocked.' })
      await pass(5)
      expect([time, control.voice.value.text]).toEqual([time, 'The light gate is blocked'])
      control.seen(control.voice.value.id!)
      expect([time, control.voice.value.text]).toEqual([time, 'Running'])
    }
  })
})

it('the screens are told apart by where they stand, and the choice holds at once', async () => {
  const { screens } = await open()
  expect([screens.inWords(), screens.whereIs(screens.chosen.value!), screens.numberOf(screens.chosen.value!)]).toEqual(['on screen 2', 'left of this one', 2])
  await screens.choose(1)
  expect(screens.inWords()).toBe('on this screen')
  rig.screens = [rig.screens[1]!]
  rig.chosen = null
  rig.heard.screens()
  await pass(5)
  expect([screens.all.value.length, screens.inWords()]).toEqual([1, 'on screen 1'])
})
