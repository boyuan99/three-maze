// The ready-made designs (tools/gallery/designs), each and every one: what ships in public/experiments is
// what its module builds; the experiment is valid, compiles and passes the designer's checks without a
// warning; the animal gets to every zone, and an automatic run of the task, with the physics and the
// task engine of a session, ends its trials as they should end; and the v0.3 app can load what the
// designer exports of it. What a single task is meant to do is checked in ./tasks.test.ts, how the worlds
// of an experiment change in ./worlds.test.ts.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildV0Scene, exportV0, v0Physics } from '../../../../src/compat/v0/index.ts'
import type { CompileResult } from '../../../../src/compiler/ir.ts'
import { needsOwnSeed, needsSeed } from '../../../../src/compiler/trials.ts'
import { readGallery } from '../../../../src/designer/gallery/index.ts'
import { REWARD } from '../../../../src/designer/task/settings.ts'
import { formatExperiment } from '../../../../src/experiment/index.ts'
import type { Id, Task } from '../../../../src/experiment/types.ts'
import { actionsOf } from '../../../../src/task/actions.ts'
import {
  compiled, createAnimal, createRunner, runByItself, runCarelessly, waysOf,
} from '../../../../tools/gallery/animal.ts'
import { entryOf, filesOf, INDEX, indexText, orderOf, OUT } from '../../../../tools/gallery/build.ts'
import { designIds, examine, loadDesign } from '../../../../tools/gallery/check.ts'
import type { Examined } from '../../../../tools/gallery/check.ts'

// Vitest takes a worker that computes for a minute without a turn for one that hangs, also where every test has passed
afterEach(() => new Promise(resolve => setImmediate(resolve)))

const ids = designIds()
const examined = new Map<string, Examined>()
const results = new Map<string, CompileResult>()
beforeAll(async () => {
  for (const id of ids) {
    const design = examine(await loadDesign(id))
    examined.set(id, design)
    if (!design.errors.length) results.set(id, await compiled(design.built.file))
  }
})

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
/** A file as it is committed: git may check texts out with other line ends. */
const read = (file: string) =>
  (/\.(json|svg)$/.test(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : readFileSync(file))

/** Width, height and whether it can be transparent, of a WebP file (RFC 9649). */
function webp(file: Buffer): { width: number, height: number, alpha: boolean } {
  expect(file.toString('latin1', 0, 4) + file.toString('latin1', 8, 12)).toBe('RIFFWEBP')
  const kind = file.toString('latin1', 12, 16)
  if (kind === 'VP8X') {
    const alpha = (file[20]! & 0x10) !== 0
    return { width: 1 + file.readUIntLE(24, 3), height: 1 + file.readUIntLE(27, 3), alpha }
  }
  expect(kind).toBe('VP8 ')
  return { width: file.readUInt16LE(26) & 0x3fff, height: file.readUInt16LE(28) & 0x3fff, alpha: false }
}

/** Every outcome a task can give a trial. */
function outcomesOf({ stateMachine: { states } }: Task): Id[] {
  const actions = Object.values(states).flatMap(({ entry = [], exit = [], on = {}, always = [] }) =>
    [...entry, ...exit, ...[...Object.values(on).flat(), ...always].flatMap(transition => transition.do ?? [])])
  return [...new Set(actions.flatMap(a => ('trial' in a && a.trial !== 'start' ? [a.trial.end] : [])))]
}

describe('the list', () => {
  it('has every design, by family and in the order the designs ask for', async () => {
    const text = indexText([...examined.values()].map(e => ({ entry: entryOf(e), order: orderOf(e.design) })))
    expect(read(INDEX)).toBe(text)
    expect((await readGallery(async () => JSON.parse(text))).map(entry => entry.id).sort()).toEqual(ids)
  })

  it('leaves nothing else in the folder', () => {
    expect(readdirSync(OUT).filter(name => name !== path.basename(INDEX)).sort()).toEqual(ids)
  })
})

it('all let the operator change how much water a reward is, but for those that give rewards of several sizes', () => {
  // Those of v0.3 have the limits that they have there, and a change counts from the next trial on (./v03.test.ts)
  const inV03 = { ...REWARD, min: 40, applies: 'nextTrial' }
  const others = [...results].flatMap(([id, { ir }]) => {
    const { variables } = ir!.task!, rewards = actionsOf(ir!.task!).flatMap(action => ('reward' in action ? [JSON.stringify(action.reward)] : []))
    if (!variables.rewardMs?.setting) return [id]
    expect([id, [...new Set(rewards)], variables.rewardMs.setting]).toEqual([id, ['{"durationMs":{"var":"rewardMs"}}'], /^(hallway|l-corridor)/.test(id) ? inV03 : REWARD])
    return []
  })
  // Longer runs give more, the first round gives drops, every slab counts; and a pulse to be weighed is no reward
  expect(others.sort()).toEqual(['longer-corridor', 'radial-eight-arm', 's-winding', 'valve-calibration'])
})

it('the check of a design knows that a door can open before the animal', async () => {
  const design = await loadDesign('linear-track'), built = design.build(), [first, world] = Object.entries(built.file.worlds)[0]!
  const { zones: { nearEnd, farEnd } = {} } = world, z = (nearEnd!.position[2] + farEnd!.position[2]) / 2
  const shut = structuredClone(world)
  shut.objects!.push({ type: 'wall', id: 'door', from: [-20, z], to: [20, z], height: 10, thickness: 1, material: Object.keys(world.materials ?? {})[0]! })
  const found = (keep: boolean) => {
    const file = structuredClone(built.file), task = file.task!
    Object.assign(file, { version: '1.1', initialWorld: 'shut', worlds: { shut, [first]: world } })
    task.stateMachine.states[task.stateMachine.initial]!.on = {
      'enter:nearEnd': [{ do: [{ switchWorld: keep ? { world: first, keep: 'pose' } : first }] }], 'exit:nearEnd': [{ do: [{ switchWorld: keep ? { world: first, keep: 'pose' } : first }] }],
    }
    const { errors, warnings } = examine({ ...design, build: () => ({ ...built, file }) })
    expect(errors).toEqual([])
    return warnings.filter(text => text.includes('cannot get to'))
  }
  expect([found(true), found(false).length]).toEqual([[], 2])
})

describe.each(ids)('%s', (id) => {
  const the = () => examined.get(id)!
  /** The outcomes that have come up in the runs. */
  const seen = new Set<Id | null>()

  it('has no errors and no warnings, and says what it is', () => {
    const { errors, warnings, design, built } = the()
    expect([...errors, ...warnings]).toEqual([])
    expect(built.file.meta!.title).toBe(design.title)
    for (const text of [design.lead, design.about]) expect(text).toMatch(/^[A-Z].*\.$/)
    expect(design.words.length).toBeGreaterThan(3)
  })

  it('has its trials in another order in every session, if it draws anything', () => {
    const { trials } = the().built.file.task!
    expect(needsOwnSeed(trials)).toBe(Object.values(trials?.factors ?? {}).some(needsSeed))
  })

  it('ships as its module builds it, the same every time', async () => {
    const files = filesOf(the()), folder = path.join(OUT, id)
    for (const [name, content] of Object.entries(files)) {
      const shipped = path.join(folder, name)
      expect(existsSync(shipped), `${name} is shipped; if not, run tools/gallery/build.ts`).toBe(true)
      expect(sha256(read(shipped)), name).toBe(sha256(content))
    }
    const there = readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    expect(there.sort()).toEqual([...Object.keys(files), 'picture.webp', 'view.webp'].sort())

    const again = (await loadDesign(id)).build(), { images } = the().built
    expect(formatExperiment(again.file)).toBe(the().text)
    expect(Object.keys(again.images)).toEqual(Object.keys(images))
    for (const name of Object.keys(images)) expect(sha256(again.images[name]!), name).toBe(sha256(images[name]!))
  })

  it('has its two photographs', () => {
    for (const [name, alpha] of [['picture.webp', true], ['view.webp', false]] as const) {
      const file = readFileSync(path.join(OUT, id, name))
      expect(webp(file)).toEqual({ width: 960, height: 600, alpha })
      expect(file.length, name).toBeLessThanOrEqual(120_000)
    }
  })

  it('is run by an animal that knows the task: ten trials with rewards', () => {
    const { trials, outcomes, stuck, fault, rewards } = runByItself(results.get(id)!, 10)
    for (const { outcome } of outcomes) seen.add(outcome)
    // A task may wait for a zone that only another world has; the walker looks for a way there all the same
    const zonesOf = (world: Id) => results.get(id)!.worlds[world]!.ir!.world.zones
    const real = stuck.filter(({ zone, world }) => zone === null || Object.hasOwn(zonesOf(world), zone))
    expect([fault, real]).toEqual([null, []])
    expect(trials).toHaveLength(10)
    expect(outcomes.filter(({ tone }) => tone !== 'good')).toEqual([])
    expect(rewards.count).toBeGreaterThanOrEqual(10)
  })

  it('can end its trials in every way it has a name for', () => {
    const missing = () => outcomesOf(the().built.file.task!).filter(outcome => !seen.has(outcome))
    // One that does nothing at all, for twenty minutes; one that runs to the side, whatever is there; and one that
    // goes wrong half the time
    const idle = createAnimal(results.get(id)!)
    const { session } = idle
    while (missing().length && !session.ended && !session.trials.length && session.seconds < 1200) idle.wait(10)
    for (let i = 0; missing().length && i < 200; i++) session.step([0, 1, 0])
    for (const outcome of idle.outcomes()) seen.add(outcome)
    idle.free()
    if (missing().length) {
      const all = (outcomes: ReadonlyArray<Id | null>) => missing().every(outcome => outcomes.includes(outcome))
      for (const outcome of runCarelessly(results.get(id)!, all, 1200)) seen.add(outcome)
    }
    // And one that goes from zone to zone and rests in each, also where that is a mistake
    if (missing().length) {
      const result = results.get(id)!, resting = createRunner(result, waysOf(result))
      for (let i = 0; missing().length && !resting.engine.ended && resting.seconds < 3600; i++) {
        const zones = Object.keys(result.worlds[resting.ready().world]!.ir!.world.zones)
        const zone = zones[i % zones.length]!
        if (!resting.zones.includes(zone)) resting.to(zone)
        resting.wait(5)
        for (const outcome of resting.outcomes()) seen.add(outcome)
      }
    }
    expect(missing()).toEqual([])
  })

  it('can be exported for v0.3', async () => {
    // Where the app looks for an image, one of the design's must be
    const load = async (url: string) => {
      expect(Object.keys(the().built.images).map(name => `/${id}/${name}`)).toContain(url)
      return new THREE.Texture()
    }
    for (const { ir } of Object.values(results.get(id)!.worlds)) {
      const { config } = exportV0(ir!), { primitives } = ir!.world
      const maze = { ...config, _basePath: `${id}/` }, loaders = { texture: load, skybox: load }
      const { meshes, diagnostics } = await buildV0Scene(maze, { aspect: 1, loaders })
      expect(diagnostics).toEqual([])
      expect(meshes).toHaveLength(primitives.length)
      expect(v0Physics(config).solids).toHaveLength(primitives.filter(p => p.solid).length)
    }
  })
})
