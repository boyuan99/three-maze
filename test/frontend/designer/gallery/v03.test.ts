// The four experiments of v0.3 (experiments/*.py) and the ready-made designs that say the same in v1: both get the
// same way of the animal, sample by sample, and have to do the same things at the same samples. They end the trial,
// open the valve and for how long, put the animal back and where; in hallway02 they notice a fall and hold the animal.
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
import type { Locomotion, WalkSession } from '../../../../src/designer/walk/session.ts'
import { compiled } from '../../../../tools/gallery/animal.ts'
import { OUT } from '../../../../tools/gallery/build.ts'
import { PYTHON } from '../../../../tools/replay/simulate.ts'
import { REPO_ROOT } from '../../repositoryFiles.ts'

if (!existsSync(PYTHON) && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)

/** What an experiment has made of a way. Samples are counted from 1. */
interface Made {
  /** '146 falls', '146 valve 70' (ms), '146 back 0 0 0' (to x, z and heading), in the order in which it did them. */
  did: string[]
  /** The samples of the ball that were not to move the animal. */
  held: number[]
  /** How many trials ended with water, and how many falls there were. */
  rewards: number
  falls: number
}

// ---- v1 ----

/** An animal on a ball that a script turns. */
interface Mouse {
  readonly session: WalkSession
  /** So many samples, each with so many cm ahead and to the left, and rad to the left. */
  roll(samples: number, ahead: number, left?: number, turn?: number): void
  /** The same until the animal is put back. */
  rollOn(ahead: number, left?: number, turn?: number): void
}
type Script = (mouse: Mouse) => void

interface Walked extends Made {
  /** At every sample: x, the height of the body's middle, z and the heading, as the window of v0.3 tells them. */
  places: number[][]
}

/** The body of v0.3 is a ball 1 cm wide. */
const MIDDLE = 0.5
/** A session of test/backend/hallway_sessions.py has 100 s, and its samples begin after 2 of them. */
const LONGEST_S = 97

async function walkInV1(id: string, periodMs: number, script: Script): Promise<Walked> {
  const result = await compiled(JSON.parse(readFileSync(path.join(OUT, id, `${id}.experiment.json`), 'utf8')))
  const session = createWalkSession({ R: RAPIER, result, rig: rigFacts({ samplePeriodS: periodMs / 1000 }) })
  const { trials, rewards } = session, places: number[][] = [], did: string[] = [], held: number[] = []

  function step(move: Locomotion): void {
    const { epoch, frozen } = session, trial = trials.length, reward = rewards.length
    const { pose } = session.step(move), n = session.samples
    if (frozen) held.push(n)
    places.push([pose.x, pose.feetY + MIDDLE, pose.z, pose.yaw])
    if (trials[trial]?.outcome === 'fell') did.push(`${n} falls`)
    for (const { amount } of rewards.slice(reward)) did.push([n, 'valve', ...Object.values(amount)].join(' '))
    const { place } = session
    if (session.epoch !== epoch) did.push([n, 'back', place.x, place.z, place.yaw].join(' '))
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
  }
  mouse.roll(20, 0) // the first ones come while v0.3 is still loading
  script(mouse)
  mouse.roll(20, 0)
  expect([session.fault, session.seconds < LONGEST_S]).toEqual([null, true])
  const count = (outcome: string) => trials.filter(trial => trial.outcome === outcome).length
  session.free()
  return { did, held, rewards: count('rewarded'), falls: count('fell'), places }
}

// ---- v0.3 ----

interface Way { file: string, periodMs: number, places: number[][] }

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
 * An animal that does anything, in bouts of any length, pace and direction. With these seeds it ends many trials, and
 * never falls past the line with one step, where the two differ (see below). And 70 cm are no multiple of a pace:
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
  // The longer it stands there, the faster its body falls: at last by 5 m from one sample to the next
  'stands with its middle over the edge, for half a second and for ten, and falls from there': ({ roll, rollOn }) => {
    for (const [side, samples] of [[1, 10], [-1, 190]] as const) {
      roll(40, 0, side / 2)
      roll(1, 0, side / 4)
      roll(samples, 0)
      rollOn(0, side / 2)
    }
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
  'sits still for a quarter of a minute, at the start and right before the line': (mouse) => {
    mouse.roll(300, 0)
    roundTheCorner(mouse)
    mouse.roll(54, 1)
    mouse.roll(300, 0)
    mouse.rollOn(1)
  },
}

/** The ms from one sample to the next are those of the Teensy of v0.3, but for hallway02: see the last test. */
const EXPERIMENTS: Array<{ id: string, file: string, periodMs: number, scripts: Record<string, Script> }> = [
  {
    id: 'hallway01', file: 'hallway01_experiment.py', periodMs: 50,
    scripts: {
      ...TO_EITHER_END, 'runs against the walls and along them': ALONG_THE_WALLS, 'does anything': anything(17),
    },
  },
  {
    id: 'hallway02', file: 'hallway02_experiment.py', periodMs: 54,
    scripts: { ...TO_EITHER_END, ...OVER_THE_EDGES, 'does anything': anything(11), 'does anything else': anything(20) },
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
const SESSIONS = EXPERIMENTS.flatMap(({ scripts, ...experiment }) =>
  Object.entries(scripts).map(([what, script]) => ({ ...experiment, what, script })))

describe.runIf(existsSync(PYTHON))('v0.3 and v1 do the same at the same samples', () => {
  let v1: Walked[], v03: Made[]
  beforeAll(async () => {
    v1 = await Promise.all(SESSIONS.map(({ id, periodMs, script }) => walkInV1(id, periodMs, script)))
    v03 = await walkInV03(SESSIONS.map(({ file, periodMs }, i) => ({ file, periodMs, places: v1[i]!.places })))
  })

  it.each(SESSIONS.map(({ id, what }, i) => [id, what, i] as const))('%s: an animal that %s', (_, __, i) => {
    const { places, ...made } = v1[i]!
    expect(made).toEqual(v03[i])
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

describe.runIf(existsSync(PYTHON))('v0.3 and v1 differ in hallway02', () => {
  const file = 'hallway02_experiment.py', AT_THE_START = [0, MIDDLE, 0, 0]

  it('where a fall carries the animal over the line: v0.3 gives it water, v1 does not', async () => {
    const { places, ...v1 } = await walkInV1('hallway02', 54, ({ roll, rollOn }) => {
      roll(138, 1 / 2)
      roll(38, 0, 1 / 2)
      rollOn(3, 3)
    })
    expect(v1).toMatchObject({ did: ['197 falls', '290 back 0 0 0'], rewards: 0, falls: 1 })
    // In v0.3 it is back at the start at once
    const then = [...places.slice(0, 197), ...Array<number[]>(20).fill(AT_THE_START)]
    const [v03] = await walkInV03([{ file, periodMs: 54, places: then }])
    expect(v03).toMatchObject({ did: ['197 falls', '197 valve 70', '197 back 0 0 0'], rewards: 1, falls: 1 })
  })

  it('in the end of a fall: v1 waits for 5 s, v0.3 for more, one sample if they come every 50 ms', async () => {
    const { places, ...v1 } = await walkInV1('hallway02', 50, ({ rollOn }) => rollOn(0, 1))
    expect(v1.did).toEqual(['41 falls', '141 back 0 0 0'])
    const [v03] = await walkInV03([{ file, periodMs: 50, places: [...places.slice(0, 141), ...places.slice(140)] }])
    expect(v03!.did).toEqual(['41 falls', '142 back 0 0 0'])
  })
})
