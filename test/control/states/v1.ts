// A session of v1, from the press on Run to its results: experiments that are shipped, run by a pretended animal (standIn/sessionV1.ts), and what
// can go wrong with one, in the words of its rig runtime and of the launcher.
import type { SessionRecord } from '../../../src/console/records.ts'
import type { State } from '../state.ts'
import { clock } from '../standIn/clock.ts'
import { recordV1 } from '../standIn/records.ts'
import type { OperatorAction } from '../../../src/protocol/linkTypes.ts'
import { at, BEGINS, LONG, results, RESULTS, runningV1, runV1 } from './play.ts'
import type { PlayingV1 } from './play.ts'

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
/** Without the rig: the walker goes from the first sample on, as the page lets it */
const REHEARSAL: PlayingV1 = { rehearsal: true, animal: null, seed: 8 }
/** Somebody holds the arrow up for a while, and turns */
const STEERED: readonly Did[] = [[31, { walker: { on: false } }], ...Array.from({ length: 62 }, (_, i): Did => [31.2 + 0.4 * i, { drive: { forward: i % 9 < 6 ? 0.6 : 0, left: 0, turn: i % 9 < 5 ? 0 : -0.5 } }])]
/** The stem of the T-maze with a wall across it, that somebody has forgotten there */
function walled(content: string): string {
  const file = JSON.parse(content)
  file.worlds.maze.objects.push({ type: 'wall', id: 'across', from: [-7, 40], to: [7, 40], height: 12, material: 'plainWalls' })
  return JSON.stringify(file)
}
const breaks = (reason: string, by: 'launcher' | 'scene', later = 41): PlayingV1 & { later: number } => ({ endsAt: undefined, faults: { breaks: { at: LONG, reason, by } }, later })

const tally = (block: string, correct: number, error: number) => [{ block, world: 'maze', outcome: 'correct', trials: correct, rewarded: correct }, { block, world: 'maze', outcome: 'error', trials: error, rewarded: 0 }]
/** Its water was used up before the end */
const OF_LAST_WEEK: SessionRecord = {
  ...recordV1('t-maze-alternation', [12, 18], [21, 30, 12], 1458, 96, 'M0417', { rewards: 71, mark: { tone: 'bad', text: '8 rewards refused' } }),
  v1: {
    waterUl: 482, refused: 8, cut: 0, unsure: 0, lost: 0, licks: null, simulated: [], endReason: '', outcomes: ['correct', 'error'], blocks: ['block1', 'block2', 'block3'].map(id => ({ id, trials: 40 })),
    tally: [...tally('block1', 27, 13), ...tally('block2', 31, 9), ...tally('block3', 13, 3)]
  }
}
const TASK = ended(2300, { name: 't-maze-alternation', endsAt: undefined, pace: 34 }), PICTURE = ended(LONG, breaks('the page of the stimulus window has died (crashed)', 'launcher'))
const REFUSED = ended(LONG, { faults: { mostMs: 5000, isCalibrated: true } }), REHEARSED = ended(316, { ...REHEARSAL, script: [[120, { reward: { durationMs: 60 } }]] })

export const V1_STATES: Record<string, State> = {
  'v1-starting': { group: 'v1, the start', words: 'The ball, the valve and the files are being opened', ...starting(2) },
  'v1-starting-stimulus': { group: 'v1, the start', words: 'They have answered, and the stimulus loads its pictures', ...starting(4) },
  'v1-starting-check': { group: 'v1, the start', words: 'Its frames are checked before anything moves', ...starting(7.4) },
  'v1-starting-long': { group: 'v1, the start', words: 'A stimulus that does not get ready', ...starting(23, { faults: { hold: 'loading' } }) },
  'v1-failed-ball': { group: 'v1, the start', words: 'Did not start: the ball does not answer', ...failed(2.2, 'arming failed: motion device did not answer on COM5 within 3 s') },
  'v1-failed-card': { group: 'v1, the start', words: 'Did not start: the card of the valve has another name', ...failed(1.4, "arming failed: device 'valve': the output Dev1 ao0 cannot be used: Device identifier is invalid (this computer has Dev2)") },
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
  'v1-line': {
    group: 'v1, stepping in', words: 'An experiment of v0.3: the line at which its trials end was moved, and is to be moved again with the next one',
    ...runningV1(300, { name: 'hallway02', script: [[120, { set: { trialEndCm: 45 } }], [299.4, { set: { trialEndCm: 30 } }], [299.5, { set: { rewardMs: 120 } }]] }, (hands) => { at(hands).trialsAs = 'paths' }),
  },
  'v1-line-corner': { group: 'v1, stepping in', words: 'The same in the L corridor', ...runningV1(240, { name: 'l-corridor', script: [[239.4, { set: { trialEndCm: 35 } }]] }) },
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

  'v1-rehearsal-starting': { group: 'v1, a rehearsal', words: 'It starts: no port is opened, and no water is given', ...starting(4, REHEARSAL) },
  'v1-rehearsal': { group: 'v1, a rehearsal', words: 'By the walker, never to be taken for a session', ...runningV1(312, REHEARSAL) },
  'v1-rehearsal-keys': { group: 'v1, a rehearsal', words: 'The same, steered with the arrow keys', ...runningV1(55, { ...REHEARSAL, script: STEERED }) },
  'v1-rehearsal-stuck': {
    group: 'v1, a rehearsal', words: 'The walker has given up: finding that out is what a rehearsal is for', world: ({ designs: [one] }) => { one!.content = walled(one!.content!) }, ...runningV1(44, REHEARSAL),
  },
  'v1-rehearsal-elsewhere': { group: 'v1, a rehearsal', words: 'On another computer: it has no place for the data of the rig, and its frames keep no time', ...runningV1(96, { ...REHEARSAL, faults: { noPlace: true, clockFails: 9.8 } }) },
  'v1-rehearsal-ended': { group: 'v1, a rehearsal', words: 'Ended: the key of Run rehearses it again', ...REHEARSED },

  'v1-ended': { group: 'v1, the end', words: 'Ended: a line tells of it', ...ended(1160, { name: 'y-maze-gratings' }) },
  'v1-ended-task': { group: 'v1, the end', words: 'The task has come to its end', ...TASK },
  'v1-ended-picture': { group: 'v1, the end', words: 'The picture was lost, which ends a session', ...PICTURE },
  'v1-ended-ball': { group: 'v1, the end', words: 'The ball could no longer be read, and an operator has ended it', ...ended(LONG, { faults: { streamFails: LONG - 30 } }) },
  'v1-ended-refused': { group: 'v1, the end', words: 'The water was used up before the end', ...REFUSED },
  'v1-ended-crashed': { group: 'v1, the end', words: 'The runtime has crashed', ...ended(LONG, { endsAt: undefined, faults: { crashes: LONG } }) },
  'v1-results': { group: RESULTS, words: 'Those of a session of v1: how its trials ended comes first', ...results(ended(1160, { name: 'y-maze-gratings' })) },
  'v1-results-trials': { group: RESULTS, words: 'Each trial in its world, with how it ended', ...results(ended(1160, { name: 'y-maze-gratings' }), 'trials') },
  'v1-results-events': { group: RESULTS, words: 'What happened in it', ...results(ended(LONG), 'events') },
  'v1-results-task': { group: RESULTS, words: 'The task has come to its end', ...results(TASK) },
  'v1-results-picture': { group: RESULTS, words: 'The picture was lost, which has ended it', ...results(PICTURE) },
  'v1-results-refused': { group: RESULTS, words: 'The water was used up before the end', ...results(REFUSED) },
  'v1-results-void': { group: RESULTS, words: 'Some of its trials do not count, and some of its water did not come as it should', ...results(ended(LONG, { faults: { voids: [300, 640, 1000, 1290, 1385, 1430], cuts: [500, 900], isCalibrated: true } })) },
  'v1-results-early': { group: RESULTS, words: 'Ended before the first trial had', ...results(ended(12)) },
  'v1-results-rehearsal': { group: RESULTS, words: 'Those of a rehearsal', ...results(REHEARSED) },
  'v1-past': {
    group: RESULTS, words: 'An earlier session, opened from the list: what its record has', designs: ['t-maze-alternation'], world: (w) => { w.records = [OF_LAST_WEEK, ...w.records] },
    ...results({ then: ({ control }) => control.results.open(OF_LAST_WEEK.sessionId) }),
  },
}
