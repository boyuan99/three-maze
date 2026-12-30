// The author's hands in the place of the ball: held keys and the mouse, turned sample by sample into
// what the ball would have measured, a displacement forward, one to the left and a turn. Speeds are an
// animal's, in cm/s, and none is above the rig's top speed. An animal does not jump to its speed, and
// neither do held keys: they take a quarter of a second to get there and a little less to stop, so a
// short press is a small step. The mouse turns by as much as it is moved, all of it in the next sample.
//
// No DOM: the interface says which keys are down (src/designer/ui/walk).
import type { Locomotion } from './session.ts'

/** What a held key does. */
export type Move = 'forward' | 'back' | 'left' | 'right' | 'turnLeft' | 'turnRight' | 'fast'

/**
 * A speed at which mice walk and one at which they run, cm/s. On the ground they change from walk to trot at
 * about 25 (Bellardita & Kiehn 2015, doi:10.1016/j.cub.2015.04.005); on a ball the fastest two seconds of a
 * session were at 41 on average (Harvey et al. 2009, doi:10.1038/nature08499).
 */
export const WALKING = 15
export const RUNNING = 40
/** What one can choose from for walking; the rig's top speed closes the list. */
const PACES = [5, 10, WALKING, 25, RUNNING, 60, 100]

/** Seconds from standing to the full speed, and from it to a stop. */
const START_S = 0.25
const STOP_S = 0.15
/** A held turning key, rad/s. */
const TURNING = (110 * Math.PI) / 180

export interface Hands {
  /** Speed while walking, cm/s: one of `paces`. */
  pace: number
  /** From the slowest to the rig's top speed. */
  readonly paces: readonly number[]
  /** To the next slower (-1) or faster (1) pace. */
  changePace(by: -1 | 1): void
  hold(move: Move, down: boolean): void
  /** Lets go of everything at once, as when the window loses the keyboard. */
  letGo(): void
  /** Turns with the next sample, rad counter-clockwise. */
  turnBy(angle: number): void
  /** Whether a key that moves or turns is held or the mouse was moved: the author is at the ball. */
  readonly active: boolean
  /** The displacement of the next sample. */
  sample(): Locomotion
}

/** Towards a speed by at most `most`. */
const approach = (value: number, target: number, most: number) =>
  value < target ? Math.min(target, value + most) : Math.max(target, value - most)

export function createHands(rig: { maxSpeed: number, samplePeriodS: number }): Hands {
  const { maxSpeed: top, samplePeriodS: dt } = rig
  const held = new Set<Move>()
  const paces = [...PACES.filter(pace => pace < top), top]
  let forward = 0, left = 0, turn = 0
  /** What the mouse turned since the last sample. */
  let turned = 0

  const between = (plus: Move, minus: Move) => Number(held.has(plus)) - Number(held.has(minus))
  /** The change of speed that one sample allows: getting there is slower than stopping. */
  const gain = (value: number, target: number, full: number) =>
    (dt * Math.max(full, Math.abs(value))) / (Math.abs(target) > Math.abs(value) ? START_S : STOP_S)

  const hands: Hands = {
    pace: Math.min(WALKING, top),
    paces,
    changePace(by) { hands.pace = paces[paces.indexOf(hands.pace) + by] ?? hands.pace },
    hold(move, down) {
      if (down) held.add(move)
      else held.delete(move)
    },
    letGo: () => held.clear(),
    turnBy(angle) { turned += angle },
    get active() { return turned !== 0 || [...held].some(move => move !== 'fast') },
    sample() {
      const { pace } = hands
      const speed = held.has('fast') ? Math.min(top, Math.max(RUNNING, 2.5 * pace)) : pace
      const f = between('forward', 'back'), l = between('left', 'right'), share = f && l ? Math.SQRT1_2 : 1
      const [f0, l0, t0] = [forward, left, turn]
      forward = approach(forward, f * share * speed, gain(forward, f * speed, speed))
      left = approach(left, l * share * speed, gain(left, l * speed, speed))
      const spin = between('turnLeft', 'turnRight') * TURNING
      turn = approach(turn, spin, gain(turn, spin, TURNING))
      const mouse = turned
      turned = 0
      // The way covered while the speed changes evenly from the last sample's to this one's
      return [((f0 + forward) / 2) * dt, ((l0 + left) / 2) * dt, ((t0 + turn) / 2) * dt + mouse]
    },
  }
  return hands
}
