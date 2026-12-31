// A hill with a path of steps that winds twice round it, to a plateau from which the mouse sees the whole
// horizon, after the helix of steps on which Hayman et al. 2011 recorded place and grid cells of rats. There
// the turns lay right above one another, 14.4 cm apart, and the cells fired at the same places of every turn:
// they told the height less well than the place along the way. Here the second round is 10 to 13 cm above the
// first and lies 10 cm further in, on top of the hill and not over the path. So a cell that fires on one round
// only may go by the height or by the place; cells that fire at the same place of both are the clear result.
//
// The agent climbs 0.28 cm at most (docs/movement-and-collision-limits.md); a step here is 0.25 high and
// 5 deep, so the 94 of them lead up 23.5 cm on a way of five metres and a half.
//
// The rims on the outside go up with the steps and stay 2 cm above them, under the eye (3.7): the way up
// is a way with a view, the second time round over the first. On the side of the hill hang four signs, for
// the slopes that look to the left and to the far side.
//
// Hayman et al. 2011, Nat Neurosci 14:1182, doi:10.1038/nn.2892
import type { SceneNode, Task, Vec2 } from '../../../src/experiment/types.ts'
import { group, spawnAt, tidy } from '../../../src/designer/generators/scene.ts'
import {
  createLooks, defineDesign, endTrial, go, panel, pause, reward, startTimer, startTrial,
} from '../helpers.ts'

const RISE = 0.25, DEPTH = 5, WIDTH = 10
/** The underside of everything. */
const FOOT = -1
const RIM = 2
/** The path runs round a square that reaches this far from the middle, the first time and the second. */
const FIRST = 35, SECOND = 25
/** Both rounds begin at the near left corner and go clockwise: the sides, the way along each, its corner. */
const SIDES = ['West', 'North', 'East', 'South'] as const
const ALONG: readonly Vec2[] = [[0, -1], [1, 0], [0, 1], [-1, 0]]
const CORNERS: readonly Vec2[] = [[-1, 1], [-1, -1], [1, -1], [1, 1]]

/** A box between two heights, over a rectangle of the floor plan given by two of its corners. */
const block = (id: string, a: Vec2, b: Vec2, base: number, top: number, material: string): SceneNode => ({
  type: 'box', id, size: [tidy(Math.abs(b[0] - a[0])), tidy(top - base), tidy(Math.abs(b[1] - a[1]))],
  position: [tidy((a[0] + b[0]) / 2), tidy((top + base) / 2), tidy((a[1] + b[1]) / 2)], material,
})

interface Round {
  name: string
  /** Half the side of the square it runs round. */
  half: number
  /** Height on which its steps stand, and that of its first corner. */
  base: number
  start: number
  /** Steps on each side. */
  steps: readonly number[]
  /** How much of the path's width its rim takes, cm: the first round has the rim outside. */
  rim: 0 | 1
}

/** One round of the path: level corners, and slopes of steps between them. Gives the height of its end too. */
function windUp({ name, half, base, start, steps, rim }: Round): { nodes: SceneNode[], level: number } {
  /** Where the path ends and its rim begins. */
  const edge = half + WIDTH - rim, nodes: SceneNode[] = []
  let level = start
  steps.forEach((count, side) => {
    const [cx, cz] = CORNERS[side]!, [ax, az] = ALONG[side]!
    /** A point of this side: so far along it from the corner, so far out from the middle. */
    const at = (way: number, out: number): Vec2 =>
      (ax === 0 ? [cx * out, cz * half + az * way] : [cx * half + ax * way, cz * out])
    // The corner, with rims on its two outer sides; the second round is entered through one of them
    const corner = `${name}Corner${side + 1}`, isEntered = rim > 0 && side === 0
    nodes.push(group(corner, [
      block(`${corner}Floor`, [cx * half, cz * half], [cx * edge, cz * edge], base, level, 'corners'),
      block(`${corner}RimX`, [cx * edge, cz * half], [cx * (edge + 1), cz * (edge + 1)], base, level + RIM, 'rims'),
      block(isEntered ? `${corner}Sill` : `${corner}RimZ`, [cx * half, cz * edge], [cx * edge, cz * (edge + 1)],
        base, isEntered ? level : level + RIM, isEntered ? 'corners' : 'rims'),
    ]))
    const slope = `${name}${SIDES[side]}`, flight: SceneNode[] = [], rims: SceneNode[] = []
    for (let i = 1; i <= count; i++) {
      const from = (i - 1) * DEPTH, to = i * DEPTH, top = level + i * RISE
      flight.push(block(`${slope}Step${i}`, at(from, half), at(to, edge), base, top, i % 2 ? 'steps' : 'stepsBetween'))
      // One piece of rim for two steps, as high as the higher one needs it
      if (i % 2) continue
      rims.push(block(`${slope}Rim${i / 2}`, at(from - DEPTH, edge), at(to, edge + 1), base, top + RIM, 'rims'))
    }
    nodes.push(group(slope, [...flight, ...rims]))
    level += count * RISE
  })
  return { nodes, level }
}

/**
 * The level end of a round, from x on, whence one more step leads to the next round or to the plateau: a slab on
 * a part of the hill, which is the wall beside the round's first corner.
 */
function gate(id: string, { half, base, rim }: Round, x: number, level: number): SceneNode {
  const edge = half + WIDTH - rim, end = x + WIDTH
  return group(id, [
    block(`${id}Hill`, [x, half], [end, edge], base, level - 0.5, 'hill'),
    block(`${id}Floor`, [x, half], [end, edge], level - 0.5, level, 'corners'),
    block(`${id}Rim`, [x, edge], [end, edge + 1], base, level + RIM, 'rims'),
    block(`${id}End`, [x, half], [x + 1, edge], level, level + RIM, 'rims'),
  ])
}

const task: Task = {
  stateMachine: {
    initial: 'climb',
    states: {
      climb: {
        entry: [startTrial, startTimer('climbTime', 240)],
        on: {
          'enter:summit': [go('interval', reward(80), endTrial('summit'))],
          'timer:climbTime': [go('interval', endTrial('gaveUp'))],
        },
      },
      interval: pause({ seconds: 3, next: 'climb', at: 'start' }),
    },
  },
  end: { maxTrials: 60, maxDuration: 5400 },
}

export default defineDesign({
  id: 'terraces',
  title: 'Terraced hill',
  lead: 'A path of low steps winds twice round a hill, up to a plateau with a view all round and the reward in '
    + 'its middle.',
  about: 'For height as a part of space: place and grid cells on a way that climbs, after the helical track on '
    + 'which they were recorded in rats. Every side of the hill is climbed twice, the second time 10 to 13 cm '
    + 'higher and 10 cm further in.',
  family: 'Tracks',
  order: 5,
  words: ['height', 'steps', 'climbing', 'three-dimensional', 'helical', 'spiral', 'hill', 'landscape', 'grid cells'],
  view: { at: [-40, 22] },
  // The path begins low on the sides to the left and at the back
  picture: { from: [-1, 0.95, -0.72] },
  build() {
    const looks = createLooks(), INKS = { colors: ['#e3dac7', '#4a4237'] as [string, string] }
    looks.material('steps', { kind: 'plain', color: '#cdc1a9' })
    looks.material('stepsBetween', { kind: 'plain', color: '#b9ab90' })
    looks.material('corners', { kind: 'plain', color: '#d6cbb5' })
    looks.material('hill', { kind: 'grating', period: 5, orientation: 0, colors: ['#8f816a', '#9a8c75'] })
    looks.material('plateau', { kind: 'checker', period: 10, colors: ['#cdc1a9', '#c0b399'] })
    looks.material('rims', { kind: 'plain', color: '#e3dac7' })
    looks.material('signTriangles', { kind: 'triangles', period: 7, ...INKS })
    looks.material('signBars', { kind: 'grating', period: 5, orientation: 90, ...INKS })
    looks.material('signRings', { kind: 'rings', period: 5, rings: 1, ...INKS })
    looks.material('signSquares', { kind: 'checker', period: 5, ...INKS })

    const first: Round = { name: 'first', half: FIRST, base: FOOT, start: 0, steps: [14, 14, 14, 12], rim: 0 }
    const lower = windUp(first), low = lower.level
    const second: Round = { name: 'second', half: SECOND, base: low, start: low + RISE, steps: [10, 10, 10, 8], rim: 1 }
    const upper = windUp(second), high = upper.level, top = high + RISE, inner = SECOND - 1
    const square = (id: string, half: number, base: number, height: number, material: string) =>
      block(id, [-half, -half], [half, half], base, height, material)
    const rimOf = (side: string, a: Vec2, b: Vec2) => block(`plateauRim${side}`, a, b, top, top + RIM, 'rims')
    return {
      worlds: {
        hill: {
          fall: 'none',
          environment: { background: '#8f8aa8', skybox: looks.sky('hills-dawn') },
          textures: looks.textures,
          materials: looks.materials,
          objects: [
            group('firstRound', [...lower.nodes, gate('firstGate', first, -FIRST, low)]),
            square('lowerHill', FIRST, FOOT, low, 'hill'),
            group('secondRound', [...upper.nodes, gate('secondGate', second, -SECOND, high)]),
            square('upperHill', SECOND, low, top - 0.5, 'hill'),
            group('summit', [
              square('plateau', SECOND, top - 0.5, top, 'plateau'),
              rimOf('West', [-SECOND, -SECOND], [-inner, SECOND]), rimOf('East', [inner, -SECOND], [SECOND, SECOND]),
              rimOf('North', [-inner, -SECOND], [inner, -inner]),
              rimOf('South', [-SECOND + WIDTH, inner], [inner, SECOND]),
            ]),
            group('signs', [
              panel('signTriangles', [-FIRST, 0], -90, [21, 7], 4.8, 'signTriangles'),
              panel('signBars', [0, -FIRST], 180, [20, 4.5], 8.4, 'signBars'),
              panel('signRings', [-SECOND, 0], -90, [20, 5], 17.4, 'signRings'),
              panel('signSquares', [0, -SECOND], 180, [20, 2.5], 20.1, 'signSquares'),
            ]),
          ],
          spawns: { start: spawnAt(-FIRST - WIDTH / 2, FIRST + WIDTH - 4) },
          zones: { summit: { position: [0, tidy(top + 2), 0], size: [18, 4, 18] } },
        },
      },
      task,
      images: looks.images,
    }
  },
})
