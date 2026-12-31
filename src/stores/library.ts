/**
 * The experiments and mazes of this PC as the pages of the control window list them, what has run of them, and
 * what a person does with the list. The session that runs is in src/stores/session.js.
 *
 *   const library = useLibraryStore()
 *   library.open()     // once, in the control window, whatever page it shows, beside session.connect()
 *
 *   <li v-for="entry in library.entries" :key="entry.id">
 *     {{ entry.name }} in {{ entry.maze?.name }}, {{ entry.maze?.floor }}
 *     <button :disabled="!!entry.problem" :title="entry.problem" @click="library.start(entry.id)">Run</button>
 *
 * What it holds. src/console/entries.ts has the fields of an Entry, a Maze and an Experiment, and
 * src/console/records.ts those of a SessionRecord:
 *
 *   isLoaded         false until the files have been read once: before, nobody knows whether there is an experiment
 *   entries          each experiment with the maze that it names, and behind it the pairs that a person has made of it;
 *                    then the experiments of v1, which are files of the scene designer
 *   mazes            those that no entry uses, the shipped ones first
 *   experiments      the files, to choose one for a maze
 *   records          the past sessions and rehearsals, the newest first, without the one that runs, and with what a
 *                    person has said of them. That of an entry has its id as `entry` and its file as `experiment`. Those
 *                    that are put away are among them: what ran last is what ran last
 *   warnings         sentences: what could not be read or kept, for the page to show as long as they are here
 *   lastChange       in words what undo() would take back; '' if there is nothing
 *
 *   entry.design     of an experiment of v1 the path of its file, its text and its worlds; null for one of v0.3. It has
 *                    no maze, nothing about it is unknown for a moment, and it needs a rig file to run (getRig,
 *                    electron/preload.cjs), of which the list knows nothing
 *   entry.problem    why it cannot run, in words: its maze is not there, or a file cannot be read
 *   entry.problems   what the check of its maze says; entry.errors is how many of it are errors. It can run all the
 *                    same. null, as maze.floor is '', until the maze has been looked at, a moment after the list
 *   entry.lastRun    the record of its last session, with the settings with which that ended; entry.lastRehearsal
 *                    that of its last rehearsal, and entry.changedSince what is different now: 'The maze has changed'
 *   maze.config      the maze as createLiveView() and planOf() take it: the same object as long as it is the same
 *                    maze, and never reactive
 *
 * Entries and mazes are new objects after every look, so a page remembers their ids.
 *
 * What a person does. Everything is read again before, and the lists are new when it resolves. None of it throws:
 *
 *   start(id, { rehearsal, settings, subject })   opens the window of an entry, for a session or a rehearsal:
 *                    { isOpen, why }. It refuses what the list did not show, such as another maze that the file names by
 *                    now. `settings`, { NAME: value }, hold from the first trial on; left out or empty, those of the
 *                    experiment's file do. `subject` is what was said of the animal of a session, or null. For an
 *                    experiment of v1 it resolves once the session or the rehearsal runs, or with what has kept it from
 *                    that. Its settings are by the ids of their variables, and it has a `hash`, that of the file as the
 *                    page shows it, and for a session `allowFailedClock`: see openScene in electron/preload.cjs. `isWanted`
 *                    is asked before the window opens: the answer would come only once it runs, and somebody may have given
 *                    it up
 *   importMaze()     asks for a file. importFiles(files) takes those of a drop, or of an <input> in a browser. Both
 *                    resolve to a list with an Imported for each file, which is empty if none was chosen. For a drop
 *                    the page calls preventDefault() on dragover and drop, or the window shows the file instead
 *   pair(maze.id, experiment.file, entry.id)   makes an entry of the two: { isDone, why, id }, with the id of the
 *                    entry. The third is a pair whose place it takes, to give it another experiment or a new version
 *                    of its maze
 *   addDesigns(paths)   puts experiments of v1 on the list, by the paths of their files: { ids, refused: [{ file, why }],
 *                    isChange }, with the ids of all that are on it then, and whether one of them was not before
 *   remove(id)       takes a pair, an imported maze or an added experiment of v1 off the list: { isDone, why }. The maze
 *                    of a pair stays, without an experiment, and no file is touched
 *   undo()           takes the last pair(), addDesigns() or remove() back: { isDone, why }
 *   mark(sessionId, mark)   adds to a record what the page has noticed, { tone: 'warned' | 'bad', text }, or null if it
 *                    has noticed nothing. It resolves when the record is on the disk
 *   say(sessionIds, { note, animal, isArchived })   adds to records what a person says of them; '' and false take it
 *                    back. Resolves to '' when it is on the disk, else to why not
 *   discard(sessionIds)   deletes rehearsals, with their files, which go to the recycle bin: a list of { sessionId,
 *                    isGone, files, why }, where `files` is how many went there and `why` says what is still where it was
 *   look()           reads everything again but the records, which nobody else changes, as it happens by itself when the
 *                    window gets the focus and when the scene designer has added a maze
 *
 * Importing. A maze of v0.3 is one maze, and an experiment of the scene designer one for each of its worlds. A file
 * that cannot be taken says why, and where. A maze that is on the list already is not added again. Another one of the
 * same name is: it does not take the place of the first by itself, because an experiment would then run in a maze
 * that nobody has chosen for it. Imported mazes with the same name have the time of their import behind it, and the
 * words of the import say what still runs in the first. The images of a maze stay in its folder; those beside a file
 * that was dropped are copied.
 *
 * Records are made here, of the state of session.js: when a session begins to run, every minute, and when it ends.
 * So there is one, too, of a session whose end nobody knows, because it was lost or no window was open; its sawEnd is
 * false.
 */
import { computed, markRaw, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { createShelf, entriesOf, keyOf, PAIR } from '@/console/entries.ts'
import type { Facts, Library, Maze, Shelf, Stored, StoredFile, StoredScene } from '@/console/entries.ts'
import { floorOf, imagesThere, lacksImages, mazesOf, ownImages, problemsOf } from '@/console/mazes.ts'
import type { MazesOfFile, MazeSource } from '@/console/mazes.ts'
import { readAdded, readRecords, recordOf, withAdded } from '@/console/records.ts'
import type { Added, Mark, Origin, SessionRecord } from '@/console/records.ts'
import { fileOf, listed } from '@/console/words.ts'
import type { SessionStatus } from '@/console/sessionLink.js'
import type { Subject } from '@/electron.d.ts'
import { storageService } from '@/storage.js'
import { useSessionStore } from '@/stores/session.js'

/** What has become of a file that was chosen or dropped */
export interface Imported {
  /** Its name */
  file: string
  /** The ids of its mazes on the list, the one to show first. One that was there before may be the maze of an entry */
  mazes: string[]
  /** Why nothing of it is on the list, in words; '' if it is */
  why: string
  /** What else there is to say: that a maze was on the list before, or that another one has the same name */
  words: string
  /** What a session does not show of an experiment of the scene designer, or shows otherwise: sentences */
  notes: string[]
}
export interface Done { isDone: boolean, why: string }
/** What has become of a rehearsal that was to be deleted */
export interface Discarded { sessionId: string, isGone: boolean, files: number, why: string }

/** What it uses of window.electron (electron/preload.cjs). In a browser there is nothing of it */
interface Electron {
  getLibrary(): Promise<Library>
  getSessionRecords(): Promise<unknown>
  keepSessionRecord(record: SessionRecord): Promise<boolean | null>
  addToSessionRecords(ids: string[], what: Added): Promise<boolean>
  discardRehearsals(ids: string[]): Promise<Discarded[] | null>
  getStoreProblems(): Promise<string[] | null>
  openScene(id: string, scene: object): Promise<{ isOpen: boolean, why: string }>
  shownScene(): Promise<{ id: string, experimentFile: string, design?: { hash: string } | null } | null>
  addDesign(path: string): Promise<Done | null>
  removeDesign(path: string): Promise<Done | null>
  selectMazeFile(): Promise<{ name: string, path: string, basePath: string, content: string } | null>
  designer: {
    pathOfDropped(file: File): string
    readAsset(file: string, image: string):
      Promise<{ ok: true, value: { bytes: Uint8Array } } | { ok: false, error: string }>
  }
}
const electron = () => (window as unknown as { electron?: Partial<Electron> }).electron ?? {}

/** Without what Electron puts in front of an error of its main process */
const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')

/** A store by its ids only: an object also has what every object inherits, such as `constructor` */
const byId = <T>(kept: Stored<T>): Stored<T> => Object.assign(Object.create(null), kept)

/** Does one thing after the other, so that a look that comes back late overwrites nothing that was done meanwhile */
function createQueue() {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(work: () => Promise<T>): Promise<T> => {
    const own = last.then(work)
    last = own.catch(() => {})
    return own
  }
}

const TROUBLES = {
  library: 'The experiments and the mazes of public/mazes cannot be read now',
  imported: 'The list of the imported mazes cannot be read now',
  records: 'The records of the past sessions cannot be read now',
  record: 'The record of a session is not on the disk yet'
}
type Part = keyof typeof TROUBLES

/** A scene and the experiment chosen for it as they are to be stored; null for what goes. Or whether an experiment of v1
 *  is to be on the list: then the id is its path */
interface Change { id: string, scene?: StoredScene | null, file?: StoredFile | null, isListed?: boolean }

/** Whether a session is of this file: the rig runtime calls an experiment by the name of its file without its ending */
const isOf = (file: string, experiment: string) => file === experiment || file === `${experiment}.experiment.json`

/** How often the record of a session that runs is renewed. So much of it is lost if the PC goes down */
const RENEWED_MS = 60_000

export const useLibraryStore = defineStore('library', () => {
  const session = useSessionStore()
  const inTurn = createQueue() // whatever reads or changes the lists
  const isLoaded = ref(false)
  const shelf = shallowRef<Shelf>({ experiments: [], mazes: [], pairs: [], designs: [], scenesOf: new Map(), copyOf: new Map() })
  const facts = shallowRef<ReadonlyMap<string, Facts>>(new Map())
  const kept = shallowRef<SessionRecord[]>([]) // as the program writes them, with the one of the session that runs
  const added = shallowRef<ReadonlyMap<string, Added>>(new Map()) // by a person, to those of these sessions
  const troubles = shallowRef<Partial<Record<Part, string>>>({})
  const damages = shallowRef<string[]>([])
  const lastChange = ref('')

  const running = computed(() => ['starting', 'running'].includes(session.state) ? session.status!.sessionId : '')
  const records = computed(() => kept.value.filter(({ sessionId }) => sessionId !== running.value).map(one => withAdded(one, added.value.get(one.sessionId))))
  const list = computed(() => entriesOf(shelf.value, facts.value, records.value))
  const entries = computed(() => list.value.entries)
  const mazes = computed(() => list.value.mazes)
  const experiments = computed(() => shelf.value.experiments)
  const warnings = computed(() => [
    ...damages.value, ...(Object.keys(TROUBLES) as Part[]).flatMap(part => troubles.value[part] ?? [])
  ])

  function tell(part: Part, error?: unknown) {
    const { [part]: before, ...others } = troubles.value
    const words = error === undefined ? '' : [TROUBLES[part], wordsOf(error)].filter(Boolean).join(': ')
    if (words !== (before ?? '')) troubles.value = words ? { ...others, [part]: words } : others
  }

  // ---- reading ----

  const sort = createShelf()
  /** What was read last */
  let stored = {
    library: { experiments: [], mazes: [] } as Library,
    scenes: {} as Stored<StoredScene>,
    files: {} as Stored<StoredFile>
  }

  /** What does not answer now is not empty: it stays as it was, and the page has words for it */
  async function ask<T>(part: Part, question: () => Promise<T | null> | undefined, before: T): Promise<T> {
    try {
      const answer = await question()
      tell(part)
      return answer ?? before
    } catch (error) {
      tell(part, error)
      return before
    }
  }

  /** This window alone changes the records: once it has read them it knows them, however many there are */
  let knowsRecords = false
  async function readRecordsOnce(): Promise<void> {
    if (knowsRecords) return
    const past = await ask<unknown>('records', () => electron().getSessionRecords?.(), null)
    if (troubles.value.records) return
    knowsRecords = true
    // One that was made while the answer was on its way is not in it
    if (past) kept.value = newestFirst([...made.values(), ...readRecords(past).filter(({ sessionId }) => !made.has(sessionId))])
    if (past) added.value = readAdded(past)
  }

  async function readAll(): Promise<void> {
    await Promise.all([...unkept].map(sessionId => keep(made.get(sessionId)!)))
    const [library, [scenes, files], broken] = await Promise.all([
      ask('library', () => electron().getLibrary?.(), stored.library),
      ask('imported', async () => {
        const [scenes, files] = await Promise.all([
          storageService.getStoredScenes(), storageService.getStoredControlFiles()
        ])
        return [byId<StoredScene>(scenes), byId<StoredFile>(files)] as const
      }, [stored.scenes, stored.files] as const),
      Promise.resolve(electron().getStoreProblems?.()).catch(() => null),
      readRecordsOnce()
    ])
    damages.value = broken ?? damages.value
    try {
      const sorted = await sort(library, scenes, files)
      // Vue would make every object of every maze reactive as soon as a page holds an entry in a ref
      for (const { config } of mazesOn(sorted)) if (config) markRaw(config)
      shelf.value = sorted
      stored = { library, scenes, files }
    } catch (error) {
      tell('library', error)
    }
    isLoaded.value ||= !troubles.value.library
    examine()
  }
  const mazesOn = ({ mazes, pairs }: Shelf): Maze[] => [...mazes, ...pairs.map(({ maze }) => maze)]
  const newestFirst = (all: SessionRecord[]) => all.sort((a, b) => b.startedAt - a.startedAt)

  let next: Promise<void> | null = null // one look that has not begun yet is enough for all who ask
  function look(): Promise<void> {
    next ??= inTurn(() => {
      next = null
      return readAll()
    })
    return next
  }

  // ---- the floors of the mazes, and what is wrong with them ----

  const examined = new Map<string, Facts>(), lacking = new Set<string>(), underWay = new Set<string>()
  let telling: ReturnType<typeof setTimeout> | null = null

  /** Looks at each maze that is new or lacks an image, in a task of its own: the check of a large one takes a while */
  function examine() {
    for (const maze of mazesOn(shelf.value)) {
      const { config, problem, isImported } = maze, key = keyOf(maze)
      if (!config || problem || underWay.has(key) || (examined.has(key) && !lacking.has(key))) continue
      underWay.add(key)
      imagesThere(config).then(there => setTimeout(() => {
        underWay.delete(key)
        examined.set(key, { floor: floorOf(config), problems: problemsOf(config, there, isImported) })
        if (lacksImages(config, there)) lacking.add(key)
        else lacking.delete(key)
        // Several at once, or the page would draw its list anew for every maze
        telling ??= setTimeout(() => {
          telling = null
          facts.value = new Map(examined)
        }, 50)
      }))
    }
  }

  // ---- changing the list ----

  let undoing: Change[] = []

  let newest = 0
  /** The id of a new scene has the time, by which the list tells mazes of one name apart. None is given twice */
  function newId(): string {
    do newest = Math.max(Date.now(), newest + 1)
    while (stored.scenes[`${PAIR}${newest}`])
    return `${PAIR}${newest}`
  }

  async function put({ id, scene, file, isListed }: Change): Promise<void> {
    if (isListed !== undefined) {
      const done = await (isListed ? electron().addDesign : electron().removeDesign)!(id)
      if (!done?.isDone) throw new Error(done?.why.replace(/\.$/, '') ?? 'only the control window can do that')
    }
    const isKept = [
      // Under the id that it had: a damaged one may name another, or none
      scene ? await storageService.storeScene({ ...scene, id }) : true,
      file ? await storageService.storeControlFile(id, file) : true,
      file === null ? await storageService.deleteControlFile(id) : true,
      scene === null ? await storageService.deleteScene(id) : true
    ]
    if (!isKept.every(Boolean)) throw new Error('the disk did not take it')
  }

  /** Stores changes in their order, and gives what takes them back. If one fails, all is put back as it was */
  async function store(changes: readonly Change[]): Promise<{ why: string, asItWas: Change[] }> {
    const asItWas = changes.map(({ id, scene, file, isListed }): Change => ({
      id,
      ...(isListed !== undefined && { isListed: shelf.value.designs.some(({ path }) => path === id) }),
      ...(scene !== undefined && { scene: stored.scenes[id] ?? null }),
      ...(file !== undefined && { file: stored.files[id] ?? null })
    }))
    for (const [i, change] of changes.entries()) {
      try {
        await put(change)
      } catch (error) {
        for (const old of asItWas.slice(0, i + 1)) await put(old).catch(() => {})
        return { why: `The list could not be changed: ${wordsOf(error)}.`, asItWas }
      }
    }
    return { why: '', asItWas }
  }

  const whatIsUnread = () => troubles.value.library ?? troubles.value.imported

  /** Changes the list as `plan` says, which looks at it as it is now. Tells why not, or '' */
  function change(plan: () => { changes: Change[], words: string } | { why: string }): Promise<string> {
    return inTurn(async () => {
      await readAll()
      const unread = whatIsUnread(), wanted = unread ? { why: unread } : plan()
      if ('why' in wanted) return wanted.why
      const { why, asItWas } = await store(wanted.changes)
      if (!why) {
        undoing = asItWas
        lastChange.value = wanted.words
      }
      await readAll()
      return why
    })
  }

  const nameOf = (file: string) => experiments.value.find(one => one.file === file)?.name ?? file
  /** Of some mazes 'hallway04 and probe still run', or '' */
  const whoRuns = (ids: string[], how = '') => {
    const names = entries.value.filter(({ maze }) => maze && ids.includes(maze.id)).map(({ name }) => name)
    return names.length ? `${names.join(' and ')} ${how}${names.length > 1 ? 'run' : 'runs'}` : ''
  }
  /** A maze of public/mazes needs no scene but for the pair */
  const without = (scenes: readonly string[], { isImported }: Maze): Change[] =>
    scenes.map(id => ({ id, file: null, ...(!isImported && { scene: null }) }))

  async function pair(mazeId: string, file: string, insteadOf = ''): Promise<Done & { id: string }> {
    let id = ''
    const why = await change(() => {
      const maze = shelf.value.mazes.find(one => one.id === mazeId)
      const experiment = experiments.value.find(one => one.file === file)
      const old = shelf.value.pairs.find(one => one.id === insteadOf)
      if (!maze) return { why: 'This maze is no longer on the list.' }
      if (!maze.config || maze.problem) return { why: maze.problem }
      if (!experiment) return { why: `There is no file ${file} in the folder experiments.` }
      if (!experiment.hash) return { why: experiment.problem }
      if (insteadOf && !old) return { why: 'The pair whose place this one was to take is no longer on the list.' }
      const words = `${experiment.name} runs in ${maze.name}`
      const same = [mazeId, shelf.value.copyOf.get(mazeId)]
      const known = entries.value.find(entry => entry.file === file && entry.maze && same.includes(entry.maze.id))
      if (known) {
        id = known.id
        return { why: `${words} already.` }
      }
      // In the scene that holds the maze, unless that is there for another experiment
      const its = old?.maze.id === mazeId ? old.scenes
        : (shelf.value.scenesOf.get(mazeId) ?? []).filter(one => one.startsWith(PAIR) && !stored.files[one])
      const [there] = its, { config, path, isImported } = maze
      id = there ?? newId()
      const scene: StoredScene = { id, config, ...(path && { path }), ...(!isImported && { shipped: mazeId }) }
      const added: Change = { id, ...(!there && { scene }), file: { name: file, filename: file, type: 'python' } }
      return {
        changes: [added, ...old ? without(old.scenes.filter(one => one !== id), old.maze) : []],
        words: old ? `${words}, in the place of ${nameOf(old.file)} in ${old.maze.name}` : words
      }
    })
    return { isDone: !why, why, id }
  }

  /** One file that cannot be read keeps none of the others off the list. What takes the step back takes off those that were not on it */
  async function addDesigns(paths: readonly string[]): Promise<{ ids: string[], refused: Array<{ file: string, why: string }>, isChange: boolean }> {
    return inTurn(async () => {
      await readAll()
      const isIn = (path: string) => shelf.value.designs.find(one => one.path.toLowerCase() === path.toLowerCase())
      const refused: Array<{ file: string, why: string }> = [], added: string[] = []
      for (const path of new Set(paths)) {
        if (isIn(path)) continue
        try {
          await put({ id: path, isListed: true })
          added.push(path)
        } catch (error) {
          refused.push({ file: fileOf(path), why: `${wordsOf(error)}.` })
        }
      }
      if (added.length) {
        undoing = added.map(id => ({ id, isListed: false }))
        lastChange.value = `${listed(added.map(fileOf))} ${added.length > 1 ? 'are' : 'is'} on the list`
        await readAll()
      }
      const ids = paths.flatMap(path => entries.value.find(({ design }) => design && design.path === isIn(path)?.path)?.id ?? [])
      return { ids: [...new Set(ids)], refused, isChange: added.length > 0 }
    })
  }

  async function remove(id: string): Promise<Done> {
    // The maze of a pair can have its id: a second press on the pair must not take the maze that it leaves
    const isMaze = mazes.value.some(one => one.id === id)
    const why = await change(() => {
      const entry = isMaze ? undefined : entries.value.find(one => one.id === id)
      const maze = isMaze ? mazes.value.find(one => one.id === id) : undefined
      if (entry?.design && !entry.design.isShipped) {
        return { changes: [{ id: entry.design.path, isListed: false }], words: `${entry.name} is off the list` }
      }
      if (entry?.isPair) {
        const its = shelf.value.pairs.find(one => one.id === id)!
        return { changes: without(its.scenes, its.maze), words: `${entry.name} no longer runs in ${its.maze.name}` }
      }
      if (maze?.isImported) {
        const scenes = shelf.value.scenesOf.get(id)!
        return {
          changes: scenes.map(one => ({ id: one, scene: null, ...(stored.files[one] && { file: null }) })),
          words: `${maze.name} is off the list`
        }
      }
      const folder = !entry ? 'public/mazes' : entry.design ? 'public/experiments' : 'experiments'
      const name = entry?.name ?? maze?.name, users = whoRuns([id])
      return {
        why: name ? `${name} is on the list as long as its file is in the folder ${folder}.`
          : users ? `${users} in this maze: take that off the list first.` : 'It is no longer on the list.'
      }
    })
    return { isDone: !why, why }
  }

  async function undo(): Promise<Done> {
    const why = await inTurn(async () => {
      if (!undoing.length) return 'There is nothing to take back.'
      const { why } = await store(undoing)
      if (!why) {
        undoing = []
        lastChange.value = ''
      }
      await readAll()
      return why
    })
    return { isDone: !why, why }
  }

  // ---- importing ----

  async function importText(file: string, text: string, source: MazeSource, path: string): Promise<Imported> {
    const refused = (why: string): Imported => ({ file, mazes: [], why, words: '', notes: [] })
    let found: MazesOfFile
    try {
      found = await mazesOf(text, source)
    } catch (error) {
      return refused(wordsOf(error))
    }
    return inTurn(async () => {
      await readAll()
      const unread = whatIsUnread()
      if (unread) return refused(unread)
      const scenes = found.mazes.map((config): StoredScene => ({ id: newId(), config, ...(path && { path }) }))
      // The list with them says which of them it has already
      const all = { ...stored.scenes, ...Object.fromEntries(scenes.map(scene => [scene.id, scene])) }
      const { scenesOf, copyOf } = await sort(stored.library, all, stored.files)
      const ids = scenes.map(({ id }) => {
        const [holder] = [...scenesOf].find(([, its]) => its.includes(id))!
        return copyOf.get(holder) ?? holder
      })
      const added = scenes.filter(({ id }, i) => ids[i] === id)
      const { why } = await store(added.map(scene => ({ id: scene.id, scene })))
      await readAll()
      if (why) return refused(why)
      // It is on the disk, also if that cannot be read now: `warnings` says so, and the next look shows it
      const words = whatIsUnread() ? '' : wordsFor(ids, added)
      return { file, mazes: [...new Set(ids)], why: '', words, notes: found.notes }
    })
  }

  /** What there is to say of the mazes of a file, of which some may have been on the list before */
  function wordsFor(ids: string[], added: StoredScene[]): string {
    const nameOf = (id: string) => shelf.value.mazes.find(maze => maze.id === id)!.name
    const known = ids.filter(id => !added.some(scene => scene.id === id)), words: string[] = []
    if (known.length === 1) words.push(`${nameOf(known[0]!)} is on the list already.`)
    else if (known.length) words.push(`${known.length} of its mazes are on the list already.`)

    // As the list calls them: a shipped maze by its file, an imported one by the name in it
    const twins = shelf.value.mazes.filter(({ id, name, config, isImported }) =>
      !ids.includes(id) && added.some(scene => scene.config.name === (isImported ? config?.name : name)))
    const users = whoRuns(twins.map(({ id }) => id), 'still '), still = users && `, in which ${users}`
    if (twins.length && added.length === 1) {
      words.push(`There is another maze of this name${still}. The new one is ${nameOf(added[0]!.id)}.`)
    } else if (twins.length) {
      words.push(`There are other mazes of the same names${still}. The new ones have the later time behind their names.`)
    }
    return words.join(' ')
  }

  async function importMaze(): Promise<Imported[]> {
    try {
      const chosen = await electron().selectMazeFile?.()
      return chosen ? [await importText(chosen.name, chosen.content, { basePath: chosen.basePath }, chosen.path)] : []
    } catch (error) {
      return [{ file: 'The file', mazes: [], why: `It cannot be read: ${wordsOf(error)}`, words: '', notes: [] }]
    }
  }

  async function importFile(file: File): Promise<Imported> {
    const refused = (why: string): Imported => ({ file: file.name, mazes: [], why, words: '', notes: [] })
    if (!/\.json$/i.test(file.name)) return refused('A maze is a .json file.')
    const { designer } = electron()
    try {
      // The dialog gives a place for the images of a maze. Those beside a dropped file are read, on the way that the
      // scene designer has for it (electron/designer.cjs), which knows no './'
      const path = designer?.pathOfDropped(file) ?? ''
      const read = async (image: string) => {
        const answer = await designer!.readAsset(path, image.replaceAll('\\', '/').replace(/^(\.\/)+/, ''))
        if (!answer.ok) throw new Error(answer.error)
        return new Uint8Array(answer.value.bytes).buffer
      }
      return await importText(file.name, await file.text(), path ? { read } : {}, path)
    } catch (error) {
      return refused(`It cannot be read: ${wordsOf(error)}`)
    }
  }

  async function importFiles(files: Iterable<File>): Promise<Imported[]> {
    const all = [...files], done: Imported[] = [] // the list of a drop is empty when its event is over
    for (const file of all) done.push(await importFile(file))
    return done
  }

  // ---- starting ----

  interface Begun { origin: Origin, file: string, isRehearsal: boolean, at: number }
  /** What start() has opened or is opening, until its session is there. More than one after a second press, which is
   *  refused while the first is on its way */
  let begun: Begun[] = []

  async function start(
    id: string, { rehearsal = false, settings, subject = null, hash: hashOnPage, allowFailedClock, isWanted = () => true }:
      { rehearsal?: boolean, settings?: Record<string, number>, subject?: Subject | null, hash?: string, allowFailedClock?: boolean, isWanted?: () => boolean } = {}
  ): Promise<{ isOpen: boolean, why: string }> {
    const refused = (why: string) => ({ isOpen: false, why })
    const { openScene } = electron(), shown = entries.value.find(entry => entry.id === id)
    if (!openScene) return refused('Experiments run in the program three-maze, not in a browser.')
    await inTurn(readAll) // look() may give one that was asked for before
    const entry = entries.value.find(entry => entry.id === id)
    const unread = troubles.value.library ?? (entry?.isPair ? troubles.value.imported : undefined)
    if (unread) return refused(unread)
    if (!shown || !entry) return refused('This is no longer on the list.')
    if (entry.problem) return refused(entry.problem)
    const { file, maze, design } = entry
    if (design) {
      if (!isWanted()) return refused('The start was given up.')
      const origin = { entry: id, maze: null, experimentHash: design.hash, mazeHash: null }
      return begin({ origin, file, isRehearsal: rehearsal }, id, {
        design: design.path, hash: hashOnPage, ...rehearsal ? { rehearsal } : { subject, allowFailedClock }, ...settings && { settings }
      })
    }
    if (!maze?.config) return refused(entry.problem)
    const { config } = maze
    if (file !== shown.file || maze.id !== shown.maze?.id) {
      const before = file !== shown.file ? shown.name : shown.maze && `in ${shown.maze.name}`
      const noLonger = before ? `, and no longer ${before}` : ''
      return refused(`${entry.name} runs in ${maze.name} now${noLonger}. Start it again if that is right.`)
    }
    const { hash } = experiments.value.find(one => one.file === file)!
    const origin = { entry: id, maze: maze.name, experimentHash: hash, mazeHash: maze.hash }
    const basePath = ownImages(config) ? null : config._basePath || null // the images are in the config, too
    return begin({ origin, file, isRehearsal: rehearsal }, id, { config, basePath, experimentFile: file, rehearsal, settings, ...subject && { subject } })
  }

  interface Scene { settings?: Record<string, number>, [more: string]: unknown }
  async function openWindow(id: string, { settings, ...scene }: Scene): Promise<{ isOpen: boolean, why: string }> {
    try {
      // A copy, because what Vue has made reactive does not go to the main process
      return await electron().openScene!(id, { ...scene, ...(settings && { settings: { ...settings } }) })
    } catch (error) {
      return { isOpen: false, why: `The window could not be opened: ${wordsOf(error)}` }
    }
  }

  /** Opens a window in which a session will begin */
  async function begin(what: Omit<Begun, 'at'>, id: string, scene: Scene) {
    const own: Begun = { ...what, at: Date.now() }
    begun.push(own)
    const answer = await openWindow(id, scene)
    if (!answer.isOpen) begun = begun.filter(one => one !== own)
    return answer
  }

  // ---- the records ----

  const inRow = createQueue() // the writing of records, which must not wait for a look
  const made = new Map<string, SessionRecord>() // by this window
  const unkept = new Set<string>() // the ids of those that the disk has not taken yet
  const marks = new Map<string, Mark>()
  let firstLook: Promise<void> | null = null

  async function keep(record: SessionRecord): Promise<void> {
    const { sessionId } = record
    made.set(sessionId, record)
    unkept.add(sessionId)
    kept.value = newestFirst([record, ...kept.value.filter(one => one.sessionId !== sessionId)])
    try {
      const isKept = await electron().keepSessionRecord!(record)
      if (isKept === null) return forget([sessionId]) // the backend goes on to tell of one that was deleted
      if (!isKept) return tell('record', '')
      tell('record')
      if (made.get(sessionId) === record) unkept.delete(sessionId)
    } catch (error) {
      tell('record', error)
    }
  }

  function forget(ids: readonly string[]): void {
    for (const id of ids) for (const its of [made, unkept, marks]) its.delete(id)
    kept.value = kept.value.filter(({ sessionId }) => !ids.includes(sessionId))
  }

  /** The session that this window sees: what start() has opened for it, whether this window knew it before its first
   *  sample, and of which state its record was made last, with which file of steps, and when */
  let seen = { sessionId: '', begun: undefined as Begun | undefined, sawStart: false, state: '', operatorFile: '', at: 0 }

  /** What was started for a session of which there is no record yet */
  async function originOf({ experiment, rehearsal }: SessionStatus, by?: Begun): Promise<Origin> {
    if (by && by.isRehearsal === (rehearsal === true)) return by.origin
    const shown = await electron().shownScene?.().catch(() => null)
    const its = shown && isOf(shown.experimentFile, experiment) ? entries.value.find(({ id }) => id === shown.id) : undefined
    return { entry: its?.id ?? '', maze: its?.maze?.name ?? null, experimentHash: its && shown!.design?.hash || null, mazeHash: null }
  }

  function noteSession(): void {
    const { state, status, heardAt, trials, trial, tally } = session
    if (!isOpen || !status) return
    const now = Date.now(), { sessionId, operatorFile = '' } = status
    if (sessionId !== seen.sessionId) {
      const its = begun.filter(({ file, at }) => isOf(file, status.experiment) && status.startedAt >= at).at(-1)
      seen = { sessionId, begun: its, sawStart: !status.samples.count, state: '', operatorFile: '', at: 0 }
      if (its) begun = [] // also if it cannot start: the next one may have been begun in another way
    }
    const own = seen
    const isDue = state === 'running' && Math.abs(now - own.at) >= RENEWED_MS // the clock may be set back
    if (state === own.state && operatorFile === own.operatorFile && !isDue) return
    Object.assign(own, { state, operatorFile, at: now })

    inRow(async () => {
      await firstLook // the window before this one may have made a record, which knows more of the start
      const earlier = kept.value.find(one => one.sessionId === sessionId)
      if (earlier?.sawEnd) {
        // The step that ends a session is written after the end, often as the first one
        if (operatorFile) await keep({ ...earlier, operatorFile })
        return
      }
      // One that could not start leaves nothing. Of one that was over before this window came the status tells
      const hasRun = state === 'running' || (state === 'ended' && (status.dataFile || status.samples.count))
      if (!earlier && !hasRun) return
      const { entry, maze, experimentHash, mazeHash } = earlier ?? await originOf(status, own.begun)
      const origin = { entry, maze, experimentHash, mazeHash }, mark = marks.get(sessionId) ?? earlier?.mark
      await keep(recordOf({ state, status, heardAt, trials, trial, tally, sawStart: own.sawStart }, origin, mark))
    })
  }

  function mark(sessionId: string, itsMark: Mark | null): Promise<void> {
    if (itsMark) marks.set(sessionId, itsMark)
    return inRow(async () => {
      const record = itsMark && kept.value.find(one => one.sessionId === sessionId)
      if (record) await keep({ ...record, mark: itsMark })
    })
  }

  // ---- what a person does with the records ----

  /** The main process knows nothing of one that the disk has not taken yet: it is not there to be added to, nor does anybody know where its files lie */
  async function keepNow(ids: readonly string[]): Promise<void> {
    for (const id of ids) if (unkept.has(id)) await keep(made.get(id)!)
  }

  function say(ids: readonly string[], what: Added): Promise<string> {
    return inRow(async () => {
      await keepNow(ids)
      const why = await electron().addToSessionRecords!([...ids], what).then(isKept => isKept ? '' : 'the disk did not take it', wordsOf)
      if (why) {
        // Of several some may be on the disk all the same: what is there now counts
        knowsRecords = false
        await readRecordsOnce()
        return why
      }
      added.value = new Map([...added.value, ...ids.map((id): [string, Added] => [id, { ...added.value.get(id), ...what }])])
      return ''
    })
  }

  /** The files of many take a while, in which the record of a session that runs does not wait */
  async function discard(ids: readonly string[]): Promise<Discarded[]> {
    await inRow(() => keepNow(ids))
    const known = ids.filter(id => !unkept.has(id)), stays = (why: string) => (sessionId: string): Discarded => ({ sessionId, isGone: false, files: 0, why })
    const others = ids.filter(id => unkept.has(id)).map(stays('Its record is not on the disk yet'))
    try {
      const answers = await electron().discardRehearsals!(known) ?? []
      forget(answers.flatMap(({ sessionId, isGone }) => isGone ? [sessionId] : []))
      return [...answers, ...others]
    } catch (error) {
      return [...known.map(stays(wordsOf(error))), ...others]
    }
  }

  // ---- as long as the window is there ----

  let isOpen = false, stopHearing = () => {}
  const onFocus = () => { look() }
  // Here and not in open(), or it would end with the component that calls that
  watch(() => [session.status, session.state], noteSession)

  function open(): void {
    close()
    isOpen = true
    firstLook = look()
    window.addEventListener('focus', onFocus)
    stopHearing = storageService.onScenesAnnounced(look)
    noteSession()
  }

  function close(): void {
    isOpen = false
    window.removeEventListener('focus', onFocus)
    stopHearing()
    stopHearing = () => {}
  }

  return {
    isLoaded, entries, mazes, experiments, records, warnings, lastChange,
    open, close, look, start, importMaze, importFiles, pair, addDesigns, remove, undo, mark, say, discard
  }
})
