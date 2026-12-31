// Whoever turns the animal of a rehearsal with the mouse sees in the next picture where they look, as in a game. The ball gives a sample only
// every 50 ms, and v1 draws it one sample later: so the picture is ahead of it. The window of the stimulus uses this in v0.3 and in v1, and only
// in a rehearsal (docs/adding-scenes-and-experiments.md, A rehearsal).
//
//   const look = createMouseLook()
//   look.heard({ seq, turned, rolled, gain })   // a sample has come: what the ball and the animal have turned by then
//   look.turn(-0.1)                             // the mouse has gone to the right
//   look.spin(1)                                // an arrow turns to the left, at full speed, until look.spin(0)
//   look.total                                  // what both come to, for the ball: it turns at once by what it has not turned of it
//   look.heading({ yaw, seq })                  // in every frame: what to draw in the place of the heading of the sample shown
//
// Nobody keeps a second heading that could go astray. What is drawn is the heading of the sample shown, and what the animal is still to turn
// from there: what later samples have turned it by, and what the ball has not turned yet. Each turn of the mouse makes this larger by as much,
// each sample smaller. So the two agree once the ball has it all, and at a new place its heading holds, with what came since. Nothing is ahead
// while the animal is held, nor once mouse and ball stand: a rig without a sensor for the turn never turns, and a walker may have turned a little
// on its own before it gave way. What is left over then the picture makes good in a glide, not in a jump.
import { FULL_TURN } from './port.ts'

/** How things stand after a sample. All of it in rad, to the left */
export interface Turned {
  seq: number
  /** What all samples together have turned the animal by, without its ways to another place */
  turned: number
  /** ... and the ball, or what of it was the mouse's */
  rolled: number
  /** What the next turn of the ball does to the animal: 1, or 0 while it is held */
  gain: number
}

/** The sample shown, or the one before and how far on it is to the next (src/motion/poseHistory.ts) */
export interface Shown { yaw: number, seq: number, alpha?: number }

/** So little is nothing: less than any count of the ball. rad */
const NOTHING = 1e-3
/** When mouse and ball have stood for so long, the ball has had all that it will take. ms */
const STAND_MS = 250
/** In this time a glide has gone two thirds of its way. ms */
const GLIDE_MS = 60

export function createMouseLook(now: () => number = () => performance.now()) {
  let total = 0, spins = 0, spunAt = 0
  /** Those from the one shown on, the last one that has come at the end */
  let samples: Turned[] = []
  /** What the sample shown last had turned */
  let shown = 0
  /** While the mouse is ahead of the ball: what the total was at its beginning less what the ball had turned; and when either has turned last */
  let begin: number | null = null, turnedAt = 0
  /** The sample with which the ball had it all. Until it is shown, the animal is still to turn */
  let caughtUp: Turned | null = null
  let glide = 0, glidedAt = 0

  const owed = ({ rolled }: Turned) => (begin === null ? 0 : total - begin - rolled)
  /** What the animal is still to turn after the sample shown */
  const ahead = (): number => {
    const last = begin === null ? caughtUp : samples.at(-1)
    return last ? last.turned - shown + last.gain * owed(last) : 0
  }
  /** Changes how that is reckoned. In the picture it is no jump */
  function reckon(change: () => void): void {
    const before = ahead()
    change()
    glide += before - ahead()
  }

  function turn(angle: number): void {
    const newest = samples.at(-1)
    if (!newest || !angle) return // no sample has come: there is nothing to turn yet
    if (begin === null) reckon(() => { begin = total - newest.rolled })
    total += angle
    turnedAt = now()
  }
  function spinOn(): void {
    const time = now()
    turn(spins * FULL_TURN * (time - spunAt) / 1000)
    spunAt = time
  }

  return {
    turn,
    spin(part: number): void {
      spinOn()
      spins = part
    },
    get total(): number {
      spinOn()
      return total
    },
    heard(sample: Turned): void {
      const last = samples.at(-1), add = () => { samples.push(sample) }
      if (sample.rolled !== last?.rolled) turnedAt = now()
      if (sample.gain === last?.gain) add()
      else reckon(add)
    },
    heading({ yaw, seq, alpha = 0 }: Shown): number {
      spinOn()
      const time = now()
      glide *= Math.exp((glidedAt - time) / GLIDE_MS)
      if (Math.abs(glide) < NOTHING / 100) glide = 0
      glidedAt = time

      while (samples.length > 1 && samples[1]!.seq <= seq) samples.shift()
      const [at, next] = samples
      if (!at) return yaw
      shown = at.turned + (next && at.seq === seq ? alpha * (next.turned - at.turned) : 0)
      if (caughtUp && seq >= caughtUp.seq) caughtUp = null
      const newest = samples.at(-1)!
      if (begin !== null && (Math.abs(owed(newest)) < NOTHING || time - turnedAt > STAND_MS)) {
        reckon(() => { begin = null; caughtUp = newest })
      }
      return yaw + ahead() + glide
    },
  }
}
export type MouseLook = ReturnType<typeof createMouseLook>
