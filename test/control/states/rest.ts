// The page of the experiments while no session is on it.
import type { V0SceneConfig } from '../../../src/compat/v0/config.ts'
import type { Added } from '../../../src/console/records.ts'
import type { OwnOfPc } from '../../../src/electron.d.ts'
import type { Hands, State } from '../state.ts'
import { clock } from '../standIn/clock.ts'
import { longNames, many, sparse } from '../standIn/experiments.ts'
import type { Experiment } from '../standIn/experiments.ts'
import { manyRecords, settingsOf, underLongNames } from '../standIn/records.ts'
import type { SessionRecord } from '../standIn/records.ts'
import { LOOKS, SCREENS } from '../standIn/rig.ts'
import type { World } from '../standIn/world.ts'
import { at, choose, END, ended, fromStart, LONG, LOOK, REST, REWARD } from './play.ts'
import { openPort } from './serial.ts'

/** The experiment that is chosen when nobody has chosen one, with something else about it */
const first = (more: Partial<Experiment>): State['world'] => (w) => { w.experiments = w.experiments.map((one, i) => i ? one : { ...one, ...more }) }
/** The picture is there. When the time goes on at once, the program gives up the images that it has not loaded by then */
const drawn = async ({ settle }: Hands): Promise<void> => { while (document.querySelector('.control [aria-busy="true"]')) await settle() }
const after = (what: State['then']): State['then'] => async (hands) => { await drawn(hands); await what!(hands) }
const mazeOf = (w: World, name: string) => w.mazes.find(one => one.name === name)!
/** The maze that was imported, by the id under which it is kept */
const imported = (w: World) => Object.values(w.scenes)[0] as { id: string, path: string, config: V0SceneConfig }
/** Somebody has paired it with an experiment */
const paired = (w: World, name = 'hallway04'): void => {
  const filename = `${name}_experiment.py`
  w.files[imported(w).id] = { name: filename, filename, type: 'python' }
}
const pair: State['then'] = ({ world, control: { view } }) => { view.chosen = { kind: 'experiment', id: imported(world).id } }
/** The lab two years on, with the maze of its arena among the shipped ones */
function lab(w: World): void {
  w.mazes.push({ name: 'SquareArena', config: imported(w).config, basePath: mazeOf(w, 'Zigzag').basePath, path: '' })
  Object.assign(w, { experiments: many(), records: manyRecords(), scenes: {} })
}
/** The Zigzag has two mistakes; without them */
const withoutMistakes = (config: V0SceneConfig): V0SceneConfig => JSON.parse(JSON.stringify(config).replace('rougness', 'roughness').replace('Stripes.jpg', 'Chess_Pattern.jpg'))
/** Lets go of files over the page */
async function drop({ settle }: Hands, ...files: Array<[name: string, text: string]>): Promise<void> {
  const dataTransfer = new DataTransfer()
  for (const [name, text] of files) dataTransfer.items.add(new File([text], name))
  window.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  for (let i = 0; i < 20; i++) await settle()
}
/** What is chosen for this PC in the place of what the files say */
const OWN = { ballPort: 'COM4', waterOutput: 'Dev2/ao1', dataFolder: 'E:\\mice' }
/** Somebody types it into the cell, and presses Enter */
export async function typeOwn({ press, settle }: Hands, what: OwnOfPc, another: string, text: string): Promise<void> {
  await press(`own ${what}`)
  await press(`menu ${another}`)
  await settle()
  const input = document.querySelector<HTMLInputElement>(`input[data-key="own ${what}"]`)!
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  for (let i = 0; i < 4; i++) await settle()
}
const lastOne = (more: Partial<SessionRecord>): State['world'] => (w) => { w.records = w.records.map((one, i) => i ? one : { ...one, ...more }) }

/** What somebody has said of what ran here: notes, a name that was wrong, and three that are put away */
function written(w: World): void {
  const added: Record<number, Added> = {
    0: { note: 'Spout moved 1 mm closer' }, 1: { animal: 'M0417' }, 4: { note: 'Did not want to run after trial 60. Weighed again at the end: 23.1 g, and the spout was dry on the left side' }, 2: { note: 'Tried the new sky' }, 6: { isArchived: true }, 9: { isArchived: true, note: 'Without the box' }, 11: { isArchived: true }
  }
  w.records = w.records.map((one, i) => ({ ...one, ...i % 3 === 1 && { animal: i === 1 ? 'M0471' : 'M0409' }, ...added[i] && { added: added[i] } }))
}
function choose3({ rest: { sessions: { state, shown } } }: Hands['control']): void { state.chosen = new Set(shown.value.slice(1, 4).map(({ sessionId }) => sessionId)) }
/** All rehearsals are chosen, and somebody has pressed Delete, and then on the answer */
async function discard({ control, settle, press, world }: Hands, isSure: boolean): Promise<void> {
  const { rest: { sessions } } = control
  control.openList('sessions')
  await settle()
  sessions.state.asked = sessions.shown.value.filter(({ isRehearsal }) => isRehearsal).slice(0, isSure ? 3 : 1).map(({ sessionId }) => sessionId)
  await settle()
  if (!isSure) return
  void sessions.discard()
  for (let i = 0; i < 20 && !sessions.state.news; i++) { clock.advanceTo(clock.now() + 20); await settle() }
}

const AT_REST: Record<string, State> = {
  'idle': { group: 'At rest', words: 'Nothing running: the last experiment is up again, and the page asks which animal is next' },
  'ready': { group: 'At rest', words: 'Somebody has said which animal is next: everything is ready' },
  'animal-none': { group: 'At rest', words: 'Without an animal, to try something out', then: ({ press }) => press('animal none') },
  'two-screens': { group: 'At rest', words: 'Two different screens', world: (w) => { w.screens = SCREENS.different } },
  'two-alike': { group: 'At rest', words: 'Two screens of one name: they are told apart by where they stand', then: ({ hover }) => hover('screen 1') },
  'one-screen': { group: 'At rest', words: 'Only one screen: the stimulus will cover this window', world: (w) => { w.screens = SCREENS.one } },
  'screen-1': { group: 'At rest', words: 'Two screens, but this window\u2019s own is chosen', world: (w) => { w.chosenScreen = 1 } },
  'screen-fast': { group: 'At rest', words: 'The screen of the stimulus does not run at 60 Hz', world: (w) => { w.screens = SCREENS.alike.map((one, i) => i ? { ...one, displayFrequency: 144 } : one) } },
  'rest-from-above': { group: 'At rest', words: 'The maze from above, with its lengths', then: (hands) => { at(hands).picture = 'above' } },
  'port-missing': { group: 'At rest', words: 'A look at the rig says that the port is not there: it is not called Ready', world: (w) => { w.rig = LOOKS.moved } },
  'disk-missing': { group: 'At rest', words: 'The data cannot be written', world: (w) => { w.rig = { ...LOOKS.good, canWrite: false } } },
  'disk-missing-chosen': { group: 'At rest', words: 'Another folder is chosen for this PC: the data can be written', world: (w) => { w.rig = { ...LOOKS.good, canWrite: false }; w.choice.dataFolder = 'E:\\mice' } },
  'port-menu': { group: 'At rest', words: 'Another port is chosen: those that Windows has', world: (w) => { w.rig = LOOKS.moved }, then: after(({ press }) => press('own ballPort')) },
  'port-typed': { group: 'At rest', words: 'A port that is not in the list of Windows is typed, and is none', world: (w) => { w.rig = LOOKS.moved }, then: after(hands => typeOwn(hands, 'ballPort', 'Another port', 'COM 12')) },
  'own-chosen': { group: 'At rest', words: 'Port, output and folder are chosen for this PC, and marked: the file has others', world: (w) => { Object.assign(w.choice, OWN); w.rig = LOOKS.moved } },
  'own-menu': { group: 'At rest', words: 'The way back to what the file says', world: (w) => { Object.assign(w.choice, OWN); w.rig = LOOKS.moved }, then: after(({ press }) => press('own dataFolder')) },
  'own-long-folder': { group: 'At rest', words: 'A folder with a long path leaves no room for the mark', world: (w) => { w.choice.dataFolder = 'E:\\imaging\\2026\\hallway cohort 3\\behaviour' } },
  'output-typed': { group: 'At rest', words: 'Another output for the valve is typed', then: after(hands => typeOwn(hands, 'waterOutput', 'Another output', 'Dev2/port0')) },
  'own-passed-by': { group: 'At rest', words: 'What is chosen for this PC does not count for an experiment with code of its own', world: (w) => { Object.assign(w.choice, OWN); w.rig = LOOKS.moved; w.experiments = [...w.experiments, sparse()] }, ...choose('experiment', 'open_field_video') },
  'other-settings': { group: 'At rest', words: 'The last session ended with other settings than the file has', world: lastOne({ settings: settingsOf({ [REWARD]: 30, [END]: 60 }) }) },
  'settings-taken': { group: 'At rest', words: 'The next one is to begin with those settings', world: lastOne({ settings: settingsOf({ [REWARD]: 30, [END]: 60 }) }), then: ({ press }) => press('act start-last') },
  'rest-valve-open': { group: 'At rest', words: 'The last session could not close the valve: nothing else is offered', then: after(ended(LONG, { faults: { openFrom: LONG - 6 } }, ({ control }) => control.closeLast()).then) },
  'rest-water-shut': { group: 'At rest', words: 'Somebody has shut off the water by hand', then: (hands) => { at(hands).waterShutAt = REST - 26 * 60_000 } },
  'never-run': { group: 'At rest', words: 'An experiment that never ran here', world: (w) => { const zigzag = mazeOf(w, 'Zigzag'); zigzag.config = withoutMistakes(zigzag.config) }, ...choose('experiment', 'zigzag') },
  'never-any': { group: 'At rest', words: 'The first start of the program: nothing has run at all', world: (w) => { Object.assign(w, { records: [], animals: [] }) } },
  'changed-since': { group: 'At rest', words: 'Changed since its rehearsal', ...choose('experiment', 'two_rewards') },
  'maze-problems': { group: 'At rest', words: 'An experiment whose maze has two problems', ...choose('experiment', 'zigzag') },
  'problems': { group: 'At rest', words: 'The problems, each with its number at the place', async then(hands) { await choose('experiment', 'zigzag').then!(hands); await hands.settle(); await hands.control.openProblems() } },
  'missing-maze': { group: 'At rest', words: 'An experiment whose maze is not there', ...choose('experiment', 'tmaze') },
  'no-maze': { group: 'At rest', words: 'An experiment that names no maze', world: first({ maze: '' }) },
  'missing-sky': { group: 'At rest', words: 'The image of the sky is not there: no session begins without it', world: (w) => { mazeOf(w, 'Hallway02').config.skybox = 'assets/evening_road_02.exr' }, ...choose('experiment', 'hallway02') },
  'mistake': { group: 'At rest', words: 'A mistake in the experiment\u2019s file: it could not start', world: first({ mistake: 'NameError in hallway04_experiment.py, line 24: name \'REWARD_MS\' is not defined' }) },
  'nothing-known': { group: 'At rest', words: 'An experiment of which the backend cannot say much, and which cannot be rehearsed', world: (w) => {
    const told = { port: null, output: null, reward: { ms: null, variable: true }, folder: { path: null, isThere: null, canWrite: null, freeBytes: null } }
    w.experiments = [...w.experiments, { ...sparse(), told }]
  }, ...choose('experiment', 'open_field_video') },
  'unused-maze': { group: 'At rest', words: 'A maze that no experiment uses', async then(hands) { await choose('maze', 'Hallway_fog').then!(hands); at(hands).open = ['maze'] } },
  'imported': { group: 'At rest', words: 'A maze that was imported by hand, with what can be done to it', async then(hands) { Object.assign(at(hands), { chosen: { kind: 'maze', id: imported(hands.world).id }, open: ['maze'] }); await hands.settle(); await hands.press('more') } },
  'pair': { group: 'At rest', words: 'An experiment in a maze that it was not written for', world: w => paired(w), then: pair },
  'pair-outdated': { group: 'At rest', words: 'Somebody has edited the file of the imported maze since: the new version is offered', world: (w) => {
    const { path, config } = imported(w)
    paired(w)
    w.edited[path] = { ...config, objects: config.objects!.slice(1) }
  }, then: pair },
  'pair-lost': { group: 'At rest', words: 'A pair whose experiment is not there any more', world: w => paired(w, 'arena_forage'), then: pair },
  'chosen-gone': { group: 'At rest', words: 'What was chosen is not on the list any more', world: w => paired(w), async then(hands) {
    await pair!(hands)
    await hands.settle()
    Object.assign(hands.world, { scenes: {}, files: {} })
    window.dispatchEvent(new Event('focus'))
    for (let i = 0; i < 20; i++) await hands.settle()
  } },
  'examples-open': { group: 'At rest', words: 'The scenes in code, one of them chosen', async then(hands) { await choose('example', 'scene1').then!(hands); at(hands).open = ['example'] } },
  'import-failed': { group: 'At rest', words: 'A maze file that cannot be read', async then({ press }) { await press('add-menu'); await press('menu Import a maze') } },
  'import-many': { group: 'At rest', words: 'Several files dropped, two of them wrong', then: hands => drop(hands,
    ['Hallway06.json', '{ "name": "Hallway06", "objects": [\n'], ['Zigzag.json', JSON.stringify(withoutMistakes(mazeOf(hands.world, 'Zigzag').config))], ['TMaze.json', JSON.stringify(hands.world.outside[0]!.config)], ['notes.txt', 'Spout cleaned']) },
  'pair-made': { group: 'At rest', words: 'A maze has just been paired: that can be taken back', async then(hands) { Object.assign(at(hands), { chosen: { kind: 'maze', id: imported(hands.world).id }, open: ['maze'] }); await hands.press('pair'); await hands.press('menu hallway01') } },
  'lists-damaged': { group: 'At rest', words: 'The program found a file of its own damaged', world: (w) => { w.damages = ['sessions.json was damaged. A new one was begun; the old one is kept as sessions.damaged-20261224.json.'] } },
  'port-taken': { group: 'At rest', words: 'The serial monitor still has the port', then: after(openPort(null, (hands) => { at(hands).page = 'experiments' }).then) },
  'sessions': { group: 'At rest', words: 'What ran here, with what went wrong and the way to each data file', then: ({ control }) => control.openList('sessions') },
  'sessions-many': { group: 'At rest', words: 'What ran here in ten years, some of which nobody has ended', world: (w) => {
    const all = manyRecords()
    w.records = Array.from({ length: 4000 }, (_, i): SessionRecord => {
      const one = all[i % all.length]!, by = i % 11 === 4 ? { endedBy: 'window' as const } : i % 17 === 9 ? { endedBy: null } : i % 23 === 14 ? { sawEnd: false } : {}
      return { ...one, sessionId: `${one.sessionId}-${i}`, startedAt: one.startedAt - 40 * 864e5 * Math.floor(i / all.length), endedAt: one.endedAt - 40 * 864e5 * Math.floor(i / all.length), ...by }
    })
  }, then: ({ control }) => control.openList('sessions') },
  'sessions-notes': { group: 'At rest', words: 'Notes, and an animal whose name somebody has corrected', world: written, then: ({ control }) => control.openList('sessions') },
  'sessions-archived': { group: 'At rest', words: 'Those that are put away', world: written, async then({ control, settle, press }) { control.openList('sessions'); await settle(); await press('archived') } },
  'sessions-chosen': { group: 'At rest', words: 'Several are chosen', world: written, async then({ control, settle }) { control.openList('sessions'); await settle(); choose3(control) } },
  'sessions-ask': { group: 'At rest', words: 'It is asked whether a rehearsal is to be deleted', world: written, then: hands => discard(hands, false) },
  'sessions-deleted': { group: 'At rest', words: 'Rehearsals were deleted; of one the recycle bin did not take the file', world: (w) => { written(w); w.heldFiles = ['200912.txt'] }, then: hands => discard(hands, true) },
  'sessions-typing': { group: 'At rest', words: 'A note is being written', world: written, async then({ control, settle }) { control.openList('sessions'); await settle(); control.rest.sessions.state.typing = { sessionId: control.rest.sessions.shown.value[1]!.sessionId, what: 'note' } } },
  'sessions-none': { group: 'At rest', words: 'Nothing has run yet', world: (w) => { w.records = [] }, then: ({ control }) => control.openList('sessions') },
  'many': { group: 'At rest', words: '30 experiments', world: lab },
  'many-long-names': { group: 'At rest', words: '30 experiments, some with names that differ only at their end', world: (w) => { lab(w); w.experiments = longNames(w.experiments); w.records = underLongNames(manyRecords()) } },
  'many-search': { group: 'At rest', words: '30 experiments, looking for one', world: lab, async then(hands) { at(hands).query = 'arena'; await hands.focus('find') } },
  'keys': { group: 'At rest', words: 'The list of the keys', then: ({ control }) => { control.isKeyListOpen.value = true } },
  'no-backend': { group: 'At rest', words: 'The backend does not answer', world: (w) => { w.backend.isUp = false }, then: after(() => { clock.advanceTo(REST + 12_000); clock.set(REST) }) },
  'empty': { group: 'At rest', words: 'No experiment yet', world: (w) => { w.experiments = []; w.records = [] } },
  'empty-valve-open': { group: 'At rest', words: 'Without any experiment left, but the last session could not close the valve', world: (w) => { w.experiments = [] }, then: (hands) => { at(hands).valveOpen = true } },
  'not-read': { group: 'At rest', words: 'The folders have not answered yet: nothing is said of what is in them', world: (w) => { w.electron.getLibrary = () => new Promise(() => {}) } },
  'look': { group: LOOK, words: 'A maze from outside', then: ({ press }) => press('look'), look() {} },
  'look-start': { group: LOOK, words: 'At the start', async then(hands) { await choose('experiment', 'l_corridor').then!(hands); await hands.press('look') }, look: fromStart },
}

/** Of these the page asks which animal is next. In the others somebody has said it today: what they are about is something else */
const ASKS = ['idle', 'animal-none', 'never-any'], SAID = { day: new Date(REST).toDateString(), isNobody: false, values: { id: 'M0417', sex: 'female', birth: '2026-08-31', weight_g: '23.4' } }
export const REST_STATES = Object.fromEntries(Object.entries(AT_REST).map(([name, state]): [string, State] => [name, ASKS.includes(name) ? state : {
  ...state, async world(w) { w.typed = SAID; await state.world?.(w) }
}]))
