// What to tell a person who removed something of a task: which other parts went with it, because they
// could not stand without it (./edit.ts, Gone).
import type { Id } from '../../experiment/types.ts'
import { capital, enumerated } from '../../experiment/words.ts'
import { plural } from '../core/words.ts'
import { calledOf } from './edit.ts'
import type { Gone, Named } from './edit.ts'
import { valueText } from './words.ts'

/** 'Variable choice removed, with 2 assignments and 1 comparison'; null if nothing else has changed. */
export function goneText(kind: Named, ids: readonly Id[], gone: Gone): string | null {
  const along: string[] = []
  const led = kind === 'timer' ? ' that waited for it' : kind !== 'state' ? '' : ids.length === 1 ? ' that led to it'
    : ' that led to them'
  if (gone.transitions) along.push(plural(gone.transitions, 'transition') + led)
  if (gone.actions) along.push(plural(gone.actions, kind === 'variable' ? 'assignment' : 'action'))
  if (gone.conditions) along.push(plural(gone.conditions, 'comparison'))
  if (gone.buttons) along.push(`${plural(gone.buttons, 'button')} that did nothing else`)
  const what = kind === 'state' && ids.length > 1 ? plural(ids.length, 'state') : `${capital(calledOf(kind))} ${ids[0]}`
  const parts = [`${what} removed${along.length ? `, with ${enumerated(along)}` : ''}`]
  if (gone.replaced) {
    const [places, have] = gone.replaced === 1 ? ['One place', 'has'] : [`${gone.replaced} places`, 'have']
    parts.push(gone.value === undefined ? `${places} that read a parameter or a factor ${have} a fixed value now`
      : `${places} that read it ${have} the value ${valueText(gone.value)} now`)
  }
  if (gone.spelledOut) {
    parts.push(`${gone.spelledOut === 1 ? 'The place that used it says' : `The ${gone.spelledOut} places that used it say`} it in full now`)
  }
  if (gone.bare) parts.push(`${gone.bare === 1 ? 'One transition has' : `${gone.bare} transitions have`} no condition any more`)
  if (gone.sides) parts.push(`${gone.sides === 1 ? 'One side of a zone that followed it stands' : `${gone.sides} sides of zones that followed it stand`} still now`)
  if (gone.initial !== undefined) parts.push(`Sessions start in ${gone.initial} now`)
  return along.length || parts.length > 1 ? parts.join('. ') : null
}
