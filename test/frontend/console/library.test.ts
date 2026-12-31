// The store of the experiments and mazes (src/stores/library.ts) against a stand-in for Electron's main process: when it
// reads, what it starts, imports, pairs and takes off the list, and what it keeps of the sessions of the store beside it.
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, isReactive, nextTick, reactive, ref, watch } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionRecord } from '../../../src/console/records.ts'
import { storageService } from '../../../src/storage.js'
import { useLibraryStore } from '../../../src/stores/library.ts'
import { useSessionStore } from '../../../src/stores/session.js'
import { libraryRig } from './libraryRig.ts'
import { maze, sha256, sign } from './sampleMazes.ts'
import { sessionBackend, START } from './sessionBackend.ts'

const heavy = vi.hoisted(() => [] as string[])
vi.mock('three', async (original) => {
  heavy.push('three')
  return original()
})

let rig: ReturnType<typeof libraryRig>
beforeEach(() => {
  rig = libraryRig()
  setActivePinia(createPinia())
  for (const level of ['warn', 'error', 'log'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
const open = new Set<{ close(): void }>()
afterEach(() => {
  for (const library of open) library.close()
  open.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The store of a control window, once it has read everything */
async function openLibrary() {
  setActivePinia(createPinia())
  const library = useLibraryStore()
  open.add(library)
  library.open()
  await library.look()
  return library
}
type Library = Awaited<ReturnType<typeof openLibrary>>
/** The list in short: 'a in S', a pair as '+ a in T'; and the mazes without an experiment */
const inShort = ({ entries, mazes }: Library) =>
  [entries.map(({ name, maze, isPair }) => `${isPair ? '+ ' : ''}${name} in ${maze?.name}`), mazes.map(({ name }) => name)]
const drop = (name: string, content: string | object) => new File([typeof content === 'string' ? content : JSON.stringify(content)], name)
const choose = (name: string, content: string | object, basePath = 'maze://m0123456789abcdef/') => {
  rig.dialog = { name, path: `D:\\mazes\\${name}`, basePath, content: typeof content === 'string' ? content : JSON.stringify(content) }
}
/** Soon, but on a busy PC not at once */
const until = (check: () => void) => vi.waitFor(check, { timeout: 30_000, interval: 5 })
/** What lies in the stores of the lists of v0.3 */
const stores = () => structuredClone({ scenes: rig.scenes, files: rig.files })
const EXPERIMENT = (file: string) => ({ name: file, filename: file, type: 'python' })

/** Two experiments in one shipped maze, and a shipped maze that nobody uses */
function ship() {
  rig.experiments = { 'hallway04_experiment.py': { maze: 'S', about: 'A hallway' }, 'probe_experiment.py': { maze: 'S', isFalling: true } }
  rig.ship('S')
  rig.ship('Z')
}

// It has to be the first test of the file: what one has loaded, the others find loaded
it('the list needs neither three.js nor the compiler', async () => {
  ship()
  rig.scenes = { serial_custom_1: { id: 'serial_custom_1', config: maze('T') } }
  const library = await openLibrary()
  await until(() => expect(library.entries[0]!.maze!.floor).toBe('40 × 60 cm'))
  await library.importFiles([drop('U.json', maze('U'))])
  expect([inShort(library), heavy]).toEqual([[['hallway04 in S', 'probe in S'], ['Z', 'T', 'U']], []])
  await library.importFiles([drop('broken.json', '{')]) // of which only the reader of experiments tells the line
  expect(heavy).toEqual(['three'])
}, 60_000) // on a busy PC the compiler takes longer to load than a test may last

describe('reading', () => {
  it('gives the lists at once, and the floors and problems of the mazes a moment later', async () => {
    ship()
    rig.ship('S', maze('S', { objects: [sign('a.png'), sign('b.png')] }))
    rig.images.add('maze://s/a.png')
    const library = useLibraryStore()
    expect([library.isLoaded, library.entries, library.mazes, library.records, library.warnings]).toEqual([false, [], [], [], []])
    library.open()
    open.add(library)
    await library.look()
    expect(library.isLoaded).toBe(true)
    expect(library.entries.map(({ name, problems, errors, maze }) => [name, problems, errors, maze!.floor])).toEqual([['hallway04', null, 0, ''], ['probe', null, 0, '']])
    await until(() => expect(library.entries.map(({ problems }) => problems?.length)).toEqual([1, 1]))
    expect(library.entries[0]).toMatchObject({ errors: 1, problem: '', maze: { floor: '40 × 60 cm' }, problems: [{ severity: 'error', pointer: '/objects/6/material/map' }] })
    expect(library.mazes[0]).toMatchObject({ name: 'Z', floor: '40 × 60 cm', problems: [] })
  })

  it('looks at a maze once as long as it stays the same, but again for an image that was missing', async () => {
    ship()
    rig.ship('Z', maze('Z', { objects: [sign('a.png')] }))
    const library = await openLibrary()
    await until(() => expect(library.mazes[0]!.problems).toHaveLength(1))
    const { maze: seen } = library.entries[0]!
    rig.images.add('maze://z/a.png')
    await library.look()
    await until(() => expect(library.mazes[0]!.problems).toEqual([]))
    expect(library.entries[0]!.maze!.config).toBe(seen!.config)
    expect(library.entries[0]!.maze!.problems).toBe(seen!.problems)
    const asked = rig.count('fetch')
    await library.look()
    rig.ship('S', maze('S', { description: 'edited' }))
    await library.look()
    expect([library.entries[0]!.maze!.about, library.entries[0]!.problems, rig.count('fetch')]).toEqual(['edited', null, asked])
    await until(() => expect(library.entries[0]!.problems).toEqual([]))
  })

  it('looks at a new maze once for two looks, at none that has a problem, and tells of all together', async () => {
    const own = { ...maze('G'), _basePath: { 'image 1': 'AAAA' } } // from a list whose worlds were moved for it
    rig.scenes = { gallery_custom_1: { id: 'gallery_custom_1', config: own } }
    for (const name of ['A', 'B', 'C', 'D', 'E', 'F']) rig.ship(name, maze(name, { objects: [sign('a.png')] }))
    const library = await openLibrary(), told = vi.fn()
    watch(() => library.mazes, told, { flush: 'sync' })
    await library.look()
    told.mockClear() // the lists were read twice, before anything was known of the mazes
    await until(() => expect(library.mazes.map(({ problems }) => problems?.length)).toEqual([1, 1, 1, 1, 1, 1, undefined]))
    expect([told.mock.calls.length, rig.count('fetch')]).toEqual([1, 6])
    expect(library.mazes.at(-1)).toMatchObject({ name: 'G', problems: null, floor: '', problem: expect.stringMatching(/^It was made for a list of older versions/) })
  })

  it('happens again when the window gets the focus and when the scene designer has added a maze, until the window goes', async () => {
    const library = await openLibrary()
    ship()
    window.dispatchEvent(new Event('focus'))
    await until(() => expect(library.entries).toHaveLength(2))
    rig.scenes = { serial_custom_1: { id: 'serial_custom_1', config: maze('T') } }
    storageService.announceScenes()
    await until(() => expect(library.mazes.map(({ name }) => name)).toEqual(['Z', 'T']))
    library.open() // twice is once
    await library.look()
    const asked = rig.count('getLibrary')
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('focus'))
    await library.look()
    expect(rig.count('getLibrary')).toBe(asked + 1) // one for all who have asked before it begins
    library.close()
    window.dispatchEvent(new Event('focus'))
    storageService.announceScenes()
    const heard = new Promise<void>((resolve) => { const stop = storageService.onScenesAnnounced(() => { stop(); resolve() }) })
    storageService.announceScenes()
    await heard
    expect(rig.count('getLibrary')).toBe(asked + 1)
  })

  it('that has begun before does not answer who asks now', async () => {
    const library = await openLibrary(), { electron } = window as any, read = electron.getLibrary
    let answer = () => {}
    electron.getLibrary = async () => { // it has read the folders, and its answer takes a while
      const early = await read()
      await new Promise<void>(resolve => { answer = resolve })
      return early
    }
    const asked = rig.count('getLibrary'), first = library.look()
    await until(() => expect(rig.count('getLibrary')).toBe(asked + 1))
    ship()
    electron.getLibrary = read
    const second = library.look()
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(rig.count('getLibrary')).toBe(asked + 1) // it waits, or the first would come last and win
    answer()
    await first
    expect(library.entries).toEqual([])
    await second
    expect(library.entries).toHaveLength(2)
  })

  it('takes what cannot be read now for what it was, and says so', async () => {
    ship()
    rig.scenes = { serial_custom_1: { id: 'serial_custom_1', config: maze('T') } }
    rig.sessions = [{ sessionId: 's1', startedAt: 1, experiment: 'a.py' }]
    const library = await openLibrary()
    const before = [inShort(library), library.records.length]
    Object.assign(rig, { experiments: {}, scenes: {}, damages: ['The list of past sessions was damaged.'] })
    for (const name of ['getLibrary', 'getStoredScenes']) rig.fails.add(name)
    await library.look()
    expect([inShort(library), library.records.length]).toEqual(before)
    expect(library.warnings).toEqual([
      'The list of past sessions was damaged.',
      'The experiments and the mazes of public/mazes cannot be read now: EBUSY: resource busy or locked',
      'The list of the imported mazes cannot be read now: EBUSY: resource busy or locked'
    ])
    rig.fails.add('getStoreProblems') // then the page goes on to say what it knows, and that it has a list
    await library.look()
    expect([library.isLoaded, inShort(library), library.warnings.length]).toEqual([true, before[0], 3])
    rig.fails.clear()
    await library.look()
    expect([inShort(library), library.records.length, library.warnings]).toEqual([[[], ['S', 'Z']], 1, ['The list of past sessions was damaged.']])
  })

  it('asks for the records of the past sessions until it has them, and then no more, however often it looks', async () => {
    rig.sessions = [{ sessionId: 's1', startedAt: 1, experiment: 'a.py' }]
    rig.fails.add('getSessionRecords')
    const library = await openLibrary()
    expect([library.isLoaded, library.records.length, library.warnings]).toEqual([true, 0, ['The records of the past sessions cannot be read now: EBUSY: resource busy or locked']])
    rig.fails.clear()
    await library.look()
    expect([library.records.length, library.warnings]).toEqual([1, []])
    const asked = rig.count('getSessionRecords')
    await library.look()
    expect(rig.count('getSessionRecords')).toBe(asked)
  })

  it('has no experiments to tell of until the files have been read once', async () => {
    rig.fails.add('getLibrary')
    const library = await openLibrary()
    expect([library.isLoaded, library.warnings.length]).toEqual([false, 1])
    rig.fails.clear()
    const { electron } = window as any, read = electron.getLibrary
    electron.getLibrary = async () => ({ experiments: 'x' })
    await library.look()
    expect([library.isLoaded, library.warnings]).toEqual([false, [expect.stringMatching(/^The experiments and the mazes .* cannot be read now: /)]])
    electron.getLibrary = read
    await library.look()
    expect([library.isLoaded, library.warnings.length]).toEqual([true, 0])
  })

  it('keeps the mazes out of Vue\'s reactivity, also where a page holds an entry', async () => {
    ship()
    const { entries: [entry] } = await openLibrary()
    expect(isReactive(ref(entry!).value.maze!.config)).toBe(false)
  })

  it('gives in a browser what is kept there, and nothing to run', async () => {
    const kept: Record<string, string> = { customScenes: JSON.stringify({ gallery_custom_1: { id: 'gallery_custom_1', config: maze('T') } }) }
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => { kept[key] = value } })
    vi.stubGlobal('window', new EventTarget())
    const library = await openLibrary()
    expect([library.isLoaded, inShort(library), library.warnings]).toEqual([true, [[], ['T']], []])
    expect(await library.importFiles([drop('U.json', maze('U', { objects: [sign('a.png')] }))])).toMatchObject([{ why: '' }])
    expect(library.mazes[1]!.config!._basePath).toBe('') // nobody can read what lies beside the file
    expect(await library.start('x')).toEqual({ isOpen: false, why: 'Experiments run in the program three-maze, not in a browser.' })
    expect(await library.importMaze()).toEqual([])
    expect(inShort(library)).toEqual([[], ['T', 'U']])
  })
})

describe('starting', () => {
  const OWN = 'serial_custom_experiment_hallway04_experiment.py'
  const opened = () => rig.asked.filter(([what]) => what === 'openScene').map(([, ...args]) => args)

  it('opens the window with the experiment and the maze as their files are now', async () => {
    ship()
    const library = await openLibrary()
    rig.ship('S', maze('S', { description: 'edited' }))
    expect(await library.start(OWN)).toEqual({ isOpen: true, why: '' })
    expect(await library.start(OWN, { rehearsal: true })).toEqual({ isOpen: true, why: '' })
    const config = { ...maze('S', { description: 'edited' }), _basePath: 'maze://s/' }
    expect(opened()).toEqual([false, true].map(rehearsal => [OWN, { config, basePath: 'maze://s/', experimentFile: 'hallway04_experiment.py', rehearsal }]))
  })

  it('hands on the settings with which it is to begin, also those of a page that Vue watches', async () => {
    ship()
    const library = await openLibrary(), settings = reactive({ WATER_DURATION_MS: 40 })
    for (const rehearsal of [false, true]) await library.start(OWN, { rehearsal, settings })
    expect(opened().map(([, given]) => [given.rehearsal, given.settings])).toEqual([[false, { WATER_DURATION_MS: 40 }], [true, { WATER_DURATION_MS: 40 }]])
  })

  it('opens a pair under the id of its scene, with the images that the maze has in it', async () => {
    ship()
    const config = { ...maze('T'), _basePath: { 'image 1': 'AAAA' } }
    rig.scenes = { serial_custom_7: { id: 'serial_custom_7', config } }
    rig.files = { serial_custom_7: EXPERIMENT('probe_experiment.py') }
    const library = await openLibrary()
    await library.start('serial_custom_7')
    expect(opened()).toEqual([['serial_custom_7', { config, basePath: null, experimentFile: 'probe_experiment.py', rehearsal: false }]])
  })

  it('is refused in words if it cannot be what the person has seen', async () => {
    ship()
    rig.experiments['a.py'] = { maze: 'Gone' }
    const library = await openLibrary(), why = async (id = OWN) => (await library.start(id)).why
    expect(await why('serial_custom_experiment_a.py')).toBe("There is no maze 'Gone' in public/mazes")
    rig.ship('Gone')
    expect(await why('serial_custom_experiment_a.py')).toBe('a runs in Gone now. Start it again if that is right.')
    rig.experiments['b.py'] = { maze: 'S' }
    expect(await why('serial_custom_experiment_b.py')).toBe('This is no longer on the list.') // nobody can have seen it there
    expect(await why('serial_custom_1')).toBe('This is no longer on the list.')
    rig.scenes = { serial_custom_7: { id: 'serial_custom_7', config: maze('T') } }
    rig.files = { serial_custom_7: EXPERIMENT('gone.py') }
    await library.look()
    expect(await why('serial_custom_7')).toBe('There is no file gone.py in the folder experiments.')

    // The older list of another window has chosen another experiment for the pair
    rig.files = { serial_custom_7: EXPERIMENT('probe_experiment.py') }
    await library.look()
    rig.files = { serial_custom_7: EXPERIMENT('hallway04_experiment.py') }
    expect(await why('serial_custom_7')).toBe('hallway04 runs in T now, and no longer probe. Start it again if that is right.')

    rig.experiments['hallway04_experiment.py']!.maze = 'Z'
    expect(await why()).toBe('hallway04 runs in Z now, and no longer in S. Start it again if that is right.')
    expect(opened()).toEqual([])
    expect(await why()).toBe('') // now the list has shown it
    rig.ship('Z', { name: 'Z' })
    expect(await why()).toBe('The file of the maze Z cannot be read. This is no maze: it has no "objects".')
    delete rig.experiments['hallway04_experiment.py']
    expect(await why()).toBe('This is no longer on the list.')
    expect(opened()).toHaveLength(1)
  })

  it('is refused as long as its files cannot be read, and only then', async () => {
    ship()
    rig.scenes = { serial_custom_7: { id: 'serial_custom_7', config: maze('T') } }
    rig.files = { serial_custom_7: EXPERIMENT('probe_experiment.py') }
    const library = await openLibrary()
    rig.fails.add('getStoredScenes')
    expect(await library.start('serial_custom_7')).toMatchObject({ isOpen: false, why: expect.stringMatching(/^The list of the imported mazes cannot be read now/) })
    expect(await library.start(OWN)).toMatchObject({ isOpen: true })
    rig.fails.add('getLibrary')
    expect(await library.start(OWN)).toMatchObject({ isOpen: false, why: expect.stringMatching(/^The experiments and the mazes .* cannot be read now/) })
  })

  it('passes on why the window did not open', async () => {
    ship()
    const library = await openLibrary(), { electron } = window as any
    const busy = { isOpen: false, why: 'The window of a session is open already (probe_experiment.py). Close it first.' }
    electron.openScene = async () => busy
    expect(await library.start(OWN)).toEqual(busy)
    rig.fails.add('openScene')
    electron.openScene = async () => { throw new Error("Error invoking remote method 'open-scene': TypeError: x is not a function") }
    expect(await library.start(OWN)).toEqual({ isOpen: false, why: 'The window could not be opened: x is not a function' })
  })
})

describe('the experiments of v1', () => {
  const OWN = 'D:\\lab\\mine.experiment.json'
  beforeEach(() => {
    ship()
    rig.shipped = { 'rooms.experiment.json': { name: 'Three rooms', worlds: ['grey', 'red'] }, 'broken.experiment.json': { name: 'Broken', problem: 'There is no world "rom".' } }
    rig.disk = { [OWN]: { name: 'Mine' } }
  })
  const designs = ({ entries }: Library) => entries.filter(({ design }) => design)
  const opened = () => rig.asked.filter(([what]) => what === 'openScene').map(([, ...args]) => args)

  it('stand behind those of v0.3, with their worlds and their text, and without a maze', async () => {
    const library = await openLibrary()
    expect(library.entries.map(({ name, design }) => [name, design?.worlds])).toEqual([
      ['hallway04', undefined], ['probe', undefined], ['Three rooms', ['grey', 'red']], ['Broken', ['room']]
    ])
    expect(library.entries[2]).toEqual({
      id: 'design:rooms.experiment.json', name: 'Three rooms', file: 'rooms.experiment.json', about: 'About Three rooms', maze: null, isPair: false,
      problem: '', problems: [], errors: 0, lastRun: null, lastRehearsal: null, changedSince: '',
      design: {
        path: 'C:\\three-maze\\public\\experiments\\rooms.experiment.json', isShipped: true, worlds: ['grey', 'red'], initialWorld: 'grey', content: '{"v": 1}', basePath: 'maze://Three rooms/',
        hash: sha256('C:\\three-maze\\public\\experiments\\rooms.experiment.json 1'), look: expect.any(String)
      }
    })
    expect(library.entries[0]!.design).toBeNull()
  })

  it('are started by the path of their file, which the main process reads itself', async () => {
    const library = await openLibrary()
    expect(await library.start('design:rooms.experiment.json')).toEqual({ isOpen: true, why: '' })
    expect(await library.start('design:rooms.experiment.json', { allowFailedClock: true, subject: { id: 'm12' } })).toEqual({ isOpen: true, why: '' })
    // Nobody has to say an animal for a rehearsal, and whatever is said of one is not for it. It runs also if the frame clock fails its check
    const { hash } = designs(library)[0]!.design!, settings = { laps: 4 }
    expect(await library.start('design:rooms.experiment.json', { rehearsal: true, settings, hash, subject: { id: 'm12' }, allowFailedClock: false })).toEqual({ isOpen: true, why: '' })
    const design = 'C:\\three-maze\\public\\experiments\\rooms.experiment.json'
    expect(opened()).toEqual([
      ['design:rooms.experiment.json', { design, subject: null, allowFailedClock: undefined }], ['design:rooms.experiment.json', { design, subject: { id: 'm12' }, allowFailedClock: true }],
      ['design:rooms.experiment.json', { design, hash, rehearsal: true, settings }]
    ])
  })

  it('are refused in words if they cannot run, and nothing opens', async () => {
    const library = await openLibrary()
    expect(await library.start('design:broken.experiment.json')).toEqual({ isOpen: false, why: 'There is no world "rom".' })
    const { electron } = window as any
    electron.openScene = async () => ({ isOpen: false, why: 'No rig file is chosen.' })
    expect(await library.start('design:rooms.experiment.json')).toEqual({ isOpen: false, why: 'No rig file is chosen.' })
    expect(opened()).toEqual([])
  })

  it('come to the list by the path of a file, and go off it, and both can be taken back', async () => {
    const library = await openLibrary()
    expect(await library.addDesigns([OWN])).toEqual({ ids: [`design:${OWN}`], refused: [], isChange: true })
    expect([designs(library).at(-1)!.id, library.lastChange]).toEqual([`design:${OWN}`, 'mine.experiment.json is on the list'])
    expect(await library.undo()).toEqual({ isDone: true, why: '' })
    expect(rig.added).toEqual([])
    await library.addDesigns([OWN])
    expect(await library.remove(`design:${OWN}`)).toEqual({ isDone: true, why: '' })
    expect([rig.added, library.lastChange]).toEqual([[], 'Mine is off the list'])
    await library.undo()
    expect(rig.added).toEqual([OWN])
    // One that is there already is no change that could be taken back
    expect(await library.addDesigns([OWN.toUpperCase()])).toEqual({ ids: [`design:${OWN}`], refused: [], isChange: false })
    expect([library.lastChange, (await library.undo()).isDone, rig.added]).toEqual(['', false, [OWN]])
  })

  it('come several at once, and one that cannot be read keeps none of the others off', async () => {
    const other = 'D:\\lab\\other.experiment.json', shipped = 'C:\\three-maze\\public\\experiments\\rooms.experiment.json'
    rig.disk[other] = { name: 'Other' }
    const library = await openLibrary()
    expect(await library.addDesigns([OWN, 'D:\\gone.experiment.json', shipped, other, OWN])).toEqual({
      ids: [`design:${OWN}`, 'design:rooms.experiment.json', `design:${other}`], isChange: true,
      refused: [{ file: 'gone.experiment.json', why: 'Its file is not there: D:\\gone.experiment.json.' }]
    })
    expect([rig.added, library.lastChange]).toEqual([[OWN, other], 'mine.experiment.json and other.experiment.json are on the list'])
    await library.undo()
    expect(rig.added).toEqual([])
  })

  it('that ship stay, and a file that is not there does not come', async () => {
    const library = await openLibrary()
    expect(await library.remove('design:rooms.experiment.json')).toEqual({ isDone: false, why: 'Three rooms is on the list as long as its file is in the folder public/experiments.' })
    expect(await library.addDesigns(['D:\\gone.experiment.json'])).toMatchObject({ ids: [], isChange: false, refused: [{ file: 'gone.experiment.json' }] })
    expect(designs(library)).toHaveLength(2)
  })

  it('of one title are told apart by their files', async () => {
    const copy = 'D:\\lab\\rooms-2.experiment.json', twins = ['D:\\a\\x.experiment.json', 'D:\\b\\x.experiment.json']
    rig.disk = { [copy]: { name: 'Three rooms' }, [twins[0]!]: { name: 'X' }, [twins[1]!]: { name: 'X' } }
    rig.added = [copy, ...twins]
    expect(designs(await openLibrary()).map(({ name }) => name)).toEqual(['Three rooms (rooms)', 'Broken', 'Three rooms (rooms-2)', 'X (in a)', 'X (in b)'])
  })

  it('are not missed where an older main process tells of none', async () => {
    const { electron } = window as any, { getLibrary } = electron
    electron.getLibrary = async () => { const { designs, ...older } = await getLibrary(); return older }
    expect(designs(await openLibrary())).toEqual([])
  })
})

describe('importing', () => {
  it('a maze from the dialog keeps it as the lists of v0.3 do, for an experiment', async () => {
    const library = await openLibrary(), now = Date.now()
    choose('T.json', maze('T', { description: 'Two arms' }))
    const [done, ...others] = await library.importMaze()
    expect([done, others]).toEqual([{ file: 'T.json', mazes: [library.mazes[0]!.id], why: '', words: '', notes: [] }, []])
    const { id } = library.mazes[0]!
    expect(Number(/^serial_custom_(\d{13})$/.exec(id)![1])).toBeGreaterThanOrEqual(now)
    expect(rig.scenes).toEqual({ [id]: { id, path: 'D:\\mazes\\T.json', config: { ...maze('T', { description: 'Two arms' }), _basePath: 'maze://m0123456789abcdef/' } } })
    expect(library.mazes).toMatchObject([{ id, name: 'T', about: 'Two arms', isImported: true, path: 'D:\\mazes\\T.json', problem: '' }])
    rig.dialog = null
    expect(await library.importMaze()).toEqual([])
    // Two at the same moment, and one that another window has put there for the next
    vi.spyOn(Date, 'now').mockReturnValue(now + 100_000)
    rig.scenes[`serial_custom_${now + 100_001}`] = { id: `serial_custom_${now + 100_001}`, config: maze('W') }
    await library.importFiles([drop('U.json', maze('U')), drop('V.json', maze('V'))])
    expect(library.mazes.map(({ id, name }) => [Number(id.slice(14)) - now, name]).slice(1)).toEqual([[100_000, 'U'], [100_001, 'W'], [100_002, 'V']])
    rig.fails.add('selectMazeFile')
    expect(await library.importMaze()).toMatchObject([{ mazes: [], why: 'It cannot be read: EBUSY: resource busy or locked' }])
  })

  it('the same maze again adds nothing and says so, also if it is a shipped one', async () => {
    ship()
    const library = await openLibrary()
    choose('T.json', maze('T'))
    const [first] = await library.importMaze(), before = stores()
    expect(await library.importMaze()).toEqual([{ ...first, words: 'T is on the list already.' }])
    choose('Z.json', maze('Z'), 'maze://z/')
    expect(await library.importMaze()).toEqual([{ file: 'Z.json', mazes: ['Z'], why: '', words: 'Z is on the list already.', notes: [] }])
    expect(stores()).toEqual(before)
  })

  it('another maze of the same name is added beside the first, and it is said what still runs in that one', async () => {
    ship()
    rig.experiments['b.py'] = {} // which has no maze
    const library = await openLibrary()
    choose('T.json', maze('T'))
    await library.importMaze()
    const [old] = library.mazes.filter(({ name }) => name === 'T')
    await library.pair(old!.id, 'probe_experiment.py')
    choose('T.json', maze('T', { description: 'edited' }))
    const [done] = await library.importMaze()
    const its = library.mazes.find(({ id }) => id === done!.mazes[0])!
    expect(its.name).toMatch(/^T \(\d+ \w+, \d\d:\d\d(:\d\d\.\d\d\d)?\)$/)
    expect(done!.words).toBe(`There is another maze of this name, in which probe still runs. The new one is ${its.name}.`)
    expect(library.entries.find(({ isPair }) => isPair)!.maze).toMatchObject({ id: old!.id, config: maze('T') })
    const paired = library.entries.find(({ isPair }) => isPair)!
    expect(new Set(['T', its.name, paired.maze!.name]).size).toBe(3)
    await library.remove(paired.id)
    expect(library.lastChange).toBe(`probe no longer runs in ${paired.maze!.name}`)
    // A shipped one, too, by the name that the list has for it
    rig.ship('S', maze('Hallway Scene V4'))
    choose('S.json', maze('S', { description: 'mine' }))
    expect((await library.importMaze())[0]!.words).toMatch(/^There is another maze of this name, in which hallway04 and probe still run\. The new one is S \(/)
    choose('S.json', maze('Hallway Scene V4', { description: 'mine' }))
    expect(await library.importMaze()).toMatchObject([{ words: '' }])
    choose('Z.json', maze('Z', { description: 'mine' }))
    expect((await library.importMaze())[0]!.words).toMatch(/^There is another maze of this name\. The new one is Z \(/)
  })

  it('an experiment of the scene designer adds a maze for each world, with the notes of what is different', async () => {
    ship()
    const library = await openLibrary()
    const rooms = (floor: object = {}) => {
      const world = { fall: 'gravity', objects: [{ type: 'box', id: 'floor', size: [40, 1, 60], position: [0, -0.5, 0], ...floor }], spawns: { start: { position: [0, 0, 0] } } }
      return {
        format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, meta: { title: 'Two rooms' }, initialWorld: 'near',
        worlds: { far: { ...world, spawns: { start: { position: [5, 0, 0] } } }, near: world }
      }
    }
    choose('rooms.experiment.json', rooms())
    const [done] = await library.importMaze()
    expect(done).toMatchObject({ why: '', words: '', notes: [expect.stringMatching(/^far: The start is at x 5/)] })
    expect(done!.mazes.map(id => library.mazes.find(maze => maze.id === id)!.name)).toEqual(['Two rooms - near', 'Two rooms - far'])
    expect(Object.keys(rig.scenes)).toEqual(done!.mazes)
    // Again, and edited: said once, and not for each world
    expect(await library.importMaze()).toMatchObject([{ mazes: done!.mazes, words: '2 of its mazes are on the list already.' }])
    await library.pair(done!.mazes[0]!, 'probe_experiment.py')
    choose('rooms.experiment.json', rooms({ size: [50, 1, 60] }))
    expect(await library.importMaze()).toMatchObject([{
      words: 'There are other mazes of the same names, in which probe still runs. The new ones have the later time behind their names.'
    }])
    expect(library.mazes).toHaveLength(4)
  })

  it('a file that is no maze is refused with the reason, and nothing changes', async () => {
    const library = await openLibrary()
    choose('T.json', '{\n "name": "T",\n "objects": [],\n}')
    expect(await library.importMaze()).toEqual([{
      file: 'T.json', mazes: [], words: '', notes: [], why: 'The file is not valid JSON. Line 3, column 15: there is a comma too many (a trailing comma) before the closing }; remove it.'
    }])
    const folder = Object.assign(drop('T.json', ''), { text: async () => { throw new Error('A requested file could not be found') } })
    expect((await library.importFiles([drop('photo.png', 'x'), drop('T.json', '{}'), folder, drop('U.json', maze('U'))])).map(({ file, why }) => [file, why])).toEqual([
      ['photo.png', 'A maze is a .json file.'], ['T.json', 'This is no maze: it has no "name" and no "objects".'],
      ['T.json', 'It cannot be read: A requested file could not be found'], ['U.json', '']
    ])
    expect(inShort(library)).toEqual([[], ['U']])
  })

  it('a file that is dropped brings the images beside it along', async () => {
    const library = await openLibrary(), path = 'D:\\mazes\\T\\T.json'
    rig.dropped = { [path]: { 'assets/a.png': new Uint8Array([1, 2, 3]), 'b.png': new Uint8Array([4]) } }
    const [done] = await library.importFiles([drop('T.json', maze('T', { objects: [sign('./assets/a.png'), sign('.\\b.png'), sign('gone.png')] }))])
    expect(rig.scenes[done!.mazes[0]!]).toMatchObject({ path, config: { _basePath: { './assets/a.png': 'AQID', '.\\b.png': 'BA==' } } })
    await until(() => expect(library.mazes[0]!.problems).toMatchObject([{ pointer: '/objects/7/material/map' }]))
    expect(vi.mocked(console.warn).mock.calls).toEqual([['The image gone.png of T cannot be read:', new Error('it is not in the folder of the experiment')]])
  })

  it('a copy of a shipped maze whose images are others is another maze', async () => {
    const config = maze('S', { objects: [sign('./assets/a.png')] })
    ship()
    rig.ship('S', config)
    rig.dropped = { 'D:\\mine\\S.json': { 'assets/a.png': new Uint8Array([9]) } }
    const library = await openLibrary()
    const [done] = await library.importFiles([drop('S.json', config)]), its = library.mazes.find(({ id }) => id === done!.mazes[0])!
    expect(its).toMatchObject({ isImported: true, config: { _basePath: { './assets/a.png': 'CQ==' } } })
    expect(done!.words).toBe(`There is another maze of this name, in which hallway04 and probe still run. The new one is ${its.name}.`)
    expect((await library.importFiles([drop('S.json', config)]))[0]).toMatchObject({ mazes: done!.mazes, words: `${its.name} is on the list already.` })
  })

  it('is not taken for refused if the list cannot be read afterwards', async () => {
    rig.scenes = { serial_custom_1: { id: 'serial_custom_1', config: maze('T') } }
    const library = await openLibrary(), { electron } = window as any, store = electron.storeCustomScene
    electron.storeCustomScene = async (scene: object) => { rig.fails.add('getStoredScenes'); return store(scene) }
    const [done] = await library.importFiles([drop('T.json', maze('T', { description: 'another' }))])
    expect(done).toEqual({ file: 'T.json', mazes: [Object.keys(rig.scenes)[1]], why: '', words: '', notes: [] })
    expect([library.mazes.length, library.warnings]).toEqual([1, [expect.stringMatching(/^The list of the imported mazes cannot be read now/)]])
    rig.fails.clear()
    await library.look()
    expect(library.mazes.some(({ id }) => id === done!.mazes[0])).toBe(true)
  })

  it('is refused as long as nobody knows what is on the list', async () => {
    const library = await openLibrary()
    rig.fails.add('getStoredScenes')
    expect(await library.importFiles([drop('T.json', maze('T'))])).toMatchObject([{ mazes: [], why: expect.stringMatching(/^The list of the imported mazes cannot be read now/) }])
    expect(rig.scenes).toEqual({})
  })

  it('leaves no half of a file on the list if the disk refuses the rest', async () => {
    const library = await openLibrary(), { electron } = window as any, store = electron.storeCustomScene
    let left = 1
    electron.storeCustomScene = async (scene: object) => left-- > 0 && store(scene)
    const world = { fall: 'gravity', objects: [{ type: 'box', id: 'floor', size: [40, 1, 60], position: [0, -0.5, 0] }], spawns: { start: { position: [0, 0, 0] } } }
    choose('rooms.json', { format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'near', worlds: { far: world, near: { ...world, objects: [] } } })
    expect(await library.importMaze()).toMatchObject([{ mazes: [], why: 'The list could not be changed: the disk did not take it.' }])
    expect([rig.scenes, library.mazes]).toEqual([{}, []])
  })
})

describe('pairing', () => {
  const T = 'serial_custom_100000000001'
  beforeEach(() => {
    ship()
    rig.scenes = { [T]: { id: T, config: maze('T') } }
  })

  it('puts the experiment where the lists of v0.3 look for it, and can be taken back', async () => {
    const library = await openLibrary(), before = stores()
    expect(await library.pair(T, 'hallway04_experiment.py')).toEqual({ isDone: true, why: '', id: T })
    expect(stores()).toEqual({ ...before, files: { [T]: EXPERIMENT('hallway04_experiment.py') } })
    expect(inShort(library)).toEqual([['hallway04 in S', '+ hallway04 in T', 'probe in S'], ['Z']])
    expect(library.lastChange).toBe('hallway04 runs in T')
    expect(await library.undo()).toEqual({ isDone: true, why: '' })
    expect([stores(), library.lastChange]).toEqual([before, ''])
    expect(inShort(library)).toEqual([['hallway04 in S', 'probe in S'], ['Z', 'T']])
    expect(await library.undo()).toEqual({ isDone: false, why: 'There is nothing to take back.' })
  })

  it('of a maze from another list, or of one that is there for another experiment, makes a scene of its own', async () => {
    rig.scenes = { gallery_custom_100000000001: { id: 'gallery_custom_100000000001', config: maze('T') }, serial_custom_100000000002: { id: 'serial_custom_100000000002', config: maze('T') } }
    rig.files = { serial_custom_100000000002: { name: 'a.js', content: 'the work of somebody', type: 'javascript' } }
    const library = await openLibrary(), before = stores()
    const { id } = await library.pair(library.mazes.find(({ name }) => name === 'T')!.id, 'probe_experiment.py')
    const second = await library.pair(library.entries.at(-1)!.maze!.id, 'hallway04_experiment.py')
    expect(stores()).toEqual({
      scenes: { ...before.scenes, [id]: { id, config: maze('T') }, [second.id]: { id: second.id, config: maze('T') } },
      files: { ...before.files, [id]: EXPERIMENT('probe_experiment.py'), [second.id]: EXPERIMENT('hallway04_experiment.py') }
    })
    expect(inShort(library)).toEqual([['hallway04 in S', '+ hallway04 in T', 'probe in S', '+ probe in T'], ['Z']])
  })

  it('gives a maze to experiments that have none: every further one gets a scene with the maze and its file', async () => {
    Object.assign(rig.experiments, { 'a.py': {}, 'b.py': { maze: 'Gone' } })
    rig.scenes[T].path = 'D:\\mazes\\T.json'
    const library = await openLibrary()
    expect((await library.pair(T, 'a.py')).id).toBe(T)
    const { id } = await library.pair(T, 'b.py')
    expect(rig.scenes[id]).toEqual({ id, path: 'D:\\mazes\\T.json', config: maze('T') })
    expect(inShort(library)[0]).toEqual(['+ a in T', 'b in undefined', '+ b in T', 'hallway04 in S', 'probe in S'])
    // Its file has got another name: the pair goes on with that one
    delete rig.experiments['a.py']
    await library.pair(T, 'hallway04_experiment.py', T)
    expect(library.lastChange).toBe('hallway04 runs in T, in the place of a.py in T')
  })

  it('of a shipped maze keeps its name, so that an edit of its file counts', async () => {
    const library = await openLibrary(), before = stores()
    const { id } = await library.pair('Z', 'probe_experiment.py')
    expect(rig.scenes[id]).toEqual({ id, shipped: 'Z', config: { ...maze('Z'), _basePath: 'maze://z/' } })
    rig.ship('Z', maze('Z', { description: 'edited' }))
    await library.start(id)
    expect(rig.asked.at(-1)).toMatchObject(['openScene', id, { config: { description: 'edited' }, experimentFile: 'probe_experiment.py' }])
    await library.remove(id)
    expect(stores()).toEqual(before)
    expect(inShort(library)).toEqual([['hallway04 in S', 'probe in S'], ['Z', 'T']])
  })

  it('takes the place of a pair, with another experiment or with another maze', async () => {
    const library = await openLibrary(), paired = { [T]: EXPERIMENT('probe_experiment.py') }
    await library.pair(T, 'hallway04_experiment.py')
    expect(await library.pair(T, 'probe_experiment.py', T)).toEqual({ isDone: true, why: '', id: T })
    expect(rig.files).toEqual(paired)
    expect(library.lastChange).toBe('probe runs in T, in the place of hallway04 in T')
    const { id } = await library.pair('Z', 'probe_experiment.py', T)
    expect([Object.keys(rig.scenes), rig.files]).toEqual([[T, id], { [id]: EXPERIMENT('probe_experiment.py') }])
    expect(inShort(library)).toEqual([['hallway04 in S', 'probe in S', '+ probe in Z'], ['T']])
    await library.undo()
    expect([Object.keys(rig.scenes), rig.files]).toEqual([[T], paired])
    await library.pair('Z', 'hallway04_experiment.py')
    const { id: other } = library.entries.find(({ maze, isPair }) => isPair && maze!.name === 'Z')!
    await library.pair(T, 'hallway04_experiment.py', other) // away from a shipped maze, whose scene goes
    expect(Object.keys(rig.scenes)).toEqual([T, expect.stringMatching(/^serial_custom_\d{13}$/)])
    expect(inShort(library)).toEqual([['hallway04 in S', '+ hallway04 in T', 'probe in S', '+ probe in T'], ['Z']])
  })

  it('is refused in words if it is there, or if one of the two is not', async () => {
    rig.experiments['b.py'] = { isUnreadable: true }
    rig.scenes.gallery_custom_9 = { id: 'gallery_custom_9', config: { name: 'odd' } }
    rig.scenes.gallery_custom_8 = { id: 'gallery_custom_8', config: { ...maze('G'), _basePath: { 'image 1': 'AAAA' } } }
    const library = await openLibrary(), before = stores()
    expect(await library.pair('S', 'probe_experiment.py')).toEqual({ isDone: false, why: 'probe runs in S already.', id: 'serial_custom_experiment_probe_experiment.py' })
    const why = async (...args: Parameters<Library['pair']>) => (await library.pair(...args)).why
    expect(await why('gone', 'probe_experiment.py')).toBe('This maze is no longer on the list.')
    expect(await why('gallery_custom_9', 'probe_experiment.py')).toMatch(/^This is no maze/)
    expect(await why('gallery_custom_8', 'probe_experiment.py')).toMatch(/^It was made for a list of older versions/)
    expect(await why(T, 'a.py')).toBe('There is no file a.py in the folder experiments.')
    expect(await why(T, 'b.py')).toBe('The file cannot be read: access was denied')
    expect(await why(T, 'probe_experiment.py', 'gone')).toBe('The pair whose place this one was to take is no longer on the list.')
    rig.fails.add('getStoredScenes')
    expect(await why(T, 'probe_experiment.py')).toMatch(/^The list of the imported mazes cannot be read now/)
    rig.fails.clear()
    rig.fails.add('getLibrary')
    expect(await why(T, 'probe_experiment.py')).toMatch(/^The experiments and the mazes .* cannot be read now/)
    expect([stores(), library.lastChange]).toEqual([before, ''])
    // What was done before can still be taken back
    rig.fails.clear()
    await library.pair(T, 'probe_experiment.py')
    await why(T, 'probe_experiment.py')
    expect(library.lastChange).toBe('probe runs in T')
    await library.undo()
    expect(stores()).toEqual(before)
  })

  it('a copy of the maze that the experiment names is refused: that entry is there', async () => {
    rig.ship('C', maze('T'))
    rig.experiments['c.py'] = { maze: 'C' }
    rig.files = { [T]: EXPERIMENT('probe_experiment.py') }
    const library = await openLibrary()
    expect(await library.pair(T, 'c.py', T)).toEqual({ isDone: false, why: 'c runs in T already.', id: 'serial_custom_experiment_c.py' })
  })
})

describe('taking something off the list', () => {
  it('leaves the maze of a pair, and takes every copy of a maze with all that was stored for it', async () => {
    ship()
    const ids = ['gallery_custom_100000000001', 'physics_custom_100000000002', 'serial_custom_100000000003', 'serial_custom_100000000004']
    rig.scenes = Object.fromEntries(ids.map(id => [id, { id, config: maze('T') }]))
    rig.files = { [ids[2]!]: EXPERIMENT('probe_experiment.py'), [ids[3]!]: EXPERIMENT('probe_experiment.py'), [ids[1]!]: { name: 'a.js', type: 'javascript' } }
    const library = await openLibrary(), before = stores()
    expect(await library.remove(ids[0]!)).toEqual({ isDone: false, why: 'probe runs in this maze: take that off the list first.' })
    expect(await library.remove(ids[2]!)).toEqual({ isDone: true, why: '' })
    expect([inShort(library), library.lastChange]).toEqual([[['hallway04 in S', 'probe in S'], ['Z', 'T']], 'probe no longer runs in T'])
    expect(stores()).toEqual({ ...before, files: { [ids[1]!]: { name: 'a.js', type: 'javascript' } } })
    const between = stores()
    expect(await library.remove(ids[0]!)).toEqual({ isDone: true, why: '' })
    expect([stores(), inShort(library)[1], library.lastChange]).toEqual([{ scenes: {}, files: {} }, ['Z'], 'T is off the list'])
    await library.undo() // one step, and not two
    expect([stores(), (await library.undo()).isDone]).toEqual([between, false])
  })

  it('takes one thing, also if somebody presses twice: the maze of a pair stays', async () => {
    ship()
    const id = 'serial_custom_100000000001' // that of the pair and of its maze
    rig.scenes = { [id]: { id, config: maze('T') }, gallery_custom_1: { id: 'gallery_custom_1', config: maze('U') } }
    rig.files = { [id]: EXPERIMENT('probe_experiment.py') }
    const library = await openLibrary(), before = stores(), gone = { isDone: false, why: 'It is no longer on the list.' }
    expect(await Promise.all([library.remove(id), library.remove(id)])).toEqual([{ isDone: true, why: '' }, gone])
    expect([inShort(library), stores()]).toEqual([[['hallway04 in S', 'probe in S'], ['Z', 'U', 'T']], { ...before, files: {} }])
    await library.undo()
    expect(stores()).toEqual(before)
    expect(await Promise.all([library.remove('gallery_custom_1'), library.remove('gallery_custom_1')])).toEqual([{ isDone: true, why: '' }, gone])
    await library.remove(id)
    // The other way round: the maze has got an experiment before it can go
    const [paired, removed] = await Promise.all([library.pair(id, 'probe_experiment.py'), library.remove(id)])
    expect([paired.isDone, removed]).toEqual([true, { isDone: false, why: 'probe runs in this maze: take that off the list first.' }])
    await library.remove(id)
    expect((await library.remove(id)).isDone).toBe(true) // now it is the maze that a person sees and means
    expect(rig.scenes).toEqual({})
  })

  it('puts back what was damaged under the id that it had', async () => {
    rig.scenes = JSON.parse(`{ "serial_custom_1": { "config": { "name": "T", "objects": [] } }, "gallery_custom_2": { "id": "serial_custom_1", "config": 7 }, "constructor": { "id": "constructor" } }`)
    const library = await openLibrary(), before = stores()
    for (const id of Object.keys(before.scenes)) {
      expect(await library.remove(id), id).toEqual({ isDone: true, why: '' })
      expect(Object.keys(rig.scenes).sort(), id).toEqual(Object.keys(before.scenes).filter(other => other !== id).sort())
      expect(await library.undo(), id).toEqual({ isDone: true, why: '' })
      expect(stores(), id).toEqual({ files: {}, scenes: { ...rig.scenes, [id]: { ...before.scenes[id], id } } })
    }
    expect(Object.entries(rig.scenes).sort().map(([id, { config }]) => [id, config])).toEqual(Object.entries(before.scenes).sort().map(([id, { config }]) => [id, config]))
  })

  it('touches nothing that lies in a folder', async () => {
    ship()
    const library = await openLibrary()
    expect((await library.remove(library.entries[0]!.id)).why).toBe('hallway04 is on the list as long as its file is in the folder experiments.')
    expect((await library.remove('Z')).why).toBe('Z is on the list as long as its file is in the folder public/mazes.')
    expect((await library.remove('serial_custom_9')).why).toBe('It is no longer on the list.')
    expect(rig.asked.filter(([what]) => /^(store|delete)/.test(what))).toEqual([])
  })
})

it('whatever the disk refuses, the list is as it was before, and it is said', async () => {
  const acts: Array<[(library: Library) => Promise<{ isDone: boolean, why: string }>, string[]]> = [
    [library => library.pair('Z', 'probe_experiment.py'), ['storeCustomScene', 'storeControlFile']],
    [library => library.pair('Z', 'probe_experiment.py', 'serial_custom_1'), ['storeCustomScene', 'storeControlFile', 'deleteControlFile']],
    [library => library.remove('serial_custom_2'), ['deleteStoredScene']]
  ]
  for (const [act, writes] of acts) {
    for (const [write, how] of writes.flatMap(name => [[name, 'fails'], [name, 'refuses']] as const)) {
      Object.assign(rig, libraryRig())
      const own = rig = libraryRig()
      ship()
      own.scenes = { serial_custom_1: { id: 'serial_custom_1', config: maze('T') }, serial_custom_2: { id: 'serial_custom_2', config: maze('U') } }
      own.files = { serial_custom_1: EXPERIMENT('hallway04_experiment.py') }
      const library = await openLibrary(), before = stores(), list = inShort(library), { electron } = window as any
      const original = electron[write]
      electron[write] = async (...args: unknown[]) => { // once: afterwards the disk takes it
        electron[write] = original
        if (how === 'fails') throw new Error(`Error invoking remote method 'x': Error: ENOSPC: no space left on device`)
        return false
      }
      const reason = how === 'fails' ? 'ENOSPC: no space left on device' : 'the disk did not take it'
      expect(await act(library), `${write} ${how}`).toMatchObject({ isDone: false, why: `The list could not be changed: ${reason}.` })
      expect([stores(), inShort(library), library.lastChange], `${write} ${how}`).toEqual([before, list, ''])
      library.close()
    }
  }
  // Also if it takes nothing any more, and nothing can be put back. The step back waits until it does
  const library = await openLibrary(), writes = ['storeCustomScene', 'storeControlFile', 'deleteStoredScene', 'deleteControlFile'], own = rig
  const { id } = await library.pair('Z', 'probe_experiment.py')
  for (const write of writes) own.fails.add(write)
  const refused = { isDone: false, why: 'The list could not be changed: EBUSY: resource busy or locked.' }
  expect([await library.remove(id), await library.undo(), library.lastChange]).toEqual([refused, refused, 'probe runs in Z'])
  own.fails.clear()
  expect([await library.undo(), id in own.scenes]).toEqual([{ isDone: true, why: '' }, false])
})

describe('the records of sessions', () => {
  const FILE = 'hallway04_experiment.py', ENTRY = `serial_custom_experiment_${FILE}`
  let backend: ReturnType<typeof sessionBackend>['backend']
  beforeEach(() => {
    ship()
    const { window } = globalThis
    backend = sessionBackend().backend // virtual time from here on
    Object.assign((window as any).electron, (globalThis.window as any).electron)
    vi.stubGlobal('window', window)
  })

  /** A control window: both stores, connected */
  async function openWindow() {
    setActivePinia(createPinia())
    const library = useLibraryStore(), session = useSessionStore()
    open.add({ close: () => { library.close(); session.disconnect() } })
    library.open()
    session.connect()
    await vi.advanceTimersByTimeAsync(100)
    return { library, session }
  }
  /** What becomes of a promise of the library, while time goes on */
  async function done<T>(promise: Promise<T>): Promise<T> {
    await vi.advanceTimersByTimeAsync(100)
    return promise
  }
  const kept = () => rig.sessions as SessionRecord[]
  const hashes = () => ({ experimentHash: sha256(`${FILE} S 1`), mazeHash: sha256(rig.mazes.S!.text + '{}') })
  const run = { experiment: FILE, maze: 'S', dataFile: 'D:\\three-maze-data\\x.txt' }

  it('are made when one begins to run, every minute, and at its end', async () => {
    const { library } = await openWindow()
    expect(await done(library.start(ENTRY))).toMatchObject({ isOpen: true })
    backend.begin(run)
    await backend.goOn(1)
    const begun = kept()[0]!
    expect(begun).toMatchObject({ entry: ENTRY, experiment: FILE, maze: 'S', ...hashes(), sawEnd: false, trials: 0, isRehearsal: false })
    expect([library.records, library.entries[0]!.lastRun]).toEqual([[], null]) // it still runs
    rig.experiments[FILE]!.version = 2 // an edit that comes too late for it
    backend.status!.trials = 7
    await backend.goOn(58)
    expect([rig.count('keepSessionRecord'), kept()[0]!.trials]).toEqual([1, 0])
    await backend.goOn(2)
    expect([rig.count('keepSessionRecord'), kept()[0]]).toMatchObject([2, { trials: 7, ...hashes(), sawEnd: false }])

    backend.say({ state: 'ended', endedAt: Date.now(), trials: 9, rewards: 8, settings: [{ name: 'TRIAL_END_Y', label: 'Trial ends at', unit: 'cm', min: 20, max: 90, value: 60 }] })
    await backend.goOn(3)
    expect([kept().length, rig.count('keepSessionRecord')]).toEqual([1, 3])
    expect(library.records).toEqual(kept())
    expect(library.entries[0]!.lastRun).toMatchObject({ sawEnd: true, trials: 9, rewards: 8, ...hashes(), settings: [{ name: 'TRIAL_END_Y', value: 60 }] })
    expect(library.entries[0]!.lastRehearsal).toBeNull()
  })

  it('of a rehearsal tell what has changed since', async () => {
    const { library } = await openWindow()
    await done(library.start(ENTRY, { rehearsal: true }))
    backend.begin({ ...run, rehearsal: true, driver: 'walker' })
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    expect(library.entries[0]).toMatchObject({ lastRun: null, lastRehearsal: { sawEnd: true, isRehearsal: true }, changedSince: '' })
    rig.ship('S', maze('S', { description: 'edited' }))
    await done(library.look())
    expect(library.entries.map(({ changedSince }) => changedSince)).toEqual(['The maze has changed', ''])
  })

  it('of an experiment of v1 have the hash of its file, whatever the session calls it, and how its trials ended', async () => {
    rig.shipped = { 'rooms.experiment.json': { name: 'Three rooms' } }
    const entry = 'design:rooms.experiment.json', hash = sha256('C:\\three-maze\\public\\experiments\\rooms.experiment.json 1')
    const { library } = await openWindow()
    await done(library.start(entry))
    backend.begin({ ...run, experiment: 'rooms', maze: null, isV1: true })
    await backend.goOn(1)
    backend.happens('trial_end', 1, { durationS: 3.2, rewarded: true, outcome: 'found', block: null, world: 'red' })
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    expect(kept()[0]).toMatchObject({
      entry, experiment: 'rooms', maze: null, experimentHash: hash, mazeHash: null, isRehearsal: false, sawEnd: true, v1: { tally: [{ block: null, world: 'red', outcome: 'found', trials: 1, rewarded: 1 }] }
    })
    expect(library.entries.at(-1)!.lastRun).toMatchObject({ sessionId: kept()[0]!.sessionId })

    // Another window, which has not started it, asks what is shown
    rig.shown = { id: entry, experimentFile: 'rooms.experiment.json', design: { hash } }
    await openWindow()
    backend.begin({ ...run, experiment: 'rooms', maze: null })
    await backend.goOn(1)
    expect(kept()[0]).toMatchObject({ entry, experimentHash: hash, sawEnd: false })
  })

  it('of a rehearsal of v1 tell it from a session, and whether the experiment has changed since', async () => {
    rig.shipped = { 'rooms.experiment.json': { name: 'Three rooms' } }
    const entry = 'design:rooms.experiment.json', { library } = await openWindow(), line = () => library.entries.at(-1)!
    await done(library.start(entry, { rehearsal: true }))
    backend.begin({ ...run, experiment: 'rooms', maze: null, isV1: true, rehearsal: true, driver: 'walker' })
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    expect(kept()[0]).toMatchObject({ entry, isRehearsal: true, sawEnd: true })
    expect(line()).toMatchObject({ lastRun: null, lastRehearsal: { sessionId: kept()[0]!.sessionId }, changedSince: '' })
    rig.shipped['rooms.experiment.json']!.version = 2
    await done(library.look())
    expect(line().changedSince).toBe('The experiment has changed')
  })

  it('know what was started also if somebody has pressed again, which is refused while the window opens', async () => {
    const { library } = await openWindow(), { electron } = window as any, { openScene } = electron
    let isShown = false
    electron.openScene = async (...args: unknown[]) => {
      if (isShown) return { isOpen: false, why: 'The window of a rehearsal is open already' }
      isShown = true
      await new Promise(resolve => setTimeout(resolve, 500)) // its page is being loaded
      return openScene(...args)
    }
    const first = library.start(ENTRY, { rehearsal: true })
    await vi.advanceTimersByTimeAsync(200)
    expect([(await done(library.start(ENTRY, { rehearsal: true }))).isOpen, (await done(library.start('serial_custom_experiment_probe_experiment.py'))).isOpen]).toEqual([false, false])
    await vi.advanceTimersByTimeAsync(500)
    expect((await first).isOpen).toBe(true)
    backend.begin({ ...run, rehearsal: true, driver: 'walker' })
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    expect(library.entries[0]).toMatchObject({ lastRehearsal: hashes(), changedSince: '' })
  })

  it('have the file of the steps, which the step that ends a session can bring only after the end', async () => {
    const { library } = await openWindow()
    await done(library.start(ENTRY))
    backend.begin(run)
    await backend.goOn(1)
    const operatorFile = 'D:\\three-maze-data\\x.operator.jsonl', end = { state: 'ended' as const, endedAt: Date.now() + 100, trials: 4 }
    backend.say(end)
    await vi.advanceTimersByTimeAsync(10)
    const [before] = library.records
    expect(before).toMatchObject({ sawEnd: true, trials: 4, operatorFile: null })
    backend.say({ operatorFile })
    await backend.goOn(3)
    expect([library.records, rig.count('keepSessionRecord')]).toEqual([[{ ...before, operatorFile }], 3])

    // Also a window that is opened after the end; and in a session it is there with the first step
    library.close()
    rig.sessions = [before]
    const next = await openWindow()
    expect(next.library.records).toEqual([{ ...before, operatorFile }])
    vi.setSystemTime(Date.now() + 60_000)
    backend.begin(run)
    await backend.goOn(1)
    backend.say({ operatorFile })
    await backend.goOn(1)
    expect(kept()[0]).toMatchObject({ sawEnd: false, operatorFile })
  })

  it('are renewed also after the clock was set back', async () => {
    const { library } = await openWindow()
    await done(library.start(ENTRY))
    backend.begin(run)
    await backend.goOn(1)
    vi.setSystemTime(Date.now() - 3_600_000)
    backend.status!.trials = 5
    await backend.goOn(2)
    expect(kept()).toMatchObject([{ trials: 5, endedAt: backend.status!.startedAt, ...hashes() }])
  })

  it('are not made of a start that failed or was given up', async () => {
    const { library } = await openWindow()
    backend.begin(run) // the one before it, which has run
    const { status } = backend
    for (const [state, dataFile] of [['failed', 'D:\\three-maze-data\\y.txt'], ['ended', undefined]] as const) {
      await done(library.start(ENTRY))
      backend.status = { ...status!, sessionId: `starting ${state}`, dataFile, startedAt: Date.now() }
      backend.say({ state: 'starting' })
      await backend.goOn(1)
      backend.say({ state, endedAt: Date.now(), ...(state === 'failed' && { error: 'No COM3' }) })
      await backend.goOn(1)
    }
    expect(kept().map(({ sessionId }) => sessionId)).toEqual([status!.sessionId])
  })

  it('of a session that is lost are as good as they can be, and say so', async () => {
    const { library, session } = await openWindow()
    await done(library.start(ENTRY))
    backend.begin(run)
    backend.say({ trials: 5 })
    await vi.advanceTimersByTimeAsync(3000)
    expect(session.state).toBe('lost')
    expect(library.records).toMatchObject([{ sawEnd: false, endedAt: session.heardAt, trials: 5, ...hashes() }])
    backend.say({ trials: 6 }) // it was only silent
    await vi.advanceTimersByTimeAsync(10)
    expect([library.records, kept()[0]!.trials]).toEqual([[], 6])

    backend.breakOff({ stop: true })
    backend.startAgain()
    await vi.advanceTimersByTimeAsync(3000)
    expect(session.state).toBe('failed')
    expect(library.records).toMatchObject([{ sawEnd: false, trials: 6, error: expect.stringMatching(/^The backend stopped during this session/) }])
  })

  it('go on in a window that is opened later, which knows from the first what was started', async () => {
    const first = await openWindow(), mark = { tone: 'bad', text: 'samples missing' } as const
    await done(first.library.start(ENTRY))
    backend.begin(run)
    await backend.goOn(1)
    await done(first.library.mark(first.session.status!.sessionId, mark))
    first.library.close()
    await done(first.session.disconnect())
    rig.experiments[FILE]!.version = 2
    backend.say({ trials: 12 })
    const { electron } = window as any, read = electron.getSessionRecords
    electron.getSessionRecords = async () => { // the link to the backend is quicker
      await new Promise(resolve => setTimeout(resolve, 500))
      return read()
    }
    const { library } = await openWindow()
    await backend.goOn(1)
    electron.getSessionRecords = read
    expect(kept()).toMatchObject([{ sawEnd: false, trials: 12, entry: ENTRY, ...hashes(), mark }])
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    expect(library.records).toMatchObject([{ sawEnd: true, trials: 12, entry: ENTRY, ...hashes(), mark }])

    // The next window finds it as it is, though the backend still tells of it
    const count = rig.count('keepSessionRecord'), before = kept()
    library.close()
    await openWindow()
    await backend.goOn(2)
    expect([rig.count('keepSessionRecord'), kept()]).toEqual([count, before])
  })

  it('of one that ended while no window was open have the end that the backend tells', async () => {
    const first = await openWindow()
    await done(first.library.start(ENTRY))
    backend.begin({ ...run, dataFile: undefined, trials: null }) // of which nothing else says that it has run
    await backend.goOn(1)
    first.library.close()
    await done(first.session.disconnect())
    backend.say({ state: 'ended', endedAt: Date.now() })
    const { library } = await openWindow()
    expect(library.records).toMatchObject([{ sawEnd: true, trials: null, entry: ENTRY, ...hashes() }])
  })

  it('of one that no window has seen are made afterwards, without what nobody knows', async () => {
    backend.begin(run)
    backend.say({ state: 'ended', endedAt: Date.now(), trials: 3 })
    setActivePinia(createPinia())
    const library = useLibraryStore(), session = useSessionStore()
    open.add({ close: () => { library.close(); session.disconnect() } })
    session.connect() // it knows the session before the library is open, and nothing new comes of it
    await vi.advanceTimersByTimeAsync(100)
    library.open()
    await vi.advanceTimersByTimeAsync(100)
    expect(library.records).toMatchObject([{ sawEnd: true, trials: 3, entry: '', maze: null, experimentHash: null, mazeHash: null }])
    expect(library.entries[0]!.lastRun).toBeNull() // it may have run in another maze than the one that it names

    // Of one whose window is open the main process knows the entry, but not how the files were at its start. An
    // experiment that keeps no data file has run all the same if the ball has sent anything
    for (const [i, experimentFile] of ['probe_experiment.py', FILE].entries()) {
      rig.shown = { id: ENTRY, experimentFile, rehearsal: false, config: maze('S') }
      vi.setSystemTime(START + 60_000 * (i + 1))
      backend.begin({ ...run, dataFile: undefined, samples: { count: 5, perSecond: 0, ageMs: 40 } })
      backend.say({ state: 'ended', endedAt: Date.now() })
      await backend.goOn(1)
      expect(kept()[0]).toMatchObject({ entry: i ? ENTRY : '', maze: i ? 'S' : null, experimentHash: null, startedAt: START + 60_000 * (i + 1) })
    }
    expect(library.entries[0]!.lastRun).toMatchObject({ startedAt: START + 120_000 })
    // Nor does a question without an answer cost the record
    rig.fails.add('shownScene')
    vi.setSystemTime(START + 180_000)
    backend.begin(run)
    await backend.goOn(1)
    expect(kept()[0]).toMatchObject({ entry: '', startedAt: START + 180_000 })
  })

  it('of one session that cannot be made cost none of the next', async () => {
    await openWindow()
    backend.begin({ ...run, settings: undefined as never }) // as no backend of today would say
    await backend.goOn(1)
    vi.setSystemTime(Date.now() + 60_000)
    backend.begin(run)
    await backend.goOn(1)
    expect(kept()).toMatchObject([{ sessionId: backend.status!.sessionId }])
  })

  it('take what start() has opened only for the session that it began', async () => {
    const { library } = await openWindow(), { electron } = window as any
    /** Whether the record of the next session is that of ENTRY */
    async function isOf(more: object = {}) {
      vi.setSystemTime(Date.now() + 60_000)
      backend.begin({ ...run, ...more })
      backend.say({ state: 'ended', endedAt: Date.now() })
      await backend.goOn(1)
      const { entry, experimentHash } = kept()[0]!
      expect(experimentHash).toBe(entry ? hashes().experimentHash : null)
      return entry === ENTRY
    }
    await done(library.start(ENTRY))
    expect([await isOf(), await isOf()]).toEqual([true, false]) // the second was begun in another way
    await done(library.start(ENTRY))
    expect(await isOf({ experiment: 'probe_experiment.py' })).toBe(false)
    expect(await isOf({ startedAt: START })).toBe(false) // one from before, of which the backend tells only now
    expect(await isOf()).toBe(true)
    await done(library.start(ENTRY))
    expect(await isOf({ rehearsal: true })).toBe(false)
    // It could not start, and somebody has then begun one in another way
    await done(library.start(ENTRY))
    backend.begin(run)
    backend.status = { ...backend.status!, sessionId: 'failed', state: 'failed', startedAt: Date.now() }
    backend.say({ error: 'No COM3' })
    await backend.goOn(1)
    expect(await isOf()).toBe(false)
    electron.openScene = async () => ({ isOpen: false, why: 'Not now' })
    await done(library.start(ENTRY))
    expect(await isOf()).toBe(false)
  })

  it('have the way of the animal only from a window that has seen it from the first sample on', async () => {
    const walk = async (from: number) => {
      for (let i = 0; i < 20; i++) backend.positions([Date.now() + 50 * i, 0, from - i, 0.5, 0, 1])
      backend.status!.samples = { count: backend.status!.samples.count + 20, perSecond: 20, ageMs: 10 }
      await backend.goOn(1)
    }
    const first = await openWindow()
    backend.begin(run)
    await walk(0)
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    expect(kept()[0]!.distance).toBe(19)

    vi.setSystemTime(Date.now() + 60_000)
    backend.begin(run)
    await walk(0)
    first.library.close()
    await done(first.session.disconnect())
    const { library } = await openWindow() // in the first trial, of which it sees the rest
    await walk(-20)
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    expect(library.records[0]).toMatchObject({ sawEnd: true, distance: null })
  })

  it('are made as long as the store is open, whatever becomes of the component that has opened it', async () => {
    setActivePinia(createPinia())
    const library = useLibraryStore(), session = useSessionStore(), component = effectScope()
    component.run(() => library.open())
    component.stop()
    session.connect()
    await vi.advanceTimersByTimeAsync(100)
    backend.begin(run)
    await backend.goOn(1)
    expect(kept()).toHaveLength(1)
    library.close()
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    expect(kept()).toMatchObject([{ sawEnd: false }])
    await done(session.disconnect())
  })

  it('stay on the list if the disk does not take them, and are tried again with the next look', async () => {
    const { library } = await openWindow()
    await done(library.start(ENTRY))
    rig.refuses.add('keepSessionRecord')
    backend.begin(run)
    backend.say({ state: 'ended', endedAt: Date.now(), trials: 4 })
    await backend.goOn(1)
    await done(library.look())
    expect([library.records.map(({ trials }) => trials), kept(), library.warnings]).toEqual([[4], [], ['The record of a session is not on the disk yet']])
    rig.fails.add('keepSessionRecord')
    await done(library.look())
    expect(library.warnings).toEqual(['The record of a session is not on the disk yet: EBUSY: resource busy or locked'])
    rig.fails.clear()
    rig.refuses.clear()
    const { electron } = window as any, { keepSessionRecord } = electron
    const count = () => rig.count('keepSessionRecord')
    await done(library.look())
    expect([library.records, library.warnings]).toEqual([kept(), []])
    expect(kept()).toMatchObject([{ trials: 4, sawEnd: true }])
    const written = count()
    await done(library.look())
    expect(count()).toBe(written)

    // The first try of an old one ends after a new one has failed: that is tried again all the same
    vi.setSystemTime(Date.now() + 60_000)
    rig.refuses.add('keepSessionRecord')
    backend.begin(run)
    await backend.goOn(1)
    let taken = (_: boolean) => {}
    electron.keepSessionRecord = () => new Promise(resolve => { taken = resolve })
    const looking = library.look()
    await vi.advanceTimersByTimeAsync(1)
    electron.keepSessionRecord = keepSessionRecord
    backend.say({ state: 'ended', endedAt: Date.now(), trials: 5 })
    await vi.advanceTimersByTimeAsync(1)
    taken(true)
    await done(looking)
    rig.refuses.clear()
    await done(library.look())
    expect(kept()[0]).toMatchObject({ trials: 5, sawEnd: true })
  })

  it('are not lost to a look that has asked for them before the last one was made', async () => {
    const { library } = await openWindow(), { electron } = window as any, read = electron.getLibrary
    await done(library.start(ENTRY))
    backend.begin(run)
    await backend.goOn(1)
    electron.getLibrary = async () => { // slower than the records
      await new Promise(resolve => setTimeout(resolve, 500))
      return read()
    }
    const looking = library.look()
    await vi.advanceTimersByTimeAsync(100)
    backend.say({ state: 'ended', endedAt: Date.now() })
    await vi.advanceTimersByTimeAsync(1000)
    await looking
    expect(library.records).toMatchObject([{ sawEnd: true }])
  })

  it('can be given a mark, before or after they are made', async () => {
    const { library, session } = await openWindow()
    await done(library.start(ENTRY))
    backend.begin(run)
    await backend.goOn(1)
    const late = { tone: 'warned', text: 'samples missing' } as const, worse = { tone: 'bad', text: 'ended by itself' } as const
    await done(library.mark(session.status!.sessionId, late))
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    expect(kept()).toMatchObject([{ sawEnd: true, mark: late }])
    await done(library.mark(session.status!.sessionId, worse))
    await done(library.mark('unknown', worse))
    expect(kept()).toMatchObject([{ sawEnd: true, mark: worse }])
    expect(library.records).toEqual(kept())
    // An earlier one keeps its place
    const { sessionId } = session.status!
    vi.setSystemTime(Date.now() + 60_000)
    backend.begin(run)
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    await done(library.mark(sessionId, late))
    expect(library.records.map(({ mark }) => mark)).toEqual([null, late])
  })

  /** Runs one to its end, and gives its id */
  async function runOne(more: object = {}): Promise<string> {
    vi.setSystemTime(Date.now() + 60_000)
    backend.begin({ ...run, ...more })
    backend.say({ state: 'ended', endedAt: Date.now() })
    await backend.goOn(1)
    return backend.status!.sessionId
  }

  it('have what a person says of them, which the program neither overwrites nor sends', async () => {
    const { library, session } = await openWindow()
    await done(library.start(ENTRY))
    backend.begin({ ...run, animal: 'M0471' })
    await backend.goOn(1)
    const { sessionId } = session.status!
    expect(await done(library.say([sessionId], { note: 'Spout moved', animal: 'M0417' }))).toBe('')
    backend.say({ state: 'ended', endedAt: Date.now(), trials: 7 })
    await backend.goOn(1)
    expect(library.records).toMatchObject([{ sawEnd: true, trials: 7, note: 'Spout moved', animal: 'M0417', animalAtStart: 'M0471' }])
    expect(library.entries[0]!.lastRun).toMatchObject({ animal: 'M0417' })
    // What the program writes has the first name, and nothing of what was said
    const sent = rig.asked.filter(([what]) => what === 'keepSessionRecord').at(-1)![1]
    expect([sent.animal, 'note' in sent, 'animalAtStart' in sent]).toEqual(['M0471', false, false])
    library.close()
    expect((await openWindow()).library.records).toEqual(library.records)
    expect(await done(library.say([sessionId], { note: '', animal: '' }))).toBe('')
    expect(library.records[0]).toMatchObject({ animal: 'M0471' })
    for (const name of ['note', 'animalAtStart']) expect(library.records[0]).not.toHaveProperty(name)
  })

  it('that are put away are what ran last all the same', async () => {
    const { library } = await openWindow()
    await done(library.start(ENTRY))
    const id = await runOne({ trials: 7 })
    expect(await done(library.say([id], { isArchived: true }))).toBe('')
    expect([library.records.map(({ isArchived }) => isArchived), library.entries[0]!.lastRun]).toMatchObject([[true], { sessionId: id, trials: 7 }])
  })

  it('take nothing that is not kept, and say why', async () => {
    const { library } = await openWindow(), id = await runOne()
    rig.refuses.add('addToSessionRecords')
    expect(await done(library.say([id], { note: 'x' }))).toBe('the disk did not take it')
    rig.refuses.clear()
    rig.fails.add('addToSessionRecords')
    expect(await done(library.say([id], { note: 'x' }))).toBe('EBUSY: resource busy or locked')
    expect(library.records[0]).not.toHaveProperty('note')
    // One that the disk has not taken yet goes there first
    rig.fails.clear()
    rig.refuses.add('keepSessionRecord')
    const next = await runOne()
    rig.refuses.clear()
    expect([kept().length, await done(library.say([next], { note: 'y' }))]).toEqual([1, ''])
    expect(kept()[0]).toMatchObject({ sessionId: next, added: { note: 'y' } })
  })

  it('of a rehearsal can be deleted: the one before it is the last one then, and it does not come back', async () => {
    const { library, session } = await openWindow(), ids = []
    for (let i = 0; i < 2; i++) {
      await done(library.start(ENTRY, { rehearsal: true }))
      ids.push(await runOne({ rehearsal: true, driver: 'walker' }))
    }
    const own = await runOne()
    expect(library.entries[0]!.lastRehearsal).toMatchObject({ sessionId: ids[1] })
    expect(await done(library.discard([ids[1]!, own]))).toEqual([{ sessionId: ids[1], isGone: true, files: 1, why: '' }, { sessionId: own, isGone: false, files: 0, why: 'Only a rehearsal can be deleted' }])
    expect([library.records.map(({ sessionId }) => sessionId), library.entries[0]!.lastRehearsal]).toMatchObject([[own, ids[0]], { sessionId: ids[0] }])
    await done(library.look())
    expect(library.records).toHaveLength(2)

    // The backend goes on to tell of the last one, whose file of steps comes only now
    await done(library.start(ENTRY, { rehearsal: true }))
    const last = await runOne({ rehearsal: true, driver: 'walker' })
    await done(library.discard([last]))
    backend.say({ operatorFile: 'D:\\three-maze-data\\rehearsals\\x.operator.jsonl' })
    await backend.goOn(2)
    expect([session.status!.sessionId, library.records.length, kept().length, library.warnings]).toEqual([last, 2, 2, []])
    rig.fails.add('discardRehearsals')
    expect(await done(library.discard([ids[0]!]))).toEqual([{ sessionId: ids[0], isGone: false, files: 0, why: 'EBUSY: resource busy or locked' }])
    expect(library.records).toHaveLength(2)
  })

  it('of a rehearsal that is not on the disk yet goes there before it is deleted, or stays: else nobody knew of its files', async () => {
    const { library } = await openWindow()
    await done(library.start(ENTRY, { rehearsal: true }))
    rig.refuses.add('keepSessionRecord')
    const id = await runOne({ rehearsal: true, driver: 'walker' })
    expect([await done(library.discard([id])), rig.discarded, library.records.length]).toEqual([[{ sessionId: id, isGone: false, files: 0, why: 'Its record is not on the disk yet' }], [], 1])
    rig.refuses.clear()
    expect([await done(library.discard([id])), rig.discarded, library.records.length]).toEqual([[{ sessionId: id, isGone: true, files: 1, why: '' }], [id], 0])
  })

  it('are on the disk when a mark has been given, also if there was nothing to say', async () => {
    const { library, session } = await openWindow(), keep = window.electron!.keepSessionRecord!
    window.electron!.keepSessionRecord = async (record) => { // slower than the page
      await new Promise(resolve => setTimeout(resolve, 500))
      return keep(record)
    }
    await done(library.start(ENTRY))
    backend.begin(run)
    await backend.goOn(2)
    let isMarked = false
    backend.say({ state: 'ended', endedAt: Date.now() })
    await nextTick()
    void library.mark(session.status!.sessionId, null).then(() => { isMarked = true })
    await vi.advanceTimersByTimeAsync(100)
    expect([isMarked, kept()[0]!.sawEnd]).toEqual([false, false])
    await vi.advanceTimersByTimeAsync(1000)
    expect([isMarked, kept()[0]]).toMatchObject([true, { sawEnd: true, mark: null }])
  })
})
