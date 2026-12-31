// A corridor by night, lit by four lamps: what the format's lights can do. The walls and the floor are lit
// materials, so what the mouse sees of them is what the lamps show. The lamps stand 38, 76 and 66 cm apart, each
// on the other side than the one before, so every pool of light is known by its side and by the darkness that
// came before it.
//
// The darkness is one: a mist hides what is more than 42 cm ahead, and the light of a lamp does not reach
// farther either. So after the second lamp there are 34 cm, and after the third 24 cm, on which no lamp is in
// sight ahead. What is left is the moon, straight ahead over the end of the corridor. It tells the direction
// but, being as far away as a moon is, not the place; and the patterns of walls and floor, which can just be made
// out near by, repeat.
//
// A lamp is a post at the wall with a small ball that shines by itself (unlit: a light does not light its own
// bulb) and a point light just below it. All of it stays under the upper edge of the wall, so that it does not
// show against the sky before the mist lets it through.
//
// When the room light went out, most place cells of rats that had come in with it on fired as before (Quirk,
// Muller & Kubie 1990); in mice the pattern of grid cells broke down without landmarks to see (Pérez-Escobar
// et al. 2016).
//
// Quirk, Muller & Kubie 1990, J Neurosci 10:2008, doi:10.1523/JNEUROSCI.10-06-02008.1990
// Pérez-Escobar et al. 2016, eLife 5:e16937, doi:10.7554/eLife.16937
import type { Light, SceneNode, Task, Vec2, Vec3 } from '../../../src/experiment/types.ts'
import { floorBox, group, rect, spawnAt, wallBehind, zoneOver } from '../../../src/designer/generators/scene.ts'
import { createLooks, defineDesign, endTrial, go, pause, reward, startTimer, startTrial } from '../helpers.ts'

const WIDTH = 12, NEAR = 125, FAR = -125
const WALLS = { height: 8, thickness: 1 }
/** Where the lamps stand, from the start to the reward site. */
const LAMPS = [96, 58, -18, -84]
/** How far one sees through the mist, cm. */
const SIGHT = 42

const x = WIDTH / 2, outside = x + WALLS.thickness

/** A post at the wall with an arm, the bulb under that, and its light. */
function lamp(number: number, side: -1 | 1, z: number): { node: SceneNode, light: Light } {
  const post = (id: string, size: Vec3, [px, y]: Vec2): SceneNode =>
    ({ type: 'box', id: `${id}${number}`, size, position: [side * px, y, z], material: 'posts', collider: 'none' })
  return {
    node: group(`lamp${number}`, [
      post('post', [0.4, 6.7, 0.4], [x - 0.25, 3.35]), post('arm', [1.2, 0.3, 0.4], [x - 0.85, 6.6]),
      {
        type: 'sphere', id: `bulb${number}`, radius: 1, position: [side * (x - 1.3), 5.5, z],
        material: 'bulbs', collider: 'none',
      },
    ]),
    light: {
      type: 'point', color: '#ffae5e', intensity: 95, position: [side * (x - 2.2), 4.4, z], distance: SIGHT + 2,
    },
  }
}

const task: Task = {
  trials: { seed: 3, seedPerSession: true, factors: { interval: { uniform: [2, 4] } }, blocks: [{ id: 'laps', trials: 120 }] },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [startTrial, startTimer('lapTime', 90)],
        on: {
          'enter:lastLamp': [go('interval', reward(60), endTrial('rewarded'))],
          'timer:lapTime': [go('interval', endTrial('tooSlow'))],
        },
      },
      interval: pause({ seconds: { factor: 'interval' }, next: 'run', at: 'start' }),
    },
  },
  end: { maxDuration: 3600 },
  record: { perTrial: ['interval'] },
}

export default defineDesign({
  id: 'night-corridor',
  title: 'Corridor by night',
  lead: 'The mouse runs from one pool of lamplight to the next, through stretches of darkness, to a reward under '
    + 'the last lamp.',
  about: 'For place coding between light and dark, after the recordings in which the room light goes out: how '
    + 'long a place map holds with next to nothing to see, and what a single lamp is worth as a landmark.',
  family: 'Tracks',
  order: 4,
  words: ['darkness', 'light', 'lamps', 'night', 'moon', 'mist', 'path integration', 'dim light', 'shading'],
  view: { at: [0, 112] },
  picture: { from: [0.62, 0.6, 0.85], fov: 45, keep: LAMPS.map((_, i) => `lamp${i + 1}`) },
  build() {
    const looks = createLooks()
    looks.material('walls',
      { kind: 'noise', period: 20, grain: 1.4, seed: 8, colors: ['#8d939c', '#c3c6c9'] }, { shading: 'lambert' })
    looks.material('floor',
      { kind: 'checker', period: 8, colors: ['#74797f', '#8b8f93'] }, { shading: 'standard', roughness: 0.55 })
    looks.material('posts', { kind: 'plain', color: '#2b2e33' }, { shading: 'lambert' })
    looks.material('bulbs', { kind: 'plain', color: '#ffdca8' })
    const lamps = LAMPS.map((z, i) => lamp(i + 1, i % 2 ? 1 : -1, z)), last = LAMPS.at(-1)!
    return {
      worlds: {
        corridor: {
          fall: 'none',
          // The mist has the colour of the sky over the end of the corridor, and the end is lost in it
          environment: {
            background: '#0b0e15', skybox: looks.sky('night-moon'),
            fog: { type: 'linear', color: '#434b54', near: 10, far: SIGHT },
          },
          lights: [
            { type: 'ambient', color: '#5a6f96', intensity: 0.35 },
            { type: 'directional', color: '#9fb6dc', intensity: 0.35, position: [0, 40, -120] },
            ...lamps.map(({ light }) => light),
          ],
          textures: looks.textures,
          materials: looks.materials,
          objects: [
            floorBox('floor', rect(-outside, FAR - 1, outside, NEAR + 1), 'floor'),
            group('walls', [
              wallBehind('leftWall', [-x, NEAR], [-x, FAR - 1], WALLS, 'walls'),
              wallBehind('rightWall', [x, FAR], [x, NEAR + 1], WALLS, 'walls'),
              wallBehind('farWall', [-x, FAR], [outside, FAR], WALLS, 'walls'),
              wallBehind('nearWall', [x, NEAR], [-outside, NEAR], WALLS, 'walls'),
            ]),
            ...lamps.map(({ node }) => node),
          ],
          spawns: { start: spawnAt(0, NEAR - 6) },
          zones: { lastLamp: zoneOver(rect(-x, last - 9, x, last + 9), WALLS.height) },
        },
      },
      task,
      images: looks.images,
      version: '1.1',
    }
  },
})
