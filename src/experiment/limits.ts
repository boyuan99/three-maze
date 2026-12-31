// What the operator can give a setting (./types.ts Setting), in the same words wherever a number is refused: by
// the checks of a file (./offers.ts), by the compiler for what is chosen before a session
// (src/compiler/task.ts), and by the task engine for what is changed while it runs (src/task/engine.ts).
import type { Scalar, Setting } from './types.ts'

/** "40 to 300 ms" */
export const limitsOf = ({ min, max, unit }: Setting): string => `${min} to ${max}${unit ? ` ${unit}` : ''}`

/** Why the operator cannot give a variable a value, in a sentence; null if they can, or if it is no setting. */
export function beyondLimits(
  { setting, enum: allowed }: { setting: Setting | null, enum: readonly Scalar[] | null }, value: unknown,
): string | null {
  if (!setting) return null
  const isWithin = (one: unknown) => typeof one === 'number' && one >= setting.min && one <= setting.max
  if (isWithin(value) && (!allowed || allowed.includes(value as number))) return null
  const can = allowed ? allowed.filter(isWithin).join(' or ') : limitsOf(setting)
  const given = typeof value === 'number' ? value : JSON.stringify(value)
  return `The setting ${JSON.stringify(setting.label)} can only be ${can}, not ${given}.`
}
