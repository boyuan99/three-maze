// What the motion worker says of itself in its hello (src/motion/provenance.ts), of every shipped experiment and of a
// v0 maze; and that the number of the motion core goes up when the same samples no longer give the same: one session
// through everything that the mover, the core and the task do is held against its hash.
import { readdirSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import { canonicalJson, hashJson, sha256Hex } from '../../../src/compiler/hash.ts'
import { v0Manifest } from '../../../src/compiler/physics/fromV0.ts'
import { manifestHash } from '../../../src/compiler/physics/manifest.ts'
import { expandTrials } from '../../../src/compiler/trials.ts'
import type { ExperimentFile } from '../../../src/experiment/types.ts'
import { MOTION_CORE, provenanceOf } from '../../../src/motion/provenance.ts'
import { workerExperiment } from '../../../src/motion/workerExperiment.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import {
  beginTrial, blank, endTrial, go, goTo, machine, move, reward, set, show, start, stay, stop, teleport, when,
} from '../task/harness.ts'
import { readMaze, shippedMazes } from '../v0Reference/harness.ts'
import { alone, initOf, randomWalk, shipped } from './experimentHarness.ts'
import type { Asked } from './experimentHarness.ts'

beforeAll(async () => { await RAPIER.init() })

const SHIPPED = readdirSync(new URL('../../../public/experiments', import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map(({ name }) => name)

/** What the worker says of a file that the scene has opened, with what the operator has chosen for the start. */
function provenance(file: ExperimentFile, eyeHeight = 3.7, chosen: Record<string, number> = {}) {
  const result = compileExperiment(file, { rapierVersion: RAPIER.version(), variables: chosen })
  return { result, ...provenanceOf(RAPIER, { experiment: workerExperiment('x', result, chosen), motion: { eyeHeight } }) }
}

describe('what the motion worker says of itself', () => {
  it('is the code, its settings, and the hash of what it was given', () => {
    const file = shipped('context-random'), { result, motion, compiled } = provenance(file)
    expect(motion).toEqual({
      core: MOTION_CORE, validated: true,
      settings: {
        eye_height_cm: 3.7, radius_cm: 0.5, step_height_cm: 0.3, top_above_eye_cm: 0.45, skin_cm: 0.02,
        sub_step_cm: 0.25, steepest_climb_rad: Math.PI / 6, least_slide_rad: Math.PI / 6,
      },
      colliders: {
        builder: result.manifest!.builder,
        sha256: hashJson({ bars: result.worlds.bars.manifest, dots: result.worlds.dots.manifest }),
      },
    })
    expect(compiled).toEqual({
      format_version: '1.1', compiler: result.ir!.compiler, source_sha256: hashJson(file), sha256: hashJson(result.ir),
      trials: { planned: 100, seed: 54752, sha256: hashJson(expandTrials(file.task!.trials)) },
    })
  })

  it('tells one seed from another, and a run at an eye height that nobody has validated', () => {
    const file = shipped('context-random'), other = structuredClone(file)
    other.task!.trials!.seed = 54753
    const [one, two] = [provenance(file), provenance(other)]
    expect([one, two].map(({ compiled }) => compiled!.trials!.seed)).toEqual([54752, 54753])
    expect(two.compiled!.trials!.sha256).not.toBe(one.compiled!.trials!.sha256)
    expect(two.motion).toEqual(one.motion)
    expect(provenance(file, 4).motion).toMatchObject({ validated: false, settings: { eye_height_cm: 4 } })
  })

  it('names the settings that the operator has chosen for the start, also if there are none', () => {
    const file = shipped('linear-track'), [plain, chosen] = [provenance(file), provenance(file, 3.7, { rewardMs: 55 })]
    expect([plain.settings, chosen.settings]).toEqual([{}, { rewardMs: 55 }])
    // Another start is another compiled form, of the same file
    expect(chosen.compiled!.source_sha256).toBe(plain.compiled!.source_sha256)
    expect(chosen.compiled!.sha256).not.toBe(plain.compiled!.sha256)
    // One whose trials are planned says it, too
    expect(provenance(shipped('t-maze-alternation'), 3.7, { rewardMs: 55 })).toMatchObject({
      settings: { rewardMs: 55 }, compiled: { trials: { planned: 130 } }
    })
  })

  it('leaves out what there is not: a plan of trials, a seed, an experiment file', () => {
    expect(provenance(shipped('linear-track')).compiled).not.toHaveProperty('trials')
    // blocks, and nothing in them that is drawn
    expect(provenance(shipped('figure-eight')).compiled!.trials).toEqual(
      { planned: 160, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) })
    const { manifest } = v0Manifest(readMaze(shippedMazes()[0]), { rapierVersion: RAPIER.version() })
    const said = provenanceOf(RAPIER, { manifest, motion: { eyeHeight: 3.7 }, start: { x: 0, feetY: 0, z: 0, yaw: 0 } })
    expect(said).toEqual({ motion: expect.objectContaining({
      colliders: { builder: manifest.builder, sha256: manifestHash(manifest) },
    }) })
  })

  it.each(SHIPPED)('fits into the hello of %s, which the runtime takes up to 8192 bytes of', (id) => {
    const file = shipped(id)
    // Every setting that it has, with the longest of names and numbers
    const settings = Object.fromEntries(Object.values(file.task!.variables ?? {}).flatMap((variable) =>
      ('setting' in variable ? [['x'.repeat(64), Number.MIN_VALUE]] : [])))
    const { motion, compiled } = provenance(file)
    const hello = {
      type: 'hello', t: Number.MAX_SAFE_INTEGER, id: 'h1',
      data: {
        protocol: 'three-maze/link', version: '1.0', role: 'motion', client: { impl: 'x'.repeat(64), version: '1'.repeat(64) },
        session: 's'.repeat(128), versions: { three: '0.169.0' }, motion, compiled, settings,
      },
    }
    expect(linkErrors(hello)).toEqual([])
    expect(JSON.stringify(hello).length).toBeLessThan(4096)
  })
})

// ---- the number of the motion core ----

/** Steps to climb, an edge to fall from, walls and round pillars to slide along, zones, and a second world. */
const COURSE: ExperimentFile = {
  format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'terrace',
  worlds: {
    terrace: {
      fall: 'gravity',
      objects: [
        { id: 'floor', type: 'box', size: [40, 1, 40], position: [0, -0.5, 0] },
        { id: 'step', type: 'box', size: [12, 0.25, 12], position: [0, 0.125, -8] },
        { id: 'pit', type: 'box', size: [40, 1, 30], position: [0, -8.5, -35] },
        { id: 'pillar', type: 'cylinder', radius: 2, height: 9, position: [6, 4.5, 4] },
        { id: 'ball', type: 'sphere', radius: 3, position: [-9, 2, 2] },
        { id: 'slanted', type: 'box', size: [14, 6, 1], position: [-8, 2, -14], yaw: 33 },
        ...([[-20.5, 0, 1, 40], [20.5, 0, 1, 40], [0, 20.5, 42, 1]] as const).map(([x, z, wide, deep], i) =>
          ({ id: `wall${i}`, type: 'box' as const, size: [wide, 20, deep] as [number, number, number],
            position: [x, 0, z] as [number, number, number] })),
      ],
      spawns: { start: { position: [0, 0, 12] }, corner: { position: [15, 0, 15], heading: 40 } },
      zones: {
        near: { position: [0, 3, 0], size: [16, 6, 10] }, below: { position: [0, -5, -35], size: [40, 6, 30] },
      },
      taskParams: { way: 'left' },
    },
    ring: {
      fall: 'none',
      objects: [
        { id: 'floor', type: 'box', size: [30, 1, 30], position: [0, -0.5, 0] },
        { id: 'hub', type: 'cylinder', radius: 5, height: 8, position: [0, 4, 0] },
      ],
      spawns: { start: { position: [10, 0, 0], heading: -90 } },
      zones: { near: { position: [0, 3, 10], size: [30, 6, 6] } },
      taskParams: { way: 'right' },
    },
  },
  task: machine({
    run: {
      entry: [beginTrial, start('limit', 2.5)],
      on: {
        'enter:near': stay(set({ visits: { add: 1 } }), reward),
        'enter:below': stay(start('fallen', 0.4)),
        'timer:fallen': go('over', endTrial('fell'), goTo({ world: 'ring', transition: { type: 'fade', duration: 0.4 } })),
        'timer:limit': go('over', endTrial('late'), blank, stop, goTo('terrace')),
      },
      always: [when({ var: 'visits', ge: 2 }, go('over', endTrial('enough'), teleport('start')))],
    },
    over: {
      entry: [start('pause', 0.3)],
      on: { 'timer:pause': go('run', show, move), 'world:switched': stay(set({ side: { param: 'way' } })) },
    },
  }, {
    variables: { visits: { initial: 0, resetEachTrial: true }, side: { initial: 'none' } },
    trials: { seed: 5, blocks: [{ id: 'main', trials: 200 }], factors: { cue: { choice: ['a', 'b'] } } },
    record: { perTrial: ['cue', 'side', 'visits'] },
  }),
}

/** An operator who does a little of everything. */
const STEPS: Asked[] = [
  { action: teleport('corner'), applySeq: 300 }, { action: stop, applySeq: 420 }, { action: blank, applySeq: 420 },
  { action: move, applySeq: 460 }, { action: show, applySeq: 470 }, { action: endTrial('by_hand'), applySeq: 700 },
  { action: beginTrial, applySeq: 705 }, { action: set({ visits: 2 }), applySeq: 800 },
  { action: goTo({ world: 'ring', transition: { type: 'blank', duration: 0.2, motion: 'continue' } }), applySeq: 1500 },
]

/**
 * What the number of the motion core stands for. Whoever changes what samples give, on purpose, raises the number in
 * src/motion/provenance.ts and writes it here with the hash that the test then finds.
 */
const GIVES = {
  core: 'three-maze motion core 2',
  sha256: '8e1f0b9c7b3f9a2a7def2f4ec794baaa9a96c2e1045dc58d626a13e730b9ac16',
}

describe('the number of the motion core', () => {
  it('stands for what the same samples and actions give', () => {
    const init = initOf(COURSE), samples = randomWalk(6000, { seed: 12, gaps: { 900: 4 } })
    const { said, core } = alone(init, samples, 0, STEPS)
    // The session comes by everything that it is there for
    const kinds = new Set(said.map((one) => ('event' in one ? one.event.kind : 'pose')))
    for (const kind of ['fall', 'land', 'zone', 'teleport_applied', 'world_switch', 'seq_gap', 'timer', 'reward',
      'variables', 'display', 'freeze']) expect(kinds).toContain(kind)
    expect(said.some((one) => 'pose' in one && one.pose.contact)).toBe(true)
    expect(new Set(core.engine.trials.map(({ outcome }) => outcome)))
      .toEqual(new Set(['fell', 'late', 'enough', 'by_hand']))
    // Rounded: the sine of another JavaScript engine may differ in its last digit
    const rounded = canonicalJson(JSON.parse(JSON.stringify(said), (_, value) =>
      (typeof value === 'number' && !Number.isInteger(value) ? Number(value.toFixed(6)) + 0 : value)))
    expect({ core: MOTION_CORE, sha256: sha256Hex(rounded) }).toEqual(GIVES)
  })
})
