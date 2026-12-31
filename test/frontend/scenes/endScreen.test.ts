// What the v1 scene writes over the picture when its session is over (src/scenes/v1/endScreen.ts). The
// statuses are those of the motion worker's link itself (src/motion/link.ts), on a mock runtime, so that a
// change of its words is noticed here.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { prepareCore } from '../../../src/motion/experiment.ts'
import { endScreen } from '../../../src/scenes/v1/endScreen.ts'
import { initOf, shipped, startSession, straight } from '../motion/experimentHarness.ts'
import type { Session } from '../motion/experimentHarness.ts'
import { sessionState } from '../motion/linkHarness.ts'
import { machine } from '../task/harness.ts'

beforeAll(async () => { await RAPIER.init() })

const ID = 'ses-20261225T100000_rig-sim'
/** The screens after each status of a session, but for those that say nothing */
const screens = ({ statuses }: Session) => statuses.flatMap(status => endScreen(status, ID) ?? [])

describe('the screen at the end', () => {
  /** A session that the rig runtime ends */
  const ended = (state: string, reason?: string) => {
    const session = startSession(initOf(shipped('context-a-b-a'))).give(straight(5, 1))
    expect(screens(session)).toEqual([])
    session.rt.deliver(sessionState(state, { reason }))
    session.rt.close(4004, 'the session ended')
    return screens(session)
  }

  it('says that the session is complete, and where its data are', () => {
    expect(ended('complete')).toEqual([{
      kind: 'ended', title: 'The session is complete',
      message: expect.stringMatching(`^Its data are in the folder ${ID}\\. "alarms" in session\\.json there tells`)
    }])
  })

  it('says that the session was aborted, and why', () => {
    expect(ended('aborted', 'the launcher is gone: its pipe to the runtime broke')).toEqual([{
      kind: 'error', title: 'The session was aborted',
      message: 'The rig runtime ended it early: the launcher is gone: its pipe to the runtime broke.\n'
        + `What was recorded until then is in the folder ${ID}.`
    }])
  })

  it('says what is wrong in the experiment when its task cannot go on, and what to do', () => {
    const task = machine({ s: { entry: [{ reward: { durationMs: { var: 'ms' } } }] } }, { variables: { ms: { initial: 1 } } })
    const init = initOf(shipped('context-a-b-a', task))
    init.experiment.task!.variables.ms.initial = 0 // the compiler would have seen it
    expect(screens(startSession(init).give(straight(1, 1)))).toEqual([{
      kind: 'error', title: 'A mistake in the experiment stopped the session',
      message: 'A reward cannot have the size 0: it needs a number of milliseconds above 0.\n'
        + `What was recorded until then is in the folder ${ID}. Correct the experiment in the scene designer, `
        + 'then start a new session.'
    }])
  })

  it('says that the experiment has to be corrected first when no session can begin with it', () => {
    const init = initOf(shipped('context-a-b-a', machine({ s: { entry: [{ switchWorld: 'contextB' }] } })))
    const { contextA, contextB } = init.experiment.worlds
    /** What the worker says of these worlds (src/motion/worker.ts) */
    const said = (worlds: typeof init.experiment.worlds) => {
      let reason = ''
      try {
        prepareCore(RAPIER, { ...init, experiment: { ...init.experiment, worlds } })
      } catch (error) {
        reason = (error as Error).message
      }
      return endScreen({ type: 'status', state: 'fault', reason }, ID)
    }
    const correct = (first: string) => ({
      kind: 'error', title: 'The session cannot start',
      message: expect.stringMatching(`^${first}.*\\.\nCorrect the experiment in the scene designer, then start a new session\\.$`)
    })
    const inWall: typeof contextB.spawns = { start: { position: [7.5, 0, 84], yaw: 0 } }
    expect(said({ contextA, contextB: { ...contextB, spawns: inWall } }))
      .toEqual(correct("The world 'contextB' could not be built: "))
    expect(said({ contextA })).toEqual(correct('The task cannot run: '))
  })

  it('gives any other reason as a sentence, and says that the session ends with the scene', () => {
    const session = startSession(initOf(shipped('context-a-b-a')))
    session.rt.close(1006)
    const stopped = (reason: string) => ({
      kind: 'error', title: 'The scene has stopped',
      message: `${reason}\nThe session ends with it. If anything was recorded, it is in the folder ${ID}. Start a new session.`
    })
    expect(screens(session)).toEqual([stopped('The link to the rig runtime closed (code 1006).')])
    const said = (reason?: string) => endScreen({ type: 'status', state: 'fault', reason }, ID)
    expect(said('a frame could not be drawn: a draw call failed')).toEqual(stopped('A frame could not be drawn: a draw call failed.'))
    expect(said('the render host could not start: Error creating WebGL context.'))
      .toEqual(stopped('The render host could not start: Error creating WebGL context.'))
    expect(said()).toEqual(stopped('The motion worker stopped.'))
  })

  it('names no folder if the session was never armed: that of its id may be another session\'s', () => {
    const taken = `arming failed: the data root has a session '${ID}' already; a new session needs an id of its own`
    const [during] = ended('aborted', taken)
    const after = endScreen({ type: 'status', state: 'fault', reason: `the rig runtime refused the motion client: `
      + `session_mismatch: the session is aborted: ${taken}` }, ID)
    for (const screen of [during, after]) {
      expect(screen!.message).toContain('Nothing was recorded.')
      expect(screen!.message).not.toContain('in the folder')
    }
  })

  it('is not that of a worker that was told to stop, which must not replace the one that is there', () => {
    const session = startSession(initOf(shipped('context-a-b-a')))
    session.link.stop('a frame could not be drawn: x')
    expect(session.statuses.at(-1)).toMatchObject({ state: 'stopped' })
    expect(screens(session)).toEqual([])
  })
})
