// The log of a walk in plain words: what the task engine (src/task/engine.ts) and the motion core
// record, as lines a person reads while walking. A line has a time, a few words round a name of the
// experiment ('Enters goalLeft', 'Trial 12 correct') and, if it changed the state of the task, the
// state it led to. The steps in between (a timer set, the screen black, the way back to the start)
// are there too, marked as minor, so that a short list can leave them out.
import type { CompiledTask } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import type { MotionEvent } from '../../motion/core.ts'
import type { EndReason, RewardAmount, TaskRecord } from '../../task/engine.ts'
import { formatNumber } from '../../ui/numbers.ts'

/** good: a reward, a trial that was rewarded; bad: an error, a fault; warned: something to look at. */
export type Tone = 'plain' | 'good' | 'bad' | 'warned'

export interface WalkEvent {
  /** Counts up from 1: the key of the line. */
  n: number
  /** Since the first sample, s. */
  seconds: number
  /** 'Enters', 'goalLeft', ''; 'Trial', '12', 'starts'. */
  before: string
  name: string
  after: string
  /** More, for those who want to know. */
  detail: string
  tone: Tone
  /** The state the task went on to because of it; '' if it stayed. */
  state: Id
  /** A step that one need not see to follow the task. */
  minor: boolean
}

export interface EventList {
  readonly events: readonly WalkEvent[]
  task(record: TaskRecord): void
  motion(event: MotionEvent): void
  /** Something the author did: a trial taken back, the animal put somewhere. */
  note(seconds: number, line: Partial<WalkEvent> & { before: string }): void
}

/** The most lines kept: a session of a few hours. */
const MOST = 20_000

const amountText = (amount: RewardAmount): string => 'durationMs' in amount
  ? `${formatNumber(amount.durationMs, 1)} ms` : `${formatNumber(amount.volumeUl, 2)} \u00b5L`

/** How many rewards there were, and how much they come to: a task can give by time, by volume, or both. */
export interface RewardSum { count: number, durationMs: number, volumeUl: number }

export function sumOf(rewards: ReadonlyArray<{ amount: RewardAmount }>): RewardSum {
  const sum = { count: rewards.length, durationMs: 0, volumeUl: 0 }
  for (const { amount } of rewards) {
    if ('durationMs' in amount) sum.durationMs += amount.durationMs
    else sum.volumeUl += amount.volumeUl
  }
  return sum
}

/** What they come to, in words: '490 ms', '2.5 \u00b5L'. */
export const amountsOf = ({ durationMs, volumeUl }: RewardSum): string[] => [
  ...durationMs ? [`${formatNumber(durationMs, 0)} ms`] : [],
  ...volumeUl ? [`${formatNumber(volumeUl, 1)} \u00b5L`] : [],
]

/** Seconds as a clock shows them: '2:28.1'; from an hour on '1:02:28.1'. */
export function clockText(seconds: number): string {
  const tenths = Math.max(0, Math.floor(seconds * 10 + 1e-6))
  const h = Math.floor(tenths / 36_000), m = Math.floor(tenths / 600) % 60, s = (tenths % 600) / 10
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${s.toFixed(1).padStart(4, '0')}`
}

/** The whole list as lines of a table, for a notebook: time, what happened, the state it led to, more. */
export const eventsText = (events: readonly WalkEvent[]): string => [
  ['time', 'event', 'state', 'detail'],
  ...events.map(e => [clockText(e.seconds), [e.before, e.name, e.after].filter(Boolean).join(' '), e.state, e.detail]),
].map(cells => cells.join('\t')).join('\n')

/** Outcomes are the author's own words; these say that something went wrong. */
const WRONG = /err|wrong|incorrect|fail|false|miss|abort|omi/i
export const isWrong = (outcome: Id): boolean => WRONG.test(outcome)

/** How a finished trial went: by its reward first, then by the word of its outcome. */
export const outcomeTone = (outcome: Id | null, rewarded: boolean): Tone =>
  rewarded ? 'good' : outcome !== null && isWrong(outcome) ? 'bad' : 'plain'

/** Why a session ended, as the end of a sentence. */
export function endText(reason: EndReason, trials: number): string {
  switch (reason) {
    case 'endSession': return 'the task ended it'
    case 'maxTrials': return trials === 1 ? 'its one trial is done' : `its ${trials} trials are done`
    case 'maxDuration': return 'its time is up'
    case 'whenBlocksDone': return 'all blocks are done'
    case 'stopped': return 'it was stopped'
    case 'fault': return 'the task cannot go on'
  }
}

/**
 * `periodS`: from one sample to the next. `compiled`: the task; without one, crossings are taken from the motion
 * core. `trials`: those that are finished, also the one whose end is being told.
 */
export function createEventList(
  periodS: number, compiled: CompiledTask | null, trials: ReadonlyArray<{ tone: Tone }>,
): EventList {
  const events: WalkEvent[] = []
  let n = 0
  /** The line whose consequences are being recorded: a crossing, a timer, a button. */
  let cause: WalkEvent | null = null
  let world = ''
  /** The animal has kept its place when the world changed last. */
  let isInPlace = false

  const secondsOf = (seq: number | null) => (seq ?? 0) * periodS
  function add(seconds: number, line: Partial<WalkEvent> & { before: string }): WalkEvent {
    const event: WalkEvent = {
      n: ++n, seconds, name: '', after: '', detail: '', tone: 'plain', state: '', minor: false, ...line,
    }
    events.push(event)
    if (events.length > MOST) events.splice(0, MOST / 10)
    return event
  }

  /** A zone entered or left, by the animal's own running or because it was put elsewhere; or the world around it changed. */
  function crossed(seconds: number, edge: string, zone: Id, put: boolean, more: Partial<WalkEvent> = {}): WalkEvent {
    const [enters, leaves] = !put ? ['Enters', 'Leaves'] : isInPlace ? ['Now in', 'No longer in'] : ['Put into', 'Taken out of']
    return add(seconds, { before: edge === 'enter' ? enters : leaves, name: zone, minor: put, ...more })
  }

  function task(record: TaskRecord): void {
    const at = secondsOf(record.seq)
    switch (record.type) {
      case 'state':
        if (cause) cause.state = record.state
        else cause = add(at, { before: record.resumed ? 'Goes on in' : 'Starts in', name: record.state })
        return
      case 'event':
        if (record.event === 'always') return // the line of its cause names the state it leads to
        if (record.event.startsWith('timer:')) {
          cause = add(at, { before: 'Timer', name: record.event.slice(6), after: 'is over' })
        } else if (record.event === 'world:switched') {
          // The change itself had its line already: this one is for what the task does then
          cause = add(at, { before: 'World', name: world, after: 'is there', minor: record.transition === null })
        } else {
          const [edge, zone] = record.event.split(':') as [string, Id], put = record.cause !== 'move'
          if (record.cause === 'teleport') isInPlace = false
          cause = crossed(at, edge, zone, put, {
            detail: record.stale ? 'does not count: the task has moved the animal in the same moment' : '',
            minor: put || !!record.stale || (edge === 'exit' && record.transition === null),
          })
        }
        return
      case 'action': {
        const { action } = record
        if ('reward' in action) add(at, { before: 'Reward', name: amountText(action.reward), tone: 'good' })
        else if ('teleport' in action) add(at, { before: 'Put back to', name: action.teleport, minor: true })
        else if ('freeze' in action) add(at, { before: action.freeze ? 'Held still' : 'Free to move', minor: true })
        else if ('display' in action) {
          add(at, { before: action.display === 'blank' ? 'Screen black' : 'Screen on', minor: true })
        } else if ('set' in action) {
          const set = Object.entries(action.set), [id, value] = set[0]!
          // One that the operator has changed is told as they read it
          const setting = record.source && set.length === 1 ? compiled!.variables[id]!.setting : null
          if (setting) {
            const after = `to ${formatNumber(Number(value), 4)} ${setting.unit}`.trimEnd() + (record.waits ? ' from the next trial on' : '')
            cause = add(at, { before: 'Set', name: setting.label, after })
          } else add(at, { before: 'Notes', name: set.map(([id, value]) => `${id} = ${String(value)}`).join(', '), minor: true })
        }
        return
      }
      case 'press':
        cause = add(at, { before: 'Pressed', name: compiled!.buttons[record.button]!.label })
        return
      case 'world':
        world = record.to
        if (record.edge === 'switch') {
          const { transition: way } = record
          isInPlace = record.spawn === undefined
          const detail = [
            ...isInPlace ? ['in the same place'] : [], ...way.type === 'cut' ? [] : [way.type, `${formatNumber(way.duration, 2)} s`],
          ].join(', ')
          add(at, { before: 'To world', name: record.to, detail })
        } else if (record.from !== null) add(at, { before: 'Put into world', name: record.to, minor: true })
        return
      case 'timer':
        if (record.edge === 'start') {
          const detail = `${formatNumber(record.due_us / 1e6 - at, 2)} s`
          add(at, { before: 'Timer', name: record.timer, after: 'starts', detail, minor: true })
        } else if (record.running) add(at, { before: 'Timer', name: record.timer, after: 'is stopped', minor: true })
        return
      case 'trial':
        if (record.edge === 'start') {
          add(at, { before: 'Trial', name: String(record.trial), after: 'starts', detail: record.block ?? '' })
        } else if (record.edge === 'end') {
          const { tone } = trials.at(-1)!
          add(at, { before: 'Trial', name: String(record.trial), after: record.outcome ?? 'ends without an outcome', tone })
        } else add(at, { before: `Trial cannot ${record.request}:`, name: record.reason, tone: 'warned', minor: true })
        return
      case 'fault':
        add(at, { before: 'The task stops', detail: record.message, tone: 'bad' })
        return
      case 'end':
        // Of a fault there was a line just before
        add(at, { before: 'The session ends', detail: endText(record.reason, trials.length), minor: record.reason === 'fault' })
    }
  }

  return {
    events,
    task,
    motion(event) {
      const at = secondsOf('seq' in event ? event.seq : null)
      if (event.type === 'zone') {
        // With a task its own log has the crossings, and says what they led to
        if (!compiled) crossed(at, event.edge, event.zone, event.cause === 'teleport')
      } else if (event.type === 'fall_start') add(at, { before: 'Falls off an edge', tone: 'warned' })
      else if (event.type === 'land') add(at, { before: 'Lands' })
      else if (event.type === 'guard_undo') {
        add(at, { before: 'A step was undone', detail: 'the body would have been inside an object (ADR-0001 R6)', tone: 'bad' })
      }
    },
    note: (seconds, line) => { add(seconds, line) },
  }
}
