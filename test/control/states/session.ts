// A session or a rehearsal, from the press on Run to its results.
import type { State } from '../state.ts'
import { clock } from '../standIn/clock.ts'
import { FIVE_ACTIONS, sparse } from '../standIn/experiments.ts'
import { LOOKS, RIG, SCREENS } from '../standIn/rig.ts'
import type { World } from '../standIn/world.ts'
import { at, BEGINS, choose, END, ended, LONG, note, results, RESULTS, REWARD, run, running, set, setBack } from './play.ts'
import type { Playing, Step } from './play.ts'

/** What can go wrong at a start, in the backend's own words */
export const ERRORS = {
  busy: `could not open port '${RIG.port}': PermissionError(13, 'Access is denied.', None, 5)`,
  missing: `could not open port '${RIG.port}': FileNotFoundError(2, 'The system cannot find the file specified.', None, 2)`,
  backend: 'The backend did not answer: connection to ws://127.0.0.1:8765 refused',
  other: 'hallway04_experiment.py: NameError: name \'TRIAL_END\' is not defined. Did you mean: \'TRIAL_END_Y\'? (line 24)',
}

/** A start that was asked for so long ago */
const starting = (ms: number, options: Playing = {}): Pick<State, 'then'> => ({ then: async (hands) => { await run(hands, ms / 1000, { done: [], seed: 5, ...options }) } })
const failed = (error: keyof typeof ERRORS, before = 0): Pick<State, 'then'> => ({
  async then(hands) {
    const { rest: { animal } } = hands.control
    animal.choose(animal.known.value[0]!) // as somebody has said it before the press on Run
    if (before) hands.control.view.tries = { error: ERRORS[error], at: BEGINS - 41_000, count: before }
    await run(hands, 0.9, { done: [], seed: 5, faults: { fails: { after: 0.9, error: ERRORS[error] } } })
  },
})
/** Somebody has corrected its animal and written a note */
const written: Pick<State, 'world'> = { world: (w) => { w.records = w.records.map(one => one.sessionId.startsWith('hallway01') ? { ...one, animal: 'M0471', added: { animal: 'M0417', note: 'Did not want to run after trial 60. Weighed again at the end: 23.1 g, and the spout was dry on the left side. The box was open for a moment at trial 71, when the light went on in the corridor' } } : one) } }
const past = results({ then: ({ world, control }) => control.results.open(world.records.find(({ sessionId }) => sessionId.startsWith('hallway01'))!.sessionId) })
const GAP: Playing = { faults: { gaps: [{ from: 1652, to: 1656.2 }] } }, CLOSED: Playing & { later: number } = { endsAt: undefined, faults: { closedAt: LONG - 1 }, later: 604 }
const offerFive = (world: World) => { world.experiments[0]!.actions = FIVE_ACTIONS }
const startElsewhere = (world: World) => { world.experiments.find(({ name }) => name === 'hallway01')!.start = { x: 3, z: 52, heading: Math.PI / 5 } }
const PAUSE: Step = [LONG - 42, 'freeze', { on: true }]
export const GONE = { gaps: [{ from: LONG - 3.2, to: Infinity }] }, clockOf = (hz: number) => `Frames run at ${hz.toFixed(1)} Hz, not 60 Hz: VR gain is ${(hz / 60).toFixed(3)}x`, SLOW = { slowFrom: LONG - 22, clock: clockOf(56.5) }
const COMES_AND_GOES = { gaps: [LONG - 26, LONG - 20, LONG - 14, LONG - 8].map(from => ({ from, to: from + 2.5 })) }
const SPARSE: Pick<State, 'world' | 'then'> = { world: (w) => { w.experiments.push(sparse()) }, ...ended(743, { id: 'open_field_video', done: [note(402, 'Sits in the corner')], seed: 29 }) }
const LOST = running(LONG, { faults: { goneFrom: LONG - 9 } }, async ({ control, settle }) => { control.askEnd(); void control.end(); await settle(); clock.advanceTo(BEGINS + 1000 * (LONG + 41)); await settle() })
export const REHEARSAL: Playing = { id: 'l_corridor', done: [[2.6, 'run', { name: 'open_gate' }]], rehearsal: 'walker', seed: 11 }

export const SESSION_STATES: Record<string, State> = {
  'starting': { group: 'Start', words: 'Starting: the Teensy wakes up', ...starting(1640) },
  'starting-silent': { group: 'Start', words: 'The stimulus window has not answered for 12 s', ...starting(12_200, { faults: { hold: true } }) },
  'starting-elsewhere': { group: 'Start', words: 'Trials that begin elsewhere: the animal stands there before the first sample', world: startElsewhere, ...starting(2400, { id: 'hallway01' }) },
  'start-cancelled': { group: 'Start', words: 'A start that was cancelled says so', then: ({ control }) => { clock.advanceTo(BEGINS + 1400); control.view.cancelledAt = clock.now() - 700 } },
  'failed': { group: 'Start', words: 'Did not start: COM3 is in use', ...failed('busy') },
  'failed-twice': { group: 'Start', words: 'The same once more: it says so, and when', ...failed('busy', 1) },
  'failed-missing': { group: 'Start', words: 'Did not start: there is no COM3', world: (w) => { w.rig = LOOKS.moved }, ...failed('missing') },
  'failed-backend': { group: 'Start', words: 'Did not start: the backend went away', ...failed('backend') },
  'failed-other': { group: 'Start', words: 'Did not start: a mistake in the experiment\u2019s file', ...failed('other') },
  'running': { group: 'Running', words: 'Running, all is well', ...running(LONG) },
  'running-first': { group: 'Running', words: 'Running for 6 s: no trial yet, and the frames are not counted yet', ...running(6, { done: [] }) },
  'running-long': { group: 'Running', words: 'More than 100 minutes: the figure stays in its place', ...running(6254) },
  'running-180': { group: 'Running', words: 'A session of 180 trials', ...running(2618) },
  'three-hours': { group: 'Running', words: 'Three hours and more than a thousand trials', ...running(10_871, { done: [set(4, END, 20), [2000, 'run', { name: 'start_probes' }], [2300, 'run', { name: 'start_probes' }]] }) },
  'running-picked': { group: 'Running', words: 'One trial picked: its path over that of the running one', ...running(LONG, {}, (hands) => { Object.assign(at(hands), { picked: 46, pickedAt: Infinity }) }) },
  'trials-paths': { group: 'Running', words: 'The trials as small plans, each with its path', ...running(LONG, {}, (hands) => { at(hands).trialsAs = 'paths' }) },
  'running-setting': { group: 'Running', words: 'Two settings changed, they wait for the next trial', ...running(LONG, { more: [set(LONG - 3, REWARD, 50), set(LONG - 1.2, END, 60)] }) },
  'setting-left': { group: 'Running', words: 'A setting that was typed and left without Enter', ...running(LONG, {}, (hands) => { at(hands).left = { name: REWARD, text: '50' } }) },
  'running-note': { group: 'Running', words: 'A note is being written: the letters of the steps are faint', ...running(LONG, {}, async (hands) => { at(hands).note = 'Licks before the end of the'; await hands.focus('note') }) },
  'running-no-view': { group: 'Running', words: 'The animal\u2019s view switched off', ...running(LONG, {}, (hands) => { at(hands).modules = at(hands).modules.filter(id => id !== 'view') }) },
  'running-probes': { group: 'Running', words: 'Three settings, two rewards, and every fifth trial dry', ...running(907, { id: 'two_rewards', done: [[402, 'reward']], seed: 19 }) },
  'running-gate': { group: 'Running', words: 'A maze that is not long, and an action: open the gate', ...running(1131.6, { id: 'l_corridor', done: [[2.6, 'run', { name: 'open_gate' }], note(612, 'Turns without a pause now'), [1121, 'shut_gate']], seed: 109 }) },
  'running-actions': { group: 'Running', words: 'An experiment that offers five actions: those that find no room are in a menu', world: offerFive, ...running(LONG, { more: [[LONG - 20, 'run', { name: 'start_probes' }]] }) },
  'running-sky': { group: 'Running', words: 'Open edges under a sky, where the animal can fall off', ...running(1262, { id: 'hallway02', done: [], seed: 29 }) },
  'running-all': { group: 'Running', words: 'Health in the place of the events', ...running(LONG, {}, (hands) => { at(hands).third = 'health' }) },
  'sparse': { group: 'Running', words: 'An experiment that does not say what it counts', world: (w) => { w.experiments.push(sparse()) }, ...running(743, { id: 'open_field_video', done: [note(402, 'Sits in the corner')], seed: 29 }) },
  'running-elsewhere': { group: 'Running', words: 'Trials that begin elsewhere, turned round', world: startElsewhere, ...running(38, { id: 'hallway01', done: [] }) },
  'opened-late': {
    group: 'Running', words: 'The window was opened in the middle of the session: it knows what the backend tells of it',
    world: (w) => { clock.advanceTo(BEGINS); w.begin('hallway04', { script: [note(1240, 'Spout cleaned')], seed: 314 }); w.backend.playTo(BEGINS + 1000 * LONG) },
    then: async (hands) => { hands.world.backend.playTo(BEGINS + 1000 * (LONG + 22)); await hands.settle() },
  },
  'no-keyboard': { group: 'Running', words: 'Another window has the keyboard: no key works here', ...running(LONG, {}, () => { dispatchEvent(new Event('blur')) }) },
  'lists-running': { group: 'Running', words: 'The experiments while a session runs; another one comes next', ...running(LONG, {}, async (hands) => { await choose('experiment', 'hallway01').then!(hands); at(hands).lower = 'experiments' }) },
  'water-given': { group: 'Stepping in', words: 'Water has just been given by hand', ...running(LONG, { on: [[LONG - 0.6, ({ control }) => control.steps.water()]] }) },
  'step-refused': { group: 'Stepping in', words: 'Water asked for while the valve was open for a reward', ...running(LONG, { faults: { refused: { reward: 'The valve is open already' } } }, ({ press }) => press('water')) },
  'step-no-answer': { group: 'Stepping in', words: 'Water that nobody answered: it stands in the events and at the rewards', ...running(LONG, { faults: { silent: ['reward'] }, on: [[LONG - 5, ({ control }) => control.steps.water()]] }) },
  'note-refused': { group: 'Stepping in', words: 'A note that was not kept goes back into its field', ...running(LONG, { faults: { silent: ['note'] }, on: [[LONG - 5, ({ control }) => { control.view.note = 'Spout wiped, licks again'; void control.steps.keepNote() }]] }) },
  'paused': { group: 'Stepping in', words: 'Paused', ...running(LONG, { more: [PAUSE] }) },
  'paused-black': { group: 'Stepping in', words: 'Paused, and the stimulus is black', ...running(LONG, { more: [PAUSE, [LONG - 40, 'display', { blank: true }]] }) },
  'paused-actions': { group: 'Stepping in', words: 'Paused, with an experiment that offers five actions', world: offerFive, ...running(LONG, { more: [PAUSE] }) },
  'stop': { group: 'Stepping in', words: 'Asked to end the session, with a note that is not entered yet', ...running(LONG, {}, ({ control }) => { control.view.note = 'Stopped licking, spout blocked'; control.askEnd() }) },
  'x-asked': { group: 'Stepping in', words: 'The window\u2019s X asks the same', ...running(LONG, {}, ({ world }) => world.pressX()) },
  'valve-open': { group: 'Wrong', words: 'The valve may be open: before everything else, and it does not go by itself', ...running(LONG, { faults: { openFrom: LONG - 4 } }) },
  'valve-open-paused': { group: 'Wrong', words: 'The same in a pause, while no samples come', ...running(LONG, { more: [PAUSE], faults: { openFrom: LONG - 4, ...GONE } }) },
  'water-shut': { group: 'Wrong', words: 'Somebody has shut off the water by hand', ...running(LONG, { faults: { openFrom: LONG - 95 }, on: [[LONG - 61, ({ control }) => control.answer('water-shut')]] }) },
  'no-samples': { group: 'Wrong', words: 'No samples for 3 s', ...running(LONG, { faults: GONE, seed: 17 }) },
  'came-back': { group: 'Wrong', words: 'Samples that come and go, as with a loose cable: it stays yellow until somebody has seen it', ...running(LONG, { faults: COMES_AND_GOES }) },
  'slow-clock': { group: 'Wrong', words: 'The stimulus draws too few frames', ...running(LONG, { faults: { ...SLOW, late: [LONG - 21, LONG - 14, LONG - 6] } }) },
  'far-too-slow': { group: 'Wrong', words: 'Half the frames: the data are spoiled, and it is red', ...running(LONG, { faults: { ...SLOW, fps: 31, clock: clockOf(31) } }) },
  'clock-warning': { group: 'Wrong', words: 'The clock of the stimulus warns, but the frames are right', ...running(LONG, { faults: { slowFrom: 70, fps: 60, clock: 'Stimulus display (60 Hz) is not the primary display (120 Hz); frames are paced by the primary display' } }) },
  'covered': { group: 'Wrong', words: 'One screen: this window lies over the stimulus', world: (w) => { w.screens = SCREENS.one }, ...running(LONG, { on: [[LONG - 12, ({ world }) => world.cover(true)]] }) },
  'minimised': { group: 'Wrong', words: 'Somebody has minimised the stimulus', ...running(LONG, { on: [[LONG - 12, ({ world }) => world.cover(true, 'minimised')]] }) },
  'picture-lost': { group: 'Wrong', words: 'The stimulus has lost its picture: the animal sees black, and trials and water go on', ...running(LONG, { faults: { black: { from: LONG - 6, to: Infinity } } }) },
  'picture-back': { group: 'Wrong', words: 'It has drawn one again: that it was black stays until somebody has seen it', ...running(LONG, { faults: { black: { from: LONG - 16, to: LONG - 14 } } }) },
  'no-valve': { group: 'Wrong', words: 'Running without a valve', ...running(93, { done: [], faults: { valve: false }, seed: 13 }) },
  'no-valve-known': { group: 'Wrong', words: 'Running without a valve, and somebody has seen it', ...running(LONG, { faults: { valve: false } }, ({ control }) => control.seen('valve')) },
  'frozen': { group: 'Wrong', words: 'The stimulus window does not answer', ...running(LONG, { faults: { frozenFrom: LONG - 5.2 } }) },
  'no-data': { group: 'Wrong', words: 'The data file does not grow any more', ...running(LONG, { faults: { stuckFrom: LONG - 28 } }) },
  'backend-gone': { group: 'Wrong', words: 'Nothing is heard of the backend', ...running(LONG, { faults: { goneFrom: LONG - 4.3 } }) },
  'view-stopped': { group: 'Wrong', words: 'The view has switched itself off, because the stimulus had late frames', ...running(LONG, { faults: { late: [LONG - 48, LONG - 11] }, on: [[LONG - 40, () => {}], [LONG - 5, () => {}]] }) },
  'backend-again': { group: 'Wrong', words: 'The backend has crashed and is there again: it knows of no session', ...running(LONG, {}, async ({ world, settle }) => { world.backend.restart(); clock.advanceTo(BEGINS + 1000 * (LONG + 6)); await settle() }) },
  'clock-back': { group: 'Wrong', words: 'Somebody has set the clock of the PC back by an hour', ...running(LONG, {}, async (hands) => { setBack(hands, 3600); hands.world.backend.playTo(BEGINS + 1000 * (LONG + 47 - 3600)); await hands.settle() }) },
  'stop-no-samples': { group: 'Wrong', words: 'Asked to end it while no samples come', ...running(LONG, { faults: { gaps: [{ from: LONG - 21, to: Infinity }] } }, ({ control }) => control.askEnd()) },
  'told-warning': { group: 'Wrong', words: 'A warning of the experiment\u2019s own', ...running(LONG, { more: [[LONG - 6, 'warn', { text: 'The water bottle is nearly empty: about 3 ml are left' }]] }) },
  'ending': { group: 'The end', words: 'Everything is being closed', ...running(2480, {}, ({ control }) => { control.askEnd(); void control.end() }) },
  'ended': { group: 'The end', words: 'Ended: a line tells of it, and the page is ready for the next animal', ...ended(2480, GAP) },
  'ended-next': { group: 'The end', words: 'Ended, and another experiment was prepared: it is the one that is chosen', ...ended(2480, {}, choose('experiment', 'l_corridor').then) },
  'ended-by-itself': { group: 'The end', words: 'Somebody closed the stimulus window ten minutes ago', ...ended(LONG, CLOSED) },
  'ended-valve-open': { group: 'The end', words: 'Ended, and the valve may still be open: nothing else is offered', ...ended(LONG, { faults: { openFrom: LONG - 6 } }) },
  'ended-water-shut': { group: 'The end', words: 'Ended, and somebody had shut off the water by hand before: the last rewards were only counted', ...ended(LONG, { faults: { openFrom: LONG - 95 }, on: [[LONG - 61, ({ control }) => control.answer('water-shut')]] }) },
  'ended-black': { group: 'The end', words: 'Ended, with a stimulus that was black for half a minute', ...ended(LONG, { faults: { black: { from: LONG - 610, to: LONG - 580 } } }) },
  'ended-sparse': { group: 'The end', words: 'An experiment that does not say what it counts, ended', ...SPARSE },
  'ended-early': { group: 'The end', words: 'Ended after some seconds, before the first trial had', ...ended(5, { done: [] }) },
  'ended-lost': { group: 'The end', words: 'Ended after the backend was lost', ...LOST },
  'ended-slow': { group: 'The end', words: 'Ended, with a stimulus that was too slow', ...ended(LONG, { faults: { ...SLOW, slowFrom: LONG - 310 } }) },
  'results': { group: RESULTS, words: 'Those of a session that has just ended', ...results(ended(2480, GAP)) },
  'results-events': { group: RESULTS, words: 'What happened in it', ...results(ended(2480, GAP), 'events') },
  'results-180': { group: RESULTS, words: 'A session of 180 trials on one sheet', ...results(ended(2618)) },
  'results-thousand': { group: RESULTS, words: 'Three hours and more than a thousand trials', ...results(ended(10_871, { done: [set(4, END, 20)] })) },
  'results-by-itself': { group: RESULTS, words: 'One that has ended by itself', ...results(ended(LONG, CLOSED)) },
  'results-lost': { group: RESULTS, words: 'One of which the backend was lost', ...results(LOST) },
  'results-sparse': { group: RESULTS, words: 'An experiment that does not say what it counts', ...results(SPARSE) },
  'results-early': { group: RESULTS, words: 'It ended before the first trial had', ...results(ended(5, { done: [] })) },
  'results-rehearsal': { group: RESULTS, words: 'Those of a rehearsal', ...results(ended(316, REHEARSAL)) },
  'past-session': { group: RESULTS, words: 'An earlier session, opened from the list of sessions: what its record has', ...past },
  'past-written': { group: RESULTS, words: 'The same, with a note, and with another name of its animal than at the start', ...past, ...written },
  'past-elsewhere': { group: RESULTS, words: 'The same, when its experiment has another maze by now', ...past, world: (w) => { w.experiments.find(({ name }) => name === 'hallway01')!.maze = 'Zigzag' } },
  'rehearsal': { group: 'Rehearsal', words: 'A rehearsal by the walker, never to be taken for a session', ...running(316, REHEARSAL) },
  'rehearsal-keys': { group: 'Rehearsal', words: 'The same, steered with the arrow keys', ...running(96, { done: [note(41, 'The second lamp is too dim')], rehearsal: 'keys', keysFrom: 96, seed: 12, on: [[2.7, ({ control }) => control.store.walk(false)]] }) },
  'rehearsal-slow': { group: 'Rehearsal', words: 'The stimulus is too slow: finding that out is what a rehearsal is for', ...running(316, { ...REHEARSAL, faults: { slowFrom: 250, clock: clockOf(56.5) } }) },
  'rehearsal-ended': { group: 'Rehearsal', words: 'Ended: the key of Run rehearses it again', ...ended(316, REHEARSAL) },
  'rehearsal-serial': { group: 'Rehearsal', words: 'The same on the other page', ...running(316, REHEARSAL, (hands) => { at(hands).page = 'serial' }) },
}
