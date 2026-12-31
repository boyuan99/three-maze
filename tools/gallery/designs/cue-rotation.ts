// A round arena whose only landmark, a white cue card, is turned by a quarter and turned back. In rats the
// fields of place cells (Muller & Kubie 1987), the directions of head-direction cells (Taube, Muller & Ranck
// 1990) and the pattern of grid cells (Hafting et al. 2005) turned with such a card, by as much or nearly so.
//
// The card covers 90 degrees of the wall (100 in the first two of these studies). Nothing else says which way
// is which: the wall is grey all round and as light everywhere, the sky is even, and the light falls straight
// down. The chips of stone in the floor could be learned one by one, so the floor turns with the card: whoever
// looks at the card sees the same arena in both worlds, to the last stone. What does not follow the card is
// therefore anchored in the animal's own movement, or in the room around the rig. The second world is the
// first with one number changed, the `yaw` of the group `arena`; another angle there makes another experiment.
//
// The animal looks for reward everywhere (searchForAWhile() in ../worlds.ts), ten minutes with the card
// ahead, ten with the card on the left, ten with the card ahead again. It must not see the card move: the
// change is a blank of ten seconds, after which it stands in the middle again.
//
// Muller & Kubie 1987, J Neurosci 7:1951, doi:10.1523/JNEUROSCI.07-07-01951.1987
// Taube, Muller & Ranck 1990, J Neurosci 10:436, doi:10.1523/JNEUROSCI.10-02-00436.1990
// Hafting et al. 2005, Nature 436:801, doi:10.1038/nature03721
import type { Id, World } from '../../../src/experiment/types.ts'
import { floorBox, group, rect, spawnAt } from '../../../src/designer/generators/scene.ts'
import { createLooks, defineDesign, GREY } from '../helpers.ts'
import {
  around, blank, evenSky, forMinutes, LIGHT_FROM_ABOVE, roundWall, searchForAWhile, shaded, spotsAt, terrazzo,
} from '../worlds.ts'
import type { Images } from '../worlds.ts'

/** From side to side, cm; pieces of the wall, ten degrees each, and how many of them the card has. */
const DIAMETER = 90, PIECES = 36, CARD = 9
const WALL = { height: 18, thickness: 1.5 }
const SPOTS = spotsAt([...around(4, 14, 45), ...around(8, 32)], 18)

/** The arena, turned with all that is in it by so many degrees to the left. */
function arena(turn: number, next: Id, images: Images): World {
  const looks = createLooks(images), half = DIAMETER / 2 + 2.5
  shaded(looks, 'wall', '#6d6a64')
  shaded(looks, 'card', '#ffffff')
  terrazzo(looks, 'floor', ['#86837b', '#a19d94', '#726f69', '#939087'], 8)
  const floor = floorBox('floor', rect(-half, -half, half, half), 'floor'), walls = roundWall(DIAMETER, PIECES, [
    { id: 'cueCard', piece: 'card', pieces: CARD, material: 'card' },
    { id: 'wall', piece: 'wall', pieces: PIECES - CARD, material: 'wall' },
  ], WALL, 'wall')
  return {
    fall: 'none',
    environment: { background: GREY.stone, skybox: evenSky(looks, '#b3b1aa', '#d0cdc5') },
    lights: LIGHT_FROM_ABOVE,
    textures: looks.textures, materials: looks.materials,
    objects: [{ ...group('arena', [floor, ...walls]), yaw: turn }],
    spawns: { start: spawnAt(0, 0) },
    zones: SPOTS,
    taskParams: forMinutes(10, next),
  }
}

export default defineDesign({
  id: 'cue-rotation',
  title: 'The turned card',
  lead: 'The mouse looks for reward in a round arena; its only landmark, a white card, '
    + 'is turned by 90 degrees and later turned back.',
  about: 'Which cues anchor the map: place fields, grid cells and head directions that turn with the card, '
    + 'and those that do not.',
  family: 'Several worlds',
  order: 8,
  words: [
    'cue rotation', 'cue card', 'landmark control', 'head direction', 'place cells', 'grid cells', 'cylinder',
    'open field', 'foraging',
  ],
  switching: 'after 10 minutes',
  picture: { keep: ['cueCard', 'wall'], without: ['posts'] },
  view: { world: 'cardLeft', at: [24, 4], heading: 72 },
  build() {
    const images = {}
    return {
      worlds: { cardAhead: arena(0, 'cardLeft', images), cardLeft: arena(90, 'cardAhead', images) },
      task: searchForAWhile({ spots: Object.keys(SPOTS), stays: 3, transition: blank(10), rewardMs: 40, seed: 11 }),
      images, version: '1.1',
    }
  },
})
