// What the main process of the pretended PC knows for the sessions of v1 before they start: the rig files (electron/rig.cjs), the animals that have
// run (electron/animals.cjs), the screen that is black after a session (electron/blackScreen.cjs), and the files of the scene designer that lie
// elsewhere on the disk (electron/designs.cjs).
import type { KnownAnimal, LibraryDesign, Rig, RigWater } from '../../../src/electron.d.ts'
import { RIG } from './rig.ts'

const REST = new Date(2026, 11, 24, 21, 29, 40).getTime(), HOUR = 3_600_000, DAY = 24 * HOUR

const LIMITS = { maxPulseMs: 300, minIntervalMs: 250, maxTotalMsPerSession: 60_000 }
const rigFile = (name: string, { ball = `port ${RIG.port}, profile v1`, valve = 'device Dev1, channel ao0', water = {}, ...more }: Omit<Partial<Rig>, 'water'> & { ball?: string, valve?: string, water?: Partial<RigWater> | null } = {}): Rig => ({
  path: `D:\\rigs\\${name}.json`, name, isSimulated: false,
  devices: [{ name: 'ball', role: 'motion', what: ball }, ...water ? [{ name: 'valve', role: 'reward', what: valve }] : []], dataRoot: 'E:\\data', folder: { isThere: true, canWrite: true, freeBytes: 512e9 },
  picture: { eyeHeight: 3.7, displayMode: 'latest', displayDelayUs: null }, water: water && { limits: LIMITS, flushMs: 2000, points: [[20, 1.2], [70, 5.575], [150, 12.6], [300, 26.1]], date: '2026-12-03', ...water }, roomNeeded: 1.3e9, problems: [],
  canChoose: { dataFolder: true, ballPort: ball.startsWith('port'), waterOutput: water !== null && valve.startsWith('device') }, inFile: {}, ...more
})
export const RIGS = {
  /** A ball and a valve that somebody has calibrated */
  real: rigFile('rig-a'),
  simulated: { ...rigFile('sim', { ball: 'simulated', valve: 'simulated', water: { flushMs: null, points: null, date: null } }), path: 'C:\\three-maze\\rigs\\sim.json', isSimulated: true },
  withoutValve: rigFile('rig-b', { water: null }),
  /** The valve is on a port of its own */
  twoPorts: rigFile('rig-c', { valve: 'port COM6, profile v1' }),
  /** It allows shorter rewards than most experiments ask for */
  tight: rigFile('rig-a', { water: { limits: { ...LIMITS, maxPulseMs: 50 }, points: null, date: null } }),
  /** Its disk has not the room that a session needs */
  full: rigFile('rig-a', { folder: { isThere: true, canWrite: true, freeBytes: 820e6 } }),
  /** That of another PC: neither its port nor its disk is here */
  elsewhere: rigFile('setup-2', { ball: 'port COM7, profile v1', dataRoot: 'F:\\vr\\data', folder: { isThere: false, canWrite: false, freeBytes: null } }),
  broken: { path: 'D:\\rigs\\rig-a.json', name: 'rig-a.json', isSimulated: false, devices: [], problems: ['/safety/reward: missing: a rig with a valve says how much water it may give: "safety": {"reward": {"maxPulseMs": <longest pulse>, "minIntervalMs": <shortest time between two>, "maxTotalMsPerSession": <open time in a session>}}.'] },
} satisfies Record<string, Rig>

const ran = (id: string, ago: number, sex: string, birth: string, weight_g: number, notes?: string): KnownAnimal => ({ subject: { id, sex, birth, weight_g, ...notes && { notes } }, ranAt: REST - ago })
/** Those of a day at the rig, and two that were trained last week */
export const animals = (): KnownAnimal[] => [
  ran('M0417', 0.9 * HOUR, 'female', '2026-08-31', 23.4), ran('M0416', 1.8 * HOUR, 'female', '2026-08-31', 22.8, 'slow in the first ten trials'), ran('M0412', 2.8 * HOUR, 'male', '2026-08-12', 26.9), ran('M0409', 25 * HOUR, 'male', '2026-08-12', 27.5),
  ran('M0415', 26 * HOUR, 'female', '2026-08-31', 24.1), ran('\u5c0f\u767d', 27 * HOUR, 'female', '2026-07-02', 25.2), ran('M0398', 6 * DAY, 'male', '2026-06-18', 28.8), ran('M0397', 6.1 * DAY, 'male', '2026-06-18', 29.3),
]

/** The same experiment as somebody has saved it elsewhere, under another name; or one that has a mistake */
export const ownDesign = (its: LibraryDesign, file: string, more: Partial<LibraryDesign> = {}): LibraryDesign =>
  ({ ...its, file: `${file}.experiment.json`, path: `D:\\experiments\\${file}.experiment.json`, isShipped: false, name: file, hash: `hash of ${file}`, look: `look of ${file}`, ...more })
