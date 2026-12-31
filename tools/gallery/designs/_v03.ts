// What the designs of the family 'From v0.3' share: the lab's own mazes, and the task of its experiments.
//
// The worlds are what the migrator (src/compat/v0) makes of public/mazes. Nothing of them is typed again, so what
// stands in the animal's way is what the tests of the migrator hold against v0.3 (test/frontend/compat). The zones and
// the task are added here, and what the animal would see otherwise than in v0.3 is put right (mazeOf):
// test/render/sameLook.mjs draws the old experiments and these, and compares their pictures.
//
// The task is that of HallwayExperiment (backend/src/hallway_base.py), on which all four experiments build: where
// a trial ends the valve opens, and once it has closed the animal is back at the start, where the next trial begins.
// How long it opens and where the line is, the operator can change, from the next trial on. Nothing is drawn by chance,
// and a session has no end but the one that somebody gives it. test/frontend/designer/gallery/v03.test.ts gives both
// the same way of the animal and compares what they do.
import fs from 'node:fs'
import { migrateV0 } from '../../../src/compat/v0/index.ts'
import { assetPaths } from '../../../src/designer/files/assets.ts'
import { toDisplay } from '../../../src/designer/generators/color.ts'
import type { Rgb } from '../../../src/designer/generators/color.ts'
import { encodePng } from '../../../src/designer/generators/index.ts'
import type { Action, BoxNode, Id, PlaneNode, State, Variable, World, Zone } from '../../../src/experiment/types.ts'
import { endTrial, go, startTrial } from '../helpers.ts'
import type { Parts } from '../helpers.ts'
import { readGreyJpeg } from '../jpeg.ts'
import { nodeOf } from '../worlds.ts'

/** The colour that gives as much light as v0.3 made of each value of an image */
const AS_LIGHT = Array.from({ length: 256 }, (_, value): Rgb => {
  const display = Math.round(toDisplay(value / 255))
  return [display, display, display]
})

/**
 * A grey image so that it looks as in v0.3, which took the values of an image for light. A session of v1 decodes them
 * (sRGB), so they are encoded here once. A pattern of pure black and white is the same either way.
 */
function asLight(jpeg: Uint8Array): Uint8Array {
  const { values: pixels, ...size } = readGreyJpeg(jpeg)
  return encodePng({ ...size, palette: AS_LIGHT, pixels }, { Comment: 'Chess_Pattern.jpg of v0.3, its values encoded as sRGB' })
}

/** The floor of a maze without walls: an animal at its edge, or one that falls, sees its long sides */
const OPEN_FLOORS: Record<string, Id> = { Hallway02: 'mainFloor' }
/** So far the panels stand before the sides, cm: nearer, the checks of the designer take both for one plane, which flickers */
const BEFORE = 0.0012

/**
 * Panels over the long sides of a floor, with its image as v0.3 drew it there: as often across and up as on the top,
 * and so in stripes on a side that is 1 cm high. A box of v1 has one scale on all its faces.
 */
function drawSides(world: World, id: Id): void {
  const floor = nodeOf(world.objects, id) as BoxNode, { position: [x, y, z] = [0, 0, 0], size: [w, h, d], material: its } = floor
  const material = world.materials![its!]!, texture = world.textures![material.texture!]!, [across, up] = texture.period!
  const sides = `${its}Sides`
  world.textures![sides] = { ...texture, period: [d * across / w, h * up / d] }
  world.materials![sides] = { ...material, texture: sides }
  const panel = (name: string, right: 1 | -1): PlaneNode => ({
    type: 'plane', id: `${id}${name}`, size: [d, h], position: [x + right * (w / 2 + BEFORE), y, z], yaw: 90 * right, material: sides,
  })
  world.objects!.push(panel('LeftSide', -1), panel('RightSide', 1))
}

/** A maze of public/mazes: its world, its images, and that they are drawn as in v0.3, without anisotropic filtering. */
export function mazeOf(name: string): { world: World } & Pick<Parts, 'images' | 'renderer'> {
  const read = (file: string) => fs.readFileSync(new URL(`../../../public/mazes/${name}/${file}`, import.meta.url))
  const { file, notes } = migrateV0(JSON.parse(read(`${name}.json`).toString()), { units: 'cm' })
  if (!file) throw new Error(notes.map(({ message }) => message).join('\n'))
  const world = Object.values(file.worlds)[0]!, images: Parts['images'] = {}
  for (const path of assetPaths(file)) if (!path.endsWith('.jpg')) images[path] = new Uint8Array(read(path))
  for (const texture of Object.values(world.textures ?? {}).filter(({ image }) => image.endsWith('.jpg'))) {
    const jpeg = texture.image
    texture.image = jpeg.replace(/jpg$/, 'png')
    images[texture.image] = asLight(read(jpeg))
  }
  if (OPEN_FLOORS[name]) drawSides(world, OPEN_FLOORS[name])
  return { world, images, renderer: { anisotropy: 1 } }
}

// ---- what the operator can change (OPERATOR_SETTINGS of the experiments) ----

const REWARD_MS = { var: 'rewardMs' }
const NEXT = { applies: 'nextTrial' } as const

/** How long the valve opens, and at how many cm a trial ends, with what the operator reads beside it and its limit. */
export const settings = (
  trialEndCm: number, label: string, max: number,
): Record<'rewardMs' | 'trialEndCm', Variable> => ({
  rewardMs: { initial: 70, setting: { label: 'Reward', unit: 'ms', min: 40, max: 300, ...NEXT } },
  trialEndCm: { initial: trialEndCm, setting: { label, unit: 'cm', min: 20, max, ...NEXT } },
})
/** What the table of trials says of each. */
export const PER_TRIAL = ['rewardMs', 'trialEndCm']

// ---- the task ----

/** Where the animal gets water: what happens as it comes into any of these zones. */
export const intoWater = (zones: readonly Id[], ...first: Action[]): NonNullable<State['on']> =>
  Object.fromEntries(zones.map(zone => [`enter:${zone}`, [go('water', ...first)]]))

/**
 * The state `water`: the trial is over, and the animal is back at the start once the valve has closed. What it runs
 * until then is lost.
 */
export const water = (next: Id, ...last: Action[]): State => ({
  entry: [
    { reward: { durationMs: REWARD_MS } }, endTrial('rewarded'),
    { timer: { start: 'pulse', durationMs: REWARD_MS } },
  ],
  on: { 'timer:pulse': [go(next, { teleport: 'start' }, ...last)] },
})

/** The task where nothing but water ends a trial or takes the animal back. */
export const walled = (zones: readonly Id[], variables: Record<Id, Variable>): Parts['task'] => ({
  variables,
  stateMachine: { initial: 'run', states: { run: { entry: [startTrial], on: intoWater(zones) }, water: water('run') } },
  record: { perTrial: PER_TRIAL },
})

/**
 * The two ends of a hallway, where its floor is blue: from 70 cm ahead of the start on, and as far behind it, or from
 * where the operator has the line. In the file of the maze the end that the animal looks at is called the back.
 * `beyond`: by how much the zones are larger than the floor where the maze has no wall; `from`: how low they begin.
 */
export function blueEnds(world: World, beyond = 0, from = 0): Record<'ahead' | 'behind', Zone> {
  /** `out`: which way along z leads out of the hallway there. */
  const over = (floor: Id, out: 1 | -1): Zone => {
    const { position: [x, , z] = [0, 0, 0], size: [w, , d] } = nodeOf(world.objects, floor) as BoxNode
    return {
      position: [x, (from + 10) / 2, z + out * beyond / 2], size: [w + 2 * beyond, 10 - from, d + beyond],
      edges: { [out > 0 ? '-z' : '+z']: { var: 'trialEndCm', ...out < 0 ? { times: -1 } : {} } },
    }
  }
  return { ahead: over('backBlueFloor', -1), behind: over('frontBlueFloor', 1) }
}

/** A hallway with walls all round, and water at both ends. */
export function walledHallway(name: string): Parts {
  const { world, ...more } = mazeOf(name), { ahead, behind } = blueEnds(world)
  return {
    ...more, version: '1.1',
    worlds: { hallway: { ...world, zones: { rewardAhead: ahead, rewardBehind: behind } } },
    task: walled(['rewardAhead', 'rewardBehind'], settings(70, 'Trial ends at', 90)),
  }
}
