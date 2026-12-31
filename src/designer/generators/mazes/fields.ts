// Open spaces: the open field, square, rectangular or round, and the plain room.
//
// A round field is a regular polygon of upright walls, since format 1.0 has no hollow cylinder. Its
// diameter is measured from side to side, and a post behind every corner closes it (../scene.ts). The
// cue card is a stretch of the wall with a look of its own, not a panel hung before it, so nothing has
// to stand off the wall to be seen.
import type { Id, SceneNode, Vec2, Zone } from '../../../experiment/types.ts'
import {
  PLAIN_SIDE, PLAIN_WALL, SKY_COLORS, SQUARES, surroundFields, wallFields, WHITE_CARD,
} from '../looks.ts'
import { choice, defineGenerator, integer, is, length, look, toggle } from '../parameters.ts'
import type { PatternSpec } from '../patterns.ts'
import {
  backedCorner, createPalette, dimension, endsAsItBegins, floorUnder, group, grown, mazeScene, outward, pick,
  rect, spawnAt, START_GAP, stretch, tidyDown, wallBehind, wallsAlong, zoneOver,
} from '../scene.ts'
import type { WallSize } from '../scene.ts'
import { intervalField, rewardAt, taskFields, trialsField } from '../tasks.ts'
import type { PlanDimension } from '../types.ts'

const HAS_GOAL = is('goal', 'centre', 'northEast', 'northWest', 'southEast', 'southWest')
/** Where a goal lies, in quarters of the field's size from its middle. */
const PLACES = {
  centre: [0, 0], northEast: [1, -1], northWest: [-1, -1], southEast: [1, 1], southWest: [-1, 1],
} as const

/** Width and depth of a room, x and z being half of them. */
const roomDimensions = (x: number, z: number, thickness: number): PlanDimension[] => {
  const gap = Math.max(4, Math.max(x, z) / 8)
  return [
    dimension([-x, z + thickness], [x, z + thickness], gap),
    dimension([x + thickness, z], [x + thickness, -z], gap),
  ]
}

interface Ring { sides: number, diameter: number, card: number }

/** The walls of a ring: `card` pieces of cue card around the one that faces the far side, and the others. */
function ring(
  { sides, diameter, card }: Ring, size: WallSize, materials: { wall: Id, card: Id },
): SceneNode[] {
  const corners = diameter / 2 / Math.cos(Math.PI / sides)
  // Pieces go round clockwise from piece 0, which faces the far side; corner i is where piece i begins
  const corner = (i: number): Vec2 => outward((-360 * (i - 0.5)) / sides, corners)
  const pieces = (first: number, count: number, name: string, material: Id) => Array.from({ length: count },
    (_, k) => wallBehind(`${name}${k + 1}`, corner(first + k), corner(first + k + 1), size, material))
  return [
    group('ring', pieces(Math.ceil(card / 2), sides - card, 'wall', materials.wall)),
    ...(card > 0 ? [group('cueCard', pieces((1 - card) / 2, card, 'card', materials.card))] : []),
    group('posts', Array.from({ length: sides }, (_, i) =>
      backedCorner(`post${i + 1}`, corner(i), outward((-360 * (i - 0.5)) / sides, 1), size, materials.wall))),
  ]
}

export const openField = defineGenerator({
  id: 'openField',
  title: 'Open field',
  summary: 'An empty arena, square, rectangular or round, with a cue card on the wall and a reward zone.',
  kind: 'maze',
  parameters: {
    shape: choice('Shape', 'A round field is a ring of straight wall pieces.',
      { square: 'Square', rectangle: 'Rectangle', round: 'Round' }, 'square'),
    size: length('Size', 'Side of the square, or diameter of the ring from side to side.',
      60, 15, 1000, { step: 5, when: [is('shape', 'square', 'round')] }),
    sizeX: length('Width', 'From the left to the right wall.',
      80, 15, 1000, { step: 5, when: [is('shape', 'rectangle')] }),
    sizeZ: length('Depth', 'From the near to the far wall.',
      60, 15, 1000, { step: 5, when: [is('shape', 'rectangle')] }),
    sides: integer('Wall pieces', 'More pieces make a rounder ring.',
      32, 8, 72, { step: 4, when: [is('shape', 'round')] }),
    ...wallFields(),
    wallLook: look('Walls', 'All of a ring; the far and the near wall of a square or a rectangle. Plain '
      + 'walls leave the cue card as the only landmark.', PLAIN_WALL),
    sideLook: look('Side walls', 'The left and the right wall. A look of their own makes the corners '
      + 'visible.', PLAIN_SIDE, { when: [is('shape', 'square', 'rectangle')] }),
    cueCard: toggle('Cue card', 'A stretch of the far wall with its own look: it gives the field a '
      + 'direction.', true, { section: 'Look' }),
    cueWidth: length('Card width', 'In a round field, rounded to whole wall pieces.',
      20, 2, 1000, { section: 'Look', when: [is('cueCard', true)] }),
    cueLook: look('Card', 'The look of the cue card.', WHITE_CARD, { when: [is('cueCard', true)] }),
    ...surroundFields(),
    goal: choice('Reward zone', 'It is not marked in the scene: the animal finds it by its place relative to '
      + 'the cue card.', {
      northEast: 'Far right', northWest: 'Far left', southEast: 'Near right', southWest: 'Near left',
      centre: 'Middle', none: 'None',
    }, 'northEast', { section: 'Task' }),
    goalSize: length('Zone size', 'Side of the square zone. At full speed an animal moves up to 7 cm from one '
      + 'sample to the next.', 12, 3, 500, { section: 'Task', when: [HAS_GOAL] }),
    ...taskFields('Reward in the zone, a blank interval, and back to the start at the near wall.',
      [HAS_GOAL]),
    ...intervalField([HAS_GOAL]),
    ...trialsField('Trials', 'The session ends after this many.', 60, [HAS_GOAL]),
  },

  constrain(v, say) {
    if (v.sides % 4 !== 0) {
      v.sides = 4 * Math.round(v.sides / 4)
      say('sides', `The ring needs a multiple of 4 pieces, so that one faces each side; ${v.sides} are used.`)
    }
    const [x, z] = v.shape === 'rectangle' ? [v.sizeX, v.sizeZ] : [v.size, v.size]
    if (v.goal !== 'none') {
      // The zone must stay inside the walls, in a ring with its corners too, and leave the start free
      const [px, pz] = PLACES[v.goal]
      const inWalls = px === 0 ? Math.min(x, z) : Math.min(x, z) / 2
      const inRing = v.shape === 'round' ? x * (Math.SQRT1_2 - Math.abs(px) / 2) : Infinity
      const fromStart = Math.max(Math.abs(px) * x / 4, z / 2 - START_GAP - pz * z / 4)
      const most = Math.floor(10 * Math.min(inWalls, inRing, 2 * fromStart - 2)) / 10
      if (v.goalSize > most) {
        v.goalSize = most
        say('goalSize', `A larger zone would reach a wall or the start; ${most} cm is used.`)
      }
    }
    const widest = v.shape === 'round' ? x : tidyDown(x - 2)
    if (v.cueCard && v.cueWidth > widest) {
      v.cueWidth = widest
      say('cueWidth', `A wider card has no room on the far wall; ${widest} cm is used.`)
    }
  },

  build(v) {
    const palette = createPalette()
    const [sizeX, sizeZ] = v.shape === 'rectangle' ? [v.sizeX, v.sizeZ] : [v.size, v.size]
    const x = sizeX / 2, z = sizeZ / 2, t = v.wallThickness, size = { height: v.wallHeight, thickness: t }
    const wall = palette.material('walls', v.wallLook), floor = palette.material('floor', v.floor)
    const card = v.cueCard ? palette.material('cueCard', v.cueLook) : wall

    let objects: SceneNode[], notes: string[] = []
    if (v.shape === 'round') {
      // The card is an odd number of pieces, so that it stands in the middle of the far side
      const piece = sizeX * Math.tan(Math.PI / v.sides)
      const nearest = 1 + 2 * Math.max(0, Math.round((v.cueWidth / piece - 1) / 2))
      const corners = x / Math.cos(Math.PI / v.sides) + t + 2
      objects = [
        floorUnder('floor', rect(-corners, -corners, corners, corners), v.floor, floor),
        ...ring({ sides: v.sides, diameter: v.size, card: v.cueCard ? Math.min(v.sides - 1, nearest) : 0 },
          size, { wall, card }),
      ]
      const restart = (what: string, pattern: PatternSpec) => (endsAsItBegins(pattern, piece) ? []
        : [`The pattern of ${what} begins anew at every wall piece, and a piece of ${piece.toFixed(2)} cm is `
          + 'not a whole number of its periods.'])
      notes = [...restart('the walls', v.wallLook), ...(v.cueCard ? restart('the cue card', v.cueLook) : [])]
    } else {
      const side = palette.material('sideWalls', v.sideLook), beside = (sizeX - v.cueWidth) / 2
      const far = v.cueCard ? [
        stretch('farWallLeft', wall, beside), stretch('cueCard', card), stretch('farWallRight', wall, beside),
      ] : [stretch('farWall', wall)]
      const walls = wallsAlong([[-x, -z], [x, -z], [x, z], [-x, z]],
        [far, [stretch('rightWall', side)], [stretch('nearWall', wall)], [stretch('leftWall', side)]], size)
      objects = [
        floorUnder('floor', grown(rect(-x, -z, x, z), t), v.floor, floor),
        group('walls', Object.values(walls)),
      ]
    }

    const zones: Record<Id, Zone> = {}
    if (v.goal !== 'none') {
      const [px, pz] = PLACES[v.goal], cx = px * sizeX / 4, cz = pz * sizeZ / 4
      zones.goal = zoneOver(grown(rect(cx, cz, cx, cz), v.goalSize / 2), v.wallHeight)
    }
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(0, z - START_GAP), {
      objects,
      zones,
      task: v.task && v.goal !== 'none' ? rewardAt(['goal'], v) : null,
      dimensions: v.shape === 'round' ? [dimension([-x, 0], [x, 0], 0)] : roomDimensions(x, z, t),
      notes,
    })
  },
})

export const room = defineGenerator({
  id: 'room',
  title: 'Room',
  summary: 'Four walls and a floor, to be furnished with your own objects.',
  kind: 'maze',
  parameters: {
    sizeX: length('Width', 'From the left to the right wall.', 60, 5, 1000, { step: 5 }),
    sizeZ: length('Depth', 'From the near to the far wall.', 60, 5, 1000, { step: 5 }),
    ...wallFields(),
    wallLook: look('Walls', 'All four walls.', SQUARES),
    ...surroundFields(),
  },

  build(v) {
    const palette = createPalette()
    const x = v.sizeX / 2, z = v.sizeZ / 2, size = { height: v.wallHeight, thickness: v.wallThickness }
    const material = palette.material('walls', v.wallLook)
    const names = ['farWall', 'rightWall', 'nearWall', 'leftWall']
    const sides = names.map(id => [stretch(id, material)])
    const walls = wallsAlong([[-x, -z], [x, -z], [x, z], [-x, z]], sides, size)
    const outline = grown(rect(-x, -z, x, z), v.wallThickness)
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(0, 0), {
      objects: [
        floorUnder('floor', outline, v.floor, palette.material('floor', v.floor)),
        group('walls', pick(walls, ...names)),
      ],
      zones: {}, task: null, dimensions: roomDimensions(x, z, v.wallThickness), notes: [],
    })
  },
})
