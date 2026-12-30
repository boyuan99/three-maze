// While the stimulus has late frames, and for a minute after them, whatever draws beside it does with less.
import type { SeenSession } from '../../console/watch.ts'

const MINUTE_MS = 60_000
export const isSparing = ({ lateAt }: Pick<SeenSession, 'lateAt'>, now: number): boolean => lateAt !== null && now - lateAt < MINUTE_MS
