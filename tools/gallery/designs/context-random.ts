// One corridor in two contexts, drawn anew for every lap, with the reward at another place in each: does
// the animal know where it is, and what that means there. Context discrimination within a session. Head-fixed
// mice have learned two virtual tracks with reward sites of their own, run in turn (Hainmueller & Bartos
// 2018) or drawn for every trial (Sun et al. 2025; there a cue early on the way tells which of them it is).
//
// The two contexts have the same corridor and the same three gates at the same places, so where the animal
// is along the way can be seen in both. The pattern of the walls says which one it is, at every place and at
// once. Their light says nothing: what is green and moss in `dots` is clay and sand in `bars`, with as much
// green and blue in it and more red, and mice have no cones for red (Jacobs, Williams & Fenwick 2004). Walls
// and floors are equally light to a mouse, within 1 %; to a person the bars are a little lighter.
//
// Nothing marks the reward: in `dots` it is 70 cm from the start, in `bars` 140 cm. In the first 20 laps it
// comes by itself there. After them the animal has to stay in the zone of 16 cm for 2.5 s, which it cannot do
// in passing, unless it creeps at 6 cm/s. To stay as long at the place of the other context ends the lap
// (`wrongPlace`). So stopping at both places, or always at the same one, is right in half of the laps, like a
// coin. A lap on which it runs past both, or that takes more than a minute, is `missed`.
//
// After a wrong stop it stays dark for 8 s instead of 2 (`pause`). Otherwise the wrong place would be a quick
// way out of a lap: a mouse that always stopped at the first one was right in half of its laps, and yet came to
// two thirds of the rewards per minute that a mouse gets which knows the contexts. Now it comes to half.
//
// The world is drawn by the trial factor `drawnWorld`, both equally often within a block and in another order
// in every session. A factor can be read only once its trial has started, so the trial starts in
// `changeWorld`, right before the switch: at the end of the blank interval, in the same moment in which the
// corridor is seen again. The animal sees some dark seconds and then one context or the other; if the same
// one is drawn twice, the switch leads into the world the animal is in, and nothing is different from a change.
//
// Hainmueller & Bartos 2018, Nature 558:292, doi:10.1038/s41586-018-0191-2
// Sun et al. 2025, Nature 640:165, doi:10.1038/s41586-024-08548-w
// Jacobs, Williams & Fenwick 2004, Vision Res 44:1615, doi:10.1016/j.visres.2004.01.016
import type { Color, Id, Task, World } from '../../../src/experiment/types.ts'
import type { PatternSpec } from '../../../src/designer/generators/index.ts'
import {
  floorBox, group, pick, rect, spawnAt, stretch, wallsAlong, zoneOver,
} from '../../../src/designer/generators/scene.ts'
import {
  cancelTimer, createLooks, defineDesign, endTrial, go, GREY, reward, set, startTimer, startTrial,
} from '../helpers.ts'
import {
  block, changeWorld, drawn, DRAWN, evenSky, interval, LIGHT_FROM_ABOVE, LIT, shaded, SHOW, terrazzo,
} from '../worlds.ts'
import type { Images } from '../worlds.ts'

const LENGTH = 200, WIDTH = 14, END = LENGTH / 2, W = WIDTH / 2
const WALL = { height: 10, thickness: 1 }
/** Length of the reward zone, cm. */
const ZONE = 16
/** To a mouse one is as dark as the other: they differ in red, and in next to nothing else. */
const GREEN = '#2f6a55', CLAY = '#b06656'

interface Context {
  walls: PatternSpec
  ends: Color
  floor: Color[]
  /** From the wall behind the start to the middle of the reward zone, cm; and to that of the other context's. */
  rewardAt: number
  otherAt: number
}

const CONTEXTS: Record<Id, Context> = {
  dots: {
    walls: { kind: 'dots', period: 20, diameter: 3.5, coverage: 0.4, seed: 2, colors: [GREY.chalk, GREEN] },
    ends: GREEN, floor: ['#8b9582', '#a3ad99', '#77826f', '#97a18d'], rewardAt: 70, otherAt: 140,
  },
  bars: {
    walls: { kind: 'stripes', period: 8, orientation: 90, duty: 0.41, colors: [GREY.chalk, CLAY] },
    ends: CLAY, floor: ['#a89482', '#bfac99', '#948170', '#b3a08d'], rewardAt: 140, otherAt: 70,
  },
}

function corridor({ walls: pattern, ends, floor, rewardAt, otherAt }: Context, images: Images): World {
  const looks = createLooks(images)
  looks.material('walls', pattern, LIT)
  shaded(looks, 'ends', ends)
  terrazzo(looks, 'floor', floor, 6)
  looks.material('gates', { kind: 'plain', color: GREY.graphite }, LIT)
  const walls = wallsAlong([[-W, -END], [W, -END], [W, END], [-W, END]], [
    [stretch('farWall', 'ends')], [stretch('rightWall', 'walls')],
    [stretch('nearWall', 'ends')], [stretch('leftWall', 'walls')],
  ], WALL)
  /** The zone that lies so far from the start. */
  const place = (at: number) => zoneOver(rect(-W, END - at - ZONE / 2, W, END - at + ZONE / 2), WALL.height)
  return {
    fall: 'none',
    environment: { background: GREY.stone, skybox: evenSky(looks, '#b9bec0', '#e4e4df') },
    lights: LIGHT_FROM_ABOVE,
    textures: looks.textures, materials: looks.materials,
    objects: [
      floorBox('floor', rect(-W - 1, -END - 1, W + 1, END + 1), 'floor'),
      group('walls', pick(walls, 'leftWall', 'rightWall', 'nearWall', 'farWall')),
      group('gates', [50, 0, -50].flatMap((at, i) => [
        block(`gate${i + 1}Left`, [-W - 2.5, at], [3, 16, 3], 'gates', { on: -1 }),
        block(`gate${i + 1}Right`, [W + 2.5, at], [3, 16, 3], 'gates', { on: -1 }),
        block(`gate${i + 1}Beam`, [0, at], [WIDTH + 12, 2.5, 3.5], 'gates', { on: 15 }),
      ])),
    ],
    spawns: { start: spawnAt(0, END - 6) },
    zones: {
      reward: place(rewardAt),
      otherPlace: place(otherAt),
      trackEnd: zoneOver(rect(-W, -END, W, -END + 10), WALL.height),
    },
  }
}

const task: Task = {
  // How long it is dark before the next lap, s
  variables: { pause: { initial: 2, resetEachTrial: true } },
  trials: {
    seed: 54752, seedPerSession: true,
    // Never five laps in one context. With a smaller number a change would be so much likelier than a repeat that it
    // pays to bet on it: with four a mouse that does is right in 54 laps of a hundred, with three in 57
    factors: drawn(Object.keys(CONTEXTS), 4),
    // How long the animal has to stay in the reward zone, s
    blocks: [
      { id: 'guided', trials: 20, params: { stay: 0 } }, { id: 'stopping', trials: 80, params: { stay: 2.5 } },
    ],
  },
  stateMachine: {
    // In the dark, until the world of the first trial has been drawn
    initial: 'interval',
    states: {
      changeWorld: changeWorld({ world: DRAWN }, 'run', [startTrial]),
      run: {
        entry: [...SHOW, startTimer('limit', 60)],
        on: {
          'enter:reward': [{ do: [startTimer('stay', { param: 'stay' })] }],
          'exit:reward': [{ do: [cancelTimer('stay')] }],
          'timer:stay': [go('rewarded', reward(70), cancelTimer('limit'))],
          // As long a stay where the reward is in the other context ends the lap, but for the guided ones
          'enter:otherPlace': [{ if: { param: 'stay', gt: 0 }, do: [startTimer('stray', { param: 'stay' })] }],
          'exit:otherPlace': [{ do: [cancelTimer('stray')] }],
          'timer:stray': [go('interval', endTrial('wrongPlace'), cancelTimer('limit'), set({ pause: 8 }))],
          'enter:trackEnd': [go('interval', endTrial('missed'), cancelTimer('limit'))],
          'timer:limit': [go('interval', endTrial('missed'), cancelTimer('stay'), cancelTimer('stray'))],
        },
      },
      rewarded: { on: { 'enter:trackEnd': [go('interval', endTrial('rewarded'))] } },
      interval: interval({ var: 'pause' }, [go('changeWorld')]),
    },
  },
  end: { maxDuration: 3600 },
}

export default defineDesign({
  id: 'context-random',
  title: 'Two contexts at random',
  lead: 'The mouse runs down a corridor with dots or with bars, drawn for every lap, '
    + 'and stops where the reward is in this one.',
  about: 'Context discrimination within a session: the same corridor means two things, and where the animal '
    + 'stops shows which one it takes it for. To stop at the place of the other context ends the lap, and '
    + 'costs eight seconds in the dark. Both contexts are equally light to a mouse.',
  family: 'Several worlds',
  order: 3,
  words: ['context', 'discrimination', 'reward location', 'remapping', 'interleaved', 'random', 'corridor', 'stopping'],
  switching: 'drawn for every lap',
  picture: { keep: ['gates'] },
  view: { world: 'bars' },
  build() {
    const images = {}
    const worlds = Object.fromEntries(Object.entries(CONTEXTS).map(([id, context]) => [id, corridor(context, images)]))
    return { worlds, task, images, version: '1.1' }
  },
})
