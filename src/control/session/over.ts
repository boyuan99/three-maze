// What is said over the live view and below it when it is not what the animal sees now: an old picture must not pass for a live one, nor one
// of the maze for what is on a black screen. Plain functions.
import type { LiveState } from '../../console/liveView.ts'
import type { Alarm } from '../../console/voice.ts'
import type { SeenSession } from '../../console/watch.ts'
import { lasting } from '../../console/words.ts'

export interface Over {
  /** As parts/Picture.vue has them */
  state: 'old' | 'quiet' | 'held' | 'black'
  title: string
  words: string
  /** It can be drawn all the same */
  canGoOn?: boolean
}

/** With one of these nothing comes from the stimulus any more, or nothing from this session */
const STOPS = ['samples', 'window', 'closed', 'news']
export const isCutOff = (alarms: readonly Alarm[]): boolean => alarms.some(({ id }) => STOPS.includes(id))
/** Longer without a position than this, and the picture is old, ms */
const STALE_MS = 1000

/** `view`: null while there is none, because nobody knows the maze yet */
export function overOf(session: SeenSession, alarms: readonly Alarm[], view: LiveState | null, now: number): Over | null {
  const { status, track: { position } } = session, still = position ? now - position[0] : null
  if (isCutOff(alarms) || (still !== null && still > STALE_MS && !status.frozen)) {
    return { state: 'old', title: 'Not live', words: still === null ? 'No position yet' : `No position for ${lasting(Math.max(STALE_MS, still))}` }
  }
  if (status.window.picture === 'lost') return { state: 'black', title: 'Black', words: 'The stimulus has lost its picture, and the animal sees nothing' }
  if (status.blank) return { state: 'black', title: 'Black', words: 'The animal sees nothing until you go on' }
  // Between two trials, most often: it is as the experiment has it, and nothing to do
  if (status.blackBy?.includes('task')) return { state: 'black', title: 'Black', words: `The task shows the animal nothing${status.frozen ? ', and the ball does not move it' : ''}` }
  if (status.frozen) return { state: 'held', title: 'Paused', words: 'The animal still sees this, and the ball does not move it' }
  if (!view) return { state: 'quiet', title: 'No picture', words: 'Which maze the stimulus shows is not known here' }
  if (!view.isOn) return { state: 'quiet', title: 'Switched off', words: 'because the stimulus had late frames', canGoOn: true }
  return view.isLive ? null : { state: 'quiet', title: 'Not live', words: view.words }
}

/** Below the picture, if the stimulus draws it and the animal sees something else; or '' */
export function hiddenBy(alarms: readonly Alarm[]): string {
  const [how] = alarms.flatMap(({ id }) => id === 'minimised' ? ['the stimulus is minimised'] : id === 'covered' ? ['this window covers the stimulus'] : [])
  return how ? `What the animal would see: ${how}` : ''
}
