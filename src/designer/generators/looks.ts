// The looks the generators start from, and the parameters most of them share.
//
// Walls carry bold black and white patterns, floors a quiet grey one that still shows the speed of
// running, and what is rewarded is blue, as the ends of the lab's own hallway are
// (public/mazes/Hallway04). Bars of 4 cm are seen head-on by a mouse (about 0.5 cycles per degree,
// cyclesPerDegree()) from a little over a metre. The two patterns that tell a left arm from a right one
// cover the same share of the wall with black, so that neither arm is the brighter one. All materials
// are unlit (ADR-0005; the format's default): what a cue looks like depends on no lamp.
import type { Color } from '../../experiment/types.ts'
import { choice, length, look } from './parameters.ts'
import type { PatternSpec } from './patterns.ts'

export const BARS = { kind: 'grating', period: 4, orientation: 90 } satisfies PatternSpec
export const LEVEL_STRIPES = { kind: 'stripes', period: 4, orientation: 0, duty: 0.4,
  colors: ['#ffffff', '#000000'] } satisfies PatternSpec
export const DOTS = { kind: 'dots', period: 20, diameter: 2.5, coverage: 0.4, seed: 1,
  colors: ['#ffffff', '#000000'] } satisfies PatternSpec
export const SQUARES = { kind: 'checker', period: 10 } satisfies PatternSpec
export const FLOOR = { kind: 'checker', period: 4, colors: ['#6a6a6a', '#787878'] } satisfies PatternSpec
export const PLAIN_WALL = { kind: 'plain', color: '#adadad' } satisfies PatternSpec
/** For the side walls where all walls are plain: without lamps, a corner is only seen between two greys. */
export const PLAIN_SIDE = { kind: 'plain', color: '#949494' } satisfies PatternSpec
/** The cue card of an open field, white on grey as the classical ones. */
export const WHITE_CARD = { kind: 'plain', color: '#ffffff' } satisfies PatternSpec
/** Walls that should be seen but not be landmarks. */
export const QUIET_BARS = { kind: 'grating', period: 5, orientation: 90,
  colors: ['#a2a2a2', '#cfcfcf'] } satisfies PatternSpec
export const QUIET_STRIPES = { kind: 'grating', period: 5, orientation: 0,
  colors: ['#a4a4a4', '#7a7a7a'] } satisfies PatternSpec
export const REWARD = { kind: 'checker', period: 10, colors: ['#2a62e6', '#1c47b4'] } satisfies PatternSpec

/** What the agent sees over the walls: the scene's background. */
const SKIES = { black: 'Black', dark: 'Dark grey', grey: 'Grey', white: 'White' } as const
export const SKY_COLORS: Readonly<Record<keyof typeof SKIES, Color>> =
  { black: '#000000', dark: '#2b2b2b', grey: '#808080', white: '#ffffff' }

/** The corridor of a maze. */
export const corridorFields = (width = 10) => ({
  width: length('Corridor width', 'Free width between the walls. The animal is 1 cm across.', width, 2, 100,
    { step: 0.5 }),
})

export const wallFields = () => ({
  wallHeight: length('Wall height', 'The eye is 3.7 cm above the floor on a standard rig.', 10, 2, 40),
  wallThickness: length('Wall thickness', 'Added on the outside: all lengths are measured between the walls.',
    1, 0.2, 5, { step: 0.1 }),
})

/** Dots and clouds lie in a fixed order: right at its feet the animal sees which way is which. */
export const FLOOR_HELP = 'A quiet pattern shows how fast the animal runs. Squares look the same from all four sides; '
  + 'dots and clouds show which way is which.'

export const surroundFields = (floor: PatternSpec = FLOOR) => ({
  floor: look('Floor', FLOOR_HELP, floor),
  sky: choice('Above the walls', 'The colour that fills the view above the walls.',
    SKIES, 'dark', { section: 'Look' }),
})
