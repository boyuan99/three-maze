// The four experiments of v0.3 (experiments/*.py) and the ready-made designs that say the same in v1: both get the
// same way of the animal, sample by sample, and the same steps of an operator, and have to do the same things at the same
// samples. They end the trial, open the valve and for how long, put the animal back and where, and take a setting for the
// next trial; in hallway02 they notice a fall, hold the animal, and go on with the same trial.
//
// The way is walked in v1, on a ball that a script turns, with the walls, the edges and the falls of the maze that
// ships. The experiment of v0.3 then runs in its own backend, whose scene window is a stand-in: it answers every
// sample with the place that the way has for it (test/backend/hallway_ways.py). So the two are asked the same
// question, and nothing here says what the right answer is. Where they answer differently, a test of its own says so.
// How a turn of the ball becomes a step of the animal is not compared: in v0.3 that hangs on the frames of its window.
//
// It needs the Python environment that npm ci creates (.venv). Without it, it is skipped, but fails in CI.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { rigFacts } from '../../../../src/designer/analysis/index.ts'
import { createRandom } from '../../../../src/designer/generators/random.ts'
import { createWalkSession } from '../../../../src/designer/walk/session.ts'
import type { Locomotion, TrialMark, WalkSession } from '../../../../src/designer/walk/session.ts'
import type { ExperimentFile } from '../../../../src/experiment/types.ts'
import { compiled } from '../../../../tools/gallery/animal.ts'
import { OUT } from '../../../../tools/gallery/build.ts'
import { PYTHON } from '../../../../tools/replay/simulate.ts'
import { REPO_ROOT } from '../../repositoryFiles.ts'

if (!existsSync(PYTHON) && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)

/** What an experiment has made of a way. Samples are counted from 1. */
interface Made {
  /**
   * '146 falls', '146 valve 70' (ms), '147 back 0 0 0' (to x, z and heading), in the order in which it did them. The animal
   * is back after the last sample that moves it from its old place.
   */
  did: string[]
  /** The samples of the ball that were not to move the animal. */
  held: number[]
  /** How many trials ended with water, and how many falls there were. */
  rewards: number
  falls: number
}

/** What an operator does after a sample. */
type Step = { action: 'set', name: Setting, value: number } | { action: 'teleport', to: 'start' } | { action: 'freeze', on: boolean } | { action: 'reward' }
/** The settings by their names in v1. In v0.3 the line has another in the L. */
type Setting = 'rewardMs' | 'trialEndCm'

// ---- v1 ----

/** An animal on a ball that a script turns, and the operator beside it. */
interface Mouse {
  readonly session: WalkSession
  /** So many samples, each with so many cm ahead and to the left, and rad to the left. */
  roll(samples: number, ahead: number, left?: number, turn?: number): void
  /** The same until the animal is put back. */
  rollOn(ahead: number, left?: number, turn?: number): void
  operator(step: Step): void
}
type Script = (mouse: Mouse) => void

interface Walked extends Made {
  /** At every sample: x, the height of the body's middle, z and the heading, as the window of v0.3 tells them. */
  places: number[][]
  steps: Array<Step & { after: number }>
  trials: readonly TrialMark[]
}

/** The body of v0.3 is a ball 1 cm wide. */
const MIDDLE = 0.5
/** A session of test/backend/hallway_sessions.py has 100 s, and its samples begin after 2 of them. */
const LONGEST_S = 97

async function walkInV1(id: string, periodMs: number, script: Script): Promise<Walked> {
  const result = await compiled(JSON.parse(readFileSync(path.join(OUT, id, `${id}.experiment.json`), 'utf8')))
  const session = createWalkSession({ R: RAPIER, result, rig: rigFacts({ samplePeriodS: periodMs / 1000 }) })
  const { trials, rewards } = session, places: number[][] = [], did: string[] = [], held: number[] = []
  const steps: Walked['steps'] = [], refused: Array<Promise<string | null>> = []
  const fallsNow = () => Number(session.engine?.variables.falls ?? 0)
  let isHeldByHand = false
  const isBack = (n: number) => {
    const { x, z, yaw } = session.place
    did.push([n, 'back', x, z, yaw].join(' '))
  }

  function step(move: Locomotion): void {
    const { epoch, frozen } = session, reward = rewards.length, falls = fallsNow(), isPulse = session.engine!.state === 'water'
    const { pose } = session.step(move), n = session.samples, { place } = session, isOver = isPulse && session.epoch !== epoch
    // A pulse ends between two samples. There v0.3 puts the animal back, and v1 with the sample after it: see the last tests
    if (frozen && !isOver || isHeldByHand) held.push(n)
    places.push(isOver ? [place.x, place.feetY + MIDDLE, place.z, place.yaw] : [pose.x, pose.feetY + MIDDLE, pose.z, pose.yaw])
    if (fallsNow() > falls) did.push(`${n} falls`)
    for (const { amount } of rewards.slice(reward)) did.push([n, 'valve', ...Object.values(amount)].join(' '))
    if (session.epoch !== epoch) isBack(isOver ? n - 1 : n)
  }
  const mouse: Mouse = {
    session,
    roll(samples, ahead, left = 0, turn = 0) {
      for (let i = 0; i < samples; i++) step([ahead, left, turn])
    },
    rollOn(ahead, left = 0, turn = 0) {
      for (const { epoch } = session; session.epoch === epoch;) {
        if (session.seconds > LONGEST_S) throw new Error(`nothing has put the animal back; it is at ${places.at(-1)}`)
        step([ahead, left, turn])
      }
    },
    operator(asked) {
      const n = session.samples, { action } = asked
      // v0.3 puts the animal back as it gets the next position, so there the operator asks one sample earlier
      steps.push({ ...asked, after: action === 'teleport' ? n - 1 : n })
      refused.push(session.perform(
        action === 'set' ? { set: { [asked.name]: asked.value } } : action === 'teleport' ? { teleport: 'start' }
          : action === 'freeze' ? { freeze: asked.on } : { reward: { durationMs: Number(session.engine!.variables.rewardMs) } }))
      if (action === 'reward') did.push(`${n} valve ${session.engine!.variables.rewardMs}`)
      if (action === 'teleport') isBack(n)
      if (action === 'freeze') isHeldByHand = asked.on
    },
  }
  mouse.roll(20, 0) // the first ones come while v0.3 is still loading
  script(mouse)
  mouse.roll(20, 0)
  expect([session.fault, session.seconds < LONGEST_S, await Promise.all(refused)]).toEqual([null, true, refused.map(() => null)])
  const falls = trials.reduce((sum, { values }) => sum + Number(values.falls ?? 0), session.engine!.trial ? fallsNow() : 0)
  session.free()
  return { did, held, rewards: trials.filter(({ outcome }) => outcome === 'rewarded').length, falls, places, steps, trials }
}

// ---- v0.3 ----

interface Way { file: string, periodMs: number, places: number[][], steps?: object[] }
/** The steps of a way as the control window asks for them in v0.3. */
const inV03 = (steps: Walked['steps'], file: string) => steps.map(step => step.action !== 'set' ? step : {
  ...step, name: step.name === 'rewardMs' ? 'WATER_DURATION_MS' : file.startsWith('l_') ? 'TRIAL_END_X' : 'TRIAL_END_Y',
})

async function walkInV03(ways: readonly Way[]): Promise<Made[]> {
  const child = spawn(PYTHON, [path.join(REPO_ROOT, 'test', 'backend', 'hallway_ways.py')], {
    windowsHide: true, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
  })
  const said = { stdout: '', stderr: '' }
  for (const stream of ['stdout', 'stderr'] as const) {
    child[stream].setEncoding('utf8').on('data', (text: string) => { said[stream] += text })
  }
  child.stdin.end(JSON.stringify(ways))
  const code = await new Promise((resolve, reject) => { child.on('close', resolve).on('error', reject) })
  if (code !== 0) throw new Error(`hallway_ways.py ended with ${code}: ${said.stderr}`)
  return JSON.parse(said.stdout)
}

// ---- the ways ----

/** cm from one sample to the next at 11.168 cm/s: 16 counts of the simulated Teensy of v0.3. */
const TEENSY = 0.5584
const QUARTER = Math.PI / 2

/**
 * An animal that does anything, in bouts of any length, pace and direction. With these seeds it ends many trials. And
 * 70 cm are no multiple of a pace:
 * beside a wall the body is off by a millionth of a cm, and a zone looks for it in numbers of 32 bits, in which
 * 69.999998 is 70.
 */
const anything = (seed: number): Script => ({ session, roll }) => {
  const random = createRandom(seed), paces = [0, 0.1, TEENSY, 2.1, 4.7, 7.3]
  const around = (most: number) => (2 * random.fraction() - 1) * most
  while (session.samples < 1200) {
    const pace = paces[random.below(paces.length)]! * (random.fraction() < 0.3 ? -1 : 1)
    roll(1 + random.below(40), pace, around(0.4) * pace, random.fraction() < 0.5 ? 0 : around(0.15))
  }
}

const TO_EITHER_END: Record<string, Script> = {
  'runs at the pace of the simulated Teensy': ({ rollOn }) => {
    rollOn(TEENSY)
    rollOn(-TEENSY)
  },
  'rests 1/128 cm before the line, goes back a little, and steps right onto it': ({ roll, rollOn }) => {
    for (const way of [1, -1]) {
      roll(139, way / 2)
      roll(1, way * (1 / 2 - 1 / 128))
      roll(60, 0)
      roll(20, -way / 8)
      roll(20, way / 8)
      roll(1, way / 128) // to be on the line is to be over it
      rollOn(0)
      rollOn(way * 3)
    }
  },
  'shifts about right before the line, and gets over it by a hair': ({ roll, rollOn }) => {
    for (const way of [1, -1]) {
      roll(139, way / 2)
      for (let i = 0; i < 20; i++) roll(1, i % 2 ? -way / 4 : way * (1 / 4 + 1 / 64))
      rollOn(way * 3 / 1024)
    }
  },
  'creeps, and gets far over the line with one sample': ({ rollOn }) => {
    rollOn(0.2)
    for (const pace of [3, 11, 20, 29]) for (const way of [1, -1]) rollOn(way * pace)
  },
  'turns, and runs backwards, sideways and in bends': ({ roll, rollOn }) => {
    roll(10, 0, 0, QUARTER / 5)
    rollOn(TEENSY)
    roll(5, 0, 0, QUARTER / 5)
    rollOn(0, 1)
    roll(5, 0, 0, -QUARTER / 5)
    rollOn(0, 1)
    rollOn(1.2, 0, 0.004)
    rollOn(-1.2, 0.05, -0.002)
  },
  'sits still for a quarter of a minute, at the start and right before the line': ({ roll, rollOn }) => {
    roll(300, 0)
    roll(69, 1)
    roll(300, 0)
    rollOn(1)
  },
}

/** What an operator does. The pulses are none that end with a sample: there the two would differ by one (see below). */
const WITH_AN_OPERATOR: Record<string, Script> = {
  'has the line and the pulse changed, from the next trial on': ({ roll, rollOn, operator }) => {
    roll(30, 1)
    operator({ action: 'set', name: 'trialEndCm', value: 40 })
    operator({ action: 'set', name: 'rewardMs', value: 120 })
    roll(20, 1) // over the new line, which does not count yet
    rollOn(1)
    rollOn(-1)
    operator({ action: 'set', name: 'trialEndCm', value: 20 })
    operator({ action: 'set', name: 'trialEndCm', value: 40 }) // as it was
    operator({ action: 'set', name: 'rewardMs', value: 230 })
    rollOn(0.9)
    rollOn(-0.9)
    roll(10, 1)
    operator({ action: 'set', name: 'trialEndCm', value: 90 })
    rollOn(2)
    rollOn(2)
    rollOn(-2)
    operator({ action: 'set', name: 'trialEndCm', value: 20 })
    rollOn(-3)
    for (const way of [1, -1]) rollOn(way * 0.7)
  },
  'has a setting changed while the valve is open, for the trial that begins then': ({ roll, rollOn, operator, session }) => {
    for (const [i, cm] of [30, 55.5, 70].entries()) {
      while (session.engine!.state !== 'water') roll(1, i % 2 ? -2 : 2)
      operator({ action: 'set', name: 'trialEndCm', value: cm })
      rollOn(1)
    }
    rollOn(1.5)
  },
  'is put back in the middle of a trial, held and let go, and gets water by hand': ({ roll, rollOn, operator }) => {
    roll(60, 1)
    operator({ action: 'teleport', to: 'start' })
    roll(60, 1) // 70 cm from the start only if the trial had gone on where it was
    operator({ action: 'freeze', on: true })
    roll(30, 1, 0.3, 0.1)
    operator({ action: 'reward' })
    roll(12, 1)
    operator({ action: 'freeze', on: false })
    rollOn(1)
    roll(10, 1)
    operator({ action: 'set', name: 'rewardMs', value: 120 })
    operator({ action: 'reward' }) // of the size that counts still
    roll(12, 0)
    rollOn(-1)
    operator({ action: 'reward' })
    roll(12, 0)
    rollOn(1)
  },
  'is held while the valve is open, and let go when it is back': ({ roll, operator, session }) => {
    operator({ action: 'set', name: 'rewardMs', value: 230 })
    for (const way of [1, -1]) {
      while (session.engine!.state !== 'water') roll(1, way * 2)
      operator({ action: 'freeze', on: true })
      roll(20, way)
      operator({ action: 'freeze', on: false })
      roll(12, way)
    }
  },
}

const ALONG_THE_WALLS: Script = ({ rollOn }) => {
  for (const side of [1, -1]) {
    rollOn(1, side)
    rollOn(-0.3, 2 * side)
    rollOn(20, side * 40)
  }
}

const OVER_THE_EDGES: Record<string, Script> = {
  'runs over either edge, creeping and fast, while the ball turns on': ({ rollOn }) => {
    for (const side of [1, -1]) for (const pace of [0.2, 1, 7]) rollOn(0, side * pace)
  },
  'falls right before the line, and is at the other end a few samples after it is back': ({ roll, rollOn }) => {
    for (const way of [1, -1]) {
      roll(139, way / 2)
      roll(1, way * (1 / 2 - 1 / 128))
      rollOn(0, way * 0.7)
      rollOn(-way * 25)
    }
  },
  'stands with its middle over the edge, and comes back, or runs along it and over the line': ({ roll, rollOn }) => {
    roll(40, 0, 1 / 2)
    roll(1, 0, 1 / 4)
    roll(20, 0)
    roll(1, 0, -1 / 2)
    rollOn(1)
    roll(40, 0, -1 / 2)
    roll(1, 0, -1 / 4)
    rollOn(-1)
  },
  'stands with its middle over the edge, for half a second and for ten, and falls from there': ({ roll, rollOn }) => {
    for (const [side, samples] of [[1, 10], [-1, 190]] as const) {
      roll(40, 0, side / 2)
      roll(1, 0, side / 4)
      roll(samples, 0)
      rollOn(0, side / 2)
    }
  },
  'falls over an edge with the very step that leads over the line': ({ roll, rollOn }) => {
    for (const way of [1, -1]) {
      roll(138, way / 2)
      roll(38, 0, 1 / 2)
      rollOn(way * 3, 3)
    }
    roll(69, 1)
    roll(1, 0, 18)
    rollOn(3, -3 - 36)
  },
  'falls again and again in one trial': ({ roll, rollOn }) => {
    for (const side of [1, -1, 1]) rollOn(0.2, side)
    rollOn(1)
    rollOn(-1, 1)
    rollOn(-1)
  },
  'falls, and is put back by the operator, held or not': ({ roll, rollOn, operator }) => {
    for (const side of [1, -1]) {
      roll(30, 0, side)
      operator({ action: 'teleport', to: 'start' })
      roll(10, 1)
    }
    roll(30, 0, 1)
    operator({ action: 'freeze', on: true })
    operator({ action: 'teleport', to: 'start' })
    roll(10, 1)
    operator({ action: 'freeze', on: false })
    rollOn(1)
    // Held by the operator in the middle of a fall, it is held on after the 5 s
    roll(30, 0, 1)
    operator({ action: 'freeze', on: true })
    rollOn(0, 1)
    roll(20, 1)
    operator({ action: 'freeze', on: false })
    rollOn(-1)
  },
  'falls after a setting has been changed: that counts from the next trial on, not from the fall': ({ roll, rollOn, operator }) => {
    operator({ action: 'set', name: 'trialEndCm', value: 30 })
    rollOn(0, 1)
    roll(50, 1)
    operator({ action: 'set', name: 'rewardMs', value: 120 })
    rollOn(0, 1)
    rollOn(1)
    rollOn(1)
  },
}

/** With samples so close together that an animal is over an edge for some of them before it falls. */
const FAST_OVER_AN_EDGE: Record<string, Script> = {
  'runs over an edge at up to 130 cm/s, and is put back as soon as it falls': ({ session, roll, rollOn, operator }) => {
    for (const cmPerS of [30, 60, 100, 130]) {
      for (const falls = session.engine!.variables.falls; session.engine!.variables.falls === falls;) roll(1, 0, cmPerS * FAST_MS / 1000)
      operator({ action: 'teleport', to: 'start' })
      roll(10, 1)
    }
  },
  'runs over an edge and comes back before it falls': ({ roll, rollOn }) => {
    roll(10, 0, 2)
    roll(1, 0, 2.1)
    roll(1, 0, -4)
    rollOn(1)
  },
  'runs over an edge right before the line, and over the line before it falls, as it falls, or never': ({ roll, rollOn }) => {
    for (const way of [1, -1]) for (const ahead of [0.6, 0.3, 0.1]) {
      roll(139, way / 2)
      roll(10, 0, 2)
      rollOn(way * ahead, 2.1)
    }
    rollOn(1)
  },
}

/** To the middle of the second arm of the L, looking along it. */
const roundTheCorner = ({ roll }: Mouse, pace = 1): void => {
  roll(70 / pace, pace)
  roll(5, 0, 0, -QUARTER / 5)
}
const ROUND_THE_CORNER: Record<string, Script> = {
  'runs at the pace of the simulated Teensy': (mouse) => {
    roundTheCorner(mouse)
    mouse.rollOn(TEENSY)
  },
  'rests 1/128 cm before the line, goes back a little, and steps right onto it': (mouse) => {
    const { roll, rollOn } = mouse
    roundTheCorner(mouse)
    roll(109, 1 / 2)
    roll(1, 1 / 2 - 1 / 128)
    roll(60, 0)
    roll(20, -1 / 8)
    roll(20, 1 / 8)
    roll(1, 1 / 128)
    rollOn(0)
    roundTheCorner(mouse, 10)
    rollOn(20)
  },
  'gets there sideways, with its back first, and along the walls past the pillar': ({ roll, rollOn }) => {
    roll(70, 1)
    rollOn(0, -1)
    roll(5, 0, 0, QUARTER / 5)
    roll(70, 0, -1)
    rollOn(-2)
    roll(4, 0, -1)
    roll(60, 1)
    rollOn(1, -1)
  },
  'has the line and the pulse changed, from the next trial on': (mouse) => {
    const { roll, rollOn, operator } = mouse
    roundTheCorner(mouse)
    operator({ action: 'set', name: 'trialEndCm', value: 30 })
    operator({ action: 'set', name: 'rewardMs', value: 120 })
    roll(40, 1) // over the new line, which does not count yet
    rollOn(1)
    roundTheCorner(mouse)
    operator({ action: 'set', name: 'trialEndCm', value: 65 })
    rollOn(1)
    roundTheCorner(mouse, 2)
    rollOn(2)
  },
  'sits still for a quarter of a minute, at the start and right before the line': (mouse) => {
    mouse.roll(300, 0)
    roundTheCorner(mouse)
    mouse.roll(54, 1)
    mouse.roll(300, 0)
    mouse.rollOn(1)
  },
}

/** Hardly more than a frame of the window of v0.3, which answers one sample with each. Neither 5 s nor a pulse ends with one. */
const FAST_MS = 21

/** The ms from one sample to the next are those of the Teensy of v0.3, but for hallway02: see the last test. */
const EXPERIMENTS: Array<{ id: string, file: string, periodMs: number, scripts: Record<string, Script> }> = [
  {
    id: 'hallway01', file: 'hallway01_experiment.py', periodMs: 50,
    scripts: {
      ...TO_EITHER_END, ...WITH_AN_OPERATOR, 'runs against the walls and along them': ALONG_THE_WALLS,
      'does anything': anything(17),
    },
  },
  {
    id: 'hallway02', file: 'hallway02_experiment.py', periodMs: 54,
    scripts: {
      ...TO_EITHER_END, ...WITH_AN_OPERATOR, ...OVER_THE_EDGES, 'does anything': anything(11), 'does anything else': anything(20),
    },
  },
  {
    // The same class with the same numbers as hallway01
    id: 'hallway04', file: 'hallway04_experiment.py', periodMs: 50,
    scripts: { 'runs against the walls and along them': ALONG_THE_WALLS, 'does anything': anything(20) },
  },
  {
    id: 'l-corridor', file: 'l_corridor_experiment.py', periodMs: 50,
    scripts: { ...ROUND_THE_CORNER, 'does anything': anything(9) },
  },
]
const SESSIONS = [...EXPERIMENTS, { ...EXPERIMENTS[1]!, periodMs: FAST_MS, scripts: FAST_OVER_AN_EDGE }].flatMap(({ scripts, ...experiment }) =>
  Object.entries(scripts).map(([what, script]) => ({ ...experiment, what, script })))

it.each(EXPERIMENTS.map(({ id, file }) => [file, id]))('%s has its name, its first words and what it offers the operator in v1, too', async (file, id) => {
  const text = readFileSync(path.join(REPO_ROOT, 'experiments', file), 'utf8')
  const { meta, task } = JSON.parse(readFileSync(path.join(OUT, id, `${id}.experiment.json`), 'utf8')) as ExperimentFile
  expect(meta!.title).toBe(file.replace('_experiment.py', ''))
  const about = /^"""\s*([^]*?\.)(?:\s|""")/.exec(text)![1]!.replaceAll(/\s+/g, ' ')
  expect(meta!.description!.startsWith(about.replace(/ \(public[^)]*\)/, '').replace('0 wide', '0 cm wide').replace('the player', 'the mouse')), about).toBe(true)
  const offered = [...text.matchAll(/'[A-Z_]+': \('([^']+)', '(\w+)', (\d+), (\d+)\)/g)]
    .map(([, label, unit, min, max]) => ({ label, unit, min: Number(min), max: Number(max), applies: 'nextTrial' }))
  expect(Object.values(task!.variables!).flatMap(variable => 'setting' in variable && variable.setting ? [variable.setting] : [])).toEqual(offered)
  expect(offered).toHaveLength(2)
})

describe.runIf(existsSync(PYTHON))('v0.3 and v1 do the same at the same samples', () => {
  let v1: Walked[], v03: Made[]
  beforeAll(async () => {
    v1 = await Promise.all(SESSIONS.map(({ id, periodMs, script }) => walkInV1(id, periodMs, script)))
    v03 = await walkInV03(SESSIONS.map(({ file, periodMs }, i) =>
      ({ file, periodMs, places: v1[i]!.places, steps: inV03(v1[i]!.steps, file) })))
  })

  it.each(SESSIONS.map(({ id, what }, i) => [id, what, i] as const))('%s: an animal that %s', (_, __, i) => {
    const { did, held, rewards, falls, trials } = v1[i]!
    expect({ did, held, rewards, falls }).toEqual(v03[i])
    // The table of trials has the falls of each, and the values with which it ran
    let fell = 0
    const told = did.flatMap((deed) => {
      const [, what, ms] = deed.split(' ')
      if (what === 'falls') fell++
      if (what !== 'valve') return []
      return [[Number(ms), fell, fell = 0].slice(0, 2)]
    })
    const inTable = trials.map(({ values }) => [values.rewardMs, values.falls ?? 0])
    if (!v1[i]!.steps.some(({ action }) => action === 'reward')) expect(inTable).toEqual(told)
  })

  it('and there is much to do: trials that end at either end, and falls over either edge', () => {
    const ended = SESSIONS.flatMap(({ id }, i) => v1[i]!.did.map((deed) => {
      const [n, what] = deed.split(' '), [x, , z] = v1[i]!.places[Number(n) - 1]!
      return `${id} ${what} ${what === 'falls' ? (x! < 0 ? 'left' : 'right') : z! < 0 ? 'ahead' : 'behind'}`
    }))
    const count = (what: string) => ended.filter(one => one === what).length
    for (const id of ['hallway01', 'hallway02', 'hallway04']) {
      for (const end of ['ahead', 'behind']) expect(count(`${id} valve ${end}`), `${id} ${end}`).toBeGreaterThan(8)
    }
    for (const side of ['left', 'right']) expect(count(`hallway02 falls ${side}`), side).toBeGreaterThan(10)
    expect(count('l-corridor valve ahead')).toBeGreaterThan(8)
  })
})

describe.runIf(existsSync(PYTHON))('v0.3 and v1 differ', () => {
  it('in the end of a pulse: v0.3 puts the animal back between two samples, v1 with the next one', async () => {
    const { places, did, session: _ } = { session: null, ...await walkInV1('hallway01', 50, ({ rollOn }) => rollOn(1)) }
    // 70 ms after sample 90 is between 91 and 92. walkInV1() says 91, for the comparison above; the animal of v1 is still
    // beyond the line at 92, and that of v0.3 moves from the start again with it
    expect(did).toEqual(['90 valve 70', '91 back 0 0 0'])
    const [v03] = await walkInV03([{ file: 'hallway01_experiment.py', periodMs: 50, places }])
    expect(v03!.did).toEqual(did)
  })

  it('in what is done with an animal that the operator puts back while the valve is open: v1 does it at once, v0.3 when the valve has closed', async () => {
    const { places, did, session: _ } = { session: null, ...await walkInV1('hallway01', 50, ({ session, roll, rollOn, operator }) => {
      operator({ action: 'set', name: 'rewardMs', value: 230 })
      rollOn(1)
      while (session.engine!.state !== 'water') roll(1, 1)
      operator({ action: 'teleport', to: 'start' })
      roll(20, 1)
    }) }
    // It is put back once more at the end of the pulse. There is no water for that, and no trial
    expect(did).toEqual(['90 valve 70', '91 back 0 0 0', '162 valve 230', '162 back 0 0 0', '166 back 0 0 0'])
    const steps = [{ action: 'set', name: 'WATER_DURATION_MS', value: 230, after: 20 }, { action: 'teleport', to: 'start', after: 162 }]
    const [v03] = await walkInV03([{ file: 'hallway01_experiment.py', periodMs: 50, places, steps }])
    expect(v03!.did).toEqual(did.filter((_, i) => i !== 3))
  })

  it('in the end of a fall: v1 waits for 5 s, v0.3 for more, one sample if they come every 50 ms', async () => {
    const { places, ...v1 } = await walkInV1('hallway02', 50, ({ rollOn }) => rollOn(0, 1))
    expect(v1.did).toEqual(['41 falls', '141 back 0 0 0'])
    const [v03] = await walkInV03([{
      file: 'hallway02_experiment.py', periodMs: 50, places: [...places.slice(0, 141), ...places.slice(140)],
    }])
    expect(v03!.did).toEqual(['41 falls', '142 back 0 0 0'])
  })
})
