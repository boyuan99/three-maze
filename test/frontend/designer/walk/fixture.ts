// What the walk tests share: experiments that compile, their ways, walks through them on the real
// physics (Rapier in Node) with the real task engine, and a page that is none, for the picture.
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import { expect } from 'vitest'
import packageJson from '../../../../package.json'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import type { CompileResult } from '../../../../src/compiler/ir.ts'
import { DEFAULT_RIG, walkableMap } from '../../../../src/designer/analysis/index.ts'
import { generateExperiment } from '../../../../src/designer/generators/index.ts'
import type { ParameterValues } from '../../../../src/designer/generators/index.ts'
import { createWalkSession, stepAgain } from '../../../../src/designer/walk/session.ts'
import type { Locomotion, Recording, Standpoint, WalkSession } from '../../../../src/designer/walk/session.ts'
import { createWays } from '../../../../src/designer/walk/ways.ts'
import type { Ways } from '../../../../src/designer/walk/ways.ts'
import type { ExperimentFile, Id, SceneNode, Task, Vec3, World } from '../../../../src/experiment/types.ts'
import { fakeRendererClass } from '../../render/fakeRenderer.ts'

export { DEFAULT_RIG, RAPIER }
export const PERIOD_S = DEFAULT_RIG.samplePeriodS

/** Compiles an experiment and expects nothing to be wrong with it. */
export function compiled(file: ExperimentFile): CompileResult {
  const result = compileExperiment(file, { rapierVersion: packageJson.dependencies['@dimforge/rapier3d-compat'] })
  expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
  return result
}

export const maze = (id: string, values: ParameterValues = {}): CompileResult => compiled(generateExperiment(id, values))

/** An experiment with one world, 'hall': a floor of 60 x 60 cm at height 0, and what is given. */
export function hall(world: Partial<World> = {}, task?: Task): ExperimentFile {
  const { objects = [], ...rest } = world
  const floor: SceneNode = { type: 'box', id: 'floor', size: [60, 1, 60], position: [0, -0.5, 0] }
  return {
    format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' }, initialWorld: 'hall',
    worlds: { hall: { fall: 'none', objects: [floor, ...objects], spawns: { start: { position: [0, 0, 0] } }, ...rest } },
    ...task ? { task } : {},
  }
}

export const wall = (id: Id, from: [number, number], to: [number, number], height = 10): SceneNode =>
  ({ type: 'wall', id, from, to, height })
/** Where a box or a zone is, and how large. */
export const box = (position: Vec3, size: Vec3) => ({ position, size })

/** The ways of every world of an experiment, made when they are asked for; `cell`: the side of the map's cells, cm. */
export function waysOf(result: CompileResult, cell?: number): (world: Id) => Ways {
  const known = new Map<Id, Ways>()
  return (world) => {
    let ways = known.get(world)
    if (!ways) {
      const ir = result.worlds[world]!.ir!
      known.set(world, ways = createWays(ir.world, walkableMap(ir, DEFAULT_RIG, cell === undefined ? {} : { cell }), DEFAULT_RIG))
    }
    return ways
  }
}

export const walk = (result: CompileResult, from?: Standpoint): WalkSession =>
  createWalkSession({ R: RAPIER, result, rig: DEFAULT_RIG, from })

/** Samples of a speed forward, cm/s, and a turn, degrees per second to the left, for some seconds. */
export function go(session: WalkSession, seconds: number, speed: number, turn = 0): void {
  const motion: Locomotion = [speed * PERIOD_S, 0, (turn * Math.PI / 180) * PERIOD_S]
  for (let i = 0; i < Math.round(seconds / PERIOD_S); i++) session.step(motion)
}

/** A recording walked again, up to so many samples. */
export function replay(result: CompileResult, recording: Recording, until = Infinity): WalkSession {
  const session = walk(result, recording.from)
  let isOver = false
  while (!isOver && session.samples < until) isOver = stepAgain(session, recording) === null
  return session
}

/** The lines of the short list, without their times: 'Enters goalLeft > judge'. */
export const said = (session: WalkSession, all = false): string[] => session.events.filter(e => all || !e.minor)
  .map(e => [e.before, e.name, e.after].filter(Boolean).join(' ') + (e.state ? ` > ${e.state}` : ''))

/**
 * What a stage needs of a page: a canvas, a stand-in renderer that notes its calls, and images that are
 * there at once, but for the ones named.
 */
export function page(missing: readonly string[] = []) {
  const { FakeWebGLRenderer, instances } = fakeRendererClass()
  const give = async (url: string) => {
    if (missing.some(name => url.includes(name))) throw new Error('HTTP 404')
    return new THREE.Texture()
  }
  return {
    options: {
      canvas: { width: 300, height: 150 } as unknown as OffscreenCanvas, width: 800, height: 600, pixelRatio: 1,
      url: async (path: string) => `blob:${path}`, loaders: { texture: give, skybox: give, loads: () => [] },
      WebGLRenderer: FakeWebGLRenderer,
    },
    /** The renderer, once there is a stage. */
    get renderer() { return instances[0]! },
    /** The scenes that were drawn or got ready, in order. */
    scenesOf: (call: 'render' | 'compileAsync') => instances[0]!.callsOf(call).map(args => args[1] as THREE.Scene),
  }
}
