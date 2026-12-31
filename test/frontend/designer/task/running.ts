// Running tasks in tests: compiled as a session compiles them, on ground without a maze or on the floors of one.
import { expect } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { compileTask } from '../../../../src/compiler/task.ts'
import type { CompiledTask } from '../../../../src/compiler/ir.ts'
import { DEFAULT_RIG, walkableMap } from '../../../../src/designer/analysis/index.ts'
import { createFloors } from '../../../../src/designer/task/grounds.ts'
import type { Border, Floors, Grounds, Spot } from '../../../../src/designer/task/grounds.ts'
import { beginRehearsal } from '../../../../src/designer/task/rehearse.ts'
import type { Rehearsal, RehearsalOptions } from '../../../../src/designer/task/rehearse.ts'
import type { ExperimentFile } from '../../../../src/experiment/types.ts'

/** The task of a file as the engine runs it; the test fails if it does not compile. */
export function compiledTask(file: ExperimentFile): CompiledTask {
  const { task, diagnostics } = compileTask(file.task!, { worlds: file.worlds, initialWorld: file.initialWorld })
  expect(diagnostics.filter(d => d.severity === 'error')).toEqual([])
  return task
}

/**
 * 100 cm from every spawn point to every zone, 50 cm from one zone to another, which is left after 1 cm. A place is a
 * number: that of the zone, or -1 outside of all.
 */
export const plainGrounds = (file: ExperimentFile): Record<string, Grounds> =>
  Object.fromEntries(Object.entries(file.worlds).map(([id, world]) => {
    const zones = Object.keys(world.zones ?? {})
    const at = (x: number): Spot => ({ x, z: 0 })
    const way = (from: Spot, to: number, ends: Border[], length: number) =>
      ({ length, borders: ends, place: (cm: number) => at(cm >= length ? to : from.x) })
    const grounds: Grounds = {
      zones,
      spawn: spawn => Object.hasOwn(world.spawns, spawn) ? at(-1) : null,
      inside: spot => zones[spot.x] === undefined ? [] : [zones[spot.x]!],
      height: () => 0,
      hasRoom: () => true,
      leads: (_, zone) => zones.includes(zone),
      into(from, zone) {
        const to = zones.indexOf(zone), length = from.x < 0 ? 100 : 50
        const left = zones[from.x]
        const enters: Border = { zone, edge: 'enter', at: length }
        return to < 0 ? null : way(from, to, left === undefined ? [enters] : [{ zone: left, edge: 'exit', at: 1 }, enters], length)
      },
      outOf: (from, zone) => way(from, -1, [{ zone, edge: 'exit', at: 1 }], 1),
    }
    return [id, grounds]
  }))

/** The floors of the worlds of an experiment, as the compiler makes them. */
export const realGrounds = (file: ExperimentFile): Record<string, Floors> => {
  const { worlds } = compileExperiment(file, { rapierVersion: '0.14.0' })
  return Object.fromEntries(Object.entries(worlds).map(([id, { ir }]) => {
    const map = walkableMap(ir!, DEFAULT_RIG, { from: Object.keys(ir!.world.spawns) })
    return [id, createFloors(ir!.world, map, DEFAULT_RIG)]
  }))
}

/** The whole rehearsal at once. */
export const rehearse = (task: CompiledTask, options: RehearsalOptions): Rehearsal => beginRehearsal(task, options)()!
