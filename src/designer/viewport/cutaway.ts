// The cut-away: walls that stand between the camera and the floor they enclose are drawn as a low
// stump, so that one always sees into the corridors. Which walls have floor behind them is known from
// the layout (./layout.ts); here it is asked from where they are seen.
//
// - A wall is cut while the camera is on the side away from its floor; one between two corridors
//   always is, since it would hide one of them from either side.
// - Posts and panels go with their walls: a post is cut when all the walls it joins are.
// - A selected wall is cut like the others: its outline is drawn whole (./studio.ts), and one still sees
//   the corridor it is moved against.
// - A wall seen edge-on would change back and forth while the view turns. It keeps the state it has
//   until the camera is clearly on the other side.
import type { Id, Vec3 } from '../../experiment/types.ts'
import type { Body } from './bodies.ts'
import type { Layout } from './layout.ts'

/** The stump of a wall 10 high is 1.2 high, as an architect would cut it: low, but not flat. */
const STUMP = 0.12
/** Sines of the angle to a wall's plane at which it is cut, and at which it stands again. */
const CUT_AT = 0.07
const STAND_AT = 0.03

/** What of a body is not drawn: all above a height, or, for what went with its wall, all of it. */
export type Cut = number | 'gone'
/** Bodies that are not here are drawn whole. */
export type Cuts = ReadonlyMap<Id, Cut>

export interface Cutaway {
  /**
   * What is cut for a perspective from a place. Without one nothing is, and which walls were cut before
   * counts no more.
   */
  decide(layout: Layout, bodies: ReadonlyMap<Id, Body>, camera: Readonly<Vec3> | null): Cuts
}

/** The height of a stump above the floor, cm. */
export const stumpHeight = (wallHeight: number): number => Math.max(0.2, Math.min(3, STUMP * wallHeight))

export function createCutaway(): Cutaway {
  let state: ReadonlyMap<Id, boolean> = new Map()
  return {
    decide(layout, bodies, camera) {
      const next = new Map<Id, boolean>()
      /** Where the walls are cut, cm above 0. */
      const heights = new Map<Id, number>()
      const stump = stumpHeight(layout.wallHeight)
      for (const [id, part] of camera ? layout.parts : []) {
        if (part.kind !== 'wall') continue
        const { center, normal, inside, floor } = part.wall
        const body = bodies.get(id)
        // What is hardly higher than a stump stays
        if (!body || body.bounds.max[1] - floor < 2 * stump) continue
        let cut = inside[0]
        if (inside[0] !== inside[1]) {
          const [dx, dz] = [camera![0] - center[0], camera![2] - center[1]]
          const side = (dx * normal[0] + dz * normal[1]) / (Math.hypot(dx, dz) || 1)
          // Positive: the camera is on the side away from the floor
          const away = inside[0] ? -side : side, before = state.get(id)
          cut = away > (before === undefined ? (CUT_AT + STAND_AT) / 2 : before ? -STAND_AT : CUT_AT)
        }
        next.set(id, cut)
        if (cut) heights.set(id, floor + stump)
      }
      state = next
      const cuts = new Map<Id, Cut>(heights)
      for (const [id, part] of layout.parts) {
        if (part.kind !== 'post' && part.kind !== 'mounted') continue
        const at = part.walls.map(wall => heights.get(wall) ?? Infinity)
        if (at.every(Number.isFinite)) cuts.set(id, part.kind === 'mounted' ? 'gone' : Math.max(...at))
      }
      return cuts
    },
  }
}
