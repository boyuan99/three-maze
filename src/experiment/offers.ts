// What an experiment offers the person who runs it (ADR-0005, Amendment 2026-12-24): numbers to change and
// buttons to press. The schema says how they are written; here is what has to fit together in them. What the
// actions of a button do is checked with those of the states (./content.ts, ./places.ts, ./task.ts).
import { valueAt } from './diagnostics.ts'
import type { Diagnostic } from './diagnostics.ts'
import type { Name, TaskContent } from './content.ts'
import { limitsOf } from './limits.ts'
import { isRecord } from './mend.ts'
import type { Certainty } from './ranges.ts'
import { problem, removes, warning, writes } from './report.ts'
import type { Setting } from './types.ts'
import { quoted, shown } from './words.ts'

export function checkOffers(
  file: unknown, { variables, counts, buttons, trialStarts }: TaskContent, { flow, doubtful }: Certainty,
): Diagnostic[] {
  const isSure = ({ at }: Name) => !doubtful(at)
  const settings = variables.defined.filter(one => isSure(one) && !counts.has(one.name))
  return [
    // Of one that counts over the last trials the schema has said that it can be no setting (./explain.ts)
    ...settings.flatMap(variable => checkSetting(variable, valueAt(file, variable.at))),
    ...(flow && !trialStarts.length ? settings.flatMap(({ at }) => checkNextTrial(`${at}/setting`, valueAt(file, `${at}/setting`))) : []),
    ...buttons.defined.filter(isSure).flatMap(({ name, at }) => {
      const actions = valueAt(file, `${at}/do`)
      return Array.isArray(actions) && !actions.length ? [problem('TM306', `${at}/do`,
        `The button ${quoted(name)} does nothing when it is pressed: it needs at least one action.`)] : []
    }),
  ]
}

/** Of a task that starts no trial. */
function checkNextTrial(at: string, setting: unknown): Diagnostic[] {
  if (!isRecord(setting) || setting.applies !== 'nextTrial') return []
  return [warning('TM306', `${at}/applies`, `A change of the setting ${quoted(setting.label)} counts from the next trial on, but `
    + 'no action starts a trial: so it never counts.', { fix: removes('Let it count at once', `${at}/applies`) })]
}

function checkSetting({ name, at }: Name, variable: unknown): Diagnostic[] {
  if (!isRecord(variable) || !isRecord(variable.setting)) return []
  const { initial, resetEachTrial } = variable
  const setting = variable.setting as unknown as Setting
  const { min, max } = setting
  const found: Diagnostic[] = []
  if (typeof initial !== 'number') {
    const number = typeof initial === 'string' && initial.trim() !== '' ? Number(initial) : NaN
    return [problem('TM405', `${at}/setting`, `Only a number can be a setting, and the variable ${quoted(name)} `
      + `starts as ${shown(initial)}.`, {
      related: [`${at}/initial`],
      fix: Number.isFinite(number) ? writes(`Let it start as ${number}, without quotes`, number, `${at}/initial`)
        : removes('Remove the setting', `${at}/setting`),
    })]
  }
  if (min >= max) {
    found.push(problem('TM405', `${at}/setting/max`, `The highest value of the setting ${quoted(setting.label)} `
      + `(${max}) has to be above its lowest (${min}).`, {
      related: [`${at}/setting/min`],
      ...(min === max ? {} : { fix: {
        label: 'Swap "min" and "max"',
        patch: [
          { op: 'replace', path: `${at}/setting/min`, value: max },
          { op: 'replace', path: `${at}/setting/max`, value: min },
        ],
      } }),
    }))
  } else if (initial < min || initial > max) {
    found.push(problem('TM405', `${at}/initial`, `The variable ${quoted(name)} starts as ${initial}, but its `
      + `setting ${quoted(setting.label)} goes from ${limitsOf(setting)}.`, { related: [`${at}/setting`] }))
  }
  if (resetEachTrial === true) {
    found.push(problem('TM405', `${at}/resetEachTrial`, `The variable ${quoted(name)} goes back to ${initial} `
      + `with every trial, so what the operator sets would be gone with the next one: it can have a "setting" `
      + 'or "resetEachTrial", not both.', { related: [`${at}/setting`] }))
  }
  return found
}
