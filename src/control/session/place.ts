// Where the animal is, for the map, the live view and the words below the map. Plain functions.
import type { PositionRow } from '../../console/plan.ts'
import { placeInWords } from '../../console/sums.ts'
import type { SeenSession, Status } from '../../console/watch.ts'
import { signed } from '../../console/words.ts'

type Its = Pick<SeenSession, 'status' | 'state'>

/** Where the trials begin; in v1 the experiment tells of it and no status: then it is `row`, the start of the world that the animal is in */
const startOf = ({ status: { start } }: Its, row: PositionRow | null): Status['start'] => start ?? (row && { x: row[1], z: row[2], heading: row[4] })
/** As the last status tells it. Before the first sample the animal is where the trials begin */
const poseOf = ({ status: { position }, state }: Its, start: Status['start']): Status['position'] => state === 'starting' && start ? { ...position, ...start } : position

/** Its last position; before the first one that of the start */
export function placeOf(session: Its & Pick<SeenSession, 'track' | 'heardAt'>, start: PositionRow | null = null): PositionRow {
  const { x, z, y, heading } = poseOf(session, session.status.start), { track: { position }, state, heardAt } = session
  return position ?? (state === 'starting' ? start : null) ?? [heardAt, x, z, y, heading, 0]
}

/** 'Ahead' is where the animal looks at the start. If nobody knows where that is, the figures are those of the maze itself */
export function placeWords(session: Its, row: PositionRow | null = null): string[] {
  const start = startOf(session, row), position = poseOf(session, start)
  if (!start) return [`x ${signed(position.x, 0)} cm`, `z ${signed(position.z, 0)} cm`, placeInWords(position).looks]
  const dx = position.x - start.x, dz = position.z - start.z, sin = Math.sin(start.heading), cos = Math.cos(start.heading)
  const { along, side, looks } = placeInWords({ x: dx * cos - dz * sin, z: dx * sin + dz * cos, heading: position.heading - start.heading })
  return [along, side, looks].filter(Boolean)
}
