// What has run on the pretended rig: one record for each past session and rehearsal, the newest first, as the program keeps
// them (keepSessionRecord in electron/preload.cjs).
import { longName, many } from './experiments.ts'
import { RIG } from './rig.ts'
import { stamp } from './session.ts'

/** Of a file as it was; one that has been changed since has another */
export const hashOf = (name: string, hasChanged = false): string => `hash of ${name}${hasChanged ? ', changed' : ''}`

type Mark = { tone: 'warned' | 'bad', text: string }
interface More { rewards?: number, manualRewards?: number, isRehearsal?: boolean, settings?: Record<string, number>, mark?: Mark | null, endedBy?: 'operator' | 'window' | null }
const LABELS: Record<string, [label: string, unit: string]> = {
  WATER_DURATION_MS: ['Reward', 'ms'], WATER_BEHIND_MS: ['Reward behind the start', 'ms'], TRIAL_END_Y: ['Trial ends at', 'cm'], TRIAL_END_X: ['Trial ends at x', 'cm'],
}
export const settingsOf = (values: Record<string, number>) => Object.entries(values).map(([name, value]) => ({ name, label: LABELS[name]![0], unit: LABELS[name]![1], value }))

const MAZES = Object.fromEntries(many().map(({ name, maze }) => [name, maze]))

/** `day`: month and date, `time`: when it began, `lasted`: s */
function record(name: string, [month, date]: number[], [h, min, s]: number[], lasted: number, trials: number, { rewards = trials, manualRewards = 0, isRehearsal = false, settings = { WATER_DURATION_MS: 70, TRIAL_END_Y: 70 }, mark = null, endedBy = 'operator' }: More = {}) {
  const startedAt = new Date(2026, month! - 1, date, h, min, s).getTime(), experiment = `${name}_experiment.py`, sessionId = `${name}_experiment-${stamp(startedAt)}`
  return {
    sessionId, experiment, entry: `serial_custom_experiment_${experiment}`, maze: MAZES[name]! as string | null, experimentHash: hashOf(name), mazeHash: hashOf(MAZES[name]!) as string | null, animal: null as string | null, isRehearsal, startedAt, endedAt: startedAt + 1000 * lasted, sawEnd: true, endedBy,
    trials, rewards, manualRewards, waterMs: (rewards + manualRewards) * settings.WATER_DURATION_MS!, falls: null, distance: 73 * trials, settings: settingsOf(settings), port: isRehearsal ? null : RIG.port, hadValve: isRehearsal ? null : true,
    fps: 60, lateFrames: 0, dataFile: `${RIG.folder}\\${isRehearsal ? 'rehearsals\\' : ''}${sessionId}.txt`, dataBytes: 980 * lasted, operatorFile: manualRewards ? `${RIG.folder}\\${sessionId}.operator.jsonl` : null, error: '', mark,
  }
}
export type SessionRecord = ReturnType<typeof record>
const CORRIDOR = { WATER_DURATION_MS: 70, TRIAL_END_X: 55 }, TWO = { WATER_DURATION_MS: 70, WATER_BEHIND_MS: 35, TRIAL_END_Y: 60 }

export const records = (): SessionRecord[] => [
  record('hallway04', [12, 23], [21, 12, 4], 2468, 112, { manualRewards: 2 }), record('hallway04', [12, 23], [20, 21, 40], 2332, 97),
  record('hallway04', [12, 23], [20, 9, 12], 331, 22, { isRehearsal: true }), record('two_rewards', [12, 23], [14, 5, 33], 2290, 120, { rewards: 96, manualRewards: 1, settings: TWO }),
  record('hallway04', [12, 22], [21, 31, 8], 2420, 128, { rewards: 127, manualRewards: 3 }), record('hallway04', [12, 22], [20, 40, 51], 337, 15, { mark: { tone: 'bad', text: 'ended by itself' }, endedBy: 'window' }),
  record('two_rewards', [12, 22], [19, 58, 20], 224, 15, { rewards: 12, isRehearsal: true, settings: TWO }), record('hallway01', [12, 22], [15, 12, 47], 2402, 133),
  record('hallway04', [12, 21], [21, 8, 15], 2556, 140, { manualRewards: 1, mark: { tone: 'warned', text: 'stimulus 6 % too slow' } }), record('hallway01', [12, 21], [16, 30, 2], 2214, 118), record('hallway04', [12, 19], [20, 55, 39], 2380, 109),
  record('hallway02', [12, 18], [11, 30, 26], 2115, 64), record('hallway04', [12, 18], [10, 41, 3], 2009, 88, { manualRewards: 4 }), record('hallway01', [12, 17], [15, 2, 18], 2451, 126),
  record('hallway04', [12, 16], [20, 47, 55], 2237, 95), record('hallway01', [12, 15], [16, 11, 29], 2340, 121), record('hallway02', [12, 14], [11, 5, 44], 1804, 51, { rewards: 50 }),
  record('hallway01', [12, 12], [15, 25, 10], 2275, 117), record('hallway01', [12, 11], [14, 50, 36], 402, 28, { isRehearsal: true }), record('l_corridor', [12, 9], [17, 2, 21], 2520, 88, { settings: CORRIDOR }),
  record('l_corridor', [12, 9], [16, 41, 7], 288, 11, { isRehearsal: true, settings: CORRIDOR }), record('hallway02', [12, 8], [11, 48, 30], 1922, 47), record('hallway01', [12, 7], [15, 31, 52], 2190, 104),
]
/** Of an experiment of v1, by the name of its file, with the animal that it ran with, or without one */
export function recordV1(name: string, day: number[], time: number[], lasted: number, trials: number, animal: string | null, more: More = {}): SessionRecord {
  const one = record('hallway04', day, time, lasted, trials, more), sessionId = `ses-${stamp(one.startedAt).replace('-', 'T')}_rig-a`, experiment = `${name}.experiment.json`
  return { ...one, sessionId, experiment, entry: `design:${experiment}`, maze: null, mazeHash: null, experimentHash: `hash of ${name}`, animal, settings: [], dataFile: `E:\\data\\${more.isRehearsal ? 'rehearsals\\' : ''}${sessionId}` }
}
/** With those of the other experiments of a lab two years on: some never ran, some were never rehearsed */
export const manyRecords = (): SessionRecord[] => [...records(), ...many().slice(7).flatMap(({ name }, i) => {
  const month = 12 - Math.floor(i / 9), trials = 40 + (i * 37) % 120
  return [
    ...i % 7 === 6 ? [] : [record(name, [month, 21 - (i * 2) % 19], [9 + i % 8, (i * 7) % 60, (i * 13) % 60], (30 + i % 14) * 60 + i, trials, { rewards: trials - i % 4 })],
    ...i % 3 === 1 ? [] : [record(name, [month, 20 - (i * 2) % 19], [8, (i * 11) % 60, 0], 240 + i * 9, 12 + i % 9, { isRehearsal: true })],
  ]
})].sort((a, b) => b.startedAt - a.startedAt)
/** Those of the experiments under their long names (longNames in experiments.ts) */
export const underLongNames = (all: SessionRecord[]): SessionRecord[] => all.map((one) => {
  const old = one.experiment.replace('_experiment.py', ''), name = longName(old), anew = (text: string) => text.replace(old, name)
  return { ...one, sessionId: anew(one.sessionId), experiment: anew(one.experiment), entry: anew(one.entry), experimentHash: hashOf(name), dataFile: anew(one.dataFile) }
})
