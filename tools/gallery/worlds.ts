// What the designs with several worlds share (experiment format 1.1, ADR-0005, Amendment 2026-12-24): how
// their tasks change the world, and what their worlds are furnished with.
//
// All of them change their worlds in the same way, so that who has read one task can read the others:
// - A variable counts what has been done, with {"add": 1}, or a timer measures it. A guard with a name
//   says when it is enough: `worldDone`.
// - The change has a state of its own, `changeWorld`: it holds the task's one switchWorld action and
//   waits for the event world:switched. Nothing else happens there.
// - Where the next world follows from the present one, each world names it in its taskParams as `next`.
//   Where it is drawn, the trial factor `drawnWorld` names it. A factor can be read only once its trial
//   has started, so there the trial starts in `changeWorld`, right before the switch, and the session
//   begins with the interval: in the dark, and not in a world that is none of the first trial's.
//   Where several worlds have in common what must not come many times in a row, that is drawn by itself, and
//   a guard for each world says whether it is the one (y-maze-gratings).
// - The transition is chosen for what the animal should notice. A cut inside the blank interval between
//   two trials: nothing but the new world itself. A blank: a pause that belongs to the change. A fade: a
//   change of light, in the same place and while the animal runs on. A cut in the open, behind a dark doorway:
//   that it has walked into another room.
import type {
  Action, AssetPath, Block, BoxNode, Color, CylinderNode, GroupNode, Id, Light, Material, NumberOperand, Scalar,
  SceneNode, Skybox, Source, SphereNode, State, SwitchWorld, Task, Transition, Vec2, Vec3, WorldTransition, Zone,
} from '../../src/experiment/types.ts'
import { lightOf, mixDisplay } from '../../src/designer/generators/color.ts'
import type { Rgb } from '../../src/designer/generators/color.ts'
import { encodePng } from '../../src/designer/generators/index.ts'
import type { PatternImage } from '../../src/designer/generators/index.ts'
import { createRandom } from '../../src/designer/generators/random.ts'
import type { Random } from '../../src/designer/generators/random.ts'
import { backedCorner, group, outward, tidy, wallBehind } from '../../src/designer/generators/scene.ts'
import type { WallSize } from '../../src/designer/generators/scene.ts'
import { cueSkyExr } from '../../src/designer/skies/index.ts'
import { endTrial, go, reward, startTimer, startTrial, when } from './helpers.ts'
import type { Looks } from './helpers.ts'

/** The images of a design by their paths: all its worlds share one folder. */
export type Images = Record<AssetPath, Uint8Array>

// ---- the change of worlds ----

/** Adds to a variable: {"set": {"laps": {"add": 1}}}. */
export const count = (variable: Id, by = 1): Action => ({ set: { [variable]: { add: by } } })

/** The world is seen and running moves the animal: how every trial begins that follows a blank interval. */
export const SHOW: Action[] = [{ display: 'on' }, { freeze: false }]

export interface IntervalOptions {
  /** A spawn of this world where the animal is put meanwhile. */
  backTo?: Id
}

/**
 * The interval between two trials: black, and running has no effect, for some seconds. The screen stays
 * black at its end: the state that follows shows the world (SHOW), so that it can be another one by then.
 * `after`: the transitions at its end, the first whose guard holds.
 */
export function interval(seconds: NumberOperand, after: Transition[], { backTo }: IntervalOptions = {}): State {
  return {
    entry: [
      { display: 'blank' }, { freeze: true }, ...(backTo === undefined ? [] : [{ teleport: backTo }]),
      startTimer('interval', seconds),
    ],
    on: { 'timer:interval': after },
  }
}

/**
 * The state that changes the world: the switch as it is entered, and on to `next` when it is over.
 * `first` is done before it: a counter put back to 0, or the start of the trial whose factor names the world.
 */
export function changeWorld(to: SwitchWorld, next: Id, first: Action[] = []): State {
  return { entry: [...first, { switchWorld: to }], on: { 'world:switched': [go(next)] } }
}

/** Transitions, in seconds: one colour and then the new world, or a fade to the colour and out of it. They hold the animal, unless it is to run on. */
export const blank = (duration: number): WorldTransition => ({ type: 'blank', duration })
export const fade = (duration: number, motion?: 'continue'): WorldTransition => ({ type: 'fade', duration, ...motion && { motion } })

/** Where the worlds say themselves which one comes after them (taskParams). */
export const NEXT: Source = { param: 'next' }
/** Where the trial says in which world it takes place (trials.factors, drawn()). */
export const DRAWN: Source = { factor: 'drawnWorld' }

/** A factor that draws every world equally often within a block, and none more than `maxRun` times in a row. */
export const drawn = (worlds: readonly Id[], maxRun?: number) =>
  ({ drawnWorld: { balancedShuffle: [...worlds], ...(maxRun === undefined ? {} : { maxRun }) } })

/** `n` blocks of `trials` each: what is drawn at random is balanced within every one of them. */
export const balancedBlocks = (n: number, trials: number): Block[] =>
  Array.from({ length: n }, (_, i) => ({ id: `block${i + 1}`, trials }))

// ---- looking for reward in an open space, for a while in each world ----

/** Places on a circle around the middle, `first` degrees from straight ahead, going round to the left. */
export const around = (n: number, radius: number, first = 0): Vec2[] =>
  Array.from({ length: n }, (_, i) => outward(first + (360 * i) / n, radius).map(tidy) as Vec2)

/** The zones spot1, spot2, ... around some places, `size` cm wide. */
export function spotsAt(places: readonly Vec2[], size: number, height = 8): Record<Id, Zone> {
  return Object.fromEntries(places.map(([x, z], i) =>
    [`spot${i + 1}`, { position: [x, height / 2, z], size: [size, height, size] } satisfies Zone]))
}

/** What a world says of its time: how long the animal is in it, and which one comes after it. */
export const forMinutes = (minutes: number, next: Id): Record<Id, Scalar> => ({ seconds: 60 * minutes, next })

/**
 * The task of an open space: the animal looks for reward, and after a while it does so in another world.
 * One of the places `spots` holds the reward, drawn for every trial; whoever comes there gets it, and the
 * next trial begins at once with another place, so the animal goes everywhere and no place is special.
 * Every world lasts as long as its taskParams say (forMinutes()), counted from when it is seen; after
 * `stays` of them the session ends. The animal comes to the spawn point of the next one, or with `keep` it stays
 * where it is.
 */
export function searchForAWhile(options: {
  spots: readonly Id[], stays: number, transition: WorldTransition, keep?: SwitchWorld['keep'], rewardMs: number, seed: number
}): Task {
  const { spots, stays, transition, keep, rewardMs, seed } = options
  return {
    variables: { stay: { initial: 1 } },
    guards: { lastStay: { var: 'stay', ge: stays } },
    trials: {
      seed, seedPerSession: true,
      // More than an animal finds in the time: the clock ends the session, not the plan
      factors: { spot: { balancedShuffle: [...spots] } }, blocks: [{ id: 'search', trials: 200 * spots.length }],
    },
    stateMachine: {
      initial: 'arrive',
      states: {
        arrive: { entry: [startTimer('stay', { param: 'seconds' })], always: [go('search')] },
        search: {
          entry: [startTrial],
          on: {
            ...Object.fromEntries(spots.map(spot => [`enter:${spot}`, [
              when({ factor: 'spot', eq: spot }, 'search', reward(rewardMs), endTrial('found')),
            ]])),
            'timer:stay': [
              { if: 'lastStay', do: [endTrial('timeUp'), { endSession: {} }] },
              go('changeWorld', endTrial('timeUp')),
            ],
          },
        },
        changeWorld: changeWorld({ world: NEXT, ...keep && { keep }, transition }, 'arrive', [count('stay')]),
      },
    },
    record: { perTrial: ['spot', 'stay'] },
  }
}

// ---- light ----

/** For materials that a lamp lights. */
export const LIT = { shading: 'lambert' } as const satisfies Partial<Material>

/**
 * Lamps that give no direction away: as much light from all sides, and some more from straight above. All
 * walls are alike, and the floor and the tops of things are lighter than their sides. What faces up shows
 * its own colour, a wall about two thirds of its light.
 */
export const LIGHT_FROM_ABOVE: Light[] = [
  { type: 'ambient', intensity: 2.1 }, { type: 'directional', position: [0, 100, 0], intensity: 1.04 },
]

/** A sun, standing at `from`, and the light of the sky around it; together they light a level floor fully. */
export function sunlight(from: Vec3, { sun = 1.9, sky = 1.5, color = '#ffffff', skyColor = '#ffffff' } = {}): Light[] {
  return [
    { type: 'ambient', intensity: sky, color: skyColor },
    { type: 'directional', intensity: sun, color, position: from },
  ]
}

/** An even sky, lighter towards the horizon: something to look up to that gives no direction. */
export function evenSky(looks: Looks, zenith: Color, horizon: Color): Skybox {
  const image = `assets/even-sky-${zenith.slice(1)}-${horizon.slice(1)}.exr`
  // Every row has one colour, so few pixels are enough
  looks.images[image] ??= cueSkyExr({ zenith, horizon, ground: horizon, nadir: zenith, cues: [] }, 256, 128)
  return { image }
}

// ---- surfaces ----

type Tile = Pick<PatternImage, 'width' | 'height' | 'palette' | 'pixels'>

/** The light at the foot of a shaded wall, as a share of that at its top. */
const FOOT = 0.62

/** Grey from the foot of a wall to its top, as light that falls in from above leaves it. */
function shade(foot: number): Tile {
  const width = 4, height = 256
  const palette = Array.from({ length: height }, (_, row) => {
    const up = 1 - (row + 0.5) / height
    return mixDisplay([0, 0, 0], [1, 1, 1], foot + (1 - foot) * Math.sin((up * Math.PI) / 2))
  })
  const pixels = Uint8Array.from({ length: width * height }, (_, i) => Math.floor(i / width))
  return { width, height, palette, pixels }
}

/**
 * A plain material that is a little darker at the foot of a wall than at its top. Two plain walls of one
 * colour run into each other where they meet, and into the floor; this shows where they stand. The picture
 * is a grey one, stretched over each face, and the material's colour does the rest.
 */
export function shaded(looks: Looks, id: Id, color: Color, more: Partial<Material> = LIT): Id {
  const image = 'assets/shade.png'
  looks.images[image] ??= encodePng(shade(FOOT))
  looks.textures.shade ??= { image }
  looks.materials[id] = { color, texture: 'shade', ...more }
  return id
}

// Ground that shows movement and turning but no direction: things strewn over a tile whose edges join, no
// edge of theirs along an axis. The colours are the ground's first, then those of what lies on it.

interface Strewn {
  colors: readonly Color[]
  /** cm after which the tile repeats. */
  period: number
  seed: number
}

/**
 * One thing: half its extent across and up, cm, and whether it covers a point given from its middle. None has a
 * dent: whatever it covers of a row is one stretch.
 */
interface Piece {
  reach: Vec2
  covers(x: number, y: number): boolean
}

/** Pixels across a tile, and points to a pixel and side: near the eye one pixel is several on the screen. */
const TILE = 1024, FINE = 2

/** `apart`: how far from each other the pieces lie, as a share of their reach; 0: one over the other. */
function strew({ colors, period, seed }: Strewn, n: number, piece: (random: Random) => Piece, apart: number): Tile {
  const side = FINE * TILE, cm = period / side, random = createRandom(seed)
  const pixels = new Uint8Array(side * side)
  const placed: Array<{ x: number, y: number, reach: number }> = []
  const across = (d: number) => d - period * Math.round(d / period)
  const isFree = (x: number, y: number, reach: number) =>
    placed.every(other => across(other.x - x) ** 2 + across(other.y - y) ** 2 > (other.reach + reach) ** 2)
  for (let i = 0; i < n; i++) {
    const { reach: [rx, ry], covers } = piece(random), reach = apart * Math.max(rx, ry)
    const color = 1 + random.below(colors.length - 1)
    // Somewhere free, if a place is found in a few tries
    let at: { x: number, y: number, reach: number } | null = null
    for (let tries = 0; tries < 12 && !at; tries++) {
      const x = random.fraction() * period, y = random.fraction() * period
      if (apart === 0 || isFree(x, y, reach)) at = { x, y, reach }
    }
    if (!at) continue
    if (apart > 0) placed.push(at)
    const { x, y } = at
    for (let row = Math.floor((y - ry) / cm); row <= (y + ry) / cm; row++) {
      const up = (row + 0.5) * cm - y
      let from = Math.floor((x - rx) / cm), to = Math.floor((x + rx) / cm)
      while (from <= to && !covers((from + 0.5) * cm - x, up)) from++
      while (from < to && !covers((to + 0.5) * cm - x, up)) to--
      for (let k = from; k <= to; k++) pixels[(row & (side - 1)) * side + (k & (side - 1))] = color
    }
  }
  return softened(pixels, colors)
}

/** The points of a tile mixed into its pixels, in linear light: edges are soft, and the mean stays what it is. */
function softened(points: Uint8Array, colors: readonly Color[]): Tile {
  const lights = colors.map(lightOf), palette: Rgb[] = [], known = new Map<number, number>()
  const pixels = new Uint8Array(TILE * TILE), across = FINE * TILE, found = new Uint8Array(FINE ** 2)
  for (let i = 0; i < pixels.length; i++) {
    const corner = FINE * (Math.floor(i / TILE) * across + (i % TILE))
    let mixture = 0
    for (let j = 0; j < found.length; j++) {
      const color = found[j] = points[corner + (j % FINE) + Math.floor(j / FINE) * across]!
      mixture += 8 ** color // three bits to count each colour: in which order they come does not matter
    }
    let index = known.get(mixture)
    if (index === undefined) {
      const light = [0, 1, 2].map(c => found.reduce((sum, color) => sum + lights[color]![c]!, 0) / found.length) as Rgb
      known.set(mixture, index = palette.length)
      palette.push(mixDisplay(light, light, 0))
    }
    pixels[i] = index
  }
  return { width: TILE, height: TILE, palette, pixels }
}

/** A pointed leaf or blade at any angle: half its length, and half its greatest width. */
function blade(random: Random, long: number, wide: number): Piece {
  const angle = 2 * Math.PI * random.fraction(), c = Math.cos(angle), s = Math.sin(angle)
  return {
    reach: [Math.abs(c) * long + wide, Math.abs(s) * long + wide],
    covers(x, y) {
      const along = (x * c + y * s) / long
      return Math.abs(along) <= 1 && Math.abs(y * c - x * s) <= wide * (1 - along * along)
    },
  }
}

/** A chip of stone: a polygon of five to seven corners. */
function chip(random: Random): Piece {
  const size = 0.22 + 0.75 * random.fraction() ** 2.2, corners = 5 + random.below(3), turn = random.fraction()
  const points = Array.from({ length: corners }, (_, i): Vec2 => {
    const angle = 2 * Math.PI * (turn + (i + 0.35 * (random.fraction() - 0.5)) / corners)
    const r = size * (0.75 + 0.5 * random.fraction())
    return [r * Math.cos(angle), r * Math.sin(angle)]
  })
  return {
    reach: [1.25 * size, 1.25 * size],
    covers: (x, y) => points.every(([ax, ay], i) => {
      const [bx, by] = points[(i + 1) % corners]!
      return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0
    }),
  }
}

function strewnMaterial(
  looks: Looks, id: Id, kind: string, { colors, period, seed }: Strewn, more: Partial<Material>, tile: () => Tile,
): Id {
  const image = `assets/${kind}-${period}cm-seed-${seed}-${colors.map(c => c.slice(1)).join('-')}.png`
  looks.images[image] ??= encodePng(tile())
  looks.textures[id] = { image, period: [period, period] }
  looks.materials[id] = { texture: id, ...more }
  return id
}

/** Terrazzo: chips of stone, in a ground of nearly the same light. */
export function terrazzo(
  looks: Looks, id: Id, colors: readonly Color[], seed: number, more: Partial<Material> = LIT,
): Id {
  const look = { colors, seed, period: 30 }
  return strewnMaterial(looks, id, 'terrazzo', look, more, () => strew(look, 1400, chip, 0.72))
}

/** Grass seen from above: thin blades in all directions, one over the other. */
export function grass(
  looks: Looks, id: Id, colors: readonly Color[], seed: number, more: Partial<Material> = LIT,
): Id {
  const look = { colors, seed, period: 30 }
  const one = (random: Random) => blade(random, 0.5 + 0.7 * random.fraction(), 0.07 + 0.06 * random.fraction())
  return strewnMaterial(looks, id, 'grass', look, more, () => strew(look, 3200, one, 0))
}

/** The leaves of a hedge: short and broad, one over the other. */
export function foliage(
  looks: Looks, id: Id, colors: readonly Color[], seed: number, more: Partial<Material> = LIT,
): Id {
  const look = { colors, seed, period: 20 }
  const one = (random: Random) => {
    const long = 0.35 + 0.25 * random.fraction()
    return blade(random, long, 0.45 * long)
  }
  return strewnMaterial(looks, id, 'foliage', look, more, () => strew(look, 3000, one, 0))
}

// Specks that tell nothing. Those of speckled() (./helpers.ts) lie in one and the same order on every tile, so
// they show which way is which: at the feet of an animal they tell the arms of a maze apart, or the sides of an
// arena. Where only the sky may do that, the floor has to look the same after every turn from one to the next.

/** How wide a speck is, cm, and what share of the floor they cover: as in speckled(). */
const SPECK = 0.7, COVERED = 0.18
/** So many places are tried for a speck, and the one farthest from all others is taken: they lie evenly. */
const TRIES = 40

/**
 * The middles of specks on a square of `side` cm with its own middle at 0, which looks the same after every turn
 * by 360 / `turns` degrees. With four ways its edges join, so it can be a tile; with eight only the circle in it
 * counts.
 */
function specksOn(side: number, turns: 4 | 8, random: Random): Vec2[] {
  const isTile = turns === 4, half = side / 2
  const angles = Array.from({ length: turns }, (_, i) => (2 * Math.PI * i) / turns)
  const across = (d: number) => (isTile ? d - side * Math.round(d / side) : d)
  const far = ([x, z]: Vec2, [ox, oz]: Vec2) => Math.hypot(across(x - ox), across(z - oz))
  const area = isTile ? side ** 2 : Math.PI * half ** 2, placed: Vec2[] = []
  const n = Math.round((COVERED * area) / (Math.PI * (SPECK / 2) ** 2) / turns)
  for (let i = 0; i < n; i++) {
    let best: { least: number, all: Vec2[] } | null = null
    for (let tries = 0; tries < TRIES; tries++) {
      const x = side * (random.fraction() - 0.5), z = side * (random.fraction() - 0.5)
      if (!isTile && Math.hypot(x, z) > half) continue
      const all = angles.map((a): Vec2 => [x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a)])
      const least = Math.min(...[...placed, ...all.slice(1)].map(other => far(all[0]!, other)))
      if (!best || least > best.least) best = { least, all }
    }
    if (best) placed.push(...best.all)
  }
  return placed
}

/**
 * A floor with small pale specks that looks the same from four sides, or from eight, for one that turns about
 * the middle of its face. `side` is that of the square face, or the width of the round one. For four sides the
 * picture is a tile of about 20 cm.
 */
export function specksAllRound(
  looks: Looks, id: Id, colors: readonly [ground: Color, specks: Color], side: number, turns: 4 | 8,
): Id {
  const tile = turns === 4 ? tidy(side / Math.max(1, Math.round(side / 20))) : side
  const image = `assets/specks-${turns}-ways-${tile}cm-${colors.map(c => c.slice(1)).join('-')}.png`
  looks.images[image] ??= encodePng(specked(tile, turns, colors))
  looks.textures[id] = { image, ...(turns === 4 ? { period: [tile, tile] } : {}) }
  looks.materials[id] = { texture: id }
  return id
}

function specked(side: number, turns: 4 | 8, colors: readonly Color[]): Tile {
  const points = FINE * TILE, cm = side / points, pixels = new Uint8Array(points * points), reach = SPECK / 2 / cm
  for (const [x, z] of specksOn(side, turns, createRandom(3))) {
    const column = x / cm + points / 2, row = z / cm + points / 2
    for (let j = Math.floor(row - reach); j <= row + reach; j++) {
      for (let i = Math.floor(column - reach); i <= column + reach; i++) {
        if ((i + 0.5 - column) ** 2 + (j + 0.5 - row) ** 2 > reach ** 2) continue
        if (turns === 4) pixels[(j & (points - 1)) * points + (i & (points - 1))] = 1
        else if (i >= 0 && i < points && j >= 0 && j < points) pixels[j * points + i] = 1
      }
    }
  }
  return softened(pixels, colors)
}

// ---- things that stand somewhere ----

interface Stand {
  /** The height it stands on; default 0, the floor. */
  on?: number
  yaw?: number
  collider?: 'none'
}

/** A box standing at [x, z]: its width, height and depth. */
export const block = (
  id: Id, [x, z]: Vec2, [w, h, d]: Vec3, material: Id, { on = 0, ...more }: Stand = {},
): BoxNode => ({
  type: 'box', id, size: [tidy(w), tidy(h), tidy(d)],
  position: [tidy(x), tidy(on + h / 2), tidy(z)], ...more, material,
})
export const column = (
  id: Id, [x, z]: Vec2, radius: number, height: number, material: Id, { on = 0, ...more }: Stand = {},
): CylinderNode => ({
  type: 'cylinder', id, radius: tidy(radius), height: tidy(height),
  position: [tidy(x), tidy(on + height / 2), tidy(z)], ...more, material,
})
export const ball = (
  id: Id, [x, z]: Vec2, radius: number, material: Id, { on = 0, ...more }: Stand = {},
): SphereNode => ({
  type: 'sphere', id, radius: tidy(radius), position: [tidy(x), tidy(on + radius), tidy(z)], ...more, material,
})

/** A tree, `size` times 15 cm high: a ball of leaves on a trunk. */
export const tree = (id: Id, at: Vec2, size: number, bark: Id, crown: Id): GroupNode => group(id, [
  column(`${id}Trunk`, at, 0.9 * size, 7 * size, bark),
  ball(`${id}Crown`, at, 5 * size, crown, { on: 5.2 * size }),
])

/** A node of a tree of objects by its id. */
export function nodeOf(objects: readonly SceneNode[], id: Id): SceneNode {
  const all = (nodes: readonly SceneNode[]): SceneNode[] =>
    nodes.flatMap(node => [node, ...(node.type === 'group' ? all(node.children) : [])])
  const found = all(objects).find(node => node.id === id)
  if (!found) throw new RangeError(`no node '${id}'`)
  return found
}

export interface RingStretch {
  /** Name of its group; its pieces are called after `piece`: wall1, wall2, ... */
  id: Id
  piece: string
  /** How many pieces it has. */
  pieces: number
  material: Id
}

/**
 * A round wall of `sides` upright pieces, `diameter` cm from side to side, in stretches one after the
 * other going round to the right; the first one is centred straight ahead. A post stands behind every
 * corner, since boxes cannot fill it (generators/scene.ts).
 */
export function roundWall(
  diameter: number, sides: number, stretches: readonly RingStretch[], size: WallSize, posts: Id,
): GroupNode[] {
  const filled = stretches.reduce((sum, s) => sum + s.pieces, 0)
  if (filled !== sides) throw new RangeError(`the stretches have ${filled} pieces, the round has ${sides}`)
  const corners = diameter / 2 / Math.cos(Math.PI / sides), turn = 360 / sides
  const corner = (i: number): Vec2 => outward(-turn * i, corners)
  const start = -stretches[0]!.pieces / 2
  let at = start
  const groups = stretches.map(({ id, piece, pieces, material }) => {
    const first = at
    at += pieces
    return group(id, Array.from({ length: pieces }, (_, k): SceneNode =>
      wallBehind(`${piece}${k + 1}`, corner(first + k), corner(first + k + 1), size, material)))
  })
  return [...groups, group('posts', Array.from({ length: sides }, (_, i) =>
    backedCorner(`post${i + 1}`, corner(start + i), outward(-turn * (start + i), 1), size, posts)))]
}
