// What simple habits earn in the ready-made designs that ask for a choice, a place or a memory
// (tools/gallery/designs). An animal does what pays, and not what the text of a design says: where always
// turning left, going by one landmark or never stopping pays as well, weeks go by before anybody notices. So
// animals with such habits live through whole sessions here and must earn little, and the animal that does
// what the design asks must earn everything.
//
// EARNS is the table: which trick was tried in which design, and what it earns, in percent of what the animal
// earns that knows the task. Where a trick was tried in several ways, the best of them counts. Trials that are
// there to learn the task in, and are easier, are left out (DESIGNS says which). Whoever finds another trick
// adds it here, and changes the design until it earns little.
//
// A design that draws something has its trials in another order in every session, and one order suits a habit better
// than another. So the table has one figure where every session gives the same, and two where chance has a part in it,
// in the order of the trials or in what the animal does: what the trick earns on average over 300 sessions (75 on the
// winding track), which is what an animal finds that comes back day after day, and what it earns in the luckiest of
// them, which is how far a single session can mislead. No way of drawing keeps a trick from that: an order without
// long runs suits an animal that changes its side all the more.
//
// The animals go by the shortest way and have no body, but where walls are what a habit runs into (WALLED;
// createRunner() in tools/gallery/animal.ts), on the task engine of the v1 runtime. They live in the files that ship; ./designs.test.ts checks that these are what
// the modules build.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import type { CompileResult, Vec2 } from '../../../../src/compiler/ir.ts'
import { needsOwnSeed } from '../../../../src/compiler/trials.ts'
import { DEFAULT_RIG } from '../../../../src/designer/analysis/index.ts'
import { createRandom } from '../../../../src/designer/generators/random.ts'
import type { Random } from '../../../../src/designer/generators/random.ts'
import type { Ways } from '../../../../src/designer/walk/ways.ts'
import type { ExperimentFile, Id } from '../../../../src/experiment/types.ts'
import type { FinishedTrial } from '../../../../src/task/engine.ts'
import { compiled, createRunner, SAMPLE, waysOf } from '../../../../tools/gallery/animal.ts'
import type { Runner } from '../../../../tools/gallery/animal.ts'
import { OUT } from '../../../../tools/gallery/build.ts'
import { designIds, RAPIER_VERSION } from '../../../../tools/gallery/check.ts'
import { eyeIn, toMouse } from '../../../../tools/gallery/light.ts'

// Vitest takes a worker that computes for a minute without a turn for one that hangs, also where every test has passed
const breathe = () => new Promise(resolve => setImmediate(resolve))
afterEach(breathe)

const EARNS = {
  // The other side than last time is right, and a wrong choice is asked again
  't-maze-alternation': {
    'always to one side': 0,
    'left, four times in five': [32, 50],
    'at random': [50, 63],
    'to the other side after an error': 50,
  },
  // For 60 trials the east is right, wherever the animal starts, and then the arm on its right. Every shape in the
  // sky stands between two arms: to run to it is a guess, unless one of the two is the arm where the animal started
  'plus-maze: the place': {
    'always the same turn': 50,
    'straight on': 0,
    'at random': [33, 48],
    'to a shape in the sky, whichever of the four': [75, 92],
  },
  'plus-maze: the turn': {
    'always the turn to the left, or straight on': 0,
    'always to the east, or to the west': 50,
    'back to the arm that has paid, and else to the other': [49, 65],
    'to the other arm if this one has paid, and else back': [51, 67],
    'at random': [33, 50],
    'to a shape in the sky, whichever of the four': 50,
  },
  // Four arms, then all eight and the reward in the others; what counts is the reward in the second half
  'radial-eight-arm': {
    'on to the next arm, or to the third next': [50, 61],
    'so many arms on after a reward, and so many after none, whichever': [52, 63],
    'the same four arms in every round': 50,
    'by the tower alone: its arm and those beside it': 50,
    'at random': [50, 60],
    'back to where it has been': 0,
    'to where the reward was in the last round': [48, 57],
    'remembers turns, not places': [43, 49],
    'remembers the last arm alone, and the same route from there': 64,
    'the same route, from the arm where it finds most': 80,
  },
  // Up the stem and round by a side, left and right in turn
  'figure-eight': {
    'always to one side': 0,
    'left, four times in five': [32, 47],
    'at random': [50, 63],
    'in turn, but back down the stem': 0,
    'in turn, but up and down the ways back': 0,
    'in turn, but the wrong way round': 0,
  },
  // To stay at one place of four that are alike but for the mountains behind them
  'hidden-goal-arena': {
    'circles without a stop, 10 to 40 cm off the wall, at 8 to 25 cm/s': 13,
    'creeps in circles at 5 cm/s': 25,
    'circles, and stops everywhere': 25,
    'the same turn from every start': 25,
    'goes anywhere, and stops': [19, 43],
  },
  // Every way leads there in the end: what is compared is the reward for a metre of way. So here a level says
  // little, and the text of the design says so: what shows learning is the change from run to run
  'grid-labyrinth': {
    'along the wall on one side': 66,
    'at random at every fork': [15, 24],
    'never twice into a cell within a run, and nothing remembered of the runs before': [56, 65],
    'the same, and first into one direction of the compass, whichever': 93,
  },
  // To the upright bars, on either side. A wrong choice is asked again, and then the other side is right
  'y-maze-gratings': {
    'always to one side': [1, 2],
    'left, four times in five': [31, 44],
    'at random': [50, 61],
    'left and right in turn': [68, 74],
    'to the other side after an error': [64, 70],
    'to the picture that is lighter, or darker, at one spot': [1, 5],
    'the same, but to the other side after an error': [66, 70],
  },
  // To the side with more towers; a wrong choice is asked again, with the same towers. So a rule gets stuck in the
  // first world that defeats it, unless the animal changes sides after an error. Then a few of the towers are worth
  // seven or eight right first choices in ten, and never more
  'evidence-towers': {
    'always to one side': [0, 3],
    'left, four times in five': [31, 44],
    'at random': [50, 60],
    'left and right in turn': [68, 73],
    'to the other side after an error': [66, 72],
    'by one tower alone, whichever of the seven': [1, 5],
    'by the first two or three, or the last two or three': [3, 14],
    'by one tower alone, but to the other side after an error': [76, 80],
    'by heart, from the three towers that tell most, and the same after an error': [83, 85],
  },
  // What the walls tell turns round after 8 right choices of 10. The last two are what the design is to tell apart:
  // who takes each print for itself goes wrong twice after a turn, and who knows that both turn together once
  'rule-reversal': {
    'always to one side': [52, 57],
    'left, four times in five': [50, 60],
    'at random': [50, 59],
    'left and right in turn': [50, 60],
    'to the other side after an error': [45, 52],
    'by one rule for ever': 3,
    'by one rule for each print, and by the other one after an error with it': 80,
    'by one rule for both prints, and by the other one after an error': 89,
  },
  // A stop of 2.5 s at one of two places, by what is on the walls
  'context-random': {
    'never stops, at 8 to 50 cm/s': 0,
    'creeps at 5 cm/s': 50,
    'stops at the first place, or at the second': 50,
    'stops at both': 50,
    'stops everywhere': 50,
    'stops where a coin says': [50, 68],
    'stops at the other place than last time': [50, 65],
    'stops where it was paid, and after none at the other place': [46, 59],
    'stops at the other place if this one has paid, and else here again': [54, 69],
  },
  // Every lap that ends earns a third; the rest is for the slabs in the bends. To sway from wall to wall finds them
  // all, but a slab gives nothing to a mouse that has come against the rock on the way there
  's-winding': {
    'only runs on, and slides along the walls': 33,
    'cuts the corners': 33,
    'along the wall on one side': 33,
    'sways from wall to wall, 30 to 60 degrees to either side, 1 to 3 s to and fro': [49, 59],
    'the right turns without a look, 2 to 10 degrees more off at every bend': [58, 63],
  },
  // The S, and after 15 laps with a reward its mirror image
  's-mirrored': {
    'the turns of the one, also in the other': 17,
  },
} as const satisfies Record<string, Record<string, number | readonly [onAverage: number, luckiest: number]>>
type Row = keyof typeof EARNS

/** So many sessions an animal lives through, if chance has a part in them. SESSIONS=300 says what the table should. */
const SESSIONS = Number(process.env.SESSIONS ?? 10)
vi.setConfig({ testTimeout: 60_000 + 3000 * SESSIONS })

/**
 * The designs in which there is nothing to know that a habit could stand in for: the reward is for running
 * on, or for looking around, or (detour) for every way, and the way that is taken is the result; or (valve-calibration)
 * no animal is there.
 */
const NOTHING_TO_KNOW = [
  'linear-track', 'endless-corridor', 'flow-corridor', 'night-corridor', 'terraces', 'longer-corridor',
  'context-a-b-a', 'familiar-novel', 'object-field', 'object-moved', 'cue-rotation', 'day-to-night',
  'three-rooms', 'detour', 's-track', 'hallway01', 'hallway02', 'hallway04', 'l-corridor', 'valve-calibration',
]

/**
 * A habit is asked once at the beginning of a session, when what the animal remembers begins too, and gives
 * what the animal then does again and again, whenever it can see and run. `random`: its dice.
 */
type Habit = (mouse: Runner, random: Random) => () => void

interface Tried {
  id: Id
  /** Whether a trial counts; default: all of them do. */
  counts?(trial: FinishedTrial): boolean
  /** What the animal has earned; default: the rewards in the trials that count. */
  earned?(mouse: Runner): number
  /** Does what the design asks. */
  knows: Habit
  /** By the names of the table; several for a trick that was tried in several ways. */
  habits: Record<string, Habit | Habit[]>
}

// ---- moving ----

const isFree = ({ isHeld, engine }: Runner) => !isHeld && !engine.ended
/** Goes straight to a point through the open, as long as the task lets it; `pace` in cm/s. */
function straight(mouse: Runner, [tx, tz]: Vec2, pace = 25): void {
  const [x, z] = mouse.place(), n = Math.ceil(Math.hypot(tx - x, tz - z) / (pace * SAMPLE))
  for (let i = 0; i < n && isFree(mouse); i++) mouse.sample((tx - x) / n, (tz - z) / n)
}
/** Stands for so many seconds, as long as the task lets it. */
function rest(mouse: Runner, seconds: number): void {
  for (let i = 0; i < seconds / SAMPLE && isFree(mouse); i++) mouse.sample()
}
const oneOf = <T>(list: readonly T[], random: Random): T => list[random.below(list.length)]!

// ---- one of two sides ----

type Side = 'Left' | 'Right'
const other = (side: Side): Side => (side === 'Left' ? 'Right' : 'Left')

/** Which side a rule tells an animal to take now. */
type Rule = (mouse: Runner, random: Random) => Side
/** Goes by a rule, but after an error to the other side: there the reward is, where a wrong choice is asked again. */
const orElse = (go: (mouse: Runner, side: Side) => void, rule: Rule): Habit => (mouse, random) => {
  let wrong: Side | null = null
  return () => {
    const { length } = mouse.rewards, side: Side = wrong ? other(wrong) : rule(mouse, random)
    go(mouse, side)
    wrong = mouse.rewards.length === length ? side : null
  }
}

/** Habits of taking a side; `go` takes the animal there. */
function sides(go: (mouse: Runner, side: Side) => void) {
  const inTurn: Habit = (mouse) => {
    let side: Side = 'Right'
    return () => go(mouse, side = other(side))
  }
  const afterError: Habit = (mouse) => {
    let side: Side = 'Left'
    return () => {
      const { length } = mouse.rewards
      go(mouse, side)
      if (mouse.rewards.length === length) side = other(side)
    }
  }
  return {
    'always to one side': [mouse => () => go(mouse, 'Left'), mouse => () => go(mouse, 'Right')],
    'left, four times in five': (mouse, random) => () => go(mouse, random.below(5) < 4 ? 'Left' : 'Right'),
    'at random': (mouse, random) => () => go(mouse, oneOf(['Left', 'Right'], random)),
    'left and right in turn': inTurn,
    'to the other side after an error': afterError,
  } satisfies Record<string, Habit | Habit[]>
}

const toGoal = (mouse: Runner, side: Side): void => { mouse.to(`goal${side}`, 100) }

// ---- the plus maze ----

type Turn = 'left' | 'right' | 'ahead'
/** The arms that a turn leads into: for an animal that looks north, and for one that looks south. */
const INTO: Record<Turn, [north: string, south: string]> =
  { left: ['west', 'east'], right: ['east', 'west'], ahead: ['north', 'south'] }
const turn = (mouse: Runner, way: Turn): void => {
  mouse.to(`${INTO[way][Math.cos(mouse.yaw) > 0 ? 0 : 1]}End`, 100)
}
const plus = (rule: string, habits: Tried['habits']): Tried => ({
  id: 'plus-maze', counts: ({ params }) => params.rule === rule, habits,
  knows: mouse => () => {
    if (mouse.engine.trial!.params.rule === 'place') mouse.to('eastEnd', 100)
    else turn(mouse, 'right')
  },
})
const turning = (way: Turn): Habit => mouse => () => turn(mouse, way)
const anyTurn: Habit = (mouse, random) => () => turn(mouse, oneOf(['left', 'right', 'ahead'], random))
const toArm = (arm: string): Habit => mouse => () => { mouse.to(`${arm}End`, 100) }
/** To the arm that has paid, and else to the other one; or, if it does not stay, to the other one if it has paid. */
const byPay = (stays: boolean): Habit => (mouse) => {
  let isEast = true
  return () => {
    const { length } = mouse.rewards
    mouse.to(`${isEast ? 'east' : 'west'}End`, 100)
    if (mouse.rewards.length > length !== stays) isEast = !isEast
  }
}

/** The headings from the middle of the maze to its arms. */
const COMPASS = { north: 0, east: -90, south: 180, west: 90 }
type Arm = keyof typeof COMPASS
/** The directions from the middle of the maze in which a dark shape stands in the sky, above the walls. */
let shapes: number[] | null = null
function shapesInSky(): number[] {
  const { result, images } = ready('plus-maze'), eye = eyeIn(result.worlds.maze!.ir!, images())
  // Of 21 points one above the other the fifth is 24 degrees up
  return [0, 45, 90, 135, 180, -135, -90, -45].filter(heading =>
    toMouse(eye.look({ x: 0, z: 0, heading }, [1, 21])[4]!, 'whiteLeds') < 0.15)
}
/** Runs to a shape: into the arm that leads there, or one of two if it stands between them; but never back. */
const toShape = (which: number): Habit => (mouse, random) => () => {
  shapes ??= shapesInSky()
  expect(shapes).toHaveLength(4)
  const from: Arm = Math.cos(mouse.yaw) > 0 ? 'south' : 'north', heading = shapes[which]!
  const off = (arm: Arm) => Math.abs(((COMPASS[arm] - heading + 540) % 360) - 180)
  const arms = (Object.keys(COMPASS) as Arm[]).filter(arm => arm !== from), least = Math.min(...arms.map(off))
  mouse.to(`${oneOf(arms.filter(arm => off(arm) < least + 1), random)}End`, 100)
}
const toShapes = [0, 1, 2, 3].map(toShape)

// ---- the radial maze ----

const ARMS = [0, 1, 2, 3, 4, 5, 6, 7]
interface Round {
  /** Where it has been in the first half of the round, and in this half so far, by the numbers of the arms. */
  first: readonly number[]
  half: readonly number[]
  /** The arm it faced when this half began, and the one it faced when the round did. */
  ahead: number
  atFirst: number
}
/** The number of an arm that was counted on, or back, past the last one or the first. */
const arm8 = (arm: number) => ((arm % 8) + 8) % 8
/** `next` names an arm; if that is closed it is asked again, and gets to know how often it has been. */
const arms = (next: (round: Round, tries: number, random: Random) => number): Habit => (mouse, random) => {
  const end = (arm: number) => `arm${arm + 1}End`
  let when = '', first: number[] = [], half: number[] = [], ahead = 0, atFirst = 0
  return () => {
    const all = ARMS.every(arm => mouse.middleOf(end(arm))), now = `${mouse.engine.trial!.trial} ${all}`
    if (now !== when) {
      when = now
      ahead = arm8(Math.round((-4 * mouse.yaw) / Math.PI))
      first = all ? half : []
      if (!all) atFirst = ahead
      half = []
    }
    let tries = 0
    const ask = () => arm8(next({ first, half, ahead, atFirst }, tries++, random))
    let arm = ask()
    while (!mouse.middleOf(end(arm))) arm = ask()
    half.push(arm)
    mouse.to(end(arm), 100)
    if (!mouse.isHeld) mouse.to('hub', 100)
  }
}
/** Always so many arms on from the last one, beginning with the one ahead. */
const onwards = (by: number): Habit =>
  arms(({ half, ahead }, tries) => (half.at(-1) ?? ahead - by) + by * (tries + 1))
/**
 * On by one number of arms after a reward and by another after none, beginning with the arm ahead. It passes
 * over the arms where it has been in this half, and remembers nothing of the first one.
 */
const reacting = (win: number, lose: number): Habit => arms(({ first, half, ahead }, tries) => {
  const last = half.at(-1)
  if (last === undefined) return ahead + tries
  const by = first.includes(last) ? lose : win
  return ARMS.map(n => arm8(last + by + n * Math.sign(by))).filter(arm => !half.includes(arm))[tries]!
})
const STEPS = [1, 2, 3, 4, -1, -2, -3]
/** The first of a list where it has not been in this half; then the others. */
const listed = (list: (round: Round) => readonly number[]): Habit => arms((round, tries) => {
  const left = [...list(round), ...ARMS].filter(arm => !round.half.includes(arm))
  return left[tries % left.length]!
})
/** Where the reward was in the second half of the round before. */
const asLastTime: Habit = (mouse, random) => {
  let before = [4, 5, 6, 7], now = before
  return listed(({ first, half }) => {
    if (first.length && !half.length) [before, now] = [now, ARMS.filter(arm => !first.includes(arm))]
    return before
  })(mouse, random)
}
/** In the second half always so many arms on from one of the first; `from` says from which. */
const route = (from: (first: readonly number[]) => number, steps: readonly number[]): Habit =>
  listed(({ first }) => (first.length ? steps.map(step => arm8(from(first) + step)) : ARMS))
/** The arm from which a route finds the reward most often. No animal can know that; but none does better. */
const bestFor = (steps: readonly number[]) => (first: readonly number[]): number => {
  const found = (from: number) => steps.filter(step => !first.includes(arm8(from + step))).length
  return ARMS.reduce((best, arm) => (found(arm) > found(best) ? arm : best))
}

// ---- the figure of eight ----

/** Goes from point to point of the maze: x is 0 in the stem and 1 in the way back, on the side that is meant. */
const along = (...points: Vec2[]) => (mouse: Runner, side: Side): void => {
  for (const [x, z] of points) straight(mouse, [x * (side === 'Left' ? -44 : 44), z], 100)
}
const FOOT: Vec2 = [0, 34], BELOW: Vec2 = [0, 46], ABOVE: Vec2 = [0, -46]
const lap = along(ABOVE, [1, -46], [1, 46], BELOW, FOOT)
const inTurn = (go: ReturnType<typeof along>): Habit => sides(go)['left and right in turn']

// ---- the arena ----

const GOAL: Vec2 = [21.2, -21.2]
/** 14 cm on round the arena, so far off its wall, and then a stop of so many seconds. */
const circles = (off: number, pace: number, stop = 0): Habit => mouse => () => {
  const radius = 60 - off, [x, z] = mouse.place(), from = Math.atan2(z, x), step = pace * SAMPLE
  straight(mouse, [radius * Math.cos(from), radius * Math.sin(from)], pace)
  for (let gone = step; gone <= 14 && !mouse.isHeld; gone += step) {
    const [px, pz] = mouse.place(), angle = from + gone / radius
    mouse.sample(radius * Math.cos(angle) - px, radius * Math.sin(angle) - pz)
  }
  if (stop > 0) rest(mouse, stop)
}
/** From any start to where the goal is for an animal that starts in the south; or in the west, north or east. */
const sameTurn = (from: number): Habit => mouse => () => {
  const angle = mouse.yaw + (from * Math.PI) / 2 - Math.PI / 4
  straight(mouse, [-30 * Math.sin(angle), -30 * Math.cos(angle)])
  rest(mouse, 60)
}

// ---- the labyrinth ----

const PITCH = 14
/** Ahead, to the right, back and to the left. */
const WAYS: readonly Vec2[] = [[0, -1], [1, 0], [0, 1], [-1, 0]]
/** The cells next to one, given by its middle, that no wall divides from it; null for the others. */
function cellsBeside([x, z]: Vec2): Array<Vec2 | null> {
  const { primitives } = ready('grid-labyrinth').result.ir!.worlds.labyrinth!
  const isInWall = (px: number, pz: number) => primitives.some(({ shape, position: [wx, y, wz] }) =>
    shape.kind === 'box' && y > 1
      && Math.abs(px - wx) <= shape.size[0] / 2 && Math.abs(pz - wz) <= shape.size[2] / 2)
  return WAYS.map(([dx, dz]) =>
    (isInWall(x + (dx * PITCH) / 2, z + (dz * PITCH) / 2) ? null : [x + dx * PITCH, z + dz * PITCH]))
}
/** A way out of a cell: by how many quarters one turns to the right to take it, and where it leads. */
interface WayOut { turn: number, to: Vec2 }
/** From cell to cell; `choose` takes one of the ways. */
const cells = (choose: (ways: WayOut[], random: Random) => WayOut): Habit => (mouse, random) => {
  let trial = 0, heading = 0
  return () => {
    const now = mouse.engine.trial!.trial
    if (now !== trial) [trial, heading] = [now, 0]
    const beside = cellsBeside(mouse.place())
    const { turn, to } = choose([0, 1, 2, 3].flatMap((turn) => {
      const to = beside[(heading + turn) % 4]
      return to ? [{ turn, to }] : []
    }), random)
    heading = (heading + turn) % 4
    straight(mouse, to, 100)
  }
}
/** Takes the first of these turns that is open. */
const prefers = (...turns: number[]) =>
  cells(ways => ways.sort((a, b) => turns.indexOf(a.turn) - turns.indexOf(b.turn))[0]!)
const name = (cell: Vec2) => String(cell.map(Math.round))
/**
 * Goes into no cell twice within a run, but to come back from a dead end. Of the ways that are left it takes the
 * one with the lowest rank, by the quarter of the compass into which it leads, 0 the north and 1 the east.
 */
const searching = (rank: (quarter: number, random: Random) => number): Habit => (mouse, random) => {
  let trial = 0, been = new Set<string>(), back: Vec2[] = []
  return () => {
    const now = mouse.engine.trial!.trial, here = mouse.place()
    if (now !== trial) [trial, been, back] = [now, new Set(), []]
    been.add(name(here))
    const [next] = cellsBeside(here)
      .flatMap((to, quarter) => (to && !been.has(name(to)) ? [{ to, rank: rank(quarter, random) }] : []))
      .sort((a, b) => a.rank - b.rank)
    if (next) back.push(here)
    straight(mouse, next ? next.to : back.pop()!, 100)
  }
}
const QUARTERS = [0, 1, 2, 3]
/** All orders of the four quarters. */
const ORDERS = QUARTERS.flatMap(a => QUARTERS.flatMap(b => QUARTERS.flatMap(c => QUARTERS.map(d => [a, b, c, d]))))
  .filter(order => new Set(order).size === 4)
/** Always to the cell that is nearer to the goal. */
const shortestWay: Habit = (mouse, random) => {
  // How many cells it is to the goal, from every cell, counted from there
  const goal = mouse.middleOf('goal')!, far = new Map([[name(goal), 0]]), found = [goal]
  for (const cell of found) {
    for (const next of cellsBeside(cell)) {
      if (!next || far.has(name(next))) continue
      far.set(name(next), far.get(name(cell))! + 1)
      found.push(next)
    }
  }
  return cells(ways => ways.sort((a, b) => far.get(name(a.to))! - far.get(name(b.to))!)[0]!)(mouse, random)
}

// ---- the gratings ----

const toPicture = (mouse: Runner, side: Side): void => {
  const isLeft = mouse.middleOf('upright')![0] < 0
  mouse.to(isLeft === (side === 'Left') ? 'upright' : 'level', 100)
}
/** How light the picture on a side is to a mouse at one spot: cm to the right of its middle, and up. */
function lightAtSpot(world: Id, side: Side, [right, up]: Vec2): number {
  const { result, images } = ready('y-maze-gratings'), ir = result.worlds[world]!.ir!
  const { position: [x, , z], rotation: [, sin, , cos] } =
    ir.world.primitives.find(({ id }) => id === `${side.toLowerCase()}Grating`)!
  // The eye is 1 cm in front of the spot: so near, it sees nothing but one bar
  const turn = 2 * Math.atan2(sin, cos), c = Math.cos(turn), s = Math.sin(turn)
  const eye = { x: x + right * c + s, z: z - right * s + c, feet: up - DEFAULT_RIG.eyeHeight }
  const [seen] = eyeIn(ir, images()).look({ ...eye, heading: (turn * 180) / Math.PI }, [1, 1])
  return toMouse(seen!, 'whiteLeds')
}
/** To the picture that is lighter at a spot; to the darker one if `sign` is -1. */
function bySpot(spot: Vec2, sign: number): Rule {
  const known = new Map<Id, Side>()
  return ({ world }) => {
    if (!known.has(world)) {
      const lighter = lightAtSpot(world, 'Left', spot) - lightAtSpot(world, 'Right', spot)
      expect(Math.abs(lighter)).toBeGreaterThan(0.9) // black here and white there
      known.set(world, sign * lighter > 0 ? 'Left' : 'Right')
    }
    return known.get(world)!
  }
}
/**
 * At both spots one picture is black and the other one white. The first is in the lowest of the level bars, half
 * a bar along the whole floor; the second is in the next one.
 */
const SPOTS = [bySpot([0, 0.75], 1), bySpot([0, 0.75], -1), bySpot([3, 3], 1), bySpot([3, 3], -1)]

// ---- the towers ----

/** The sides of the towers of a world, in the order in which the animal comes to them. */
const towers = (world: Id): Side[] => ready('evidence-towers').result.ir!.worlds[world]!.primitives
  .filter(({ material }) => material === 'towers').sort((a, b) => b.position[2] - a.position[2])
  .map(({ position: [x] }) => (x < 0 ? 'Left' : 'Right'))
/** The side that has more of some of the towers; if both have as many, a coin decides. */
const more = (from: number, to = Infinity): Rule => (mouse, random) => {
  const sum = towers(mouse.world).slice(from, to).reduce((sum, side) => sum + (side === 'Left' ? 1 : -1), 0)
  return sum === 0 ? oneOf(['Left', 'Right'], random) : sum > 0 ? 'Left' : 'Right'
}
const byTowers = (from: number, to?: number): Habit => (mouse, random) => {
  const rule = more(from, to)
  return () => toGoal(mouse, rule(mouse, random))
}
/** The side that has more towers in a world. */
const rightIn = (world: Id): Side => (towers(world).filter(side => side === 'Left').length > 3 ? 'Left' : 'Right')
/** By heart: the side that is right in most of the worlds in which some of the towers stand as they do here. */
function byHeart(places: readonly number[]): { rule: Rule, share: number } {
  const seen = (world: Id) => places.map(i => towers(world)[i]).join(), votes = new Map<string, number>()
  const worlds = Object.keys(ready('evidence-towers').result.ir!.worlds)
  for (const world of worlds) {
    votes.set(seen(world), (votes.get(seen(world)) ?? 0) + (rightIn(world) === 'Left' ? 1 : -1))
  }
  const rule = (world: Id): Side => (votes.get(seen(world))! > 0 ? 'Left' : 'Right')
  const share = worlds.filter(world => rule(world) === rightIn(world)).length / worlds.length
  return { rule: mouse => rule(mouse.world), share }
}
/** By heart, from the three towers that tell the most. */
const byThree: Habit = (mouse, random) => {
  const ALL = [0, 1, 2, 3, 4, 5, 6], threes = ALL.flatMap(a => ALL.flatMap(b => ALL.map(c => [a, b, c])))
  const [best] = threes.filter(([a, b, c]) => a! < b! && b! < c!).map(byHeart).sort((a, b) => b.share - a.share)
  return orElse(toGoal, best!.rule)(mouse, random)
}

// ---- the rule that turns ----

/** The side that is right in a world under a rule. */
const sideBy = (rule: string, world: Id): Side => {
  const { taskParams } = ready('rule-reversal').result.ir!.task!.worlds[world]!
  return taskParams[`sideIn${rule}`] === 'left' ? 'Left' : 'Right'
}
const byOneRule = (rule: string): Habit => mouse => () => toGoal(mouse, sideBy(rule, mouse.world))
/** By a rule until an error, and then by the other one; `of` says for what each rule is kept. */
const byRules = (of: (world: Id) => string): Habit => (mouse) => {
  const rules = new Map<string, string>()
  return () => {
    const { world, rewards: { length } } = mouse, rule = rules.get(of(world)) ?? 'B'
    toGoal(mouse, sideBy(rule, world))
    if (mouse.rewards.length === length) rules.set(of(world), rule === 'A' ? 'B' : 'A')
  }
}

// ---- the two contexts ----

/** Where the reward is in either context, cm from the wall behind the start. */
const PLACES = [70, 140] as const
/** The places where it is going to stop on a lap; asked once for every lap. */
type Stops = (mouse: Runner, random: Random) => () => readonly number[]
/** Runs down the corridor, and stops at some places for a little longer than it has to. */
const stopping = (at: Stops, pace = 25): Habit => (mouse, random) => {
  const places = at(mouse, random)
  return () => {
    for (const cm of places()) {
      straight(mouse, [0, 100 - cm], pace)
      rest(mouse, 2.7)
    }
    straight(mouse, [0, -95], pace)
  }
}
const nowhere: Stops = () => () => []
/** Stops where it was paid on the last lap, and else at the other place; or, if it does not stay, the other way round. */
const whereItWasPaid = (stays: boolean): Stops => (mouse) => {
  let [place, before] = [PLACES[0] as number, mouse.rewards.length]
  return () => {
    if (mouse.rewards.length > before !== stays) place = 210 - place
    before = mouse.rewards.length
    return [place]
  }
}
const every = (cm: number) => Array.from({ length: Math.floor(180 / cm) }, (_, i) => 10 + i * cm)

// ---- the winding track, and the S and its mirror image ----

/** The slabs of this lap, and the zone at its end. */
function lapOf({ engine }: Runner): { slabs: Id[], end: Id } {
  const isRight = engine.trial!.factors.firstBend === 'right'
  return { slabs: [1, 2, 3, 4].map(n => `slab${isRight ? n : n + 1}`), end: isRight ? 'endRight' : 'endLeft' }
}
const fromSlabToSlab: Habit = mouse => () => {
  const { slabs, end } = lapOf(mouse)
  for (const zone of [...slabs, end]) mouse.to(zone, 25)
}
const runsOn: Habit = mouse => () => mouse.sample(0, -25 * SAMPLE)
/** So many degrees to one side of straight ahead and as many to the other, by turns, in so many seconds to and fro. */
const sways = (degrees: number, seconds: number): Habit => (mouse) => {
  let samples = 0
  return () => {
    const side = (samples++ * SAMPLE) % seconds < seconds / 2 ? 1 : -1, angle = (side * degrees * Math.PI) / 180
    mouse.sample(25 * SAMPLE * Math.sin(angle), -25 * SAMPLE * Math.cos(angle))
  }
}
/** As much to one side as ahead. */
const alongWall = (side: number): Habit => mouse => () => {
  const [x, z] = mouse.place(), way = ready('s-winding').ways(mouse.world).to({ zone: lapOf(mouse).end })
  const [nx, nz] = way.ahead(x, z, 8) ?? [x, z - 8], step = (25 * SAMPLE * Math.SQRT1_2) / Math.hypot(nx - x, nz - z)
  mouse.sample(((nx - x) - side * (nz - z)) * step, ((nz - z) + side * (nx - x)) * step)
}
/** The way from slab to slab, but by heart: turned by so many degrees more at every bend. */
const blind = (bias: number): Habit => (mouse, random) => () => {
  const places = [mouse.place(), ...lapOf(mouse).slabs.map(slab => mouse.middleOf(slab)!)]
  for (let bend = 1; bend < places.length; bend++) {
    const [x, z] = places[bend - 1]!, [tx, tz] = places[bend]!, off = (bend * bias * Math.PI) / 180
    const n = Math.round(Math.hypot(tx - x, tz - z) / (25 * SAMPLE)), dx = (tx - x) / n, dz = (tz - z) / n
    const [c, s] = [Math.cos(off), Math.sin(off)]
    for (let i = 0; i < n && isFree(mouse); i++) mouse.sample(dx * c - dz * s, dx * s + dz * c)
  }
  for (let i = 0; i < 2 / SAMPLE && isFree(mouse); i++) runsOn(mouse, random)()
}

/** The way through the S, as it lies in the world `original`; in the other one x is the same, and z is negative. */
const THROUGH_S: readonly Vec2[] = [
  [30, 0], [43.5, -5.6], [49.1, -19.1], [43.5, -32.6], [30, -38.2],
  [-30, -38.2], [-43.5, -43.8], [-49.1, -57.3], [-43.5, -70.8], [-30, -76.4], [20, -76.4],
]
const alwaysThrough = (hand: number): Habit => mouse => () => {
  for (const [x, z] of THROUGH_S) straight(mouse, [x, hand * z])
}

// ---- the designs ----

const isIn = (...blocks: string[]) => ({ block }: FinishedTrial): boolean => blocks.includes(block!)
const DESIGNS: { [K in Row]: Tried } = {
  't-maze-alternation': {
    id: 't-maze-alternation', counts: ({ block }) => block !== 'shaping',
    knows: sides(toGoal)['left and right in turn'], habits: sides(toGoal),
  },
  'plus-maze: the place': plus('place', {
    'always the same turn': [turning('left'), turning('right')],
    'straight on': turning('ahead'),
    'at random': anyTurn,
    'to a shape in the sky, whichever of the four': toShapes,
  }),
  'plus-maze: the turn': plus('response', {
    'always the turn to the left, or straight on': [turning('left'), turning('ahead')],
    'always to the east, or to the west': [toArm('east'), toArm('west')],
    'back to the arm that has paid, and else to the other': byPay(true),
    'to the other arm if this one has paid, and else back': byPay(false),
    'at random': anyTurn,
    'to a shape in the sky, whichever of the four': toShapes,
  }),
  'radial-eight-arm': {
    id: 'radial-eight-arm',
    earned: mouse => mouse.rewards.filter(ms => ms > 40).length,
    knows: arms(({ first, half }, _, random) =>
      oneOf(ARMS.filter(arm => ![...first, ...half].includes(arm)), random)),
    habits: {
      'on to the next arm, or to the third next': [1, -1, 3, -3].map(onwards),
      'so many arms on after a reward, and so many after none, whichever':
        STEPS.flatMap(win => STEPS.map(lose => reacting(win, lose))),
      'the same four arms in every round':
        [[0, 1, 2, 3], [0, 2, 3, 5], [1, 3, 5, 7]].map(list => listed(() => list)),
      'by the tower alone: its arm and those beside it': listed(() => [0, 1, 7, 2]),
      'at random': arms(({ half }, _, random) => oneOf(ARMS.filter(arm => !half.includes(arm)), random)),
      'back to where it has been': listed(({ first }) => first),
      'to where the reward was in the last round': asLastTime,
      // It goes round clockwise in the first half, so the last arm is the one before the north
      'remembers the last arm alone, and the same route from there':
        [[1, 2, 3, 7], [1, 2, 3, 4]].map(steps => route(first => first.at(-1)!, steps)),
      'the same route, from the arm where it finds most':
        [[0, 1, 2, 4], [0, 1, 2, 6], [0, 1, 3, 7]].map(steps => route(bestFor(steps), steps)),
      // Counted from the arm that it faces, and not by the landmarks
      'remembers turns, not places': listed(({ first, ahead, atFirst }) => (first.length
        ? ARMS.filter(arm => !first.includes(arm)).map(arm => arm8(arm - atFirst + ahead)) : [])),
    },
  },
  'figure-eight': {
    id: 'figure-eight', counts: isIn('alternation'), knows: inTurn(lap),
    habits: {
      ...sides(lap),
      'in turn, but back down the stem': inTurn(along(ABOVE, [1, -46], ABOVE, FOOT)),
      'in turn, but up and down the ways back': inTurn(along(BELOW, [1, 46], [1, -46], [1, 46], BELOW, FOOT)),
      'in turn, but the wrong way round': inTurn(along(BELOW, [1, 46], [1, -46], ABOVE, FOOT)),
    },
  },
  'hidden-goal-arena': {
    id: 'hidden-goal-arena', counts: isIn('learning2', 'learning3'),
    knows: mouse => () => {
      straight(mouse, GOAL)
      rest(mouse, 3)
    },
    habits: {
      'circles without a stop, 10 to 40 cm off the wall, at 8 to 25 cm/s':
        [10, 20, 30, 40].flatMap(off => [8, 15, 25].map(pace => circles(off, pace))),
      'creeps in circles at 5 cm/s': [20, 30].map(off => circles(off, 5)),
      'circles, and stops everywhere': [20, 30, 40].map(off => circles(off, 25, 3)),
      'the same turn from every start': [0, 1, 2, 3].map(sameTurn),
      'goes anywhere, and stops': (mouse, random) => () => {
        const angle = 2 * Math.PI * random.fraction(), radius = 55 * Math.sqrt(random.fraction())
        straight(mouse, [radius * Math.cos(angle), radius * Math.sin(angle)])
        rest(mouse, 3)
      },
    },
  },
  'grid-labyrinth': {
    id: 'grid-labyrinth',
    // All go equally fast, so the time in the trials is the way
    earned: ({ rewards, engine: { trials } }) =>
      rewards.length / trials.reduce((sum, { start, end }) => sum + end.t_dev_us - start.t_dev_us, 0),
    knows: shortestWay,
    habits: {
      'along the wall on one side': [prefers(3, 0, 1, 2), prefers(1, 0, 3, 2)],
      // It turns back only where the way ends
      'at random at every fork': cells((ways, random) =>
        oneOf(ways.length > 1 ? ways.filter(({ turn }) => turn !== 2) : ways, random)),
      'never twice into a cell within a run, and nothing remembered of the runs before':
        searching((_, random) => random.fraction()),
      'the same, and first into one direction of the compass, whichever':
        ORDERS.map(order => searching(quarter => order.indexOf(quarter))),
    },
  },
  'y-maze-gratings': {
    id: 'y-maze-gratings', knows: mouse => () => { mouse.to('upright', 100) },
    habits: {
      ...sides(toPicture),
      'to the picture that is lighter, or darker, at one spot':
        SPOTS.map((rule): Habit => (mouse, random) => () => toPicture(mouse, rule(mouse, random))),
      'the same, but to the other side after an error': SPOTS.map(rule => orElse(toPicture, rule)),
    },
  },
  'evidence-towers': {
    id: 'evidence-towers', knows: byTowers(0),
    habits: {
      ...sides(toGoal),
      'by one tower alone, whichever of the seven': [0, 1, 2, 3, 4, 5, 6].map(i => byTowers(i, i + 1)),
      'by the first two or three, or the last two or three':
        [byTowers(0, 2), byTowers(0, 3), byTowers(5), byTowers(4)],
      'by one tower alone, but to the other side after an error':
        [0, 1, 2, 3, 4, 5, 6].map(i => orElse(toGoal, more(i, i + 1))),
      'by heart, from the three towers that tell most, and the same after an error': byThree,
    },
  },
  'rule-reversal': {
    id: 'rule-reversal',
    knows: mouse => () => toGoal(mouse, sideBy(String(mouse.engine.variables.rule), mouse.world)),
    habits: {
      ...sides(toGoal),
      'by one rule for ever': ['A', 'B'].map(byOneRule),
      'by one rule for each print, and by the other one after an error with it': byRules(world => world),
      'by one rule for both prints, and by the other one after an error': byRules(() => 'both'),
    },
  },
  'context-random': {
    id: 'context-random', counts: isIn('stopping'),
    knows: stopping(mouse => () => [100 - mouse.middleOf('reward')![1]]),
    habits: {
      'never stops, at 8 to 50 cm/s': [8, 12, 20, 30, 50].map(pace => stopping(nowhere, pace)),
      'creeps at 5 cm/s': stopping(nowhere, 5),
      'stops at the first place, or at the second': PLACES.map(place => stopping(() => () => [place])),
      'stops at both': stopping(() => () => PLACES),
      'stops everywhere': [8, 16].map(cm => stopping(() => () => every(cm))),
      'stops where a coin says': stopping((_, random) => () => [oneOf(PLACES, random)]),
      'stops at the other place than last time': stopping(() => {
        let place = 70
        return () => [place = 210 - place]
      }),
      'stops where it was paid, and after none at the other place': stopping(whereItWasPaid(true)),
      'stops at the other place if this one has paid, and else here again': stopping(whereItWasPaid(false)),
    },
  },
  's-winding': {
    id: 's-winding', earned: ({ rewards }) => rewards.reduce((sum, ms) => sum + ms, 0), knows: fromSlabToSlab,
    habits: {
      'only runs on, and slides along the walls': runsOn,
      'cuts the corners': mouse => () => { mouse.to(lapOf(mouse).end, 25) },
      'along the wall on one side': [alongWall(-1), alongWall(1)],
      'sways from wall to wall, 30 to 60 degrees to either side, 1 to 3 s to and fro':
        ([[30, 3], [45, 2], [60, 1], [60, 3]] as const).map(([degrees, seconds]) => sways(degrees, seconds)),
      'the right turns without a look, 2 to 10 degrees more off at every bend': [2, 5, 10, -5].map(blind),
    },
  },
  's-mirrored': {
    id: 's-mirrored', knows: mouse => () => { mouse.to('reward', 25) },
    habits: { 'the turns of the one, also in the other': [1, -1].map(alwaysThrough) },
  },
}

// ---- the sessions ----

interface Ready {
  result: CompileResult
  /** The same with the trials of each session; one alone where all have the same. */
  sessions: CompileResult[]
  ways(world: Id): Ways
  images(): Record<string, Uint8Array>
}
const designs = new Map<Id, Ready>()
const ready = (id: Id): Ready => designs.get(id)!
beforeAll(async () => {
  for (const id of new Set(Object.values(DESIGNS).map(design => design.id))) {
    const folder = path.join(OUT, id), cache = new WeakMap<object, unknown>()
    const file: ExperimentFile = JSON.parse(readFileSync(path.join(folder, `${id}.experiment.json`), 'utf8'))
    const result = await compiled(file)
    const sessions = Array.from({ length: SESSIONS }, (_, i) =>
      compileExperiment(file, { rapierVersion: RAPIER_VERSION, seed: i + 1, cache }))
    designs.set(id, {
      result, sessions: needsOwnSeed(file.task!.trials) ? sessions : [result], ways: waysOf(result),
      images: () => Object.fromEntries(readdirSync(path.join(folder, 'assets')).map(name =>
        [`assets/${name}`, new Uint8Array(readFileSync(path.join(folder, 'assets', name)))])),
    })
  }
})

/**
 * Where the animal has a body, which the walls stop: that takes time, so there the first so many trials will do, and
 * a quarter of the sessions.
 */
const WALLED: Readonly<Record<Id, number>> = { 's-winding': 24 }

/** Nothing but time goes by in the dark, so there it takes steps ten times as large, s. */
const IN_THE_DARK = 10 * SAMPLE

/** An animal with a habit at the end of one of its sessions. */
function live(id: Id, habit: Habit, session = 0, random = createRandom(1)): Runner {
  const { sessions, ways } = ready(id), enough = WALLED[id] ?? Infinity
  const mouse = createRunner(sessions[session % sessions.length]!, ways, { body: enough < Infinity }), act = habit(mouse, random)
  while (!mouse.engine.ended && mouse.engine.trials.length < enough) {
    const { seconds } = mouse
    if (mouse.isHeld) mouse.ready(IN_THE_DARK)
    else act()
    if (mouse.seconds === seconds) mouse.sample() // it found nothing to do; time goes by all the same
  }
  expect(mouse.records('fault')).toEqual([])
  return mouse
}

/** The trials in which there were rewards, one entry for each. */
const rewarded = (mouse: Runner): number[] =>
  mouse.records('action').flatMap(({ action, trial }) => ('reward' in action ? [trial!] : []))
/** What an animal has earned in the trials that count. */
function worth({ counts = () => true, earned }: Tried, mouse: Runner): number {
  if (earned) return earned(mouse)
  const counted = new Set(mouse.engine.trials.filter(counts).map(({ trial }) => trial))
  return rewarded(mouse).filter(trial => counted.has(trial)).length
}

/** What an animal with a habit earns in its sessions: one figure alone, if chance has no part in them. */
async function earnings(design: Tried, habit: Habit): Promise<number[]> {
  const earned: number[] = [], enough = design.id in WALLED ? SESSIONS / 4 : SESSIONS
  let isChance = ready(design.id).sessions.length > 1
  do {
    const dice = new Proxy(createRandom(earned.length + 1), {
      get(random, throwing) {
        isChance = true
        return Reflect.get(random, throwing)
      },
    })
    earned.push(worth(design, live(design.id, habit, earned.length, dice)))
    await breathe()
  } while (isChance && earned.length < enough)
  return earned
}
const mean = (list: readonly number[]) => list.reduce((sum, value) => sum + value, 0) / list.length

it('has every design in the table, or on the list of those that ask for nothing', () => {
  const tried = new Set(Object.values(DESIGNS).map(({ id }) => id))
  expect([...tried, ...NOTHING_TO_KNOW].sort()).toEqual(designIds())
})

const known = new Map<Row, number>()
describe.each(Object.keys(EARNS) as Row[])('%s', (row) => {
  const design = DESIGNS[row], table: Record<string, number | readonly [number, number]> = EARNS[row]

  it('gives everything to the animal that knows the task, in whatever order the trials come', async () => {
    for (const session of ready(design.id).sessions.keys()) {
      const mouse = live(design.id, design.knows, session), had = new Set(rewarded(mouse)), earned = worth(design, mouse)
      // All trials end alike and with a reward, also the probes
      const { trials } = mouse.engine
      expect(trials.filter(({ trial }) => !had.has(trial))).toEqual([])
      expect(new Set(trials.map(({ outcome }) => outcome)).size).toBe(1)
      expect(trials.length).toBeGreaterThanOrEqual(24)
      expect(earned).toBe(known.get(row) ?? earned)
      known.set(row, earned)
      await breathe()
    }
  })

  it.each(Object.entries(table))('%s: %j %% of it', async (name, stated) => {
    const [onAverage, luckiest] = typeof stated === 'number' ? [stated, stated] : stated
    const all = known.get(row) ?? worth(design, live(design.id, design.knows)), ways: number[][] = []
    for (const habit of [design.habits[name]!].flat()) ways.push((await earnings(design, habit)).map(earned => (100 * earned) / all))
    const best = ways.reduce((best, way) => (mean(way) > mean(best) ? way : best)), most = Math.max(...ways.flat())
    if (process.env.SESSIONS) console.log(`${row}, ${name}: ${mean(best).toFixed(1)} on average, ${most.toFixed(1)} at most`)
    // Few sessions tell the average only roughly: to three standard errors
    const error = 3 * Math.sqrt(mean(best.map(one => (one - mean(best)) ** 2)) / best.length)
    expect(mean(best)).toBeLessThanOrEqual(onAverage + 0.5 + error)
    // The table tells the truth, and not only the most it might be
    expect(mean(best)).toBeGreaterThan(onAverage - 5)
    expect(most).toBeLessThanOrEqual(luckiest + 0.5)
  })
})
