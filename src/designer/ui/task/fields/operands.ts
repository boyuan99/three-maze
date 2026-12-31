// The one small switch behind a value of the task: whether it is written there, or read from a
// variable, a block's parameter or a trial's factor. A value that is written there can become a
// setting of the operator, a parameter or a factor of its own with one press, starting from what it was.
import type { Factor, Id, Operand, Scalar } from '../../../../experiment/types.ts'
import { addFactor, addParameter, addVariable, setVariable } from '../../../task/edit.ts'
import type { Draft } from '../../../task/edit.ts'
import { sourcesOf } from '../../../task/guards.ts'
import { rangeOf, sourceOf } from '../../../task/parts.ts'
import type { Source, SourceKind, Tasked, ValueType } from '../../../task/parts.ts'
import { likelySetting } from '../../../task/settings.ts'
import { drawSeed } from '../actions.ts'
import type { MenuItem } from '../../../../ui/parts/menu.ts'

export interface SwitchOptions {
  file: Tasked
  value: Operand
  type: ValueType | null
  /** What is written there when a person goes back to a plain value. */
  plain: Scalar
  /** A name for a new parameter or factor. */
  wanted: Id
  /** A source that makes no sense here: the one a value is compared with. */
  except?: Source | null
  choose(operand: Operand): void
  /** Applies a change that makes something new and reads it here. `then`: what is to be done when it is read. */
  make(label: string, write: (draft: Draft) => Operand, then?: (draft: Draft) => void): void
}

export function operandItems({ file, value, type, plain, wanted, except, choose, make }: SwitchOptions): MenuItem[] {
  const now = sourceOf(value)
  /** What a new parameter or factor begins with. */
  const first = now ? plain : value as Scalar
  /** Whether the values of a source are of the type; one whose type nobody can tell fits everywhere. */
  const fits = (source: Source) => type === null || [null, type].includes(rangeOf(file, source).type)
  const there = (kind: SourceKind, icon: string): MenuItem[] => sourcesOf(file)
    .filter(source => source.kind === kind && fits(source) && !(kind === except?.kind && source.id === except.id))
    .map(({ id }) => ({
      label: id, icon, on: now?.kind === kind && now.id === id, run: () => choose({ [kind]: id } as unknown as Operand),
    }))
  const variables = there('var', 'equals')
  /** What it is called and its limits follow from where it is read. */
  function makeSetting(): void {
    let id = ''
    make('Let the operator change it', (draft) => {
      id = addVariable(draft, { initial: first }, wanted)
      return { var: id }
    }, draft => setVariable(draft, id, { setting: likelySetting(draft.file.task!, id) }))
  }
  return [
    { label: 'A fixed value', icon: 'text-t', on: now === null, run: () => { if (now) choose(plain) } },
    ...variables.length || type === 'number' ? [{ title: 'What a variable holds' }] : [], ...variables,
    ...type === 'number' ? [{ label: 'A new setting', icon: 'plus', hint: 'the operator can change it', run: makeSetting }] : [],
    { title: 'A parameter' }, ...there('param', 'sliders-horizontal'),
    {
      label: 'A new parameter', icon: 'plus', hint: 'one value for each block',
      run: () => make('Make it a parameter', draft => ({ param: addParameter(draft, first, wanted) })),
    },
    { title: 'Drawn for every trial' }, ...there('factor', 'shuffle'),
    {
      label: 'A new factor', icon: 'plus', hint: 'another value for each trial',
      run: () => make('Draw it for every trial', draft => ({ factor: addFactor(draft, factorFrom(first), drawSeed(), wanted) })),
    },
  ]
}

/** A factor that varies around a value: a range for a number, both truths, a word and another. */
function factorFrom(value: Scalar): Factor {
  if (typeof value === 'number') return { uniform: value > 0 ? [value, Number((2 * value).toFixed(3))] : [0, 1] }
  if (typeof value === 'boolean') return { balancedShuffle: [true, false] }
  return { balancedShuffle: value === 'left' || value === 'right' ? ['left', 'right'] : [value, `${value}2`] }
}
