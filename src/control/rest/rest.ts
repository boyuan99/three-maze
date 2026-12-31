// What the window knows of the experiments, the mazes and the records of past sessions, for the parts that others draw: what is chosen, what a look
// at the rig says, what the lists hold while they are not open, and what a start needs. It is made once for the window (control.ts), and what one
// can do with the list is in shelf.ts.
//
// Before every session somebody has to say which animal it is (animal.ts). An experiment of v1 (entry.design) has worlds of its own and no maze. The
// backend knows nothing of it: which ball, which valve and which folder there are says the rig file (rig.ts).
import { computed, markRaw, onScopeDispose, reactive, shallowReactive, shallowRef, watch } from 'vue'
import type { Entry, Maze } from '../../console/entries.ts'
import type { MazeProblem } from '../../console/mazes.ts'
import { offersIn } from '../../console/offers.ts'
import { sizesIn } from '../../console/rewards.ts'
import type { Sizes } from '../../console/rewards.ts'
import type { Chosen, Look } from '../../console/voice.ts'
import type { Mark } from '../../console/watch.ts'
import { shortName } from '../../console/words.ts'
import { SCENE_KINDS } from '../../scenes/kinds.js'
import { useLibraryStore } from '../../stores/library.ts'
import { useSessionStore } from '../../stores/session.js'
import type { ThumbnailScene } from '../../thumbnails.ts'
import type { Start } from '../course.ts'
import type { View } from '../view.ts'
import { createAnimal } from './animal.ts'
import { endedWith, otherThan, settingsOf } from './cells.ts'
import type { Setting } from './cells.ts'
import { createChoice } from './choice.ts'
import { createDescriptions } from './descriptions.ts'
import { floorInWords, VALVE_TEST } from './list.ts'
import type { Example } from './list.ts'
import { lookAt, sizesInWords } from './onRig.ts'
import { createPictures } from './pictures.ts'
import type { Drawing } from './pictures.ts'
import { createPlans } from './plans.ts'
import { createRig } from './rig.ts'
import { createSessions } from './sessions.ts'
import { createStartSettings } from './startSettings.ts'

/** How many lines each list has; undefined as long as nobody knows */
interface Counts { experiments?: number, sessions?: number, problems?: number }
/** What is chosen, as the library has it now */
export type What = { kind: 'experiment', entry: Entry } | { kind: 'tool' } | { kind: 'maze', maze: Maze } | { kind: 'example', example: SceneInCode }
type SceneInCode = Example & Pick<ThumbnailScene, 'previewGenerator'>

/** The scenes that are written in code, from the beginnings of the program */
export const EXAMPLES: readonly SceneInCode[] = [...SCENE_KINDS.gallery.scenes, ...SCENE_KINDS.physics.scenes]

/** '/safety/reward: missing' as the place and the words */
function problemIn(text: string): MazeProblem {
  const [, pointer = '', message = text] = /^(\/[^\s:]*): (.+)$/s.exec(text) ?? []
  return { severity: 'error', pointer, message }
}
/** Windows makes no difference between capital letters */
const isSamePath = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase()

export function createRest(view: View) {
  const library = useLibraryStore(), session = useSessionStore()
  library.open()
  onScopeDispose(library.close)

  const entryBy = (id: string): Entry | null => library.entries.find(entry => entry.id === id) ?? null
  const mazes = computed(() => new Map([...library.mazes, ...library.entries.flatMap(({ maze }) => maze ?? [])].map(maze => [maze.id, maze])))
  /** The maze that an experiment names, also if there is none of that name; null if it names none */
  const namedBy = (file: string): string | null => library.experiments.find(one => one.file === file)?.maze ?? null

  // ---- what runs ----
  /** Also a rehearsal, and a session of which nobody hears any more */
  const isOn = () => ['starting', 'running', 'lost'].includes(session.state)
  /** Of a record, as the list calls it; if it is not there any more, the name of its file */
  const nameOf = ({ entry: id, experiment }: { entry?: string, experiment: string }): string => entryBy(id ?? '')?.name ?? shortName(experiment)
  const sessions = createSessions(view, nameOf, isOn)
  /** What the window of the stimulus was given, by the session: a status names the maze of the experiment, and not that of a pair */
  const shown = shallowReactive(new Map<string, string>())
  watch(() => [session.status?.sessionId, session.state] as const, async ([sessionId, state]) => {
    if (!sessionId || shown.has(sessionId) || (state !== 'starting' && state !== 'running')) return
    const { experiment } = session.status!, scene = await window.electron?.shownScene?.().catch(() => null)
    if (scene?.experimentFile === experiment) shown.set(sessionId, scene.id)
  }, { immediate: true })
  /** The id of the entry that a session is of, if this window has not started it; null if nobody knows */
  function entryOf({ sessionId, experiment, maze: itsMaze }: { sessionId?: string, experiment: string, maze: string | null }): string | null {
    const told = shown.get(sessionId ?? '') || library.records.find(record => record.sessionId === sessionId)?.entry
    if (told) return told
    // Of several with this experiment nobody can say which it was: Run again would take the wrong maze
    const [only, ...others] = library.entries.filter(({ file }) => file === experiment)
    return only && !others.length && (only.maze?.name ?? null) === itsMaze ? only.id : null
  }

  /** A window that hung may hear only the end of a short one, also after it had counted the start as lost. One of v1 that has ended was running, and else
   *  has failed; one of v0.3 has its file then. What was over before this window came is no news */
  const hasBegun = (state: typeof session.state, before?: typeof session.state): boolean =>
    state === 'running' || (state === 'ended' && (session.status?.isV1 === true || ((before === 'starting' || before === 'lost') && !!session.status?.dataFile)))

  // ---- what is chosen ----
  /** As long as nobody has chosen something it is what runs, or else what ran last. What nobody has chosen does not come next */
  const usual = (): Entry | null => isOn() ? entryBy(entryOf(session.status!) ?? '')
    : library.records.reduce<Entry | null>((found, record) => found ?? entryBy(record.entry), null) ?? library.entries[0] ?? null
  // It stays when it has stood there once: if its file goes, the key of Run would start what took its place. Whether a session is on is known only once
  // the backend has answered
  watch(() => library.isLoaded && session.link.state === 'observing' && !isOn() && !view.chosen.id && usual()?.id, (id) => {
    if (id) view.chosen = { kind: 'experiment', id }
  }, { immediate: true })
  const what = computed((): What | null => {
    const { kind, id } = view.chosen
    const entry = !id ? usual() : kind === 'experiment' ? entryBy(id) : null
    if (entry) return { kind: 'experiment', entry }
    if (kind === 'tool') return { kind }
    if (kind === 'example') {
      const example = EXAMPLES.find(one => one.id === id)
      return example ? { kind, example } : null
    }
    if (kind !== 'maze') return null
    const maze = library.mazes.find(one => one.id === id), user = library.entries.find(one => one.maze?.id === id)
    return maze ? { kind, maze } : user ? { kind: 'experiment', entry: user } : null
  })
  const entry = computed(() => what.value?.kind === 'experiment' ? what.value.entry : null)
  const maze = computed(() => what.value?.kind === 'maze' ? what.value.maze : entry.value?.maze ?? null)

  // ---- what a start would open and give ----
  const design = computed(() => entry.value?.design ?? null), animal = createAnimal()
  const rig = createRig(() => design.value !== null, isOn), namesPort = computed(() => design.value !== null && !!rig.now.value && lookAt(rig.now.value, null).port !== null)
  const fileOfNow = (file: string) => ({ file, hash: library.experiments.find(one => one.file === file)?.hash ?? '' })
  const choice = createChoice(() => rig.chosen(choice.now.value))
  const descriptions = createDescriptions(session, isOn, () => entry.value && !entry.value.design ? fileOfNow(entry.value.file) : null, () => namesPort.value, () => choice.now.value)
  const described = computed(() => entry.value && descriptions.of(fileOfNow(entry.value.file)))
  const look = computed((): Look | null => {
    if (!design.value) return descriptions.look.value
    const { value: now } = rig.now, { value: ports } = descriptions.ports
    // The ports come a moment after the rig file
    return now === undefined || (ports === undefined && namesPort.value) ? null : lookAt(now, ports ?? null, rewards.value)
  })
  /** What an experiment of v1 lets one choose, as its file has it */
  const offeredBy = ({ design: its, problem }: Entry): Setting[] => !its?.content || problem ? []
    : offersIn(its.content).values.flatMap(({ name, setting }) => {
      if (!setting) return []
      const { initial: value, ...how } = setting
      return [{ name, ...how, value }]
    })
  const offered = computed(() => entry.value?.design ? { id: entry.value.id, settings: offeredBy(entry.value) } : null)
  const start = createStartSettings(view, () => offered.value, () => endedWith(entry.value?.lastRun ?? null))
  /** What the experiment of v1 that is chosen can ask for, with the settings of the next start; null if nobody can read it */
  const rewards = computed((): Sizes | null => {
    const { content = null } = design.value ?? {}
    return content !== null && !entry.value!.problem ? sizesIn(content, settingsFor(entry.value!).other) : null
  })
  /** Compiling one takes a while, and is done once for each object: the same as long as the experiment looks the same */
  const drawings = new Map<string, Drawing>()
  function drawingOf(id: string | null | undefined): Drawing | null {
    const its = entryBy(id ?? ''), known = drawings.get(id ?? '')
    if (!its?.design?.content || its.problem) return null
    const { look, content, basePath } = its.design
    if (known?.look === look) return known
    const drawing = markRaw({ id: its.id, look, content, basePath })
    drawings.set(its.id, drawing)
    return drawing
  }
  /** The world of an experiment that the picture shows: the one that somebody has chosen, if there still is one of that name */
  function worldOf(id: string | null | undefined): string {
    const { worlds = [], initialWorld } = entryBy(id ?? '')?.design ?? {}, wanted = view.world?.entry === id ? view.world!.name : ''
    return worlds.includes(wanted) ? wanted : initialWorld ?? ''
  }
  // The next session is with another animal. What the main process has kept of this one is there when it is over, however it ended
  watch(() => session.state, (state, before) => {
    if (hasBegun(state, before) && !session.status?.rehearsal) animal.used()
    if (state === 'ended' || state === 'failed') void animal.read()
  })
  /** The screen that is black since a session of v1 has ended there, by its id */
  const black = shallowRef<number | null>(null), endBlack = window.electron?.onBlackScreen?.((id) => { black.value = id })
  onScopeDispose(() => endBlack?.())

  /** Why an entry cannot run, in words; '' if it can. What there is to say of the rig of all experiments of v1 says the look at it */
  function whyNot(one: Entry): string {
    if (one.design) return one.problem
    const { problem, problems, file, maze: its } = one, named = namedBy(file)
    if (!its && named !== null) return `There is no maze ${named}. Import it, or put it into the folder of the mazes.`
    if (problem) return problem
    // The library counts it among the problems of the maze, with which a session runs all the same. If the whole folder has gone, that is said of the whole file
    const isWithoutSky = !!its?.config?.skybox && problems?.some(({ pointer }) => pointer === '/skybox' || pointer === '')
    if (isWithoutSky) return `The image of its sky cannot be found, and without that no session begins: ${its.config!.skybox}`
    return descriptions.of(fileOfNow(file))?.why ?? ''
  }

  const toChosen = (one: What): Chosen => {
    if (one.kind === 'tool') return { kind: 'tool', id: VALVE_TEST.id, name: VALVE_TEST.name, about: VALVE_TEST.description }
    if (one.kind === 'example') return { kind: 'example', id: one.example.id, name: one.example.name, about: one.example.description }
    const its = one.kind === 'maze' ? one.maze : one.entry.maze, inShort = its && { name: its.name, floor: floorInWords(its) }
    if (one.kind === 'maze') return { kind: 'maze', id: its!.id, name: its!.name, about: its!.about, maze: inShort, isImported: its!.isImported }
    const { id, name, about, errors, changedSince, design: own } = one.entry
    return { kind: 'experiment', id, name, about, maze: inShort, problem: whyNot(one.entry), errors, changedSince, ...own && { design: { worlds: own.worlds } }, asks: start.unready() ? 'Check the settings' : animal.asks.value }
  }
  /** What was chosen and has gone stays, with the reason: nothing takes its place by itself, which the key of Run would start then */
  const last = shallowRef<Chosen | null>(null)
  const chosen = computed((): Chosen | null => {
    if (what.value) return toChosen(what.value)
    const { kind, id } = view.chosen
    if (!library.isLoaded || !id) return null
    // Of an experiment that has run one can come that this window has never seen on the list
    const name = last.value?.id === id ? last.value.name : shortName(library.records.find(({ entry }) => entry === id)?.experiment ?? 'It')
    return { kind, id, name, about: '', maze: null, problem: 'It is not on the list any more. Its file may have been moved, or renamed.' }
  })
  watch(what, (one) => { if (one) last.value = toChosen(one) }, { immediate: true })

  /** What the checks say of its maze, and what the backend does not know of its file. Each has its number here and in the plan. Of v1 it is what the
   *  checkers say of the experiment, or of the rig file */
  const problems = computed((): MazeProblem[] => design.value ? [entry.value!.problem ? [entry.value!.problem] : rig.now.value?.problems ?? []].flat().map(problemIn) : [
    ...(entry.value ? entry.value.problems : maze.value?.problems) ?? [],
    ...described.value?.description?.warnings.map((message): MazeProblem => ({ severity: 'warning', pointer: entry.value!.file, message })) ?? []
  ])

  // ---- a start ----
  /** The session that was started from here last, with the version of its file; without an id it was a rehearsal. Settings that somebody has asked for
   *  hold until a session has run with them: the next animal, which is asked for on the page at rest, is not to get them unasked */
  let begun = { id: '', hash: '', hasRun: false }
  watch(() => session.state, (state, before) => { if (hasBegun(state, before)) begun.hasRun = true })
  function letGo(): void {
    if (begun.hasRun) delete view.startWith[begun.id]
    begun.hasRun = false
  }
  /** A start of this version of a file: what was asked for another one goes */
  function begins(id: string, hash: string): void {
    if (begun.id !== id || begun.hash !== hash) letGo()
    begun = { id, hash, hasRun: false }
  }
  function settingsFor(one: Entry): { settings: Setting[], other: Readonly<Record<string, number>> } {
    const { id, file, design: its } = one, now = its ? { file, hash: its.hash } : fileOfNow(file), description = its ? null : descriptions.of(now)?.description, settings = its ? offeredBy(one) : settingsOf(description)
    // Who has edited the file since they were used has said there what he wants
    const wanted = begun.hasRun && begun.id === id && begun.hash !== now.hash ? {} : view.startWith[id] ?? {}
    // As long as nobody knows the file as it is now, the backend judges: what somebody has asked for is not to be lost without a word
    const other = its || description ? otherThan(settings, wanted) : wanted
    return { settings: settings.map(one => ({ ...one, value: other[one.name] ?? one.value })), other }
  }

  const news = reactive({ words: '', change: '', before: null as View['chosen'] | null, isManyLost: false, saved: '' })
  // An experiment that the scene designer has saved: the list has the new version at once, or offers to take it in
  const endSaved = window.electron?.onDesignSaved?.(async (path) => {
    await library.look()
    news.saved = library.entries.some(({ design }) => design && isSamePath(design.path, path)) ? '' : path
  })
  onScopeDispose(() => endSaved?.())
  /** The last change waits while a session is on, because the pair that runs must not be taken back. After it that is possible again: a maze that was
   *  taken off the list may be nowhere else */
  let waits = { change: '', before: null as View['chosen'] | null }
  watch(isOn, (is) => {
    if (is) {
      waits = { change: news.change, before: news.before }
      Object.assign(news, { words: '', change: '', before: null })
    } else if (waits.change && waits.change === library.lastChange) Object.assign(news, waits)
  })

  /** A session or a rehearsal of v1. What somebody has said of the animal is taken here and now: whatever is typed later is of the next one. Should
   *  the frame clock fail its check, nobody is asked by a dialog: this page says so, and offers what there is to do. A rehearsal needs neither a rig
   *  nor an animal, and what was typed for the next one stays */
  function startOfDesign(its: Entry, rehearsal: boolean, allowFailedClock: boolean): Start {
    const { id, file, problem, design: own } = its, { settings, other } = settingsFor(its), { hash } = own!
    const trouble = problem ? { words: problem, focus: 'name' } : (rehearsal ? null : rigInTheWay()) ?? settingWrong(id) ?? (rehearsal ? null : animalMissing())
    const subject = trouble || rehearsal ? null : animal.subject()
    return {
      entry: id, experiment: file, maze: null, rehearsal, settings, ...trouble && { trouble }, ...subject && { animal: subject.id },
      open(isWanted) {
        begins(rehearsal ? '' : id, hash)
        return library.start(id, { ...rehearsal ? { rehearsal } : { subject, allowFailedClock }, hash, isWanted, ...Object.keys(other).length && { settings: other } })
      }
    }
  }
  /** What nobody can do without: the runtime would say the same some seconds later */
  function rigInTheWay(): Start['trouble'] | null {
    const its = look.value?.trouble
    if (its?.isOfPort) return { words: `${its.text}. First choose another one for the ball.`, focus: 'own ballPort' }
    return its ? { words: its.tone === 'bad' ? `${its.text}. What it is stands beside it.` : 'First choose the rig file.', focus: 'rig', ...its.tone === 'bad' && { inProblems: true } } : null
  }
  /** Of the experiment that is chosen: the form is that of no other */
  function settingWrong(id: string): Start['trouble'] | null {
    const wrong = offered.value?.id === id ? start.unready() : null
    return wrong && { words: wrong.words, focus: `start ${wrong.name}` }
  }
  function animalMissing(): Start['trouble'] | null {
    const missing = animal.unready()
    return missing && { words: missing.words, focus: `animal ${missing.field.name}`, told: animal.told }
  }

  return {
    chosen,
    /** The same as the library has it: for the parts of this folder */
    what, entry, maze, described, problems, whyNot, namedBy, settingsFor,
    pictures: createPictures(),
    /** Of the experiments of v1, by their ids, for the list */
    plans: createPlans(drawingOf, isOn),
    /** The port that it names, the ports that there are, and whether its data can be written; null until somebody has looked */
    look,
    ports: descriptions.ports,
    /** The folder, the port and the output that are chosen for this PC in the place of what the files say, for all experiments */
    choice,
    /** The file of the experiment, or that of the rig, is being read */
    isAsking: computed(() => design.value ? rig.now.value === undefined : descriptions.isAsking.value),
    /** Where the data will go, and what one reward is: a start of v1 shows it until its runtime tells more; null if nobody knows */
    known: computed(() => ({
      folder: (design.value ? rig.now.value?.dataRoot : described.value?.description?.folder.path) ?? null, reward: rewards.value?.sizes.length ? sizesInWords(rewards.value) : null
    })),
    /** For an experiment of v1: the rig file, how much water it asks for, and which animal it will be with, and with what it starts; how it is drawn, by its id, and in which of
     *  its worlds */
    rig, rewards, animal, start, drawingOf, worldOf,
    black,
    counts: computed((): Counts => !library.isLoaded ? {} : { experiments: library.entries.length + 1, sessions: sessions.count.value, problems: problems.value.length }),
    /** There is no experiment at all. Nobody knows it before the files have been read */
    isEmpty: computed(() => library.isLoaded && !library.entries.length),
    /** What there is to say over the list until somebody closes it: of the last import, and the last change, which can be taken back, with what was
     *  chosen before it; and the path of an experiment that the scene designer has saved, and that is not on the list. What could not be imported is in
     *  view.trouble, and here whether that is several files */
    news,
    /** By its name in the list, which no other has; of an entry by the id of that */
    mazeOf: ({ entry: id = '', name = '' }: { entry?: string | null, name?: string | null }): Maze | null =>
      entryBy(id ?? '')?.maze ?? [...mazes.value.values()].find(one => one.name === name) ?? null,
    mazeBy: (id: string): Maze | null => mazes.value.get(id) ?? null,
    entryBy,
    nameOf,
    /** What a person does with the records of past sessions */
    sessions,

    // ---- for the course of a session (control.ts) ----
    /** What a start of an entry of the list needs, by its id; null if it is not there. That it cannot run says its open() */
    startOf(id: string, rehearsal: boolean, { allowFailedClock = false } = {}): Start | null {
      const its = entryBy(id)
      if (!its) return null
      if (its.design) return startOfDesign(its, rehearsal, allowFailedClock)
      const { settings, other } = settingsFor(its), { hash } = fileOfNow(its.file)
      // A rehearsal has none. An experiment that cannot run says why, and nobody is asked for more first
      const missing = rehearsal ? null : animalMissing(), trouble = missing && !whyNot(its) ? missing : null, subject = rehearsal || missing ? null : animal.subject()
      return {
        entry: id, experiment: its.file, maze: its.maze?.name ?? null, rehearsal, settings, ...trouble && { trouble }, ...subject && { animal: subject.id },
        async open() {
          // Somebody may have mended it since the press: it is not to run then as if he had said that there is no animal
          const now = entryBy(id), why = now && (whyNot(now) || missing?.words)
          if (why) return { isOpen: false, why }
          begins(rehearsal ? '' : id, hash)
          return library.start(id, { rehearsal, ...subject && { subject }, ...Object.keys(other).length && { settings: other } })
        }
      }
    },
    /** To be called when no session is on the page */
    atRest: letGo,
    entryOf,
    /** A session has ended: adds to its record what went wrong in it, if something did. Resolves when the record is on the disk */
    file: (sessionId: string, mark: Mark | null): Promise<void> => library.mark(sessionId, mark)
  }
}
export type Rest = ReturnType<typeof createRest>
