// What a page can ask of Electron's main process: window.electron, which electron/preload.cjs puts there. In a browser there is
// none of it. "Control window only": any other page gets null or false, and nothing happens.
import type { V0SceneConfig } from './compat/v0/config.ts'
import type { Told } from './console/results.ts'
import type { ExperimentSceneConfig } from './scenes/v1/experimentScene.ts'

/** What does not arrive any more once it is called */
export type Ends = () => void

/** A screen of this PC */
export interface Screen {
  id: number
  /** As the system calls it; '' if it has no name */
  name: string
  isPrimary: boolean
  /** The window that asks is on it */
  isOwn: boolean
  /** On the desktop, in units of the scaling */
  bounds: { x: number, y: number, width: number, height: number }
  displayFrequency: number
  scaleFactor: number
  pixels: { width: number, height: number }
}

/** What the window of a scene is given when it opens */
export interface GivenScene {
  config?: V0SceneConfig | null
  /** Where the images of the maze lie; null if they are in the config, too */
  basePath?: string | null
  /** The file in experiments/ that runs in it: then it is the window of a session, or of a rehearsal */
  experimentFile?: string | null
  rehearsal?: boolean
  /** Values for the settings that the experiment offers, from its first trial on; of v1 by the ids of their variables */
  settings?: Readonly<Record<string, number>>
  /** Of a session what was said of the animal, for the record; null if nobody has said which one it is */
  subject?: Subject | null
  /** In the place of the others an experiment of v1, by the path of its file */
  design?: string
  /** ... The hash of its file as it stands on the page: if somebody has saved another one since, nothing starts */
  hash?: string
  /** ... true: a person has said that it is to run also if the frame clock fails its check; false: the page asks. Without it the program does, if
   *  it comes to that */
  allowFailedClock?: boolean
}
/** The animal of a session, by the fields of schema/subject-v1.schema.json, and any others */
export interface Subject { id: string, [field: string]: unknown }
export interface KnownAnimal {
  /** As it was described at the start of its last session, ms since 1970 */
  subject: Subject
  ranAt: number
}
/** The open window of a session or a rehearsal: what it was given, also after the choice in the list has changed */
export interface ShownScene {
  id: string
  experimentFile: string
  rehearsal: boolean
  /** null for a session of v1 */
  config: V0SceneConfig | null
  basePath: string | null
  /**
   * The experiment of a session of v1, as it runs. `seed`: the one that this session has drawn for its trials, if its file wants that. `settings`:
   * those that were chosen for its start
   */
  design?: Pick<LibraryDesign, 'path' | 'name' | 'worlds' | 'hash' | 'content' | 'basePath'>
    & { eyeHeight: number, seed?: number, settings?: Readonly<Record<string, number>> }
  /** Of its page, CSS pixels: the shape of the live view */
  size: { width: number, height: number }
}

/** What can be chosen for this computer in the place of what an experiment of v0.3 or a rig file says */
export type OwnOfPc = 'dataFolder' | 'ballPort' | 'waterOutput'
/** ... null: as in the file. `constants`: those that are chosen, by the names that an experiment of v0.3 has for them */
export type RigChoice = Record<OwnOfPc, string | null> & { constants: Partial<Record<'PORT' | 'DATA_DIR' | 'DAQ_DEVICE' | 'DAQ_CHANNEL', string>> }
/** `why`: why it cannot be that, '' if nobody has chosen something after all; or, if it is done, that it holds only until the program ends */
export interface Chosen { isDone: boolean, why: string, choice: RigChoice }

/** The rig file that a person has chosen (docs/rig-file-v1.md), with what is chosen for this computer in its place */
export interface Rig {
  path: string
  /** As it calls itself; the name of the file if that cannot be used */
  name: string
  isSimulated: boolean
  /** `what`: 'simulated', or how it is reached: 'port COM5, profile v1' */
  devices: Array<{ name: string, role: string, what: string }>
  /** The folder of the data; missing if the file cannot be used, as all that follows */
  dataRoot?: string
  /** What Windows says of that now. A start makes one that is not there, and whether it can nobody knows before: then canWrite is null. It is
   *  false also if there is no such disk, which has no freeBytes. All are null if the drive does not answer */
  folder?: { isThere: boolean | null, canWrite: boolean | null, freeBytes: number | null }
  /** How a session shows its worlds: the eye above the floor, cm, and the way from sample to sample */
  picture?: { eyeHeight: number, displayMode: 'latest' | 'smooth' | null, displayDelayUs: number | null }
  /** What the valve may give and has given (threemaze/config/describe.py); null for a rig without one */
  water?: RigWater | null
  /** Without so many bytes on the disk of the data no session begins; null if nobody looks */
  roomNeeded?: number | null
  /** What of that which can be chosen for this computer this rig has: a simulated ball has no port */
  canChoose?: Record<OwnOfPc, boolean>
  /** What stands in the file where something else is chosen, and holds */
  inFile?: Partial<Record<OwnOfPc, string>>
  /** What is wrong with it and where, a sentence each. With one it cannot be used */
  problems: string[]
}
export interface RigWater {
  /** What no pulse goes beyond, ms: it is refused, and not shortened */
  limits: { maxPulseMs: number, minIntervalMs: number, maxTotalMsPerSession: number }
  /** The longest flush of the line; null if nobody may flush it */
  flushMs: number | null
  /** How much water a pulse gives, as somebody has measured it: [ms, µl], both rising; and when. null: nobody has */
  points: Array<[ms: number, ul: number]> | null
  date: string | null
}
/** What came of a flush of the valve's line (electron/flush.cjs). `ms`: for how long the valve was open; null if nobody knows. `why`: a sentence, ''
 *  for one that is done. `mayBeOpen`: nobody has said that the valve is closed */
export interface Flushed { outcome: 'done' | 'truncated' | 'refused' | 'failed' | 'unresolved', ms: number | null, why: string, mayBeOpen: boolean }
/** A test of the valve (electron/valveTest.cjs). `valve`: that of the chosen rig file, that on `output` of an NI-DAQ card, which `volts` open, or none */
export interface AskedOfValve { valve: 'rig' | 'output' | 'simulated', output: string, volts: number, ms: number, pulses: number, everyMs: number }
/** What the valve has done in a test until now. `given`: the pulses that were as they should be; `isCut`: one more was cut short. `openMs`: how long it was open in
 *  all, but for a pulse of which nobody can say it; `leastMs`, `meanMs`, `mostMs`: the shortest that was given, their average and the longest, by the clock that
 *  `timing` says; null as long as nobody has measured one */
export interface GivenByValve {
  given: number
  isCut: boolean
  openMs: number
  leastMs: number | null
  meanMs: number | null
  mostMs: number | null
  timing: 'hardware' | 'software' | 'unreported' | null
}
export interface ValveTested extends GivenByValve { outcome: Flushed['outcome'] | 'stopped', why: string, mayBeOpen: boolean }
/** What a flush or a test says meanwhile: just before and behind each pulse of a test; or the program that had opened the valve is gone without a word, or could
 *  not close it, and another one is closing it */
export type ValveNews = { what: 'flush' | 'test' } & (({ pulse: number, isOpen: boolean } & GivenByValve) | { isClosing: true })
/** The rig runtime of a session of v1. Whoever has the token can open the valve */
export interface RuntimeAccess {
  url: string
  token: string
  sessionId: string
  /** The name of the experiment file without .experiment.json */
  experiment: string
  /** That of the session's data */
  folder: string
  /** Which animal it is; null if nobody has said it */
  animal: string | null
}

export interface LibraryExperiment {
  file: string
  /** The first sentence of the file; '' if it has none */
  about: string
  /** The maze that it names; null if it names none */
  maze: string | null
  /** SHA-256 of the file, and for a maze of its JSON and its images; '' if it cannot be read */
  hash: string
  /** It wants open edges, over which the animal can fall */
  isFalling: boolean
  /** Why it cannot run, in words */
  problem?: string
}
export interface LibraryMaze { name: string, content: string | null, basePath: string, hash: string, problem?: string }
/** An experiment of v1: a file of the scene designer */
export interface LibraryDesign {
  file: string
  path: string
  /** It lies in public/experiments, and cannot be taken off the list */
  isShipped: boolean
  /** Its title, or the name of the file without its ending */
  name: string
  /** The first sentence of its description; '' if it has none */
  about: string
  worlds: string[]
  /** The one in which a session starts; null if the file is no experiment */
  initialWorld: string | null
  /** SHA-256 of the file; '' if it cannot be read */
  hash: string
  /** Another one as soon as it looks otherwise: as the hash, but one of its images can have changed as well */
  look: string
  /** The text of the file; null if it cannot be read */
  content: string | null
  /** The address of its folder, where its images are */
  basePath: string
  /** Why it cannot run, in words; '' if it can */
  problem: string
}

export interface MazeFile { name: string, path: string, basePath: string, content: string }

/** What the window of Look shows, as it was when somebody has pressed that: a maze of v0.3, or an experiment of v1 */
export type LookedAt = {
  name: string
  /** The width of the screen of the animal by its height */
  aspect: number
} & ({ maze: V0SceneConfig, design?: undefined } | {
  /** The text of its file, and the address of the folder with its images */
  design: { content: string, basePath: string }
  worlds: string[]
  /** The one to begin with */
  world: string
  /** cm above the floor; without it that of the simulated rig */
  eyeHeight?: number
  maze?: undefined
})

export type Theme = 'system' | 'light' | 'dark'

declare global {
  /** What electron/preload.cjs puts there. The scene designer adds the part that is its own (designer/files/service.ts) */
  interface ElectronBridge {
    // ---- scenes, sessions and rehearsals ----
    /** Opens the window of a scene; `why` says why it is not open, or is ''. For an experiment of v1 it resolves once the session runs, or
     *  with what has kept it from running. Control window only */
    openScene(id: string, given?: GivenScene): Promise<{ isOpen: boolean, why: string }>
    /** Control window only */
    shownScene(): Promise<ShownScene | null>
    /** Closes the window of a session or a rehearsal; resolves, once it is gone, to whether it was open. Control window only */
    closeStimulusWindow(experimentFile: string): Promise<boolean>
    /** Brings the stimulus in front of the control window; resolves to whether there is one. Control window only */
    showStimulus(): Promise<boolean>
    /** Tells when the control window begins to cover the stimulus, or the stimulus is minimised, and when the animal sees it again */
    onStimulusCovered(take: (isCovered: boolean, how: 'covered' | 'minimised' | null) => void): Ends
    getSceneWindowState(): Promise<{ open: boolean }>
    onSceneWindowsChanged(take: (isOpen: boolean) => void): Ends
    /** What the page of a scene window shows; `v1` in the place of `config` for a session of v1. For the backend, of an experiment of v0.3: `rig`, what
     *  is chosen for this computer, and `animal`, the subject of a session */
    getSceneConfig(): Promise<{ sceneName: string, config: V0SceneConfig | null, experimentFile: string | null, rig?: RigChoice['constants'], animal?: Subject, v1?: ExperimentSceneConfig } | null>
    /** The page of a session of v1 cannot show what it was given: the session ends, with these words */
    refuseScene(why: string): void
    /** The backend has begun the session of the page that says so: its animal has run then */
    sessionBegan(): void

    // ---- the backend ----
    getWsPort(): Promise<number>
    /** Whoever has it can open the valve. Control window only */
    getOperatorToken(): Promise<string | null>

    // ---- the rig and the sessions of v1 ----
    /** null if none is chosen. Control window only */
    getRig(): Promise<Rig | null>
    /** The paths of those that can be chosen without asking: the chosen one first, then those before it, and the simulated one. Control window only */
    getRigFiles(): Promise<string[] | null>
    /** Asks a person for the file, unless it is one of those; resolves to the one that is chosen then. Control window only */
    chooseRig(path?: string): Promise<Rig | null>
    /** Tells when a look at the file has found something new */
    onRigChanged(take: (rig: Rig | null) => void): Ends
    /** What is chosen for this computer, for all experiments. Control window only */
    getRigChoice(): Promise<RigChoice | null>
    /** Takes a text as somebody has typed it, or null for as in the file. Refused while a session, a rehearsal, a flush or a test of the valve is on. Control window only */
    chooseForRig(what: OwnOfPc, text: string | null): Promise<Chosen | null>
    /** Asks a person for the folder of the data. Control window only */
    chooseDataFolder(): Promise<Chosen | null>
    /** Opens the valve of that rig once for so many ms, while no session is on, and resolves when it is closed. No session starts meanwhile. Control window only */
    flushLine(ms: number): Promise<Flushed | null>
    /** Closes the valve of a flush at once. Control window only */
    stopFlush(): Promise<void>
    /** Opens a valve once or in a series, while no session is on, and resolves when it is closed. No session, rehearsal or flush starts meanwhile. Control
     *  window only */
    testValve(asked: AskedOfValve): Promise<ValveTested | null>
    /** Closes the valve of a test at once. Control window only */
    stopValveTest(): Promise<void>
    /** Control window only */
    onValve(take: (news: ValveNews) => void): Ends
    /** What the page of the test keeps on this computer: whatever another version of it has written, too. Fails if it cannot be read now. Control window only */
    getValveTest(): Promise<object | null>
    /** Resolves to whether it is on the disk. Control window only */
    keepValveTest(what: object): Promise<boolean>
    /** Tells the rig runtime of the session once it has begun, also if that was before, and null when it has gone. Control window only */
    onRuntime(take: (runtime: RuntimeAccess | null) => void): Ends

    // ---- the animals ----
    /** Those that have run in sessions of v1, the last one first, and what keepTypedAnimal() was given last, which is null again once a session
     *  with an animal runs. Control window only */
    getAnimals(): Promise<{ animals: KnownAnimal[], typed: unknown } | null>
    /** Resolves to whether it is on the disk. Control window only */
    keepTypedAnimal(typed: object | null): Promise<boolean>

    // ---- the window of Look ----
    /** Looks round something in a window of its own, or in the one that is open; `why` says why not, as while a session is on. Control window only */
    openLook(what: LookedAt): Promise<{ isOpen: boolean, why: string }>
    /** For the page of that window: tells what is looked at, at once and whenever it is something else. null in any other window */
    onLook(take: (what: LookedAt | null) => void): Ends
    /** The page of that window closes it, as its X does */
    closeLook(): void

    // ---- the window of the results ----
    /** Shows those of a session that is over in a window of its own, or in the one that is open: `given` as control/results/given.ts has it, as text. While a
     *  stimulus is there it waits for its end. `isAsked`: a person has pressed something for it, and gets the keyboard there. Resolves to whether it is there
     *  or will come. Control window only */
    openResults(given: string, told: Told, isAsked: boolean): Promise<boolean>
    /** What has changed of the session that is shown; with `given` also what else there is of it by now. Control window only */
    tellResults(told: Told, given?: string): void
    /** The window has gone. Control window only */
    onResultsClosed(take: () => void): Ends
    /** Somebody has written a note there: answer() resolves to '' once it is kept, else to why not. Control window only */
    onSaidInResults(answer: (sessionId: string, note: string) => Promise<string>): Ends
    /** For the page of that window: tells what is shown, at once and whenever it is another session, and without `given` what has changed of it */
    onResults(take: (what: { given?: string, told: Told }) => void): Ends
    /** The page of that window keeps a note with the record; resolves to '' if it is kept, else to why not, or to false if nobody has answered */
    sayInResults(sessionId: string, note: string): Promise<string | false>
    /** The page of that window closes it, as its X does; that of the control window can close it, too */
    closeResults(): void

    // ---- screens ----
    /** Tells the id of the screen that is black because a session of v1 has ended there, or null: at once, and at every change */
    onBlackScreen(take: (id: number | null) => void): Ends
    /** Gives it free: the desktop of Windows is seen there again. Control window only */
    freeScreen(): Promise<boolean>
    getDisplays(): Promise<Screen[]>
    /** Tells all of them when one comes, goes or changes, and when the control window has moved to another one */
    onDisplaysChanged(take: (screens: Screen[]) => void): Ends
    /** The one on which a stimulus would open now */
    stimulusDisplay(): Promise<Screen>
    /** The id of the one that a person has chosen for it, or null */
    getPreferredDisplay(): Promise<number | null>
    /** Control window only */
    setPreferredDisplay(id: number): void
    /** The one that this window is on, for the check of its frame clock */
    getWindowDisplayInfo(): Promise<{
      id: number, label: string, displayFrequency: number, scaleFactor: number, bounds: Screen['bounds'], isPrimary: boolean, primaryDisplayFrequency: number, displayCount: number
    } | null>

    // ---- experiments and mazes ----
    /** All of them as their files are now */
    getLibrary(): Promise<{ experiments: LibraryExperiment[], mazes: LibraryMaze[], designs?: LibraryDesign[] }>
    /** Asks a person for files of the scene designer; resolves to their paths. Control window only */
    chooseDesigns(): Promise<string[] | null>
    /** Tells the path of each that the scene designer has saved, whether it is on the list or not */
    onDesignSaved(take: (path: string) => void): Ends
    /** Puts an experiment of v1 on the list, by the path of its file. The scene designer can do that, too */
    addDesign(path: string): Promise<{ isDone: boolean, why: string } | null>
    /** Control window only */
    removeDesign(path: string): Promise<{ isDone: boolean, why: string } | null>
    /** With one of them selected if it is named: the file of an experiment, or a maze. Control window only */
    openFolder(which: 'experiments' | 'mazes', name?: string): Promise<boolean>
    /** Asks a person for the file of a maze; null if none was chosen */
    selectMazeFile(): Promise<MazeFile | null>

    // ---- what is kept from one start to the next ----
    storeCustomScene(scene: { id: string, config: V0SceneConfig, [more: string]: unknown }): Promise<unknown>
    getStoredScenes(): Promise<Record<string, { id: string, config: V0SceneConfig }>>
    deleteStoredScene(id: string): Promise<unknown>
    storeControlFile(id: string, file: object): Promise<unknown>
    getStoredControlFiles(): Promise<Record<string, object>>
    deleteControlFile(id: string): Promise<unknown>
    getThumbnails(keys: string[]): Promise<Record<string, string>>
    storeThumbnail(key: string, dataUrl: string): Promise<unknown>
    /** The records of past sessions, all of them, the newest first. Control window only */
    getSessionRecords(): Promise<unknown[]>
    /** Resolves to whether it is on the disk, or to null for one that was deleted meanwhile. One with the same sessionId is replaced. Control window only */
    keepSessionRecord(record: { sessionId: string, startedAt: number }): Promise<boolean | null>
    /** What a person says of some of them; '' and false take it back. Resolves to whether it is on the disk. Control window only */
    addToSessionRecords(ids: string[], what: { note?: string, animal?: string, isArchived?: boolean }): Promise<boolean>
    /** Their files go to the recycle bin, so many of each, and their records off the list; `why` is '' or says what is still there. Control window only */
    discardRehearsals(ids: string[]): Promise<Array<{ sessionId: string, isGone: boolean, files: number, why: string }> | null>
    /** Shows a file in its folder, one of a session or that from which a maze was imported; resolves to whether it is there. Control window and that of the results only */
    showSessionFile(file: string): Promise<boolean>
    /** Sentences about files of the program that were damaged and have been put aside since it started. Control window only */
    getStoreProblems(): Promise<string[]>

    // ---- the control window itself ----
    /** What prefers-color-scheme says in every window of the program */
    getTheme(): Promise<Theme>
    /** Control window only */
    setTheme(theme: Theme): Promise<boolean>
    /** Lets the button in the task bar flash until the window has the focus. Control window only */
    askAttention(on: boolean): Promise<boolean>
    /** The X was pressed while the window of a session or a rehearsal is open: it closes nothing, the page has to ask. A page that does not
     *  listen is taken for one that hangs, and the main process asks in its place. Control window only */
    onCloseAsked(take: () => void): Ends
    /** Closes the control window, and before it the window of a session that is still open. Control window only */
    closeWindow(): Promise<boolean>

    // ---- the scene designer ----
    /** With an experiment by the path of its file, also in walk mode, or with a maze of public/mazes by its name */
    openDesigner(options?: { file?: string, walk?: boolean, maze?: string }): Promise<unknown>
  }
  interface Window {
    /** Only in Electron, and in tests what they put in its place */
    electron?: Partial<ElectronBridge>
  }
}
