// A maze from above, laid into the room that a page has for it, px. The shapes and the ways are path data of plan.ts, in
// cm; this is what lies round them: how the maze lies and how large it is, the lines at which water is given, the ways
// of the trials, the animal, a ruler, and the lengths. Plain functions; they give path data, positions and transforms.
//
//   const plan = planWith(maze, status.settings)            // plan.ts's Plan, and `ends`; the same object for the same maze
//   const laid = layOut(plan, 522, 340)                     // width, height, transform, scale, at(), angle()
//   const { older, past } = waysOf(laid, trials)
//
//   <svg :width="laid.width" :height="laid.height"><g :transform="laid.transform">     the maze and the earlier ways, painted
//     <path v-for="d in plan.floors" class="floor" :d="d"/> ... <path class="end" :d="plan.ends"/>      when a trial ends
//     <path class="older" :d="older"/> <path v-for="{ number, d } in past" :key="number" class="past" :d="d"/>
//   </g></svg>
//   <svg style="will-change: transform"><g :transform="laid.transform">                 the way of this trial, 4 times a second
//     <path class="way" :d="wayIn(laid, [...trial.path, track.position], 0.4)"/></g></svg>
//   <svg style="will-change: transform" :style="{ transform: animalAt(laid, track.position) }">     the animal, with every position
//     <path class="seen" :d="fan(26)"/> <path class="animal" :d="ARROW"/></svg>
//
// These are three layers because the process that paints them also draws the stimulus. With `vector-effect:
// non-scaling-stroke` on the paths the lines have their width in px.
//
// The rewarded places of plan.ts are outlined one by one for each piece of the floor. A line round them would show one
// at every joint, at 70 cm in Hallway04, where it could be taken for the place at which a trial ends: `ends` has only
// the lines at which the places themselves begin. The places of one trial by themselves, placesOf(), say in which of
// them it has ended.
import type { V0SceneConfig } from '../compat/v0/config.ts'
import { planOf, rewardsOf, viewOf, wayOf } from './plan.ts'
import type { Bounds, Plan, PositionRow } from './plan.ts'

type Settings = ReadonlyArray<{ name: string, value: number }>
type Place = Partial<Bounds>
export interface MapPlan extends Plan {
  /** The lines at which the rewarded places begin */
  ends: string
}

const n = (value: number): string => String(Math.round(100 * value) / 100)

// ---- the maze ----

/** The edges of an outline that lie on a bound of one of the places, and not only at the end of a piece of the floor */
function endsOf(outline: string, places: readonly Place[]): string {
  const isOn = (bounds: ReadonlyArray<number | undefined>, a: number, b: number) =>
    bounds.some(bound => bound !== undefined && Math.abs(a - bound) < 0.01 && Math.abs(b - bound) < 0.01)
  const edges = (outline.match(/M[^Z]+/g) ?? []).flatMap((ring) => {
    const points = ring.slice(1).split('L').map(point => point.split(' ').map(Number) as [x: number, z: number])
    return points.map((from, i) => [from, points[(i + 1) % points.length]!] as const)
  })
  return edges.filter(([[ax, az], [bx, bz]]) => places.some(({ x0, x1, z0, z1 }) => isOn([x0, x1], ax, bx) || isOn([z0, z1], az, bz)))
    .map(([from, to]) => `M${from.join(' ')}L${to.join(' ')}`).join('')
}

const plans = new WeakMap<V0SceneConfig, Map<string, MapPlan>>()
function planFor(maze: V0SceneConfig, places: Place[]): MapPlan {
  const known = plans.get(maze) ?? new Map<string, MapPlan>(), key = JSON.stringify(places)
  plans.set(maze, known)
  if (!known.has(key)) {
    const plan = planOf(maze, places)
    known.set(key, { ...plan, ends: endsOf(plan.rewards, places) })
  }
  return known.get(key)!
}
/** The plan of a maze with its rewarded places, by the settings of a session or those of an experiment's file */
export const planWith = (maze: V0SceneConfig, settings: Settings = []): MapPlan => planFor(maze, rewardsOf(settings))
/** Each rewarded place by itself, as path data, and whether a position lies in it, to half a centimetre */
export const placesOf = (maze: V0SceneConfig, settings: Settings): Array<{ d: string, holds(row: PositionRow): boolean }> => rewardsOf(settings).map(place => ({
  d: planFor(maze, [place]).rewards,
  holds([, x, z]) {
    const { x0 = -Infinity, x1 = Infinity, z0 = -Infinity, z1 = Infinity } = place
    return x >= x0 - 0.5 && x <= x1 + 0.5 && z >= z0 - 0.5 && z <= z1 + 0.5
  }
}))

// ---- where it lies ----

/** A track, and not a maze about as wide as it is long: it is laid on its side, and in a small frame drawn wider than it is */
export const isLong = ({ bounds: { x0, x1, z0, z1 } }: Pick<Plan, 'bounds'>): boolean => Math.max((x1 - x0) / (z1 - z0), (z1 - z0) / (x1 - x0)) > 2.5
/** Whether a maze is laid on its side in a room of that shape: ahead is then to the right */
export const liesOnItsSide = ({ bounds }: Pick<Plan, 'bounds'>, width: number, height: number): boolean => viewOf(bounds, width + 14, height + 14).transform !== ''

export interface Laid {
  /** What it takes of the room, px */
  width: number
  height: number
  isTurned: boolean
  /** px for each cm */
  scale: number
  /** For the group round all paths, which are in cm */
  transform: string
  /** Where a place of the maze is in the picture, px */
  at(x: number, z: number): [x: number, y: number]
  /** By how many degrees an arrow that points up is turned for a heading, rad: 0 is ahead, and it grows to the left */
  angle(heading: number): number
}
/**
 * `margin`: round it, px. `least`: a side of the maze is drawn at least so many px long, longer than it is: in a small
 * frame a way could not be told from its walls otherwise. `isTurned`: how it lies, if another picture has settled that
 */
export function layOut(plan: Pick<Plan, 'bounds'>, width: number, height: number, { margin = 1, least = 0, isTurned = liesOnItsSide(plan, width, height) } = {}): Laid {
  const { x0, x1, z0, z1 } = plan.bounds, w = Math.max(1, x1 - x0), d = Math.max(1, z1 - z0)
  const [left, top, across, down] = isTurned ? [-z1, x0, d, w] : [x0, z0, w, d]
  const scale = Math.max(1e-3, Math.min((width - 2 * margin) / across, (height - 2 * margin) / down))
  const sx = Math.max(scale, least / across), sy = Math.max(scale, least / down), e = margin - left * sx, f = margin - top * sy
  return {
    isTurned, scale, width: across * sx + 2 * margin, height: down * sy + 2 * margin,
    transform: `matrix(${(isTurned ? [0, sy, -sx, 0, e, f] : [sx, 0, 0, sy, e, f]).map(n).join(' ')})`,
    at: (x, z) => isTurned ? [e - z * sx, f + x * sy] : [e + x * sx, f + z * sy],
    angle: heading => (isTurned ? 90 : 0) - heading * 180 / Math.PI
  }
}

// ---- the ways ----

/** A way as path data, with only as many points as can be told apart in the picture: within so many px. `world`: only what lies in it */
export const wayIn = ({ scale }: Pick<Laid, 'scale'>, path: readonly PositionRow[], px = 0.5, world?: string): string => wayOf(path, px / scale, world)

/** The last ways one by one, where many went the same way darker; all before them are one tint, for which some are enough */
const APART = 50, OLDER = 250
/** Each is worked out once in each world: at the end of a trial only the new one is */
const drawn = new WeakMap<readonly PositionRow[], Map<string | undefined, { scale: number, d: string }>>()
function pastWay(laid: Laid, path: readonly PositionRow[], world?: string): string {
  const { scale } = laid, all = drawn.get(path) ?? new Map<string | undefined, { scale: number, d: string }>(), known = all.get(world)
  if (known?.scale === scale) return known.d
  const d = wayIn(laid, path, 0.7, world)
  drawn.set(path, all.set(world, { scale, d }))
  return d
}
/** `world`: of an experiment with several, that of the map: the trials that came there, as far as they lay in it */
export function waysOf(laid: Laid, trials: ReadonlyArray<{ number: number, path: readonly PositionRow[] }>, world?: string): { older: string, past: Array<{ number: number, d: string }> } {
  const here = world === undefined ? trials : trials.filter(({ path }) => path.some(row => row[6] === world)), older = here.slice(0, -APART)
  // Every second, fourth, eighth ...: by their numbers, so that the same ones stay from one trial to the next. Of trials
  // that go from world to world in turn, all in one could have even numbers: there it is a number made of theirs
  let every = 1
  while (older.length / every > OLDER) every *= 2
  const isKept = (number: number) => world === undefined ? number % every === 0 : (Math.imul(number, 0x9e3779b1) >>> 0) * every < 2 ** 32
  return {
    older: older.filter(({ number }) => isKept(number)).map(({ path }) => pastWay(laid, path, world)).join(''),
    past: here.slice(-APART).map(({ number, path }) => ({ number, d: pastWay(laid, path, world) }))
  }
}

// ---- the animal ----

/** Points up; its middle is where the animal is. px */
export const ARROW = 'M0-8 5 5.6 0 2.8-5 5.6Z'
/** What a picture of 16 to 9 with 75 degrees from bottom to top shows from side to side */
const SEEN = Math.atan(Math.tan(37.5 * Math.PI / 180) * 16 / 9)
/** The part of the maze that the animal looks at, as long as `r` px */
export function fan(r: number): string {
  const x = (r * Math.sin(SEEN)).toFixed(1), y = (-r * Math.cos(SEEN)).toFixed(1)
  return `M0 0L-${x} ${y}A${r} ${r} 0 0 1 ${x} ${y}Z`
}
/** The CSS transform that puts a picture of `size` px, whose middle is the animal, where it is */
export function animalAt(laid: Laid, [, x, z, , heading]: PositionRow, size = 60): string {
  const [left, top] = laid.at(x, z)
  return `translate(${(left - size / 2).toFixed(1)}px, ${(top - size / 2).toFixed(1)}px) rotate(${laid.angle(heading).toFixed(1)}deg)`
}

// ---- lengths ----

/** A ruler of 50 cm, or of 20 where that would be too long for the room beside the title of the map; its path is 8 px high */
export function rulerOf({ scale }: Pick<Laid, 'scale'>, room: number): { cm: number, width: number, d: string } {
  const cm = 50 * scale < Math.min(190, room - 80) ? 50 : 20, long = Math.round(cm * scale)
  const ticks = [1, 2, 3, 4].map(i => `M${Math.round(long * i / 5) + 0.5} 3.5V7.5`).join('')
  return { cm, width: long + 1, d: `M.5 0V7.5H${long + 0.5}V0${ticks}` }
}

/** Room for the lengths, at the left and above the plan, px */
export const LENGTHS = 30
export interface Measured {
  laid: Laid
  /** Of the whole picture; its viewBox begins at -LENGTHS */
  width: number
  height: number
  viewBox: string
  /** The lines of the lengths, and the strokes across their ends */
  lines: string
  ticks: string
  /** 'text' in the middle at x, y, turned by `turn` degrees: the length along the top, and that at the left */
  figures: Array<{ x: number, y: number, turn: 0 | -90, text: string }>
  /** The place of the start, with the arrow of the animal turned as it looks there */
  start: string
}
/** The plan with its lengths, as the scene designer draws it on a data sheet. `floor`: across and along, cm; `from`: where the animal starts */
export function measuredPlan(plan: Pick<Plan, 'bounds'>, [across, along]: readonly [number, number], width: number, height: number, [, x0, z0, , heading]: PositionRow = [0, 0, 0, 0, 0, 0]): Measured {
  const laid = layOut(plan, width - LENGTHS - 8, height - LENGTHS - 8, { margin: 2 }), w = Math.round(laid.width), h = Math.round(laid.height)
  const [wide, high] = laid.isTurned ? [along, across] : [across, along], line = 14, tick = (x: number, y: number) => `M${x - 3.5} ${y + 3.5}l7-7`, [x, y] = laid.at(x0, z0)
  return {
    laid, width: w + LENGTHS, height: h + LENGTHS, viewBox: `${-LENGTHS} ${-LENGTHS} ${w + LENGTHS} ${h + LENGTHS}`,
    lines: `M3 ${-line}H${w - 3}M${-line} 3V${h - 3}`,
    ticks: tick(3, -line) + tick(w - 3, -line) + tick(-line, 3) + tick(-line, h - 3),
    figures: [{ x: w / 2, y: -line + 4, turn: 0, text: `${wide} cm` }, { x: -line + 4, y: h / 2, turn: -90, text: `${high}` }],
    start: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${Math.round(laid.angle(heading))})`
  }
}
/** The number of a problem of the maze stands at its object, whose place in the file `pointer` has ('/objects/3/material'); null for one of the whole file */
export function placeOfProblem(maze: V0SceneConfig, laid: Laid, pointer: string): [x: number, y: number] | null {
  const object = maze.objects?.[Number(/^\/objects\/(\d+)/.exec(pointer)?.[1])]
  return object ? laid.at(object.position?.x ?? 0, object.position?.z ?? 0).map(Math.round) as [number, number] : null
}
