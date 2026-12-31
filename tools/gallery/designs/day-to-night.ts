// One clearing between mountains by day, at dusk and by night: what a map does when the place stays and only
// the light changes. Quirk, Muller & Kubie 1990 switched the light off altogether: in rats that had come in
// with the light on, 24 of 28 place cells went on firing as before.
//
// The three worlds have the same trees, stones and fence at the same places, and the same mountains on the
// horizon. Only the light is another: the sun stands high on the right, then it goes down behind the mountains
// on the left, and then the moon stands ahead; the sky, the colour of the light and the shadows go with it.
// Every landmark can be seen at every hour, also at night, so an animal that loses its way has not lost its
// landmarks. The fence is lower than the eye: the clearing has no walls to look at.
//
// Ten minutes for each hour (searchForAWhile() in ../worlds.ts), and ten of day again at the end: what comes
// back with the day went with the light, and what does not went with the time. The world changes around the
// animal, which keeps its place and runs on: for three seconds the light goes, down to black, and in three more
// that of the next hour comes. The shadows need `renderer.shadows`, which costs one more drawing of the scene per
// frame.
//
// Quirk, Muller & Kubie 1990, J Neurosci 10:2008, doi:10.1523/JNEUROSCI.10-06-02008.1990
import type { Color, Id, Light, Vec2, World } from '../../../src/experiment/types.ts'
import { floorBox, group, rect, spawnAt } from '../../../src/designer/generators/scene.ts'
import { createLooks, defineDesign } from '../helpers.ts'
import { panoramaExr } from '../panorama.ts'
import type { Gradient, Panorama } from '../panorama.ts'
import { ball, block, fade, forMinutes, grass, LIT, roundWall, searchForAWhile, spotsAt, tree } from '../worlds.ts'
import type { Images } from '../worlds.ts'

/** Of the fence, from side to side, cm; and its pieces. */
const DIAMETER = 110, PIECES = 36

interface Hour extends Pick<Panorama, 'stars'> {
  sky: Gradient
  /** The two ranges of the mountains. */
  ranges: [far: Color, near: Color]
  /** The grass as it looks from afar at this hour: where the land ends, the sky goes on in this colour. */
  land: Color
  /** Sun or moon: its direction in degrees, as headings are given, its height, its radius and its colour. */
  disc: NonNullable<Panorama['disc']>
  /** What it lights: the light stands a little higher than the disc where that is right on the horizon. */
  light: { elevation: number, intensity: number, color: Color }
  /** The light from the whole sky. */
  shade: { intensity: number, color: Color }
  next: Id
}

const HOURS: Record<Id, Hour> = {
  day: {
    sky: [[90, '#4f7ca8'], [40, '#86a9c4'], [14, '#c3d6df'], [0, '#e6ece8']],
    ranges: ['#93a9b4', '#4d6160'], land: '#707c51',
    disc: { azimuth: -35, elevation: 42, radius: 3.5, color: '#fffdf4' },
    light: { elevation: 42, intensity: 2.1, color: '#fff6e4' }, shade: { intensity: 1.5, color: '#dfe9f2' },
    next: 'dusk',
  },
  dusk: {
    sky: [[90, '#2f3560'], [50, '#5d4a6e'], [25, '#a8707a'], [10, '#dd9570'], [0, '#f2bd86']],
    ranges: ['#7a5563', '#2c2a3a'], land: '#4d4830',
    disc: { azimuth: 62, elevation: 9, radius: 4.5, color: '#ffe0b0' },
    light: { elevation: 14, intensity: 1.7, color: '#ffb27a' }, shade: { intensity: 1.35, color: '#c2b4c8' },
    next: 'night',
  },
  night: {
    sky: [[90, '#070a14'], [30, '#101729'], [0, '#1f2a45']], ranges: ['#121a2b', '#080b12'], land: '#232d25',
    stars: { seed: 5, count: 260, size: 0.4, color: '#a3aec4' },
    disc: { azimuth: 20, elevation: 34, radius: 2.5, color: '#e9edf5' },
    light: { elevation: 34, intensity: 0.55, color: '#b9c9ef' }, shade: { intensity: 0.5, color: '#8396c6' },
    next: 'day',
  },
}

/** The same mountains at every hour. */
const skyOf = ({ sky, ranges: [far, near], land, disc, stars }: Hour): Uint8Array => panoramaExr({
  sky, ground: [[0, land], [-90, land]], disc, ...(stars ? { stars } : {}),
  ranges: [
    { seed: 34, high: 18, low: 3, peaks: 4, color: far }, { seed: 35, high: 9, low: 1.5, peaks: 7, color: near },
  ],
}, 1536)

function lightsOf({ disc: { azimuth }, light: { elevation, intensity, color }, shade }: Hour): Light[] {
  const a = (azimuth * Math.PI) / 180, e = (elevation * Math.PI) / 180, far = 300
  const [x, y, z] = [-Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)].map(v => Math.round(far * v))
  return [
    { type: 'ambient', ...shade },
    { type: 'directional', color, intensity, position: [x!, y!, z!], castShadow: true },
  ]
}

/** Beyond the fence: where they stand, and their size. */
const TREES: Array<[...Vec2, number]> =
  [[-18, -72, 2.2], [-34, -68, 1.7], [70, -30, 2], [78, 20, 1.6], [66, 34, 2.1], [-76, 30, 2.3], [30, 78, 1.8]]

/** Clear of the stones, all over the clearing. */
const SPOTS = spotsAt([
  [0, -22], [6, -44], [-37, -14], [-8, 22], [-31, 33], [4, 44],
  [32, 26], [43, 2], [15, 6], [34, -32], [-31, -33], [-14, -2],
], 18)

function clearing(id: Id, hour: Hour, images: Images): World {
  const looks = createLooks(images), half = DIAMETER / 2 + 3, sky = `assets/${id}.exr`
  images[sky] = skyOf(hour)
  grass(looks, 'grass', ['#768458', '#84925f', '#6a784f', '#909c6b'], 5)
  const plain = { bark: '#5b4a3c', crowns: '#5c6f44', stone: '#a7a299', fence: '#8d8069' }
  for (const [material, color] of Object.entries(plain)) looks.material(material, { kind: 'plain', color }, LIT)
  const fence = [{ id: 'fence', piece: 'fence', pieces: PIECES, material: 'fence' }]
  return {
    fall: 'none',
    environment: { background: hour.sky.at(-1)![1], skybox: { image: sky } },
    lights: lightsOf(hour),
    textures: looks.textures, materials: looks.materials,
    objects: [
      floorBox('floor', rect(-half, -half, half, half), 'grass'),
      // The land outside is only to be looked at: as a floor it would make the walkable map coarse. The shadows
      // are as fine as it is small
      { ...floorBox('land', rect(-160, -160, 160, 160), 'grass'), position: [0, -0.6, 0], collider: 'none' },
      group('clearing', roundWall(DIAMETER, PIECES, fence, { height: 2.2, thickness: 0.8 }, 'fence')),
      group('trees', TREES.map(([x, z, size], i) => tree(`tree${i + 1}`, [x, z], size, 'bark', 'crowns'))),
      group('stones', [
        // Balls sunk into the ground, none of them in the shadow of another
        ball('boulder', [22, -20], 7, 'stone', { on: -4 }), ball('boulderSmall', [13, 27], 4, 'stone', { on: -2 }),
        ball('boulderAlone', [-26, 14], 5, 'stone', { on: -2.5 }),
        block('standingStone', [-16, -30], [3, 11, 2], 'stone', { yaw: 25 }),
      ]),
    ],
    spawns: { start: spawnAt(0, 0) },
    zones: SPOTS,
    taskParams: forMinutes(10, hour.next),
  }
}

export default defineDesign({
  id: 'day-to-night',
  title: 'Day, dusk, night',
  lead: 'The mouse looks for reward in a clearing between mountains while around it day turns into dusk, dusk into '
    + 'night and night into day.',
  about: 'The same place in another light: whether the map holds, whether only the rates change, '
    + 'and what comes back with the day.',
  family: 'Several worlds',
  order: 10,
  words: [
    'light', 'luminance', 'day and night', 'dusk', 'rate remapping', 'open field', 'landmarks', 'foraging',
    'outdoors',
  ],
  switching: 'every 10 minutes',
  picture: { without: ['land'], keep: ['clearing'] },
  view: { world: 'dusk', at: [10, 20], heading: 78 },
  build() {
    const images = {}
    return {
      worlds: Object.fromEntries(Object.entries(HOURS).map(([id, hour]) => [id, clearing(id, hour, images)])),
      task: searchForAWhile({
        spots: Object.keys(SPOTS), stays: 4, keep: 'pose', transition: fade(6, 'continue'), rewardMs: 40, seed: 21,
      }),
      images, version: '1.1', renderer: { shadows: true },
    }
  },
})
