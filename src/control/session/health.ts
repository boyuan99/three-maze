// What a session rests on, part by part, in words: a value and what there is to say besides. Plain functions; what the backend has not told is
// said to be so. While nothing is heard of it the figures are those of the last word, and nothing counts on from there.
import { inWords } from '../../console/alarmWords.ts'
import { valveTrouble } from '../../console/failures.ts'
import { gainOf, handSteps } from '../../console/sums.ts'
import type { PartId } from '../../console/voice.ts'
import type { FaultId, SeenSession } from '../../console/watch.ts'
import { lasting, megabytes, plural, thousands, timeOf } from '../../console/words.ts'

export interface HealthPart {
  id: PartId | 'steps' | 'licks'
  name: string
  value: string
  more: string
  /** Its last minute is drawn as a line (minuteOf() in src/console/charts.ts) */
  line?: 'stimulus' | 'ball'
  file?: string
}

/** `isNarrow`: there is no room for the name of the port */
export function healthOf(session: SeenSession, now: number, { waterShutAt, isNarrow }: { waterShutAt: number | null, isNarrow: boolean }): HealthPart[] {
  const { status, state, heardAt, grewAt } = session, { isV1, window: stimulus, samples, valve, rehearsal, driver, port, dataBytes, dataFile, operatorFile, simulated, ball: device, waterLimits: limits, licks, unwritten } = status
  const isLost = state === 'lost', steps = handSteps(session), told = (value: string, more = '') => ({ value, more })
  const picture = () => {
    const going = (fault: FaultId) => session.alarms(now).find(({ id, over }) => id === fault && !over), black = going('picture'), frozen = going('window')
    if (!stimulus.connected) return told('closed')
    // Then its rate says nothing
    if (black) return told('black', `since ${timeOf(black.t)}`)
    if (frozen) return told('frozen', `since ${timeOf(frozen.t)}`)
    if (stimulus.fps === undefined) return told('not measured yet', 'its window counts for 6 s')
    // Its clock can call a rate right that is not. In v1 no frame moves the animal
    const gain = isV1 ? null : gainOf(stimulus.fps), clock = stimulus.warnings.length ? 'clock warns' : gain ? `${gain.percent} % too ${gain.slow ? 'slow' : 'fast'}` : 'clock right'
    return told(`${stimulus.fps} frames/s`, `${stimulus.lateFrames} late, ${clock}`)
  }
  const ball = () => {
    if (rehearsal) return told(driver === 'walker' ? 'walker' : 'keys', 'no port is open')
    if (simulated?.includes('motion')) return told('simulated', 'no ball is read')
    const { ageMs, perSecond, lost, unread } = samples, at = isNarrow ? '' : port ?? ''
    if (ageMs === null) return told('no sample yet', at)
    const age = isLost ? '' : `${(ageMs / 1000).toFixed(ageMs < 1000 ? 2 : 1)} s ago`
    // Of a device that does not number its samples nobody can say how many never came
    const gone = !isV1 ? '' : lost !== undefined ? `${thousands(lost)} lost` : device ? 'lost ones would not be seen' : '', unreadable = unread ? `${thousands(unread)} unreadable` : ''
    return told(`${Math.round(perSecond)} samples/s`, [gone, unreadable, age, at].filter(Boolean).join(', '))
  }
  const water = () => {
    if (rehearsal) return told('shut', 'counted, not given')
    if (waterShutAt !== null) return told('shut off by hand')
    if (valve.mayBeOpen) return told('may be open')
    if (simulated?.includes('reward')) return told('simulated', 'counted, not given')
    const calibrated = limits && (limits.ul ? 'calibrated' : 'not calibrated')
    if (valve.available) return told('ready', limits ? `${calibrated}, ${lasting(limits.leftMs)} of ${lasting(limits.mostMs)} left` : '')
    return valve.reason ? told('no valve', valveTrouble(valve.reason) || (isV1 ? inWords(valve.reason) : valve.reason)) : told('not known', isV1 ? 'the runtime does not tell' : 'the experiment does not tell')
  }
  const written = grewAt === null ? '' : isLost ? `written at ${timeOf(grewAt)}` : `written ${lasting(now - grewAt)} ago`
  return [
    { id: 'stimulus', name: 'Stimulus', line: 'stimulus', ...picture() },
    { id: 'ball', name: 'Ball', line: 'ball', ...ball() },
    { id: 'water', name: 'Water', ...water() },
    // One that never ends is a wet spout, or a cable that has come off
    ...licks ? [{ id: 'licks' as const, name: 'Licks', ...told(thousands(licks.count), licks.level ? 'touches the spout now' : 'counted, with their times') }] : [],
    { id: 'data', name: 'Data', ...unwritten?.length ? told('not all is written', unwritten[0]) : told(dataBytes === undefined ? 'no file yet' : megabytes(dataBytes), written), file: dataFile },
    ...operatorFile ? [{ id: 'steps' as const, name: 'Record', ...told(steps ? plural(steps.length, 'entry', 'entries') : '', status.animal ? steps ? 'and the animal' : 'the animal' : 'what you did'), file: operatorFile }] : [],
    { id: 'backend', name: isV1 ? 'Runtime' : 'Backend', ...isLost ? told('silent', `last heard at ${timeOf(heardAt)}`) : told('connected') },
  ]
}
