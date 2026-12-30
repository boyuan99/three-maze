// What a start of an experiment of v1 would open and give. The backend, which describes those of v0.3 (ExperimentDescription in
// sessionLink.js), knows nothing of these: the ball, the valve and the data stand in the rig file that a person has chosen, and what one
// reward is in the experiment itself. Plain functions.
//
//   describeDesign(file, { rig, content }, ports)   { description, words }, as describe() of the link gives it: words say why there is
//                                                   none, and then a start would fail for the same reason
//   rewardIn(content)                               what one reward is, by the text of an experiment: { reward, setting }
//   simulatedWords(roles)                           { text, why }: what it means that these parts of a rig are only simulated, before a
//                                                   start and during the session (voice.ts); null if none is
import type { ExperimentFile } from '../experiment/types.ts'
import type { ExperimentDescription, SessionStatus } from './sessionLink.js'
import { lower } from './words.ts'
import type { Port } from './words.ts'

/** The files of the scene designer, which the rig runtime of v1 runs */
export const IS_DESIGN = /\.experiment\.json$/

/** What the main process says of the chosen rig file (window.electron.getRig). With a problem it cannot be used, and the rest may be missing */
export interface RigFacts {
  name: string
  /** `what`: 'simulated', or how it is reached: 'port COM5, profile v1' or 'device Dev1, channel ao0' */
  devices?: ReadonlyArray<{ role: string, what: string }>
  /** The folder of the data */
  dataRoot?: string
  problems: readonly string[]
}
/** null: no rig file is chosen, or nobody can read the experiment */
export interface DesignFacts { rig: RigFacts | null, content: string | null }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Each size that a reward has there, as its text. A zone or a state can have this name, too */
function sizesIn(part: unknown): Set<string> {
  const sizes = new Set<string>()
  JSON.stringify(part ?? null, (key, value) => {
    if (key === 'reward' && isObject(value) && ('durationMs' in value || 'volumeUl' in value)) sizes.add(JSON.stringify(value))
    return value
  })
  return sizes
}

/**
 * Neither if its rewards are of several sizes, or take theirs from a value that the task alone changes. The water of a button is none that the animal
 * earns, and counts only where there is no other. `setting`: that of the operator which says it, by the name of its variable; then the reward is what
 * this starts as
 */
export function rewardIn(content: string): { reward?: NonNullable<SessionStatus['reward']>, setting?: string } {
  const { task }: Partial<ExperimentFile> = JSON.parse(content.replace(/^\uFEFF/, '')), earned = sizesIn(task?.stateMachine), sizes = earned.size ? earned : sizesIn(task?.buttons)
  const [only] = sizes, { durationMs, volumeUl } = sizes.size === 1 ? JSON.parse(only!) : {}, size = durationMs ?? volumeUl
  const name = isObject(size) && typeof size.var === 'string' ? size.var : '', variable = task?.variables?.[name]
  const offered = variable && 'initial' in variable && variable.setting ? variable : null, amount = offered ? offered.initial : size
  if (typeof amount !== 'number') return {}
  return { reward: durationMs === undefined ? { ul: amount } : { ms: amount }, ...(offered && { setting: name }) }
}

/** By their roles in the rig file. Somebody who has tried something out and forgot to choose the real rig again has to see it */
export function simulatedWords(roles: readonly string[] = []): { text: string, why: string } | null {
  const isBall = roles.includes('motion')
  if (!roles.includes('reward')) return isBall ? { text: 'Simulated ball', why: 'The real one does not move the animal' } : null
  return isBall ? { text: 'Simulated rig', why: 'No ball is read, and no valve opens' } : { text: 'Simulated valve', why: 'Rewards are counted, and no water comes' }
}

export function describeDesign(experiment: string, { rig, content }: DesignFacts, ports: Port[] | null): { description: ExperimentDescription | null, words: string } {
  if (!rig) return { description: null, words: 'No rig file is chosen. It says where the ball, the valve and the data are' }
  if (rig.problems.length) return { description: null, words: `The rig file ${rig.name} cannot be used. ${rig.problems.join(' ')}` }
  const whatOf = (role: string) => rig.devices?.find(one => one.role === role)?.what ?? null, valve = whatOf('reward')
  const ms = content === null ? undefined : rewardIn(content).reward?.ms, unreal = simulatedWords(rig.devices?.filter(({ what }) => what === 'simulated').map(({ role }) => role))
  return {
    words: '',
    description: {
      experiment, maze: null, start: null, ports: ports?.map(({ name, description = '' }) => ({ name, description })) ?? null,
      port: /^port ([^,]+)/.exec(whatOf('motion') ?? '')?.[1] ?? null,
      output: valve?.replace(/^device ([^,]+), channel /, '$1/') ?? null,
      reward: { ms: ms ?? null, variable: ms === undefined },
      settings: [], actions: [],
      folder: { path: rig.dataRoot ?? null, isThere: null, canWrite: null, freeBytes: null },
      rehearsal: { available: true }, // the scene designer walks through it
      warnings: [...(unreal ? [`${unreal.text}: ${lower(unreal.why)}`] : []), ...(valve ? [] : ['This rig has no valve: rewards are recorded, and none is given'])]
    }
  }
}
