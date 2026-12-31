// The trials as a sheet of small plans, each with its path, the end that was rewarded filled green, its seconds, a bar as
// long as they took, and the signs of what somebody did in it. Plain functions that give path data and measures.
//
//   const sheet = sheetOf(plan, count, { width, height }, all)    // how the frames lie: again when the room has changed
//   const frame = frameOf(session, trial, stage, sheet)            // once for each trial that has ended
//   const frame = runningFrameOf(session, stage, sheet, now)       // the one that runs: its way a few times a second
//
// `stage` is where a trial took place: the places at which it could give water, and in v1 also its world, for each has a frame of its own
// (stageIn).
//
// While the session runs its last rows are in view, and a row is never crowded: how many stand in a row does not depend
// on how many trials there are, so nothing moves when one ends. After the end all of them lie on one sheet (`all`), and
// where that makes the frames small they do without figures and bars: their room goes to the plans. For the group round
// the paths there is sheet.laid.transform (map.ts).
import type { IconName } from '../ui/icons.ts'
import { trialWords } from './charts.ts'
import { isLong as isTrack, layOut, liesOnItsSide, wayIn } from './map.ts'
import type { Laid } from './map.ts'
import type { Plan, PositionRow } from './plan.ts'
import type { SeenSession, Trial } from './watch.ts'

/** Room for the number of the first trial of a row, for figure and bar under a frame, or without them, and between two rows, px */
export const LABEL = 26
const UNDER = 17, BARE = 3, GAP = 8
/** Narrower than this the figures could not be read */
const SMALL = 34
/** The bar of so many seconds is so many px long, and no longer */
const SLOW_S = 40, BAR = 24

export interface Sheet {
  /** How many frames stand in a row, how wide the place of each is, px, and how many rows there are */
  across: number
  cell: number
  rows: number
  /** Without figures and bars */
  isBare: boolean
  laid: Laid
}

export function sheetOf(plan: Pick<Plan, 'bounds'>, count: number, { width, height }: { width: number, height: number }, all = false): Sheet {
  const isLong = isTrack(plan), room = width - LABEL, isTurned = liesOnItsSide(plan, 400, 130)
  const lay = (across: number, under: number): Sheet & { fits: boolean } => {
    const cell = Math.floor(room / across), wide = Math.max(1, Math.min(cell - 9, 110)), rows = Math.max(1, Math.ceil(count / across))
    const usual = layOut(plan, wide, 400, { margin: 1.5, isTurned }).height
    // Beside other modules only the last rows are in view, and whole ones: they share the height that there is
    const inView = Math.max(1, Math.floor((height + GAP) / ((isLong ? 15 : Math.min(usual, 48)) + under + GAP))), most = (height + GAP) / (all ? rows : inView) - under - GAP
    // A long track is drawn wider than it is, as far as there is room: else its paths could not be told apart. In a very
    // low window not all of them fit: then the sheet scrolls
    const least = isLong ? 10 : 16, high = Math.floor(Math.max(least, Math.min(most, isLong ? Math.max(15, usual * 2.2) : usual)))
    const laid = layOut(plan, wide, high, { margin: 1.5, least: isLong && isTurned ? high - 3 : 0, isTurned })
    return { across, cell, rows, isBare: under === BARE, laid, fits: !all || most >= least }
  }
  const tries = [5, 10, 15, 20, 25, 30, 40, 50, 60].filter(across => Math.floor(room / across) - 9 >= (all ? 20 : 34))
  const most = tries.at(-1) ?? 5
  if (!all) return lay(most, UNDER)
  /** The way of laying them that shows the plans largest */
  const best = (under: number) => {
    const possible = tries.map(across => lay(across, under)).filter(({ fits }) => fits), area = ({ laid }: Sheet) => laid.width * laid.height
    return possible.length ? possible.reduce((a, b) => area(b) > area(a) ? b : a) : lay(most, under)
  }
  const withFigures = best(UNDER)
  return withFigures.laid.width < SMALL ? best(BARE) : withFigures
}

export interface Stage {
  /** How the maze, or the world, lies in a frame */
  laid: Laid
  world?: string | undefined
  places: ReadonlyArray<{ d: string, holds(row: PositionRow): boolean }>
}
/** The worlds of an experiment share one sheet, which is laid for a plan as wide and as deep as all of them */
export function roomFor(plans: ReadonlyArray<Pick<Plan, 'bounds'>>): Pick<Plan, 'bounds'> {
  if (plans.length === 1) return plans[0]!
  const most = (of: (bounds: Plan['bounds']) => number) => Math.max(1, ...plans.map(({ bounds }) => of(bounds)))
  return { bounds: { x0: 0, x1: most(({ x0, x1 }) => x1 - x0), z0: 0, z1: most(({ z0, z1 }) => z1 - z0) } }
}
/** ... and each of them lies in its frames as large as it can */
export const laidIn = ({ laid }: Sheet, plan: Pick<Plan, 'bounds'>): Laid =>
  layOut(plan, laid.width, laid.height, { margin: 1.5, isTurned: laid.isTurned, least: isTrack(plan) && laid.isTurned ? laid.height - 3 : 0 })

export interface TrialFrame {
  number: number
  isRunning: boolean
  /** It gave no water */
  isDry: boolean
  way: string
  /** The rewarded places with the settings of that trial, and the one in which it ended with water */
  places: Array<{ d: string, isReached: boolean }>
  /** '14.1'; whole seconds from 100 on, and of the trial that runs */
  seconds: string
  /** px */
  bar: number
  /** No more than have room */
  signs: IconName[]
  /** For a tooltip and a screen reader */
  words: string
}

const barOf = (seconds: number): number => Number(Math.max(1, BAR * Math.min(1, seconds / SLOW_S)).toFixed(1))
const signsOf = (session: SeenSession, number: number, { isBare }: Sheet): IconName[] => [...new Set(session.signsOf(number))].slice(0, isBare ? 1 : 2)

export function frameOf(session: SeenSession, trial: Trial, { laid, world, places }: Stage, sheet: Sheet): TrialFrame {
  const { number, path, rewarded } = trial, seconds = trial.durationS ?? 0
  // In v1 it can get water on the way, and end elsewhere: there it is the last place that the animal has come to
  const last = world === undefined ? path.at(-1) : [...path].reverse().find(row => row[6] === world && places.some(({ holds }) => holds(row)))
  const reached = rewarded && last ? places.find(({ holds }) => holds(last)) : undefined
  return {
    number, isRunning: false, isDry: !rewarded, way: wayIn(laid, path, 0.4, world), places: places.map(place => ({ d: place.d, isReached: place === reached })),
    seconds: seconds.toFixed(seconds < 99.95 ? 1 : 0), bar: barOf(seconds), signs: signsOf(session, number, sheet), words: trialWords(trial)
  }
}
export function runningFrameOf(session: SeenSession, { laid, world, places }: Stage, sheet: Sheet, now: number): TrialFrame | null {
  const { trial, track: { position }, state, heardAt } = session
  if (!trial || trial.endedAt !== null) return null
  // While nothing is heard of it nobody knows how it goes on
  const seconds = Math.max(0, ((state === 'lost' ? heardAt : now) - trial.startedAt) / 1000), path = position?.[5] === trial.number ? [...trial.path, position] : trial.path
  return {
    number: trial.number, isRunning: true, isDry: false, way: wayIn(laid, path, 0.4, world), places: places.map(({ d }) => ({ d, isReached: false })),
    seconds: String(Math.floor(seconds)), bar: barOf(seconds), signs: signsOf(session, trial.number, sheet), words: 'The trial that runs'
  }
}
