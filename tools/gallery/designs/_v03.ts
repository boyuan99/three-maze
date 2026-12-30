// What the designs of the family 'From v0.3' share: the lab's own mazes, and the task of its experiments.
//
// The worlds are what the migrator (src/compat/v0) makes of public/mazes. Nothing of them is typed again, so what
// the animal sees and what stands in its way is what the tests of the migrator hold against v0.3
// (test/frontend/compat). Only the zones and the task are added here.
//
// The task is that of HallwayExperiment (backend/src/hallway_base.py), on which all four experiments build: where
// a trial ends the valve opens for 70 ms, the animal is back at the start at that very sample, and there the next
// trial begins. Nothing is drawn by chance, and a session has no end but the one that somebody gives it.
// test/frontend/designer/gallery/v03.test.ts gives both the same way of the animal and compares what they do.
import fs from 'node:fs'
import { migrateV0 } from '../../../src/compat/v0/index.ts'
import { assetPaths } from '../../../src/designer/files/assets.ts'
import { rect, zoneOver } from '../../../src/designer/generators/scene.ts'
import type { BoxNode, Id, State, World, Zone } from '../../../src/experiment/types.ts'
import { endTrial, go, reward, startTrial } from '../helpers.ts'
import type { Parts } from '../helpers.ts'
import { nodeOf } from '../worlds.ts'

/** A maze of public/mazes: its world, its images, and that they are drawn as in v0.3, without anisotropic filtering. */
export function mazeOf(name: string): { world: World } & Pick<Parts, 'images' | 'renderer'> {
  const read = (file: string) => fs.readFileSync(new URL(`../../../public/mazes/${name}/${file}`, import.meta.url))
  const { file, notes } = migrateV0(JSON.parse(read(`${name}.json`).toString()), { units: 'cm' })
  if (!file) throw new Error(notes.map(({ message }) => message).join('\n'))
  return {
    world: Object.values(file.worlds)[0]!,
    images: Object.fromEntries(assetPaths(file).map(path => [path, new Uint8Array(read(path))])),
    renderer: { anisotropy: 1 },
  }
}

/** The state `run`: a trial, until the animal comes into a zone that has water. `also`: what else can end it. */
export const runTo = (withWater: readonly Id[], also: State['on'] = {}): State => ({
  entry: [startTrial],
  on: {
    ...Object.fromEntries(withWater.map(zone =>
      [`enter:${zone}`, [go('run', reward(70), endTrial('rewarded'), { teleport: 'start' })]])),
    ...also,
  },
})

/**
 * The two ends of a hallway, where its floor is blue: from 70 cm ahead of the start on, and as far behind it. In the
 * file of the maze the end that the animal looks at is called the back. `beside`: by how much the zones are wider
 * than the floor, on either side, cm.
 */
export function blueEnds(world: World, beside = 0): Record<'rewardAhead' | 'rewardBehind', Zone> {
  const over = (floor: Id): Zone => {
    const { position: [x, , z] = [0, 0, 0], size: [w, , d] } = nodeOf(world.objects, floor) as BoxNode
    return zoneOver(rect(x - w / 2 - beside, z - d / 2, x + w / 2 + beside, z + d / 2), 10)
  }
  return { rewardAhead: over('backBlueFloor'), rewardBehind: over('frontBlueFloor') }
}

/** A hallway with walls all round, and water at both ends. */
export function walledHallway(name: string): Parts {
  const { world, ...more } = mazeOf(name)
  return {
    ...more,
    worlds: { hallway: { ...world, zones: blueEnds(world) } },
    task: { stateMachine: { initial: 'run', states: { run: runTo(['rewardAhead', 'rewardBehind']) } } },
  }
}
