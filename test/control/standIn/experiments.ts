// The files of the folder experiments/ in the states. Four are the program's own; two_rewards, zigzag, tmaze and those of the
// lab two years on are made up, and so are the actions.
export interface Setting { name: string, label: string, unit: string, min: number, max: number, value: number }
export interface Experiment {
  name: string
  file: string
  maze: string
  /** The first sentence of the file */
  about: string
  settings: Setting[]
  actions: Array<{ name: string, label: string }>
  /** Where its trials begin, if that is not the middle of the maze: cm, and rad to the left */
  start?: { x: number, z: number, heading: number }
  /** Over the open edges of its maze */
  canFall?: boolean
  /** It does not build on hallway_base.py: the backend cannot tell what it counts */
  isSparse?: boolean
  /** Its file is not the one that was rehearsed */
  hasChanged?: boolean
  /** The mistake in its file with which a start fails, in the words of the backend. It is on the list all the same */
  mistake?: string
  /** What the backend says of it before a start, where that is not what it says of the others */
  told?: object
}
const reward = (value = 70): Setting => ({ name: 'WATER_DURATION_MS', label: 'Reward', unit: 'ms', min: 30, max: 300, value })
const trialEnd = (value = 70): Setting => ({ name: 'TRIAL_END_Y', label: 'Trial ends at', unit: 'cm', min: 20, max: 90, value })
const experiment = (name: string, maze: string, about: string, settings: Setting[], more: Partial<Experiment> = {}): Experiment =>
  ({ name, file: `${name}_experiment.py`, maze, about, settings, actions: [], ...more })

export const experiments = (): Experiment[] => [
  experiment('hallway04', 'Hallway04', 'A 40 wide hallway with walls all around and water at both ends', [reward(), trialEnd()], { actions: [{ name: 'start_probes', label: 'Five dry trials' }] }),
  experiment('two_rewards', 'Hallway04', 'Full water ahead of the start and half of it behind, every fifth trial dry',
    [reward(), { ...reward(35), name: 'WATER_BEHIND_MS', label: 'Reward behind the start' }, trialEnd(60)], { hasChanged: true }),
  experiment('hallway01', 'Hallway01', 'A 20 wide hallway with walls all around and water at both ends', [reward(), trialEnd()]),
  experiment('hallway02', 'Hallway02', 'A 40 wide hallway with open edges and water at both ends: the player can fall off and goes back to the start after 5 s', [reward(), trialEnd()], { canFall: true }),
  experiment('l_corridor', 'LCorridor', 'An L-shaped corridor with a pillar, and water at the end of the second arm',
    [reward(), { name: 'TRIAL_END_X', label: 'Trial ends at x', unit: 'cm', min: 20, max: 65, value: 55 }], { actions: [{ name: 'open_gate', label: 'Open the gate' }] }),
  experiment('zigzag', 'Zigzag', 'Four walls to run round, and water at the far end', [reward()]),
  experiment('tmaze', 'TMaze', 'Left and right in turn, water in the arm that is due', [reward(60)]),
]
export const sparse = (): Experiment => experiment('open_field_video', 'Hallway02', 'Runs without trials and films the animal; it brings its own code for the ball', [], { isSparse: true })
export const FIVE_ACTIONS = [['start_probes', 'Five dry trials'], ['swap_cards', 'Swap the cards'], ['lamps_off', 'Lamps off for 10 s'], ['next_block', 'Next block'], ['double_gain', 'Double the gain']]
  .map(([name, label]) => ({ name: name!, label: label! }))

/** A lab two years on: 30 experiments, several of them in one maze */
const MORE: Array<[name: string, maze: string, about: string]> = [
  ['hallway04_long', 'Hallway04', 'As hallway04, but a trial ends at 85 cm'], ['hallway04_probe', 'Hallway04', 'Every tenth trial without water'], ['hallway04_dim', 'Hallway04', 'The lamps at a fifth of their light'],
  ['hallway04_slow_gain', 'Hallway04', 'The maze moves half as fast as the ball'], ['hallway01_short', 'Hallway01', 'A trial ends at 40 cm'], ['hallway01_naive', 'Hallway01', 'For the first days: a trial ends at 20 cm'],
  ['hallway02_no_fall', 'Hallway02', 'As hallway02, with a floor under the edges'], ['l_corridor_reversed', 'LCorridor', 'Water at the start, too'], ['l_corridor_dark', 'LCorridor', 'The walls black behind the turn'],
  ['zigzag_wide', 'Zigzag', 'Four walls to run round, further apart'], ['arena_forage', 'SquareArena', 'Water at random places'], ['arena_cards_swapped', 'SquareArena', 'The cards change sides every session'],
  ['arena_one_card', 'SquareArena', 'Only the white card'], ['serial_hallway', 'HallwaySerialMigrated', 'The first hallway, 260 cm long'], ['serial_hallway_gain', 'HallwaySerialMigrated', 'The gain changes after 40 trials'],
  ['fog_near', 'Hallway_fog', 'Fog from 20 cm on'], ['fog_far', 'Hallway_fog', 'Fog from 60 cm on'], ['linear_habituation', 'Hallway01', 'No water, 20 min of running'], ['linear_shaping_1', 'Hallway01', 'Water every 30 cm on the way'],
  ['linear_shaping_2', 'Hallway01', 'Water every 60 cm on the way'], ['remap_a_b', 'Hallway04', 'Changes the walls after 60 trials'], ['remap_a_b_a', 'Hallway04', 'Changes the walls after 40 and after 80 trials'],
  ['reward_70ms_35ms', 'Hallway04', 'Half the water behind the start'],
]
export const many = (): Experiment[] => [...experiments(), ...MORE.map(([name, maze, about], i) => experiment(name, maze, about, [reward(), trialEnd()], { hasChanged: i % 8 === 5 }))]

/** Names as they grow in two years: several differ only at their end */
const LONG: Record<string, string> = {
  hallway04: 'linear_shaping_2_water_every_60_cm', two_rewards: 'linear_shaping_2_water_every_30_cm', hallway01: 'hallway04_probe_every_tenth_trial_dry', hallway04_long: 'hallway04_probe_every_tenth_trial_dim',
  hallway04_probe: 'remap_a_b_a_walls_change_after_40_and_80_trials',
}
export const longName = (name: string): string => LONG[name] ?? name
export const longNames = (list: Experiment[]): Experiment[] => list.map(one => ({ ...one, name: longName(one.name), file: `${longName(one.name)}_experiment.py` }))
