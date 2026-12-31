// The S-shaped track: a corridor that bends round, first to one side and then to the other. Folded, every
// bend turns back, so that the lanes lie side by side and a long way fits on a small floor; with two bends
// that is the letter S. Winding, the way ahead swings to the right and to the left like a slalom, and
// without straight stretches between the bends it is one smooth line. The way and its walls are ../bends.ts.
// Under all of it lies one board, as under the mazes people build: its pattern goes on through every bend.
//
// The straight walls carry upright bars. The bends carry level bands, which follow a curve without a seam
// however it is divided: three narrow ones to the right, a broad one to the left. Both cover the same share
// of the wall with black, so that neither bend is the brighter one, and the animal can tell where it is.
import type { Vec2 } from '../../../experiment/types.ts'
import {
  beside, boundsOf, corridorAlong, isBend, isInner, pieces, placeOn, seenFrom, wayLength, zoneAlong,
} from '../bends.ts'
import type { Bend, Leg, Side, Way } from '../bends.ts'
import {
  BARS, corridorFields, LEVEL_STRIPES, PLAIN_WALL, REWARD, SKY_COLORS, surroundFields, wallFields,
} from '../looks.ts'
import { angle, choice, defineGenerator, integer, is, length, look } from '../parameters.ts'
import type { PatternSpec } from '../patterns.ts'
import {
  createPalette, dimension, floorUnder, group, grown, mazeScene, phaseNote, spawnAt, START_GAP, stretch, tidyDown,
  tidyUp,
} from '../scene.ts'
import { intervalField, rewardAt, rewardAtEnds, taskFields, trialsField } from '../tasks.ts'
import type { PlanDimension } from '../types.ts'

const FOLDED = is('form', 'folded'), WINDING = is('form', 'winding')
/** Where the way leads at the start: to the right on the plan, so that the letter S stands upright. */
const AHEAD = -90
const BROAD_STRIPE = { ...LEVEL_STRIPES, period: 10 } satisfies PatternSpec

interface Shape {
  form: 'folded' | 'winding', bends: number, swings: number, firstBend: 'left' | 'right', radius: number
  laneLength: number, swing: number, straight: number, ends: number
}

/** Straight stretches and bends by turns, the first and the last leg straight. */
function legsOf({ form, firstBend, radius, laneLength, swing, straight, ends, ...v }: Shape): Leg[] {
  const folded = form === 'folded', bends = folded ? v.bends : v.swings, first = firstBend === 'left' ? 1 : -1
  return [{ straight: folded ? laneLength : ends }, ...Array.from({ length: bends }, (_, i): Leg[] => {
    // Winding, only the first bend begins straight ahead and only the last one ends there: the others go all the
    // way from one side to the other
    const isLast = i === bends - 1, turn = folded ? 180 : i === 0 || isLast ? swing : 2 * swing
    return [
      { turn: first * (i % 2 === 0 ? 1 : -1) * turn, radius },
      { straight: folded ? laneLength : isLast ? ends : straight },
    ]
  }).flat()]
}

export const sTrack = defineGenerator({
  id: 'sTrack',
  title: 'S-shaped track',
  summary: 'A corridor that bends round, first to one side and then to the other, folded up or winding ahead.',
  kind: 'maze',
  parameters: {
    form: choice('Form', 'Folded, every bend turns back and the lanes lie side by side. Winding, the way ahead '
      + 'swings from side to side.', { folded: 'Folded', winding: 'Winding' }, 'folded'),
    bends: integer('Bends', 'With two of them the track is a letter S, or its mirror image.', 2, 1, 10,
      { when: [FOLDED] }),
    swings: integer('Bends', 'The first leads away from straight ahead, the last back to it.', 5, 1, 10,
      { when: [WINDING] }),
    firstBend: choice('First bend', 'The one after it turns to the other side, and so on.',
      { left: 'To the left', right: 'To the right' }, 'left'),
    radius: length('Bend radius', 'Of the middle line. Folded lanes lie two radii apart.', 15, 2, 100),
    laneLength: length('Lane length', 'Straight stretch between two bends, before the first and after the last.',
      60, 10, 1000, { step: 5, when: [FOLDED] }),
    swing: angle('Swing', 'How far the way turns from straight ahead, to either side.', 60, 15, 90,
      { when: [WINDING] }),
    straight: length('Straight between bends', 'With 0 one bend goes over into the next.', 0, 0, 500,
      { step: 5, when: [WINDING] }),
    ends: length('Straight at the ends', 'Before the first bend and after the last.', 40, 10, 1000,
      { step: 5, when: [WINDING] }),
    ...corridorFields(),
    ...wallFields(),
    straightLook: look('Straight walls', 'Both walls wherever the track is straight.', BARS),
    rightLook: look('Bends to the right', 'Level stripes follow a bend without a seam, but there only the floor shows '
      + 'how fast the animal runs. Upright bars run on if they repeat with every piece of wall.', LEVEL_STRIPES),
    leftLook: look('Bends to the left', 'Another look than to the right tells the animal where it is.',
      BROAD_STRIPE),
    startLook: look('Start', 'The end wall behind the start.', PLAIN_WALL),
    goalLook: look('Goal', 'The end wall at the other end.', REWARD),
    ...surroundFields(),
    rewards: choice('Reward', 'At both ends, the animal runs there and back, and the end it visited last gives '
      + 'nothing.', { goal: 'At the goal', both: 'At both ends' }, 'goal', { section: 'Task' }),
    goalLength: length('Zone length', 'How far a reward zone reaches from the end of the track. At full speed '
      + 'an animal moves up to 7 cm from one sample to the next.', 10, 3, 500, { section: 'Task' }),
    ...taskFields('Reward at the goal, a blank interval, and back to the start. With reward at both ends '
      + 'nothing interrupts the running.'),
    ...intervalField([is('rewards', 'goal')]),
    ...trialsField('Trials', 'One is a run from end to end. The session ends after this many.', 100),
  },

  constrain(v, say) {
    const tightest = tidyUp(v.width / 2 + v.wallThickness)
    if (v.radius < tightest) {
      v.radius = tightest
      say('radius', `In a tighter bend the walls would run into each other; ${tightest} cm is used.`)
    }
    // With reward at both ends the start lies after a zone, and before the first bend
    const both = v.rewards === 'both', end = v.form === 'folded' ? v.laneLength : v.ends
    const most = tidyDown(both ? end - START_GAP - 2 : end)
    if (v.goalLength > most) {
      v.goalLength = most
      say('goalLength', `A longer zone would reach ${both ? 'the start' : 'into the last bend'}; ${most} cm is used.`)
    }
  },

  build(v) {
    const palette = createPalette()
    const { width, wallHeight, wallThickness, goalLength } = v, size = { width, thickness: wallThickness }
    const legs = legsOf(v), folded = v.form === 'folded', both = v.rewards === 'both'
    // The middle of the floor is the middle of the world
    const { x0, x1, z0, z1 } = boundsOf({ start: [0, 0], heading: AHEAD, legs }, width, wallThickness)
    const way: Way = { start: [-(x0 + x1) / 2, -(z0 + z1) / 2], heading: AHEAD, legs }, total = wayLength(way)

    const { left, right, ends } = corridorAlong(way, {
      ...size, height: wallHeight, ids: { left: 'leftWalls', right: 'rightWalls' },
      dress(i) {
        const leg = legs[i]!, turn = isBend(leg) && leg.turn < 0 ? 'right' : 'left'
        const [id, pattern] = isBend(leg) ? [`${turn}Bends`, v[`${turn}Look`]] : ['straightWalls', v.straightLook]
        return { material: palette.material(id, pattern), look: pattern }
      },
      start: stretch('startWall', palette.material('startWall', v.startLook)),
      end: stretch('goalWall', palette.material('goalWall', v.goalLook)),
      ...(folded ? { nameOf: (i: number) => (i % 2 ? `bend${(i + 1) / 2}` : `lane${i / 2 + 1}`) } : {}),
    })
    const floor = palette.material('floor', v.floor), ground = grown(boundsOf(way, width, wallThickness), 2)
    const goal = zoneAlong(way, total - goalLength, total, width, wallHeight)
    const [x, z] = placeOn(way, (both ? goalLength : 0) + START_GAP).at
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(x, z, AHEAD), {
      objects: [floorUnder('floor', ground, v.floor, floor), left, right, group('ends', ends)],
      zones: both ? { goal, home: zoneAlong(way, 0, goalLength, width, wallHeight) } : { goal },
      task: !v.task ? null : both ? rewardAtEnds({ goal: 'goal', home: 'home' }, v) : rewardAt(['goal'], v),
      dimensions: dimensionsOf(way, folded, width, wallThickness),
      notes: [
        `From end wall to end wall the way is ${total.toFixed(1)} cm long, measured in the middle.`,
        ...(folded ? phaseNote('the lanes', v.laneLength, v.straightLook) : [
          ...(v.straight > 0 ? phaseNote('the straight stretches', v.straight, v.straightLook) : []),
          ...phaseNote('the ends', v.ends, v.straightLook),
        ]),
        ...cutNote(legs.filter(isBend), size, { left: v.leftLook, right: v.rightLook }),
      ],
    })
  },
})

/**
 * At the foot of the plan the first straight and, in one line with it, the radius of the first bend where the
 * lanes are folded, or how far the way leads ahead in all where it winds; and the width of the corridor.
 */
function dimensionsOf(way: Way, folded: boolean, width: number, thickness: number): PlanDimension[] {
  const [{ straight }, { radius }] = way.legs as [{ straight: number }, Bend], gap = Math.max(5, straight / 15)
  const begin = placeOn(way, 0), last = placeOn(way, wayLength(way))
  const along = (from: number, to: number, row = 1): PlanDimension => {
    const [a, b] = [from, to].map(ahead => beside(begin, ahead, width / 2 + thickness)) as [Vec2, Vec2]
    return dimension(a, b, row * gap)
  }
  return [
    along(0, straight),
    ...(folded ? [along(straight, straight + radius)]
      : last.heading === begin.heading ? [along(0, seenFrom(begin, last.at).ahead, 2)] : []),
    dimension(beside(begin, 0, -width / 2), beside(begin, 0, width / 2), gap + thickness),
  ]
}

/** What is said where a pattern does not run on from one piece of a bend's wall to the next. */
function cutNote(
  bends: readonly Bend[], size: { width: number, thickness: number }, looks: Record<Side, PatternSpec>,
): string[] {
  const cut = bends.flatMap((bend) => {
    const turn: Side = bend.turn > 0 ? 'left' : 'right'
    return (['left', 'right'] as const).map(side =>
      ({ turn, isInner: isInner(bend, side), ...pieces(bend, side, size, looks[turn]) }))
  }).filter(({ fits }) => !fits)
  if (cut.length === 0) return []
  const lengths = (inner: boolean) =>
    [...new Set(cut.filter(piece => piece.isInner === inner).map(({ length }) => length.toFixed(2)))].join(' or ')
  const outside = lengths(false), inside = lengths(true), turns = new Set(cut.map(({ turn }) => turn))
  return [`In the bends${turns.size === 1 ? ` to the ${cut[0]!.turn}` : ''} the pattern is cut at every piece of `
    + (outside && inside ? `wall, ${outside} cm long outside and ${inside} cm inside. `
      : `the ${outside ? 'outer' : 'inner'} wall, ${outside || inside} cm long. `)
    + 'Level stripes and plain walls run on without a cut.']
}
