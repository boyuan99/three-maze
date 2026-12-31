// A path through a landscape the animal knows, and after 15 laps another one it has never seen: how a new
// map is made. In rats a place field can appear within one pass through a new place (Frank, Stanley & Brown
// 2004); Sheffield, Adoff & Dombeck 2017 watched fields form in mice whose virtual track was exchanged after
// at least 15 laps. Novelty also slows theta (Jeewajee et al. 2008) and changes the activity of dopamine and
// noradrenaline fibres in the hippocampus (Heer & Sheffield 2024).
//
// The path itself is the same in both worlds: length, width, start and reward, so that running and licking
// can go on as before. Everything around it is new: the things beside the path, their forms, their places
// and their colours, the ground and the horizon. The parapets are lower than the animal's eye, so it runs past
// things that stand in a landscape and not along a wall.
//
// New is not brighter: the path, the stones and the ground give a mouse the same light in both landscapes, and
// so does the view ahead over a whole run, within 3 % (test/frontend/designer/gallery/light.test.ts). Their
// green and their blue are the same on average, and only the red is not, for which mice have no cones (Jacobs,
// Williams & Fenwick 2004). To the sides and behind, where screens may reach on a rig, the photographed skies
// differ by up to 15 %. The display of the rig has to be measured before one relies on any of this.
//
// `laps` counts and is never put back. `worldDone` asks for 15 or more, as long as the world has not changed
// yet (`isNew`): so it holds once, after the 15th lap, and the new world stays to the end. Exactly 15 would not
// do, since an operator can count on in the middle of a lap. The change is a cut in the dark interval between two
// laps, which is as long as any other: nothing announces it.
//
// The world in which the session starts is the familiar one, and it has to be familiar: run it alone on the days
// before, by setting `ge` to a large number. For half of the animals it should be the desert. If all of them had
// the park first, whatever is special about the desert would pass for novelty. Each world names the other one
// (`next`), so nothing but the start has to be changed for that.
//
// Frank, Stanley & Brown 2004, J Neurosci 24:7681, doi:10.1523/JNEUROSCI.1958-04.2004
// Sheffield, Adoff & Dombeck 2017, Neuron 96:490, doi:10.1016/j.neuron.2017.09.029
// Jeewajee et al. 2008, Hippocampus 18:340, doi:10.1002/hipo.20394
// Heer & Sheffield 2024, eLife 13:RP95213, doi:10.7554/eLife.95213
// Jacobs, Williams & Fenwick 2004, Vision Res 44:1615, doi:10.1016/j.visres.2004.01.016
import type { Color, Id, SceneNode, Task, World } from '../../../src/experiment/types.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import {
  floorBox, group, rect, spawnAt, wallBehind, zoneOver,
} from '../../../src/designer/generators/scene.ts'
import { ACCENT, createLooks, defineDesign, endTrial, go, GREY, reward, set, startTrial, when } from '../helpers.ts'
import { ball, block, changeWorld, column, count, interval, LIT, NEXT, SHOW, sunlight } from '../worlds.ts'
import type { Images } from '../worlds.ts'

const LENGTH = 200, WIDTH = 12, END = LENGTH / 2, W = WIDTH / 2
const PARAPET = { height: 2.4, thickness: 1 }
/** Height of the ground, on which everything beside the path stands. */
const GROUND = -3
const on = { on: GROUND }

interface Landscape {
  sky: string
  /** By how much it is turned to the left, degrees: which part of it the animal has before it. */
  skyYaw: number
  ground: [Color, Color]
  path: PatternSpec
  stone: Color
  accent: Color
  landmarks: SceneNode[]
  next: Id
}

// Mixed for a mouse (../light.ts): whatever has a part in both landscapes has the same green and the same blue in
// both, and another red. Of the skies, those parts are ahead that are as light as each other. Every landmark has
// a pale part or a dark one, and most have both, since some of it stands before trees or rocks and some before
// the sky
const PARK: Landscape = {
  sky: 'beach', skyYaw: 60, ground: ['#6e7756', '#838b68'],
  path: { kind: 'checker', period: 6, colors: ['#b3b9ac', '#d3d9cc'] },
  stone: '#cdd3c6', accent: '#3d5f4e',
  landmarks: [
    group('columns', [84, 75, 66].map((z, i) => column(`column${i + 1}`, [-16, z], 1.8, 19, 'stone', on))),
    block('cube', [19, 42], [13, 13, 13], 'accent', { ...on, yaw: 30 }),
    group('pyramid', [
      block('pyramidFoot', [-21, 12], [22, 5, 22], 'stone', on),
      block('pyramidMiddle', [-21, 12], [15, 5, 15], 'stone', { on: GROUND + 5 }),
      block('pyramidTop', [-21, 12], [8, 5, 8], 'accent', { on: GROUND + 10 }),
    ]),
    group('arch', [
      block('archNear', [17, -11], [3, 17, 3], 'stone', on), block('archFar', [17, -25], [3, 17, 3], 'stone', on),
      block('archBeam', [17, -18], [3.6, 4, 21], 'accent', { on: GROUND + 17 }),
    ]),
    group('ballOnPlinth', [
      column('plinth', [-18, -50], 4, 6, 'stone', on), ball('ball', [-18, -50], 7, 'accent', { on: GROUND + 6 }),
    ]),
    group('obelisk', [
      block('obeliskShaft', [18, -78], [5, 17, 5], 'stone', on),
      block('obeliskTop', [18, -78], [5.6, 12, 5.6], 'accent', { on: GROUND + 17 }),
    ]),
  ],
  next: 'desert',
}

const DESERT: Landscape = {
  sky: 'desert', skyYaw: -25, ground: ['#a07656', '#b78a68'],
  path: { kind: 'stripes', period: 6, orientation: 0, colors: ['#d0b9ac', '#eed9cc'] },
  stone: '#e8d3c6', accent: '#9c5d4e',
  landmarks: [
    group('fan', [88, 82, 76, 70].map((z, i) =>
      block(`leaf${i + 1}`, [18, z], [14, 14 - 2.5 * i, 1.6], i % 2 ? 'accent' : 'stone', on))),
    column('drum', [-19, 48], 8, 12, 'accent', on),
    group('threeBalls', [
      ball('ballLarge', [18, 26], 7, 'stone', on), ball('ballMiddle', [18, 13], 5, 'accent', on),
      ball('ballSmall', [18, 4], 3, 'stone', on),
    ]),
    group('gate', [
      block('gateLeft', [-11, -14], [3, 17, 3], 'stone', on),
      block('gateRight', [11, -14], [3, 17, 3], 'stone', on),
      block('gateBeam', [0, -14], [27, 3, 3], 'accent', { on: GROUND + 17 }),
    ]),
    group('cross', [
      block('crossPost', [18, -48], [4, 26, 4], 'stone', on),
      block('crossArms', [18, -48], [4.6, 4, 17], 'accent', { on: GROUND + 15 }),
    ]),
    group('stairs', [0, 1, 2, 3].map(i =>
      block(`stair${i + 1}`, [-18, -64 - 6 * i], [10, 4 + 4 * i, 6], i % 2 ? 'accent' : 'stone', on))),
  ],
  next: 'park',
}

function pathThrough(landscape: Landscape, images: Images): World {
  const { sky, skyYaw, ground, path, stone, accent, landmarks, next } = landscape
  const looks = createLooks(images)
  looks.material('ground', { kind: 'noise', period: 60, grain: 4, seed: 5, colors: ground }, LIT)
  looks.material('path', path, LIT)
  for (const [id, color] of Object.entries({ stone, accent, reward: ACCENT.reward })) {
    looks.material(id, { kind: 'plain', color }, LIT)
  }
  return {
    // The parapets stop the animal, though it can look over them
    fall: 'none',
    environment: { background: GREY.stone, skybox: { ...looks.sky(sky), yaw: skyYaw } },
    // From behind and from one side: what lies ahead turns its light faces to the animal, and shows its edges
    lights: sunlight([-60, 100, 50]),
    textures: looks.textures, materials: looks.materials,
    objects: [
      // Only to be looked at: nothing can get there, and as a floor it would make the walkable map coarse
      {
        ...floorBox('ground', rect(-450, -450, 450, 450), 'ground'),
        position: [0, GROUND - 0.5, 0], collider: 'none',
      },
      group('path', [
        floorBox('pathFloor', rect(-W - 1, -END - 1, W + 1, END + 1), 'path'),
        block('pathFoot', [0, 0], [WIDTH + 4, -GROUND - 1, LENGTH + 4], 'stone', on),
        wallBehind('parapetLeft', [-W, END], [-W, -END], PARAPET, 'stone'),
        wallBehind('parapetRight', [W, -END], [W, END], PARAPET, 'stone'),
        block('startWall', [0, END + 1], [WIDTH + 6, 9, 2], 'stone'),
        block('rewardWall', [0, -END - 1], [WIDTH + 6, 12, 2], 'reward'),
      ]),
      group('landmarks', landmarks),
    ],
    spawns: { start: spawnAt(0, END - 6) },
    zones: { reward: zoneOver(rect(-W, -END, W, -END + 12), 6) },
    taskParams: { next },
  }
}

const task: Task = {
  variables: { laps: { initial: 0 }, isNew: { initial: false } },
  guards: { worldDone: { all: [{ var: 'laps', ge: 15 }, { var: 'isNew', eq: false }] } },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [...SHOW, startTrial],
        on: { 'enter:reward': [go('interval', reward(70), count('laps'), endTrial('rewarded'))] },
      },
      interval: interval(2, [when('worldDone', 'changeWorld'), go('run')], { backTo: 'start' }),
      changeWorld: changeWorld({ world: NEXT }, 'run', [set({ isNew: true })]),
    },
  },
  end: { maxTrials: 40, maxDuration: 3600 },
}

export default defineDesign({
  id: 'familiar-novel',
  title: 'Familiar path, new path',
  lead: 'The mouse runs along a path it knows, and after 15 laps along one through a landscape it has never seen.',
  about: 'The first laps in a new place: how place fields form, '
    + 'and what novelty does to running, theta and dopamine. The new landscape is as light to a mouse as the '
    + 'old one. Run the first path alone on the days before, so that it is familiar, and let half of the animals '
    + 'start in the other landscape.',
  family: 'Several worlds',
  order: 2,
  words: [
    'novelty', 'novel environment', 'familiar', 'place field formation', 'linear track', 'landmarks', 'laps',
    'outdoors',
  ],
  switching: 'after 15 laps',
  picture: { without: ['ground'] },
  view: { world: 'desert' },
  build() {
    const images = {}, park = pathThrough(PARK, images), desert = pathThrough(DESERT, images)
    return { worlds: { park, desert }, task, images, version: '1.1' }
  },
})
