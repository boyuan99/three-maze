// Which animal the next session will be with, as somebody says it before the start (AnimalLine.vue is the form), of v0.3 or of v1. Those that have
// run are kept by the main process (electron/animals.cjs), with what was said of each, so that one press is enough for all that stays the same.
//
// No animal shall get into the record of another one:
// - It is asked for anew for every session. Once one has begun nothing is left of what was typed.
// - What was typed is kept, so that neither a start that fails nor a window that is closed loses it, but only for this day.
// - What stands beside a name belongs to it. With the name of another animal that has run here the rest is what is known of that one. Of a new one
//   nobody knows whether its name was a slip of the hand: then what was typed stays.
// - A start takes what stands there at the press, and nothing that changes later (subject()).
import { computed, onScopeDispose, reactive, ref, shallowRef } from 'vue'
import schema from '../../../schema/subject-v1.schema.json' with { type: 'json' }
import type { KnownAnimal, Subject } from '../../electron.d.ts'
import { fieldsOf, inWords, isFarFrom, readField, textOf } from './subjectFields.ts'
import type { Field, Schema } from './subjectFields.ts'

/** As a person types it, a text for each field; `isNobody`: it is to run without an animal, to try something out */
interface Typed { day: string, isNobody: boolean, values: Record<string, string> }
/** What was typed is written to the disk so long after the last letter, ms */
const KEPT_AFTER_MS = 200

const dayOf = (at: number) => new Date(at).toDateString()
const today = () => dayOf(Date.now())
const nothing = (): Typed => ({ day: today(), isNobody: false, values: {} })
/** Capital letters and the spaces round it make no other name */
const plain = (name: string) => name.normalize('NFC').trim().toLowerCase()

/** What is asked for on each day comes first in the form, then what is asked for once, which is filled in for whoever has run before */
const ORDER = ['daily', 'once', 'session']

export function createAnimal(all: readonly Field[] = fieldsOf(schema as Schema)) {
  const name = all.find(field => field.name === 'id')!, others = all.filter(field => field !== name).sort((a, b) => ORDER.indexOf(a.holds) - ORDER.indexOf(b.holds))
  const known = shallowRef<readonly KnownAnimal[]>([])
  const typed = reactive<Typed>(nothing())
  /** Somebody is typing the name: what else there is to ask waits until it is whole */
  const isNaming = ref(false)
  const textIn = (field: Field): string => typed.values[field.name] ?? ''

  /** The animal of this name that has run here before */
  const its = computed((): KnownAnimal | null => {
    const text = textIn(name).normalize('NFC').trim()
    return known.value.find(({ subject }) => subject.id === text) ?? known.value.find(({ subject }) => plain(subject.id) === plain(text)) ?? null
  })
  /** What was said of it the last time and holds still */
  function standing({ name, holds }: Field): string {
    const isStill = holds === 'once' || (holds === 'daily' && its.value !== null && dayOf(its.value.ranAt) === today())
    return isStill ? textOf(its.value?.subject[name]) : ''
  }

  // ---- what is kept ----
  let next: ReturnType<typeof setTimeout> | undefined
  function keep(): void {
    clearTimeout(next)
    next = setTimeout(() => {
      window.electron?.keepTypedAnimal?.({ ...typed, values: { ...typed.values } }).catch((error: unknown) => { console.error('What was typed of the animal is not kept:', error) })
    }, KEPT_AFTER_MS)
  }
  onScopeDispose(() => clearTimeout(next))
  /** The animals; and at first what somebody has typed before this window was opened, if it is of today */
  async function read(isFirst = false): Promise<void> {
    const kept = await window.electron?.getAnimals?.().catch((error: unknown) => { console.error('The animals that have run are not known:', error) })
    if (!kept) return
    known.value = kept.animals
    const { day, isNobody, values } = (kept.typed ?? {}) as Partial<Record<keyof Typed, unknown>>
    if (!isFirst || day !== today() || typeof values !== 'object' || !values || typed.isNobody || textIn(name)) return
    const texts = Object.entries(values).filter(([field, text]) => typeof text === 'string' && all.some(({ name }) => name === field))
    Object.assign(typed, { day, isNobody: isNobody === true, values: Object.fromEntries(texts) })
  }
  void read(true)

  // ---- what is missing or wrong ----
  const reads = computed(() => new Map(all.map(field => [field, readField(field, textIn(field), Date.now())])))
  const isAsked = computed(() => !typed.isNobody && !textIn(name).trim()), isOpen = computed(() => isAsked.value || (isNaming.value && !typed.isNobody))
  const wrong = computed(() => typed.isNobody ? null : all.find(field => reads.value.get(field)!.why) ?? null)
  /** Asked for on each day, but nobody has to say it: whoever has heard that it is missing goes without */
  const waived = shallowRef<readonly Field[]>([])
  const due = computed(() => typed.isNobody || isAsked.value ? null : others.find(field => field.holds === 'daily' && !textIn(field).trim() && !waived.value.includes(field)) ?? null)

  function begin(what: Partial<Typed> = {}): void {
    Object.assign(typed, nothing(), what)
    waived.value = []
  }
  /** Overnight the scale stands at another figure, and another animal is the first: what was typed on another day goes */
  function look(): void { if (typed.day !== today()) begin() }

  return {
    /** Its name, and the others in the order of the form */
    name, others, typed, isNaming,
    /** Those that have run, the last one first */
    known,
    /** The one whose name stands there, as it ran last; null if it is new here */
    its,
    /** Why a field cannot be taken as it is; '' if it can. Whether it is time to say so the form knows */
    whyNot: (field: Field): string => reads.value.get(field)!.why ?? '',
    /** The last answer to what is asked anew; '' if there is none */
    lastOf: (field: Field): string => field.holds === 'once' ? '' : textOf(its.value?.subject[field.name]),
    isOdd: (field: Field): boolean => isFarFrom(reads.value.get(field)!.value, its.value?.subject[field.name]),
    /** What the first line of the page asks next; '' if everything is said */
    asks: computed(() => isOpen.value ? 'Which animal?' : wrong.value ? 'Check the animal' : due.value ? `${due.value.label} today?` : ''),
    /** For whoever presses Run: what is to be done first, and in which field; null if nothing */
    unready(): { words: string, field: Field } | null {
      if (isAsked.value || typed.day !== today()) return { words: 'First say which animal it is, or that it is to run without one.', field: name }
      const field = wrong.value ?? due.value
      return field && { words: wrong.value ? inWords(field, reads.value.get(field)!.why!) : `${field.label} is not said yet. Another press starts without it.`, field }
    },
    /** ... and that he has heard of it: what nobody has to say is asked for once */
    told(): void {
      look()
      isNaming.value = false // or what is missing would not be there to be said
      if (!wrong.value && due.value) waived.value = [...waived.value, due.value]
    },
    /** For the record, as it stands there now; null if somebody has said that there is no animal */
    subject(): Subject | null {
      if (typed.isNobody) return null
      const said = all.flatMap(field => reads.value.get(field)!.value === undefined ? [] : [[field.name, reads.value.get(field)!.value]])
      return { ...Object.fromEntries(said), id: its.value?.subject.id ?? textIn(name).normalize('NFC').trim() }
    },

    // ---- what a person does ----
    type(field: Field, text: string): void {
      const before = its.value
      typed.day = today()
      typed.values[field.name] = text
      if (field === name) waived.value = []
      if (field === name && its.value !== before) for (const one of others) typed.values[one.name] = standing(one)
      keep()
    },
    /** What was typed as it will stand in the record: '24,3' is 24.3, and M12 the m12 that has run */
    leave(field: Field): void {
      const { value } = reads.value.get(field)!
      if (value !== undefined) typed.values[field.name] = field === name ? its.value?.subject.id ?? textOf(value) : textOf(value)
    },
    choose({ subject }: KnownAnimal): void {
      begin({ values: { [name.name]: subject.id } })
      for (const one of others) typed.values[one.name] = standing(one)
      keep()
    },
    /** To try something out */
    goWithout(): void {
      begin({ isNobody: true })
      keep()
    },
    /** Another one, or one after all */
    clear(): void {
      begin()
      keep()
    },
    look,
    /** A session has begun with it, or without any: the next one is with another animal, as far as anybody knows, also for a window that is opened later */
    used(): void {
      begin()
      keep()
    },
    /** Once it is over: its animal is the first of them then */
    read,
  }
}
export type Animal = ReturnType<typeof createAnimal>
