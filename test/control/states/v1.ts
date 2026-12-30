// A session of v1, from the press on Run to its summary: experiments that are shipped, run by a pretended animal (standIn/sessionV1.ts), and what
// can go wrong with one, in the words of its rig runtime and of the launcher.
import type { SessionRecord } from '../../../src/console/records.ts'
import type { State } from '../state.ts'
import { clock } from '../standIn/clock.ts'
import type { OperatorAction } from '../../../src/protocol/linkTypes.ts'
import { at, BEGINS, LONG, runningV1, runV1 } from './play.ts'
import type { PlayingV1 } from './play.ts'

const DAY = 86_400_000
type Did = readonly [t: number, action: OperatorAction]
const NOTES: readonly Did[] = [
  [236, { note: { text: 'Sluggish start' } }], [552, { reward: { durationMs: 60 } }], [697, { teleport: 'start' }], [698.5, { note: { text: 'Grooms at the start, put back' } }],
  [981, { freeze: true }], [981.2, { display: 'blank' }], [984, { note: { text: 'Spout cleaned and moved 1 mm closer' } }], [1028.9, { display: 'on' }], [1029, { freeze: false }], [1291, { mark: {} }],
]
const PAUSE: Did = [LONG - 42, { freeze: true }]

/** The three rooms that are shipped, without an end, with blocks, and with a name for each way in which a visit can end */
function longer(content: string): string {
  const file = JSON.parse(content), { task } = file, { visit, rewarded } = task.stateMachine.states
  task.end = {}
  task.trials = { blocks: Array.from({ length: 10 }, (_, i) => ({ id: `part${i + 1}`, trials: 110 })) }
  for (const [state, door, outcome] of [[visit, 'farDoor', 'passed'], [visit, 'nearDoor', 'turned'], [rewarded, 'farDoor', 'drankAndPassed'], [rewarded, 'nearDoor', 'drankAndTurned']]) state.on[`enter:${door}`][0].do[0].trial.end = outcome
  return JSON.stringify(file)
}

/** A start that was asked for so many seconds ago */
const starting = (seconds: number, playing: PlayingV1 = {}): Pick<State, 'designs' | 'then'> => ({ designs: ['t-maze-alternation'], then: hands => runV1(hands, seconds, playing) })
const failed = (after: number, reason: string): Pick<State, 'designs' | 'then'> => starting(after + 0.6, { faults: { fails: { after, reason } } })
/** One that the operator has ended after so long, `later` s ago; or that has ended by itself then */
const ended = (seconds: number, { later = 41, ...playing }: PlayingV1 & { later?: number } = {}, then?: State['then']): Pick<State, 'designs' | 'then'> => runningV1(seconds + 1, { endsAt: seconds, script: NOTES, ...playing }, async (hands) => {
  clock.advanceTo(BEGINS + 1000 * (seconds + later))
  await hands.settle()
  await then?.(hands)
})
/** A T-maze that offers its operator something to press */
const withButtons = (seconds: number, script: PlayingV1['script']): Pick<State, 'world' | 'designs' | 'then'> => ({
  world: ({ designs: [one] }) => {
    const file = JSON.parse(one!.content!)
    file.task.buttons = {
      probes: { label: 'Hold in the dark', do: [{ freeze: true }, { display: 'blank' }] }, drops: { label: 'Two drops', do: [{ reward: { durationMs: 40 } }, { reward: { durationMs: 40 } }] },
      skip: { label: 'Not counted: next trial', do: [{ trial: { end: 'error' } }, { trial: 'start' }] }, flood: { label: 'Much water', do: [{ reward: { durationMs: 900 } }] },
    }
    one!.content = JSON.stringify(file)
  }, ...runningV1(seconds, { script })
})
const breaks = (reason: string, by: 'launcher' | 'scene', later = 41): PlayingV1 & { later: number } => ({ endsAt: undefined, faults: { breaks: { at: LONG, reason, by } }, later })

export const V1_STATES: Record<string, State> = {
  'v1-starting': { group: 'v1, the start', words: 'The ball, the valve and the files are being opened', ...starting(2) },
  'v1-starting-stimulus': { group: 'v1, the start', words: 'They have answered, and the stimulus loads its pictures', ...starting(4) },
  'v1-starting-check': { group: 'v1, the start', words: 'Its frames are checked before anything moves', ...starting(7.4) },
  'v1-starting-long': { group: 'v1, the start', words: 'A stimulus that does not get ready', ...starting(23, { faults: { hold: 'loading' } }) },
  'v1-failed-ball': { group: 'v1, the start', words: 'Did not start: the ball does not answer', ...failed(2.2, 'arming failed: motion device did not answer on COM5 within 3 s') },
  'v1-failed-disk': { group: 'v1, the start', words: 'Did not start: too little room for the data', ...failed(1.4, 'arming failed: the data root E:\\data has 0.4 GB free, but a session of one hour needs 1.1 GB') },
  'v1-failed-clock': { group: 'v1, the start', words: 'Did not start: the frames keep no time', ...failed(9, 'the frame clock did not pass its self-test: 31.2 frames/s at a display of 60 Hz') },

  'v1-running': { group: 'v1, running', words: 'A T-maze with four blocks, two outcomes and an animal that has a name', ...runningV1(LONG, { script: NOTES }) },
  'v1-first': { group: 'v1, running', words: 'Its first seconds: no trial has ended', ...runningV1(13) },
  'v1-paths': { group: 'v1, running', words: 'Each trial in its world', ...runningV1(620, { name: 'y-maze-gratings' }, (hands) => { at(hands).trialsAs = 'paths' }) },
  'v1-worlds': { group: 'v1, running', words: 'Three worlds, from day to night', ...runningV1(300, { name: 'day-to-night' }) },
  'v1-many-worlds': { group: 'v1, running', words: 'Twenty worlds, one for each arrangement of the towers', ...runningV1(420, { name: 'evidence-towers' }, (hands) => { at(hands).trialsAs = 'outcomes' }) },
  'v1-outcomes': { group: 'v1, running', words: 'How the trials ended, block by block', ...runningV1(LONG, { script: NOTES }, (hands) => { at(hands).trialsAs = 'outcomes' }) },
  'v1-three-outcomes': { group: 'v1, running', words: 'Three outcomes, two worlds by chance, and water in microlitres', ...runningV1(LONG, { name: 'context-random', mistakes: 0.35, faults: { isCalibrated: true }, script: NOTES }, (hands) => { at(hands).trialsAs = 'outcomes' }) },
  'v1-one-outcome': { group: 'v1, running', words: 'All trials can only end alike, there are no blocks, and one value counts the laps', ...runningV1(300, { name: 'context-a-b-a' }) },
  'v1-many-values': { group: 'v1, running', words: 'Twelve values that begin anew with each trial, and eight rewards in one', ...runningV1(420, { name: 'radial-eight-arm' }) },
  'v1-thousand': {
    group: 'v1, running', words: 'A thousand trials in three worlds, ten blocks and four outcomes', world: ({ designs: [rooms] }) => { rooms!.content = longer(rooms!.content!) },
    ...runningV1(4230, { name: 'three-rooms', pace: 40, mistakes: 0.4, script: NOTES }, (hands) => { at(hands).trialsAs = 'outcomes' }),
  },
  'v1-no-task': {
    group: 'v1, running', words: 'An experiment without a task: nothing is counted, and no water is given',
    world: ({ designs }) => { const [one] = designs, { task: _, ...rest } = JSON.parse(one!.content!); one!.content = JSON.stringify(rest) }, ...runningV1(190, { name: 'object-field', animal: null }),
  },
  'v1-health': { group: 'v1, running', words: 'Health in the place of the events', ...runningV1(LONG, { script: NOTES, faults: { isCalibrated: true } }, (hands) => { at(hands).third = 'health' }) },
  'v1-simulated': { group: 'v1, running', words: 'A rig of which everything is simulated', ...runningV1(300, { animal: null, simulated: ['motion', 'reward'] }) },
  'v1-opened-late': {
    group: 'v1, running', words: 'The window was opened in the middle of the session: it knows what the runtime tells of it', designs: ['t-maze-alternation'],
    world: async (w) => { clock.advanceTo(BEGINS); await w.beginDesign('t-maze-alternation', { animal: 'M0417', script: NOTES }); await w.v1.runtime.playTo(BEGINS + 1000 * LONG) },
    then: async (hands) => { await hands.world.v1.runtime.playTo(BEGINS + 1000 * (LONG + 22), hands.settle); await hands.settle() },
  },

  'v1-water': { group: 'v1, stepping in', words: 'How much water is given by hand', ...runningV1(LONG, { faults: { isCalibrated: true }, script: NOTES }, ({ press }) => press('water-amount')) },
  'v1-water-given': { group: 'v1, stepping in', words: 'Water has just been given by hand', ...runningV1(LONG, { script: NOTES, on: [[LONG - 0.6, ({ control }) => control.steps.water()]] }) },
  'v1-water-refused': { group: 'v1, stepping in', words: 'Water that the rig refuses', ...runningV1(LONG, { script: NOTES, faults: { refused: { reward: 'the valve is not free for another reward for 240 ms' } } }, ({ press }) => press('water')) },
  'v1-water-unknown': { group: 'v1, stepping in', words: 'Water that nobody answered: it stands in the events and at the rewards', ...runningV1(LONG, { script: NOTES, faults: { silent: ['reward'] }, on: [[LONG - 7, ({ control }) => control.steps.water()]] }) },
  'v1-buttons': { group: 'v1, stepping in', words: 'Three buttons of the experiment, of which one has been pressed', ...withButtons(300, [[280, { press: 'probes' }]]) },
  'v1-world-menu': { group: 'v1, stepping in', words: 'The worlds to which the animal can be sent', ...runningV1(300, { name: 'day-to-night' }, ({ press }) => press('world')) },
  'v1-paused': { group: 'v1, stepping in', words: 'Paused, and the stimulus is black', ...runningV1(LONG, { script: [...NOTES, PAUSE, [LONG - 40, { display: 'blank' }]] }) },
  'v1-stop': { group: 'v1, stepping in', words: 'Asked to end the session', ...runningV1(LONG, { script: NOTES }, ({ control }) => { control.askEnd() }) },

  'v1-valve-open': { group: 'v1, wrong', words: 'The valve may be open: before everything else', ...runningV1(LONG, { faults: { openFrom: LONG - 4 } }) },
  'v1-water-low': { group: 'v1, wrong', words: 'Little is left of the water that the rig allows for a session', ...runningV1(LONG, { faults: { mostMs: 6000 } }) },
  'v1-water-over': { group: 'v1, wrong', words: 'It is used up: rewards are refused', ...runningV1(LONG, { faults: { mostMs: 5000 } }) },
  'v1-void': {
    group: 'v1, wrong', words: 'Some trials do not count, and two rewards were cut short',
    ...runningV1(LONG, { script: NOTES, faults: { voids: [300, 640, 1000, 1290, 1385, 1430], cuts: [500, 900], isCalibrated: true } }, (hands) => { at(hands).trialsAs = 'outcomes' }),
  },
  'v1-button-refused': { group: 'v1, wrong', words: 'The water of a button that the rig refuses', ...withButtons(300, [[290, { press: 'flood' }]]) },
  'v1-no-valve': { group: 'v1, wrong', words: 'A rig without a valve', ...runningV1(240, { faults: { valve: false } }) },
  'v1-no-samples': { group: 'v1, wrong', words: 'No samples come from the ball', ...runningV1(LONG, { faults: { gaps: [{ from: LONG - 6, to: Infinity }] } }) },
  'v1-ball-gone': { group: 'v1, wrong', words: 'The ball can no longer be read', ...runningV1(LONG, { faults: { streamFails: LONG - 1.4 } }) },
  'v1-samples-lost': { group: 'v1, wrong', words: 'Samples were lost on their way', ...runningV1(LONG, { faults: { lost: [[LONG - 300, 12], [LONG - 40, 41]] } }) },
  'v1-frames': { group: 'v1, wrong', words: 'The frames do not keep time', ...runningV1(LONG, { faults: { clockFails: LONG - 20, late: [LONG - 21, LONG - 14, LONG - 6] } }) },
  'v1-disk-full': { group: 'v1, wrong', words: 'The disk is full', ...runningV1(LONG, { faults: { full: LONG - 9 } }) },
  'v1-silent': { group: 'v1, wrong', words: 'Nothing is heard of the runtime', ...runningV1(LONG, { faults: { goneFrom: LONG - 4.3 } }) },

  'v1-ended': { group: 'v1, the end', words: 'Its summary', ...ended(1160, { name: 'y-maze-gratings' }) },
  'v1-ended-trials': { group: 'v1, the end', words: 'Each trial in its world, with how it ended', ...ended(1160, { name: 'y-maze-gratings' }, (hands) => { at(hands).lower = 'trials' }) },
  'v1-ended-events': { group: 'v1, the end', words: 'What happened in it', ...ended(LONG, {}, (hands) => { at(hands).lower = 'events' }) },
  'v1-ended-task': { group: 'v1, the end', words: 'The task has come to its end', ...ended(2300, { name: 't-maze-alternation', endsAt: undefined, pace: 34 }) },
  'v1-ended-picture': { group: 'v1, the end', words: 'The picture was lost, which ends a session', ...ended(LONG, breaks('the page of the stimulus window has died (crashed)', 'launcher')) },
  'v1-ended-ball': { group: 'v1, the end', words: 'The ball could no longer be read, and an operator has ended it', ...ended(LONG, { faults: { streamFails: LONG - 30 } }) },
  'v1-ended-refused': { group: 'v1, the end', words: 'The water was used up before the end', ...ended(LONG, { faults: { mostMs: 5000, isCalibrated: true } }) },
  'v1-ended-void': { group: 'v1, the end', words: 'Some of its trials do not count, and some of its water did not come as it should', ...ended(LONG, { faults: { voids: [300, 640, 1000, 1290, 1385, 1430], cuts: [500, 900], isCalibrated: true } }) },
  'v1-ended-crashed': { group: 'v1, the end', words: 'The runtime has crashed', ...ended(LONG, { endsAt: undefined, faults: { crashes: LONG } }) },
  'v1-ended-early': { group: 'v1, the end', words: 'Ended before the first trial had', ...ended(12) },
  'v1-past': {
    group: 'v1, the end', words: 'An earlier session, opened again from the list: what its record has', ...ended(LONG, { faults: { mostMs: 5000, isCalibrated: true } }, async ({ world, control, settle }) => {
      // This window has seen that one, and still has all of it: of another one only the record is there
      const [record] = world.records as SessionRecord[]
      await control.close()
      control.openPast({ ...record!, sessionId: 'of last week', startedAt: record!.startedAt - 6 * DAY, endedAt: record!.endedAt - 6 * DAY })
      await settle()
    }),
  },
}
