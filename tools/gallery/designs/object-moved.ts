// An open field with four objects, one of which stands somewhere else after ten minutes: object-place
// memory, seen in the longer time that rats spend at an object in a new place (Ennaceur, Neave & Aggleton
// 1997), and the cells that fire at an object or where one stood before (Tsao, Moser & Moser 2013) or at a
// certain distance and direction from one (Høydal et al. 2019).
//
// The objects are different in form, pattern and colour. Three of them stand at the corners of a square and one
// in its middle, and one corner is empty. In the second world the ball has left its corner for the empty one;
// nothing else has changed. A white card on the far wall gives the field a direction, so that the animal can
// tell which of the four has moved.
//
// The two corners are mirror images of each other in all that leads an animal somewhere that remembers nothing:
// the walls, the card, the places with reward and those of the other objects. So without a memory it is as long
// at the ball after the move as before. (To the middle of the field the ball must not go: whoever runs from one
// reward to the next was half as long at it there as in its corner, and that has nothing to do with memory.)
// For half of the animals let the session start in the world `after`: then the ball goes the other way.
//
// The plain objects, the ball and the stepped tower, are dark to a mouse, to which a red is no light
// (../light.ts): they stand out from the card, the walls and the sky, wherever the animal is.
// The zones around the objects (atBall, atCube, ...) do nothing in the task: they put into the log when the
// animal comes to an object and leaves it. `oldPlace` does the same for the corner that the ball has left.
//
// Reward lies in places away from the objects and keeps the animal on its way (searchForAWhile() in
// ../worlds.ts). The change is a blank of 30 seconds. It is the delay of the memory test: as long as it is
// dark, the animal has to remember where the ball was, so make it longer to make the test harder.
//
// Ennaceur, Neave & Aggleton 1997, Exp Brain Res 113:509, doi:10.1007/PL00005603
// Tsao, Moser & Moser 2013, Curr Biol 23:399, doi:10.1016/j.cub.2013.01.036
// Høydal et al. 2019, Nature 568:400, doi:10.1038/s41586-019-1077-7
import type { Id, Vec2, World, Zone } from '../../../src/experiment/types.ts'
import {
  floorBox, group, grown, pick, rect, spawnAt, stretch, wallsAlong,
} from '../../../src/designer/generators/scene.ts'
import { ACCENT, createLooks, defineDesign, GREY } from '../helpers.ts'
import {
  ball, blank, block, column, forMinutes, LIT, searchForAWhile, shaded, spotsAt, sunlight, terrazzo,
} from '../worlds.ts'
import type { Images } from '../worlds.ts'

/** Side of the field and width of the card, cm. */
const SIZE = 90, H = SIZE / 2, CARD = 36
const WALL = { height: 14, thickness: 1.5 }
/** Two corners of the square on which the objects stand, and its middle. */
const COLUMN: Vec2 = [-21, 20], CUBE: Vec2 = [21, 20], TOWER: Vec2 = [0, 0]
/** Where the ball stands in the first world, and in the second. */
const BALL: Vec2 = [21, -20], MOVED: Vec2 = [-21, -20]
/** Along the walls and between the objects: free in both worlds, and as many on the left as on the right. */
const SPOTS = spotsAt([[-37, -37], [0, -37], [37, -37], [-37, 0], [37, 0], [-37, 37], [37, 37], [0, 20]], 16)

/** The surroundings of an object. */
const near = ([x, z]: Vec2): Zone => ({ position: [x, 4, z], size: [20, 8, 20] })

function field(ballAt: Vec2, next: Id, images: Images): World {
  const looks = createLooks(images)
  shaded(looks, 'wall', '#96928a')
  shaded(looks, 'card', GREY.chalk)
  terrazzo(looks, 'floor', ['#8a877f', '#a5a198', '#76736c', '#97938a'], 3)
  looks.material('chalk', { kind: 'plain', color: GREY.chalk }, LIT)
  looks.material('slate', { kind: 'plain', color: GREY.slate }, LIT)
  looks.material('clay', { kind: 'plain', color: ACCENT.clay }, LIT)
  looks.material('stripes', { kind: 'stripes', period: 4, orientation: 0, colors: [GREY.chalk, GREY.graphite] }, LIT)
  looks.material('squares', { kind: 'checker', period: 4.5, colors: [GREY.chalk, ACCENT.teal] }, LIT)
  const beside = (SIZE - CARD) / 2
  const walls = wallsAlong([[-H, -H], [H, -H], [H, H], [-H, H]], [
    [stretch('farWallLeft', 'wall', beside), stretch('cueCard', 'card'), stretch('farWallRight', 'wall', beside)],
    [stretch('rightWall', 'wall')], [stretch('nearWall', 'wall')], [stretch('leftWall', 'wall')],
  ], WALL)
  return {
    fall: 'none',
    environment: { background: GREY.stone, skybox: looks.sky('overcast') },
    lights: sunlight([-40, 100, 60], { sun: 1.5, sky: 1.8 }),
    textures: looks.textures, materials: looks.materials,
    objects: [
      floorBox('floor', grown(rect(-H, -H, H, H), WALL.thickness), 'floor'),
      group('walls', pick(walls, 'leftWall', 'farWallLeft', 'cueCard', 'farWallRight', 'rightWall', 'nearWall')),
      column('stripedColumn', COLUMN, 4, 16, 'stripes'),
      block('cube', CUBE, [9, 9, 9], 'squares', { yaw: 20 }),
      group('steppedTower', [
        block('towerFoot', TOWER, [11, 4, 11], 'slate'),
        block('towerMiddle', TOWER, [7.5, 5, 7.5], 'slate', { on: 4 }),
        block('towerTop', TOWER, [4, 6, 4], 'slate', { on: 9 }),
      ]),
      group('ballOnFoot', [
        column('ballFoot', ballAt, 2.5, 3, 'chalk'), ball('ball', ballAt, 5, 'clay', { on: 3 }),
      ]),
    ],
    spawns: { start: spawnAt(0, H - 7) },
    zones: {
      ...SPOTS,
      atColumn: near(COLUMN), atCube: near(CUBE), atTower: near(TOWER), atBall: near(ballAt),
      ...(ballAt === BALL ? {} : { oldPlace: near(BALL) }),
    },
    taskParams: forMinutes(10, next),
  }
}

export default defineDesign({
  id: 'object-moved',
  title: 'The ball has moved',
  lead: 'The mouse gets to know a field with four objects; after ten minutes and a dark half minute '
    + 'one of them stands somewhere else.',
  about: 'Object-place memory and spatial novelty: whether the animal stays longer at the object that moved, '
    + 'and which cells fire at the place it left. The new place is the mirror image of the old one, so that '
    + 'without a memory the animal would come to both alike.',
  family: 'Several worlds',
  order: 9,
  words: [
    'object-place memory', 'object location', 'spatial novelty', 'trace cells', 'object vector cells',
    'open field', 'displacement', 'foraging',
  ],
  switching: 'after 10 minutes',
  view: { world: 'after' },
  build() {
    const images = {}
    return {
      worlds: { before: field(BALL, 'after', images), after: field(MOVED, 'before', images) },
      task: searchForAWhile({ spots: Object.keys(SPOTS), stays: 2, transition: blank(30), rewardMs: 40, seed: 4 }),
      images, version: '1.1',
    }
  },
})
