// What the scene writes over the picture once its session is over: how it ended, where the data are and,
// if something went wrong, what to do about it. It is for the person at the rig. The motion worker gives
// its reason in one line for the log (src/motion/link.ts), which is shown only where there is nothing better
// to say.
import type { WorkerStatus } from '../../motion/port.ts'

export interface EndScreen {
  /** 'ended': the session is complete; 'error': something stopped it */
  kind: 'ended' | 'error'
  title: string
  /** One or more lines */
  message: string
}

/** What the worker says when the rig runtime has ended the session, and when a fault has stopped the task */
const COMPLETE = 'the session ended (complete)'
const ABORTED = 'the session ended (aborted)'
const TASK_FAULT = 'the task stopped: '
/** ... and what stands before a mistake in the experiment that it finds before the session (src/motion/experiment.ts) */
const CANNOT_BEGIN = /^(the world '[^']*' could not be built|the task cannot run): /

/** Where the data are, unless the session was never armed: it has none then, and its id may be that of another one */
const whereabouts = (reason: string, words: string) => (reason.includes('arming failed: ') ? 'Nothing was recorded.' : words)

/** A reason as it stands in the log, as a sentence */
const sentence = (reason: string) => reason.charAt(0).toUpperCase() + reason.slice(1) + (/[.!?]$/.test(reason) ? '' : '.')

/** The screen for a status of the worker or of the scene, or null if it ends nothing. session: the session's id */
export function endScreen({ state, reason = '' }: WorkerStatus, session: string): EndScreen | null {
  if (state !== 'ended' && state !== 'fault') return null
  if (reason === COMPLETE) {
    return {
      kind: 'ended', title: 'The session is complete',
      message: `Its data are in the folder ${session}. "alarms" in session.json there tells whether anything `
        + 'went wrong on the way.'
    }
  }
  if (reason.startsWith(ABORTED)) {
    // The worker adds why, as the runtime says it: ': the launcher is gone'
    return {
      kind: 'error', title: 'The session was aborted',
      message: `The rig runtime ended it early${reason.slice(ABORTED.length)}.\n`
        + whereabouts(reason, `What was recorded until then is in the folder ${session}.`)
    }
  }
  if (reason.startsWith(TASK_FAULT)) {
    return {
      kind: 'error', title: 'A mistake in the experiment stopped the session',
      message: `${reason.slice(TASK_FAULT.length)}\nWhat was recorded until then is in the folder ${session}. `
        + 'Correct the experiment in the scene designer, then start a new session.'
    }
  }
  if (CANNOT_BEGIN.test(reason)) {
    // Nothing was recorded, and another session would come to the same
    return {
      kind: 'error', title: 'The session cannot start',
      message: `${sentence(reason)}\nCorrect the experiment in the scene designer, then start a new session.`
    }
  }
  // The scene has failed, or its link: that ends the session, unless it never got as far as the rig runtime
  return {
    kind: 'error', title: 'The scene has stopped',
    message: `${sentence(reason || 'the motion worker stopped')}\nThe session ends with it. `
      + `${whereabouts(reason, `If anything was recorded, it is in the folder ${session}.`)} Start a new session.`
  }
}
