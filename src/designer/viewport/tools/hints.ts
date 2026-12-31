// What the active tool expects now, for the status line, told only when it changes.
import type { Stage } from '../stage.ts'
import type { Hint } from '../types.ts'

export function createHints(stage: Stage): (hint: Hint | null) => void {
  let told: string | null = null
  return hint => {
    const text = JSON.stringify(hint)
    if (text === told) return
    told = text
    stage.setHint(hint)
  }
}
