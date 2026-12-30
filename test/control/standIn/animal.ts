// Who rolls the ball: a pretended mouse in a session, and in a rehearsal the backend's walker or the keys. Each says how
// fast it runs ahead (cm/s) and turns (rad/s, to the left); what that does in the maze is session.ts.
export type Place = readonly [x: number, z: number]
export interface Pose { x: number, z: number, y: number, heading: number }
export interface Roll { speed: number, turn: number }
export interface Roller {
  /** Put at the start: `ways` go from place to place, the first of them is the usual one */
  begin(t: number, ways: readonly (readonly Place[])[], how?: { drinks?: boolean }): void
  /** Something is in the way */
  bump(): void
  /** What it does for the next `dt` s */
  step(t: number, dt: number, pose: Pose): Roll
}

/** Numbers by chance that are the same every time (mulberry32), so that a state looks the same every time, too */
function numbers(seed: number) {
  let a = seed
  const next = (): number => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, normal: () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()) }
}

const TURN = 2 * Math.PI
export const wrap = (angle: number): number => angle - TURN * Math.round(angle / TURN)
const between = (least: number, value: number, most: number) => Math.max(least, Math.min(value, most))

/** A mouse: it drinks, runs, stops, looks about, and gets slower towards the end. `spread`: how far off the middle, cm */
export function createMouse(seed: number, { spread = 6.5 } = {}): Roller {
  const { next, normal } = numbers(seed)
  let isResting = true, until = 1.4, speed = 0, aim = 0, wander = 0, side = 0, way: readonly Place[] = []

  /** The point of the way that lies `ahead` cm further than the animal, `side` cm off its middle */
  function pointAhead({ x, z }: Pose, ahead: number): Place {
    let off = Infinity, along = 0, passed = 0
    const legs = way.slice(1).map((to, i) => {
      const from = way[i]!, dx = to[0] - from[0], dz = to[1] - from[1], length = Math.hypot(dx, dz)
      const at = between(0, ((x - from[0]) * dx + (z - from[1]) * dz) / length, length)
      const away = Math.hypot(from[0] + dx / length * at - x, from[1] + dz / length * at - z)
      if (away < off) [off, along] = [away, passed + at]
      const leg = { from, dx: dx / length, dz: dz / length, length, start: passed }
      passed += length
      return leg
    })
    const to = along + ahead, leg = legs.find(one => to <= one.start + one.length) ?? legs.at(-1)!, on = to - leg.start
    return [leg.from[0] + leg.dx * on - leg.dz * side, leg.from[1] + leg.dz * on + leg.dx * side]
  }

  return {
    begin(t, ways, { drinks = true } = {}) {
      way = (next() < 0.07 && ways[1]) || ways[0]!
      side = normal() * spread
      wander = normal() * 0.12
      isResting = true
      until = t + (drinks ? 3.2 + 4 * next() : 0.8 + next())
    },
    bump() {
      side *= 0.8
      wander *= 0.8
    },
    step(t, dt, pose) {
      const tired = between(0, (t - 900) / 2700, 1)
      if (isResting) {
        aim = 0
        if (t >= until) {
          isResting = false
          aim = between(6, 14 - 4 * tired + 4 * normal(), 27)
        }
      } else {
        const chance = next()
        if (chance < (0.009 + 0.009 * tired) * dt) {
          isResting = true
          until = t + 7 + 14 * next()
        } else if (chance < (0.26 + 0.16 * tired) * dt) {
          isResting = true
          until = t + 0.6 - (1.5 + 0.8 * tired) * Math.log(1 - next())
        }
      }
      speed += (aim - speed) * dt / 0.32 + (aim ? 7.5 : 1.2) * Math.sqrt(dt) * normal()
      speed = between(aim ? 1 : -0.6, speed, 38)
      wander += -wander / 1.5 * dt + 0.42 * Math.sqrt(dt) * normal()
      const [x, z] = pointAhead(pose, 15), wanted = Math.atan2(-(x - pose.x), -(z - pose.z)) + wander
      const quick = aim ? 2.6 : 0.5
      return { speed: Math.abs(speed) < 0.35 ? 0 : speed, turn: between(-quick, 3.2 * wrap(wanted - pose.heading), quick) }
    },
  }
}

// The walker of backend/src/rehearsal.py: it runs on, and turns away when it does not get on; then to the left or to the
// right, as chance has it, to the other side if it soon stands again, and back at last
const FULL_SPEED = 50, FULL_TURN = 120 * Math.PI / 180, PACE = 30, LOOKS_BACK = 0.5, SOON = 25
export function createWalker(seed: number): Roller {
  const { next } = numbers(seed)
  let turning = 0, until = 0, from: Place | null = null, fastest = 5, turns: number[] = [], track: Array<[t: number, x: number, z: number]> = []
  return {
    begin() {
      turning = until = 0
      from = null
      turns = []
      track = []
    },
    bump() {},
    step(t, _dt, { x, z }) {
      if (t < until) return { speed: 0, turn: turning }
      from ??= [x, z]
      track.push([t, x, z])
      while (track.length > 1 && t - track[1]![0] >= LOOKS_BACK) track.shift()
      const [then, x0, z0] = track[0]!
      if (t - then >= LOOKS_BACK - 1e-6) {
        const speed = Math.hypot(x - x0, z - z0) / (t - then)
        fastest = Math.max(fastest, speed)
        if (speed <= 0.4 * fastest) {
          if (!turns.length || Math.hypot(x - from[0], z - from[1]) > SOON) {
            const side = next() < 0.5 ? -90 : 90
            turns = [side, 180, -side]
          }
          const angle = (turns.shift()! + 20 * next() - 10) * Math.PI / 180
          turning = Math.sign(angle) * FULL_TURN
          until = t + Math.abs(angle) / FULL_TURN
          from = null
          track = []
          return { speed: 0, turn: turning }
        }
      }
      return { speed: PACE, turn: 0 }
    },
  }
}

/** The keys in a rehearsal: what `drive` said last, in parts of the full speed */
export function createKeyRoller() {
  const held = { forward: 0, turn: 0 }
  return { held, begin() {}, bump() {}, step: (): Roll => ({ speed: held.forward * FULL_SPEED, turn: held.turn * FULL_TURN }) }
}
