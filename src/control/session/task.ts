// Who holds the animal, and who keeps the stimulus black, in words. Plain functions.
import type { SessionStatus } from '../../console/sessionLink.js'

/** What the task of an experiment does to the animal just now, for the line of its state; '' if it does nothing. That an operator does it the page says large */
export function heldInWords({ heldBy = [], blackBy = [] }: Pick<SessionStatus, 'heldBy' | 'blackBy'>): string {
  const isHeld = heldBy.includes('task'), isBlack = blackBy.includes('task')
  if (heldBy.includes('transition')) return 'goes to another world'
  return isHeld && isBlack ? 'held, sees black' : isHeld ? 'holds the animal' : isBlack ? 'the screen is black' : ''
}
