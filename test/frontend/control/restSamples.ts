// What the backend says of an experiment before a start, and a screen, for the tests of the page at rest.
import type { Description } from '../../../src/control/rest/descriptions.ts'
import type { Rig, RigWater, Screen } from '../../../src/electron.d.ts'

export const REWARD = { name: 'WATER_DURATION_MS', label: 'Reward', unit: 'ms', min: 30, max: 300, value: 70 }, END = { name: 'TRIAL_END_Y', label: 'Trial ends at', unit: 'cm', min: 20, max: 90, value: 70 }
/** What the backend says of an experiment before a start */
export const described = (file: string, more: Partial<Description> = {}): Description => ({
  experiment: file, maze: 'S', start: { x: 0, z: 0, heading: 0 }, port: 'COM3', ports: [{ name: 'COM3', description: 'USB Serial Device (COM3)' }], output: 'Dev1/ao0', reward: { ms: 70, variable: false }, settings: [REWARD, END], actions: [],
  folder: { path: 'D:\\three-maze-data', isThere: true, canWrite: true, freeBytes: 512e9 }, rehearsal: { available: true }, warnings: [],
  canChoose: { ballPort: true, waterOutput: true, dataFolder: true }, inFile: {}, ...more
})
/** What the main process says of a rig file for the sessions of v1. `water`: null for a rig without a valve */
export const rigSaid = ({ ball = 'port COM5, profile v1', valve = 'device Dev1, channel ao0', water = {} }: { ball?: string, valve?: string, water?: Partial<RigWater> | null } = {}): Rig => ({
  path: 'D:\\rigs\\rig-a.json', name: 'rig-a', isSimulated: ball === 'simulated' && valve === 'simulated',
  devices: [{ name: 'ball', role: 'motion', what: ball }, ...water ? [{ name: 'valve', role: 'reward', what: valve }] : []], dataRoot: 'D:\\data',
  folder: { isThere: true, canWrite: true, freeBytes: 512e9 }, picture: { eyeHeight: 3.7, displayMode: 'latest', displayDelayUs: null },
  water: water && { limits: { maxPulseMs: 300, minIntervalMs: 250, maxTotalMsPerSession: 60_000 }, flushMs: null, points: null, date: null, ...water }, roomNeeded: 1.3e9, problems: [],
  canChoose: { dataFolder: true, ballPort: ball.startsWith('port'), waterOutput: water !== null && valve.startsWith('device') }, inFile: {}
})
export const screen = (id: number, x: number, more: Partial<Screen> = {}): Screen =>
  ({ id, name: 'LG', isPrimary: false, isOwn: false, bounds: { x, y: 0, width: 1920, height: 1080 }, displayFrequency: 60, scaleFactor: 1, pixels: { width: 1920, height: 1080 }, ...more })
