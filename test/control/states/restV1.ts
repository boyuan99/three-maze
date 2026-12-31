// The page of the experiments with one of v1 chosen, from the list to the start: which rig, how much water, which animal; and the lists of a lab that
// works with the scene designer.
import type { Flushed } from '../../../src/electron.d.ts'
import type { Hands, State } from '../state.ts'
import { ownDesign, RIGS } from '../standIn/beforeV1.ts'
import { recordV1, records } from '../standIn/records.ts'
import { SCREENS } from '../standIn/rig.ts'
import type { World } from '../standIn/world.ts'
import { clock } from '../standIn/clock.ts'
import type { OptionsV1 } from '../standIn/sessionV1.ts'
import { at, choose, fromStart, LOOK } from './play.ts'

const SHIPPED = ['valve-calibration', 't-maze-alternation', 'three-rooms', 'linear-track', 'radial-eight-arm', 's-winding', 'day-to-night', 'context-a-b-a'] as const
type Name = typeof SHIPPED[number]
/** All that come with the program */
const ALL = [
  ...SHIPPED, 'context-random', 'cue-rotation', 'detour', 'endless-corridor', 'evidence-towers', 'familiar-novel', 'figure-eight', 'flow-corridor', 'grid-labyrinth', 'hallway01', 'hallway02', 'hallway04', 'hidden-goal-arena',
  'l-corridor', 'longer-corridor', 'night-corridor', 'object-field', 'object-moved', 'plus-maze', 'rule-reversal', 's-mirrored', 's-track', 'terraces', 'y-maze-gratings'
] as const
export const idOf = (name: string) => `design:${name}.experiment.json`
/** What ran in a day at the rig, and last week */
export const recordsOfLab = () => [
  recordV1('t-maze-alternation', [12, 24], [20, 35, 40], 2410, 96, 'M0417', { rewards: 74 }), recordV1('t-maze-alternation', [12, 24], [19, 41, 5], 2502, 104, 'M0416', { rewards: 81, manualRewards: 1 }),
  recordV1('t-maze-alternation', [12, 24], [18, 42, 11], 1210, 41, 'M0412', { rewards: 30, mark: { tone: 'bad', text: 'ended by itself' }, endedBy: 'window' }), recordV1('three-rooms', [12, 24], [17, 58, 30], 126, 4, null),
  recordV1('three-rooms', [12, 23], [20, 31, 2], 2390, 88, 'M0409'), recordV1('three-rooms', [12, 23], [19, 30, 40], 2280, 92, 'M0415'), recordV1('linear-track', [12, 18], [15, 20, 0], 1800, 130, 'M0398'),
  recordV1('t-maze-alternation', [12, 24], [17, 40, 9], 214, 17, null, { isRehearsal: true }), { ...recordV1('three-rooms', [12, 22], [18, 2, 30], 187, 9, null, { isRehearsal: true }), experimentHash: 'of the rooms as they were' }, ...records()
].sort((a, b) => b.startedAt - a.startedAt)

const lab = (change: (w: World) => void = () => {}): State['world'] => (w) => {
  w.records = recordsOfLab()
  change(w)
}
/** With one of them chosen, and what a person does then */
const v1 = (words: string, { name = 't-maze-alternation', world, then }: { name?: Name | string, world?: (w: World) => void, then?: State['then'] } = {}): State => ({
  group: 'At rest, v1', words, designs: SHIPPED, world: lab(world), async then(hands) {
    at(hands).chosen = { kind: 'experiment', id: name.startsWith('design:') ? name : idOf(name) }
    for (let i = 0; i < 4; i++) await hands.settle()
    await then?.(hands)
    await hands.settle()
  }
})
/** Somebody writes into a field */
async function write(key: string, text: string, { settle }: Hands): Promise<HTMLInputElement> {
  const input = document.querySelector<HTMLInputElement>(`input[data-key="${key}"], [data-key="${key}"] input`)!
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  return input
}
/** ... into one of the animal, or with a \n at the end presses Enter there */
export async function type(hands: Hands, field: string, text: string): Promise<void> {
  await hands.focus(`animal ${field}`)
  const input = await write(`animal ${field}`, text.replace('\n', ''), hands)
  if (text.endsWith('\n')) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await hands.settle()
}
/** What comes of the next flush of the line of the valve; and somebody flushes it */
const flushed = (w: World, outcome: Flushed['outcome'], why: string, mayBeOpen = false): void => { w.flushed = { outcome, ms: outcome === 'done' ? 2000 : null, why, mayBeOpen } }
async function flush(hands: Hands): Promise<void> {
  await hands.press('flush')
  await hands.press('flush start')
  clock.advanceTo(clock.now() + 3000)
}
/** Until nothing on the page waits for a file or a picture any more */
async function settled({ settle }: Hands): Promise<void> {
  do await settle()
  while (document.querySelector('.control [aria-busy="true"]'))
}
/** Somebody has said which animal it is and has pressed Run, so many s ago */
async function start(hands: Hands, seconds: number, options: Partial<OptionsV1> = {}): Promise<void> {
  const { v1: main } = hands.world, { runtime } = main
  await type(hands, 'id', 'M0415\n')
  await type(hands, 'weight_g', '24,6\n')
  await settled(hands)
  main.next = options
  await hands.press('run')
  await main.isReady()
  await runtime.playTo(clock.now() + 1000 * seconds, () => settled(hands))
  await settled(hands)
}
const started = (words: string, seconds: number, options: Partial<OptionsV1> = {}, name?: Name): State => ({ ...v1(words, { ...name && { name }, then: hands => start(hands, seconds, options) }), group: 'v1, the start' })
const fails = (words: string, reason: string, after = 2.9): State => started(words, after + 1.5, { faults: { fails: { after, reason } } })
const OWN_FILE = 'design:D:\\experiments\\cue-shift.experiment.json'
const withOwn = (more: object = {}) => (w: World) => { w.designs.push(ownDesign(w.designs[0]!, 'cue-shift', { about: 'The reward changes its side after 20 trials', ...more })) }

export const REST_V1_STATES: Record<string, State> = {
  'v1-all': { group: 'At rest, v1', words: 'All that comes with the program, of v0.3 and of v1', designs: ALL, world: lab() },
  'new-version': { group: 'At rest, v1', words: 'An experiment of v0.3 of which there is a new version, which stands behind it in the list', designs: ALL, world: lab((w) => { w.records = [] }), ...choose('experiment', 'l_corridor') },
  'v1-rest': v1('An experiment of the scene designer, as it stands before the next animal'),
  'v1-animal-new-day': v1('A mouse that has run before is chosen: its weight is asked for, with the last one beside it', { then: hands => type(hands, 'id', 'm0415\n') }),
  'v1-animal-ready': v1('Everything is said', { async then(hands) { await type(hands, 'id', 'M0415\n'); await type(hands, 'weight_g', '24,6\n') } }),
  'v1-animal-typing': v1('Somebody types a name: those that have it are offered', { then: hands => type(hands, 'id', 'M04') }),
  'v1-animal-unknown': v1('A name that nobody has had here is that of a new animal', { then: hands => type(hands, 'id', 'M0418\n') }),
  'v1-animal-wrong': v1('A weight that is none, and a day that there is not', { async then(hands) { await type(hands, 'id', 'M0418\n'); await type(hands, 'birth', '2026-02-31\n'); await type(hands, 'weight_g', '24.3x\n') } }),
  'v1-animal-odd': v1('Ten times the last weight: a slip of the hand', { async then(hands) { await type(hands, 'id', 'M0415\n'); await type(hands, 'weight_g', '246\n') } }),
  'v1-settings': v1('Three settings, of which two were changed for the next session', { name: 'valve-calibration', async then(hands) { await hands.press('animal none'); await write('start pulseMs', '20', hands); await write('start pulses', '300', hands) } }),
  'v1-line-before': {
    ...v1('An experiment of v0.3, from above: the line at which trials end was moved for the next session', {
      name: 'l-corridor', async then(hands) { await hands.press('animal none'); at(hands).picture = 'above'; await write('start trialEndCm', '30', hands) },
    }), designs: [...SHIPPED, 'hallway01', 'hallway02', 'hallway04', 'l-corridor'],
  },
  'v1-settings-wrong': v1('A press on Run with a setting that cannot be', { name: 'valve-calibration', async then(hands) { await hands.press('animal none'); await write('start intervalS', '0.1', hands); await hands.press('run') } }),
  'v1-settings-last': v1('The last session had another reward', { world: (w) => { w.records = w.records.map((one, i) => i ? one : { ...one, settings: [{ name: 'rewardMs', label: 'Reward', unit: 'ms', value: 45 }] }) } }),
  'v1-animal-none': v1('Without an animal, to try something out', { then: ({ press }) => press('animal none') }),
  'v1-animal-first': v1('No animal has run here yet', { world: (w) => { w.animals = [] } }),
  'v1-run-asks': v1('A press on Run before anybody has said which animal it is', { then: ({ press }) => press('run') }),
  'v1-worlds-above': v1('Another world, from above', { name: 'three-rooms', async then(hands) { Object.assign(at(hands), { picture: 'above', world: { entry: idOf('three-rooms'), name: 'blueRoom' } }) } }),
  'v1-world': v1('One of three worlds, as the animal comes into it', { name: 'day-to-night', then: (hands) => { at(hands).world = { entry: idOf('day-to-night'), name: hands.world.designs.find(({ file }) => file.startsWith('day'))!.worlds[2]! } } }),
  'v1-sizes': v1('Rewards of two sizes, in fifteen worlds', { name: 'radial-eight-arm' }),
  'v1-open-reward': v1('A reward that the task works out', { name: 's-winding' }),
  'v1-too-long': v1('The rig allows less than the experiment asks for: the animal would get nothing', { world: (w) => { w.rigFile = RIGS.tight } }),
  'v1-rest-no-valve': v1('A rig without a valve', { world: (w) => { w.rigFile = RIGS.withoutValve } }),
  'v1-rest-simulated': v1('The rig is only simulated', { world: (w) => { w.rigFile = RIGS.simulated } }),
  'v1-no-rig': v1('No rig file is chosen yet', { world: (w) => { w.rigFile = null } }),
  'v1-rig-broken': v1('The rig file has a mistake', { world: (w) => { w.rigFile = RIGS.broken } }),
  'v1-rig-mistakes': v1('What is wrong with the rig file, in full', { world: (w) => { w.rigFile = RIGS.broken }, then: ({ control }) => control.openProblems() }),
  'v1-rig-elsewhere': v1('The rig file of another PC: neither its port nor its disk is here', { world: (w) => { w.rigFile = RIGS.elsewhere } }),
  'v1-rig-menu': v1('Another rig file is chosen', { then: ({ press }) => press('rig') }),
  'v1-rig-elsewhere-chosen': v1('The same one, with the port and the folder that are chosen for this PC', { world: (w) => { w.rigFile = RIGS.elsewhere; Object.assign(w.choice, { ballPort: 'COM3', dataFolder: 'E:\\mice', waterOutput: 'Dev2/ao1' }) } }),
  'v1-port-menu': v1('Another port is chosen for the ball', { then: ({ press }) => press('own ballPort') }),
  'v1-ports-shared': v1('The port that is chosen for the ball is that of the valve', { world: (w) => { w.rigFile = RIGS.twoPorts; w.choice.ballPort = 'COM6' } }),
  'v1-rest-disk-full': v1('The disk has less room than a session needs', { world: (w) => { w.rigFile = RIGS.full } }),
  'v1-flush': v1('The line of the valve can be flushed before the first animal of a day', { then: ({ press }) => press('flush') }),
  'v1-flushing': v1('Water runs through it', { async then({ press }) { await press('flush'); await press('flush start') } }),
  'v1-flushed': v1('It is over', { world: w => flushed(w, 'done', ''), then: flush }),
  'v1-flush-too-long': v1('Longer than the rig file allows', { async then(hands) { await hands.press('flush'); await write('flush ms', '5000', hands); await hands.press('flush start') } }),
  'v1-flush-refused': v1('Another program has the valve', { world: w => flushed(w, 'refused', 'The valve does not answer: another program holds the port COM6. Close it there first.'), then: flush }),
  'v1-flush-open': v1('Nobody knows whether the valve has closed after it', { world: w => flushed(w, 'unresolved', 'Its device hangs.', true), then: flush }),
  'v1-black': v1('The screen of the animal is black since the last session', { world: (w) => { w.black = 2 } }),
  'v1-one-screen': v1('Only one screen', { world: (w) => { w.screens = SCREENS.one } }),
  'v1-mistake': v1('A mistake in its file', { name: OWN_FILE, world: withOwn({ problem: '/task/stateMachine/states/left/on: the event "enter:goalLeft" names no zone of the world "maze". Its zones are "leftEnd", "rightEnd" and "start".' }) }),
  'v1-gone': v1('Its file has been moved away', { name: OWN_FILE, world: withOwn({ problem: 'Its file is not there: D:\\experiments\\cue-shift.experiment.json', content: null, worlds: [], initialWorld: null }) }),
  'v1-more': v1('What one can do with one of one\u2019s own', { name: OWN_FILE, world: withOwn(), then: ({ press }) => press('more') }),
  'v1-added': v1('Two were dropped, and one that is not there', { world: (w) => { w.otherDesigns = ['cue-shift', 'odour-first'].map(name => ownDesign(w.designs[0]!, name)) }, async then(hands) {
    const dataTransfer = new DataTransfer()
    for (const name of ['cue-shift', 'odour-first', 'pilot-3']) dataTransfer.items.add(new File(['{}'], `${name}.experiment.json`))
    window.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
    for (let i = 0; i < 20; i++) await hands.settle()
  } }),
  'v1-saved': v1('The scene designer has saved one that is not on the list', { async then(hands) { hands.world.saveInDesigner(ownDesign(hands.world.designs[0]!, 'cue-shift')); for (let i = 0; i < 6; i++) await hands.settle() } }),
  'v1-sessions': v1('The sessions, with their animals', { then: ({ control }) => control.openList('sessions') }),
  'v1-rest-starting': started('Its rig runtime starts, about 1 s after the press', 0.6),
  'v1-failed-port': fails('The ball is not there', "arming failed: ball: could not open port 'COM3': FileNotFoundError(2, 'The system cannot find the file specified.', None, 2)"),
  'v1-failed-room': fails('The disk has less room than a session needs', 'arming failed: the data root E: data has 0.82 GB free, but a session at 250 samples per second writes about 1.300 GB per hour, and a session is armed only with room for 1 h of its data (1.30 GB)'),
  'v1-failed-frames': fails('The frames of the stimulus keep no time', 'the frame clock did not pass its self-test: 47 frames per second on a display of 60 Hz', 9.6),
  'v1-failed-experiment': fails('The stimulus window cannot show the experiment', 'the stimulus window cannot show the experiment: The image assets/wall.png could not be loaded', 4.4),
  'v1-look': { ...v1('A world of an experiment of v1 from outside', { name: 'three-rooms', then: ({ press }) => press('look') }), group: LOOK, look() {} },
  'v1-look-start': {
    ...v1('As the animal stands in another world', { name: 'day-to-night', async then(hands) {
      at(hands).world = { entry: idOf('day-to-night'), name: hands.world.designs.find(({ file }) => file.startsWith('day'))!.worlds[2]! }
      await hands.press('look')
    } }), group: LOOK, look: fromStart
  },
}
