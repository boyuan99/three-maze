// With what the next session of an experiment of v1 starts (StartLine.vue is the form): the settings that it offers, each as its file says until
// somebody types another value. What is typed is kept as a text as long as it cannot be taken; a value that can be holds at once (view.startWith)
// and shows in the cell of the water, too. As with all settings of a start, it holds for one session, and for the same start once more if it fails.
import { computed, reactive } from 'vue'
import { lower } from '../../console/words.ts'
import { limitsOf } from '../../experiment/limits.ts'
import { readSetting } from '../session/settings.ts'
import type { View } from '../view.ts'
import { otherThan } from './cells.ts'
import type { Setting } from './cells.ts'

/** What the chosen experiment offers, with the values of its file; null if it is none of v1 */
export interface Offered { id: string, settings: readonly Setting[] }
/** One of them, as the form has it */
export interface StartField {
  name: string
  label: string
  unit: string
  text: string
  /** It can be one of these only */
  options: readonly string[]
  /** '20 to 300', and '60 in the file' if it starts otherwise, or if the field is empty and does not show it */
  aside: string
  isOther: boolean
  /** Why it cannot be taken as it stands; '' if it can */
  why: string
}

export function createStartSettings(view: Pick<View, 'startWith'>, offered: () => Offered | null, last: () => Readonly<Record<string, number>>) {
  /** By the experiment and the setting */
  const typed = reactive<Record<string, Record<string, string>>>({})
  const those = computed(() => offered()?.settings ?? [])
  /** What somebody has typed, as long as it is what a start would take, or cannot be taken: never a value that has been let go since */
  function textIn(one: Setting): string | undefined {
    const { id } = offered()!, text = typed[id]?.[one.name]
    if (!text?.trim()) return text
    const what = read(one, text)
    return 'value' in what && what.value !== (view.startWith[id]?.[one.name] ?? one.value) ? undefined : text
  }
  const read = (one: Setting, text: string) => {
    const what = readSetting(one, text)
    return 'value' in what && one.values && !one.values.includes(what.value) ? { reason: `${one.values.join(' or ')} ${one.unit}`.trim() } : what
  }
  const whyNot = (one: Setting): string => {
    const text = textIn(one), what = text?.trim() ? read(one, text) : null
    return what && 'reason' in what ? what.reason === 'not a number' ? 'It is no number.' : `It can be ${what.reason}.` : ''
  }

  function type(name: string, text: string): void {
    const { id, settings } = offered()!, one = settings.find(its => its.name === name)!, what = read(one, text)
    typed[id] = { ...typed[id], [name]: text }
    // What cannot be taken is no value: the start waits until it is right (unready)
    const { [name]: _, ...others } = view.startWith[id] ?? {}
    view.startWith[id] = 'value' in what && what.value !== one.value ? { ...others, [name]: what.value } : others
  }
  /** The field is left: '50 ms' is 50 now, and an empty one is as the file has it */
  function leave(name: string): void {
    const { id, settings } = offered()!, one = settings.find(its => its.name === name)!
    if (!whyNot(one)) delete typed[id]?.[name]
  }
  function all(values: Readonly<Record<string, number>>): void {
    const { id, settings } = offered()!
    delete typed[id]
    view.startWith[id] = otherThan(settings, values)
  }

  const startWith = computed(() => offered() ? otherThan(those.value, view.startWith[offered()!.id] ?? {}) : {})
  /** Those with which the last session ended, where that is not what stands here */
  const lastOnes = computed(() => {
    const ended = otherThan(those.value, last())
    return Object.keys(ended).length && those.value.some(({ name }) => ended[name] !== startWith.value[name]) ? ended : null
  })
  return {
    fields: computed((): StartField[] => those.value.map((one) => {
      const { name, label, unit, value, values } = one, other = startWith.value[name], text = textIn(one)
      return {
        name, label, unit, text: text ?? String(other ?? value), options: values?.map(String) ?? [], isOther: other !== undefined, why: whyNot(one),
        aside: [...values ? [] : [limitsOf({ ...one, unit: '' })], ...other === undefined && text?.trim() !== '' ? [] : [`${value} in the file`]].join(', ')
      }
    })),
    type, leave,
    isOther: computed(() => Object.keys(startWith.value).length > 0),
    /** In words, for the button that takes them: 'Reward 50 ms'; '' if there is nothing to take */
    last: computed(() => lastOnes.value ? those.value.flatMap(({ name, label, unit }) => lastOnes.value![name] === undefined ? [] : [`${label} ${lastOnes.value![name]} ${unit}`.trim()]).join(', ') : ''),
    asLast: (): void => all(last()),
    asInFile: (): void => all({}),
    /** For whoever presses Run: what is to be put right first, and in which field; null if nothing */
    unready(): { words: string, name: string } | null {
      const wrong = those.value.find(one => whyNot(one))
      return wrong ? { words: `${wrong.label}: ${lower(whyNot(wrong))}`, name: wrong.name } : null
    }
  }
}
export type StartSettings = ReturnType<typeof createStartSettings>
