// The pretended PC on which the control window runs in the states: what lies in its folders, its screens, and window.electron, the main
// process as a page meets it (src/electron.d.ts). A state changes what is there; a page that is being worked with changes it as in
// the program. Opening the window of a session starts one in the backend (backend.ts).
import type { V0SceneConfig } from '../../../src/compat/v0/config.ts'
import type { Flushed, GivenScene, KnownAnimal, LibraryDesign, Rig, Screen, ShownScene, Theme } from '../../../src/electron.d.ts'
import { createBackend, TOKEN } from './backend.ts'
import { animals, RIGS } from './beforeV1.ts'
import { createDesigns } from './designs.ts'
import { experiments } from './experiments.ts'
import type { Maze } from './mazes.ts'
import { loadMazes } from './mazes.ts'
import { hashOf, records } from './records.ts'
import { LOOKS, SCREENS } from './rig.ts'
import type { Look } from './rig.ts'
import { RUNTIME_URL } from './runtime.ts'
import type { SessionOptions } from './session.ts'
import type { OptionsV1 } from './sessionV1.ts'

/** The window of the stimulus takes so long to open, ms */
const OPENS_MS = 300
/** ... and the program that flushes the line of the valve so long to begin, ms */
const FLUSHES_MS = 900
/** How the id of an experiment in the maze that it names begins, and that of an imported maze */
export const OWN = 'serial_custom_experiment_'
const IMPORTED = 'serial_custom_'

export async function createWorld() {
  const { mazes, outside } = await loadMazes()
  const imported = (maze: Maze, i: number) => ({ id: `${IMPORTED}${1_766_500_000_000 + i}`, config: { ...maze.config, _basePath: maze.basePath }, path: maze.path })
  const world = {
    // ---- what is there ----
    experiments: experiments(),
    /** The experiments of v1: those that a state has asked for */
    designs: [] as LibraryDesign[],
    /** Other files of the scene designer on the disk, and which of them the dialog brings next */
    otherDesigns: [] as LibraryDesign[],
    designDialog: [] as string[],
    /** The rig file that is chosen, those that can be chosen without looking for them, and the one that the dialog brings */
    rigFile: RIGS.real as Rig | null,
    rigFiles: [RIGS.simulated] as Rig[],
    rigDialog: null as Rig | null,
    /** What comes of the next flush of the valve's line; null for one that goes well */
    flushed: null as Flushed | null,
    animals: animals(),
    typed: null as unknown,
    /** The screen that is black since a session of v1 has ended there */
    black: null as number | null,
    mazes: mazes.filter(({ path }) => !path),
    /** What the file dialog brings, one after the other: null for one that is closed */
    dialog: [{ name: 'Hallway06.json', path: 'D:\\mazes\\Hallway06\\Hallway06.json', basePath: '', content: '{ "name": "Hallway06", "objects": [\n' }] as Array<{ name: string, path: string, basePath: string, content: string } | null>,
    outside,
    records: records() as Array<{ sessionId: string, startedAt: number }>,
    scenes: Object.fromEntries(mazes.filter(({ path }) => path).map(imported).map(scene => [scene.id, scene])) as Record<string, any>,
    files: {} as Record<string, object>,
    /** What stands in the file of an imported maze by now, by the path of the file: somebody has edited it since */
    edited: {} as Record<string, V0SceneConfig>,
    /** What the main process says of its own files that were damaged */
    damages: [] as string[],
    thumbnails: {} as Record<string, string>,
    screens: SCREENS.alike as Screen[],
    chosenScreen: null as number | null,
    rig: LOOKS.good as Look,
    theme: 'system' as Theme,
    /** How the next starts fail, in the words of the backend, one after the other */
    failsNext: [] as string[],
    /** What the next session has besides, such as its faults */
    next: {} as Partial<SessionOptions>,
    /** Which ball and which mouse; another one after every start */
    seed: 5,
    // ---- what has become of it ----
    shown: null as ShownScene | null,
    isWindowClosed: false,
    isFlashing: false,
    /** What was asked of the main process, in order */
    asked: [] as Array<[what: string, ...given: unknown[]]>,
    count: (what: string): number => world.asked.filter(([name]) => name === what).length,
  }
  const backend = createBackend(() => world.rig, () => world.experiments)
  const heard = { covered: new Set<(is: boolean, how: 'covered' | 'minimised' | null) => void>(), close: new Set<() => void>(), screens: new Set<(all: Screen[]) => void>(), scenes: new Set<(open: boolean) => void>(), rig: new Set<(rig: Rig | null) => void>(), black: new Set<(id: number | null) => void>(), saved: new Set<(file: string) => void>() }
  const on = <T>(takers: Set<T>) => (take: T) => {
    takers.add(take)
    return () => { takers.delete(take) }
  }
  const v1 = createDesigns(() => world.designs, {
    get shown() { return world.shown },
    set shown(shown) { world.shown = shown },
    get size() { return stimulusScreen().bounds },
  }, (is) => {
    for (const take of [...heard.scenes]) take(is)
    blacken(is || stimulusScreen().isOwn ? null : stimulusScreen().id)
  }, ({ subject }) => { if (subject) Object.assign(world, { animals: [{ subject, ranAt: Date.now() }, ...world.animals.filter((one: KnownAnimal) => one.subject.id !== subject.id)], typed: null }) })
  const stimulusScreen = () => world.screens.find(({ id }) => id === world.chosenScreen) ?? world.screens.find(({ isOwn }) => !isOwn) ?? world.screens[0]!
  function blacken(id: number | null): void {
    if (id === world.black) return
    world.black = id
    for (const take of heard.black) take(id)
  }
  /** Ends the flush that is on */
  let endFlush = (_: Flushed): void => {}
  const known = (path: string) => [...world.designs, ...world.otherDesigns].find(one => one.path === path)

  function begin({ experimentFile = '', rehearsal = false, config, basePath }: GivenScene, askedAt: number, id = OWN + experimentFile): void {
    const experiment = world.experiments.find(({ file }) => file === experimentFile)!, error = world.failsNext.shift()
    const its = [...world.mazes, ...outside].find(({ name }) => name === experiment.maze), maze = config ?? its!.config, place = basePath ?? its?.basePath ?? ''
    // Nothing moves the ball of a rehearsal until a key is held or the walker is let go
    backend.begin({ experiment, maze, askedAt, seed: world.seed++, rehearsal: rehearsal ? 'keys' : null, ...error && { faults: { fails: { after: 0.9, error } } }, ...world.next })
    world.next = {}
    world.shown = { id, experimentFile: experimentFile!, rehearsal, config: { ...maze, _basePath: place }, basePath: place, size: stimulusScreen().bounds }
    for (const take of heard.scenes) take(true)
  }
  function closeStimulus(): boolean {
    const wasThere = world.shown !== null
    backend.leave()
    world.shown = null
    for (const take of [...heard.scenes]) take(false)
    if (wasThere) for (const take of heard.covered) take(false, null)
    return wasThere
  }

  const answers: Partial<ElectronBridge> = {
    async openScene(id, given: GivenScene & { settings?: Record<string, number> } = {}) {
      if (world.shown || v1.isOn()) return { isOpen: false, why: `The window of a session is open already (${world.shown?.experimentFile}). Close it first.` }
      if (given.design && !given.rehearsal) {
        if (!world.rigFile) return { isOpen: false, why: 'No rig file is chosen. It says where the ball, the valve and the data are.' }
        return v1.start(id, given, Date.now())
      }
      // The real one opens the window all the same, and its page never asks for a session: here it is to be noticed
      if (given.experimentFile && !given.config) return { isOpen: false, why: 'The start has not given the maze' }
      if (given.settings) world.next = { startWith: given.settings, ...world.next }
      if (given.experimentFile) begin(given, Date.now(), id)
      await new Promise(resolve => setTimeout(resolve, OPENS_MS))
      // On the only screen the stimulus lies over this window. Whoever sees this window has laid it over the stimulus
      if (world.screens.length === 1 && !given.rehearsal) setTimeout(() => { for (const take of heard.covered) take(true, 'covered') }, 3000)
      return { isOpen: true, why: '' }
    },
    /** Another copy each time, as every answer of the main process is one */
    shownScene: async () => structuredClone(world.shown),
    async closeStimulusWindow(file) {
      if (!v1.isOf(file)) return world.shown?.experimentFile === file && closeStimulus()
      v1.end('the operator ended the session')
      return true
    },
    onRuntime: take => v1.onRuntime(take),
    getRig: async () => world.rigFile,
    getRigFiles: async () => [...new Set([world.rigFile, ...world.rigFiles].flatMap(rig => rig ? [rig.path] : []))],
    async chooseRig(path) {
      const next = path === undefined ? world.rigDialog : [world.rigFile, ...world.rigFiles].find(rig => rig?.path === path) ?? null
      if (next && world.rigFile && !world.rigFiles.includes(world.rigFile)) world.rigFiles.unshift(world.rigFile)
      return world.rigFile = next ?? world.rigFile
    },
    onRigChanged: on(heard.rig),
    flushLine: ms => new Promise((resolve) => {
      endFlush = resolve
      setTimeout(resolve, FLUSHES_MS + ms, world.flushed ?? { outcome: 'done', ms, why: '', mayBeOpen: false })
    }),
    stopFlush: async () => { endFlush({ outcome: 'truncated', ms: null, why: 'It was closed before its time, as somebody wanted it.', mayBeOpen: false }) },
    getAnimals: async () => ({ animals: world.animals, typed: world.typed }),
    keepTypedAnimal: async (typed) => { world.typed = typed; return true },
    onBlackScreen(take) {
      take(world.black)
      return on(heard.black)(take)
    },
    freeScreen: async () => { blacken(null); return true },
    chooseDesigns: async () => world.designDialog.splice(0),
    onDesignSaved: on(heard.saved),
    async addDesign(path) {
      const its = known(path)
      if (!its) return { isDone: false, why: `Its file is not there: ${path}` }
      if (!world.designs.includes(its)) world.designs = [...world.designs, its]
      return { isDone: true, why: '' }
    },
    async removeDesign(path) {
      const its = known(path)
      if (its && !world.otherDesigns.includes(its)) world.otherDesigns.push(its)
      world.designs = world.designs.filter(one => one !== its)
      return { isDone: true, why: '' }
    },
    async showStimulus() {
      if (world.shown) for (const take of heard.covered) take(false, null)
      return world.shown !== null
    },
    onStimulusCovered: on(heard.covered),
    getSceneWindowState: async () => ({ open: world.shown !== null }),
    onSceneWindowsChanged: on(heard.scenes),
    getWsPort: async () => backend.port,
    getOperatorToken: async () => TOKEN,
    getDisplays: async () => world.screens,
    onDisplaysChanged: on(heard.screens),
    stimulusDisplay: async () => stimulusScreen(),
    getPreferredDisplay: async () => world.chosenScreen,
    setPreferredDisplay: (id) => { world.chosenScreen = id },
    getLibrary: async () => ({
      experiments: world.experiments.map(({ name, file, about, maze, hasChanged, canFall }) => ({
        file, about, maze: maze || null, hash: hashOf(name, hasChanged), isFalling: !!canFall,
        ...maze && !world.mazes.some(one => one.name === maze) && { problem: `There is no maze '${maze}' in public/mazes (neither ${maze}/${maze}.json nor ${maze}.json)` },
      })),
      mazes: world.mazes.map(({ name, config, basePath }) => ({ name, content: JSON.stringify(config), basePath, hash: hashOf(name) })),
      designs: world.designs,
    }),
    openFolder: async () => true,
    async selectMazeFile() {
      const [first] = world.dialog
      if (first !== undefined) return world.dialog.shift() ?? null
      const maze = outside.shift()
      return maze ? { name: `${maze.name}.json`, path: maze.path, basePath: maze.basePath, content: JSON.stringify(maze.config) } : null
    },
    storeCustomScene: async (scene) => { world.scenes[scene.id] = scene; return true },
    getStoredScenes: async () => world.scenes,
    deleteStoredScene: async id => delete world.scenes[id],
    storeControlFile: async (id, file) => { world.files[id] = file; return true },
    getStoredControlFiles: async () => world.files,
    deleteControlFile: async id => delete world.files[id],
    getThumbnails: async keys => Object.fromEntries(keys.flatMap(key => world.thumbnails[key] ? [[key, world.thumbnails[key]!]] : [])),
    storeThumbnail: async (key, dataUrl) => { world.thumbnails[key] = dataUrl; return true },
    getSessionRecords: async () => world.records,
    keepSessionRecord: async (record) => { world.records = [record, ...world.records.filter(({ sessionId }) => sessionId !== record.sessionId)]; return true },
    showSessionFile: async () => true,
    getStoreProblems: async () => world.damages,
    getTheme: async () => world.theme,
    setTheme: async (theme) => { world.theme = theme; return true },
    askAttention: async (is) => { world.isFlashing = is; return true },
    onCloseAsked: on(heard.close),
    async closeWindow() {
      closeStimulus()
      world.isWindowClosed = true
      return true
    },
    openDesigner: async () => true,
  }
  /** What goes over the bridge is a copy, as in Electron, and a note of it is kept */
  const electron = Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, name.startsWith('on') ? answer : (...given: unknown[]) => {
    world.asked.push([name, ...given.map(one => typeof one === 'function' ? 'a function' : one)])
    const got = (answer as (...given: unknown[]) => unknown)(...structuredClone(given))
    return got instanceof Promise ? got.then(what => structuredClone(what)) : got
  }])) as Partial<ElectronBridge>
  // Where a file lies that somebody drops
  Object.assign(electron, { designer: { pathOfDropped: ({ name }: File) => name.endsWith('.experiment.json') ? `D:\\experiments\\${name}` : '' } })

  /** The backend is at one address, and the rig runtime of a session of v1 at another one */
  class Socket {
    static OPEN = 1
    constructor(url: string) { return (url === RUNTIME_URL ? new v1.runtime.Socket(url) : new backend.Socket(url)) as unknown as Socket }
  }

  return Object.assign(world, {
    backend,
    electron,
    v1,
    Socket,
    /** Somebody starts a session now, with an experiment by its name; backend.playTo() lets it run */
    begin(name: string, { rehearsal, ...options }: Partial<SessionOptions> = {}): void {
      world.next = { ...options, ...rehearsal && { rehearsal } }
      begin({ experimentFile: world.experiments.find(one => one.name === name)!.file, rehearsal: !!rehearsal }, Date.now())
    },
    /** ... with an experiment of v1; v1.runtime.playTo() lets it run */
    async beginDesign(name: string, { animal = null, ...options }: Partial<OptionsV1> & { animal?: string | null } = {}): Promise<void> {
      const { path, file } = world.designs.find(({ file }) => file === `${name}.experiment.json`)!
      v1.next = options
      void v1.start(`design:${file}`, { design: path, ...animal && { subject: { id: animal } } }, Date.now())
      await v1.isReady()
    },
    /** The X of the window, as the main process hears it */
    pressX(): void {
      if (world.shown) for (const take of heard.close) take()
      else world.isWindowClosed = true
    },
    /** Somebody has edited the rig file, or saved an experiment in the scene designer; the program tells the window of it */
    changeRig(rig: Rig | null): void {
      world.rigFile = rig
      for (const take of heard.rig) take(rig)
    },
    saveInDesigner(design: LibraryDesign): void {
      world.designs = world.designs.map(one => one.path === design.path ? design : one)
      if (!known(design.path)) world.otherDesigns.push(design)
      for (const take of heard.saved) take(design.path)
    },
    blacken,
    cover(is: boolean, how: 'covered' | 'minimised' = 'covered'): void { for (const take of heard.covered) take(is, is ? how : null) },
    /** Screens come or go */
    plug(screens: Screen[]): void {
      world.screens = screens
      for (const take of heard.screens) take(screens)
    },
    closeStimulus,
  })
}
export type World = Awaited<ReturnType<typeof createWorld>>
