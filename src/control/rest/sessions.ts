// What a person does with the records of past sessions: puts them away and brings them back, deletes rehearsals, writes a note, corrects the name of
// an animal. It is made once for the window (rest.ts), so that what is chosen or asked is still there after a look at another page. SessionList.vue draws
// it, and SessionFoot.vue says what has come of it. A note can be written in the window of the results, too (../results/openResults.ts).
//
// - A session is never deleted from here. It can be put away, and that can be taken back.
// - What is done to several is done to those that can be seen: whoever looks for something else lets go of what the list does not show any more.
// - No figure can be changed, and no file is: what is said here stands in the list of this PC alone.
import { computed, reactive, watch } from 'vue'
import type { SessionRecord } from '../../console/records.ts'
import { capital, plural, whenExactly } from '../../console/words.ts'
import { useLibraryStore } from '../../stores/library.ts'
import type { Discarded } from '../../stores/library.ts'
import type { View } from '../view.ts'
import { otherMazeOf } from './list.ts'

/** What the main process takes, letters (electron/stores.cjs) */
export const LONGEST_NOTE = 1000

/** What can be typed of a session */
export type What = 'note' | 'animal'
interface News { words: string, isWarned?: boolean, /** What takes it back */ undo?: { ids: string[], isArchived: boolean } }

/** `nameOf`: how the list of the experiments calls that of a session; `isOn`: whether one goes on */
export function createSessions(view: View, nameOf: (record: SessionRecord) => string, isOn: () => boolean) {
  const library = useLibraryStore()
  const state = reactive({
    /** Those that are put away are shown, and no others */
    wantsArchive: false,
    /** Those to which something is to be done at once, by their sessions */
    chosen: new Set<string>(),
    /** The line that has the keyboard, or had it last */
    at: '',
    /** Rehearsals of which it is asked whether they are to be deleted; and they are on their way to the recycle bin */
    asked: [] as readonly string[],
    isAtWork: false,
    /** In the line of a session its note is being written, or the name of its animal */
    typing: null as { sessionId: string, what: What } | null,
    news: null as News | null
  })
  const byId = computed(() => new Map(library.records.map(one => [one.sessionId, one])))
  const archived = computed(() => library.records.filter(({ isArchived }) => isArchived).length)
  const isArchive = computed(() => state.wantsArchive && archived.value > 0)
  // With the last one that is brought back the list is that of the others again, and stays it when the next one is put away
  watch(archived, (count) => { if (!count) state.wantsArchive = false })

  const letGo = () => Object.assign(state, { chosen: new Set(), asked: [], typing: null, wantsArchive: false })
  // Whoever goes to the other list has done with it
  watch(() => view.lower === 'experiments', (has) => { if (has) letGo() })
  watch(isOn, (is) => { if (is) Object.assign(letGo(), { news: null }) })

  // ---- in words ----

  /** 'hallway04, yesterday 20:09' */
  const titleOf = (one: SessionRecord): string => `${nameOf(one)}${otherMazeOf(one) && ` in ${otherMazeOf(one)}`}, ${whenExactly(one.startedAt, Date.now())}`
  /** 'the rehearsal of hallway04, yesterday 20:09', or '3 sessions and 1 rehearsal' */
  function those(all: readonly SessionRecord[]): string {
    const [only, ...others] = all, rehearsals = all.filter(({ isRehearsal }) => isRehearsal).length, sessions = all.length - rehearsals
    if (only && !others.length) return `the ${only.isRehearsal ? 'rehearsal' : 'session'} of ${titleOf(only)}`
    return [sessions && plural(sessions, 'session'), rehearsals && plural(rehearsals, 'rehearsal')].filter(Boolean).join(' and ')
  }
  const recordsOf = (ids: Iterable<string>): SessionRecord[] => [...ids].flatMap(id => byId.value.get(id) ?? [])
  /** 'The rehearsal of hallway04, yesterday 20:09, is deleted.' */
  const sentence = (all: readonly SessionRecord[], one: string, many: string): string => `${capital(those(all))}${all.length > 1 ? ` ${many}` : `, ${one}`}.`

  // ---- what is done ----

  async function archive(ids: readonly string[], isArchived: boolean): Promise<void> {
    const all = recordsOf(ids)
    if (!all.length) return
    const why = await library.say(ids, { isArchived })
    state.chosen = new Set()
    state.news = why ? { words: `It could not be done: ${why}.`, isWarned: true }
      : { words: isArchived ? sentence(all, 'is archived', 'are archived') : sentence(all, 'is back in the list', 'are back in the list'), undo: { ids: [...ids], isArchived: !isArchived } }
  }

  /** What was asked for is done. Resolves to what became of each */
  async function discard(): Promise<Discarded[]> {
    const all = recordsOf(state.asked)
    state.isAtWork = true
    const answers = await library.discard(state.asked)
    Object.assign(state, { isAtWork: false, asked: [], chosen: new Set() })
    const gone = all.filter(one => answers.some(({ sessionId, isGone }) => isGone && sessionId === one.sessionId)), left = all.filter(one => !gone.includes(one))
    // Of many that are still there for one reason it is said once
    const whys = [...new Set(answers.flatMap(({ why }) => why ? `${why}.` : []))], hasMoved = answers.some(({ files }) => files), hadFiles = gone.some(({ dataFile }) => dataFile)
    state.news = {
      words: [
        gone.length && sentence(gone, 'is deleted', 'are deleted'),
        gone.length && !whys.length && (hasMoved || hadFiles) && `${gone.length > 1 ? 'Their' : 'Its'} files ${hasMoved ? 'are in the recycle bin' : 'were not there any more'}.`,
        left.length && sentence(left, 'is still there', 'are still there'), ...whys
      ].filter(Boolean).join(' '),
      ...whys.length && { isWarned: true }
    }
    return answers
  }

  /** What was typed; '' takes it back. Resolves to '' if it is kept, else to why not, with the words, so that they are not lost */
  async function say(sessionId: string, what: What, typed: string): Promise<string> {
    const text = typed.normalize('NFC').trim(), { animal = null, animalAtStart = animal } = byId.value.get(sessionId) ?? {}
    // With the name that was said at the start nothing is corrected
    const why = await library.say([sessionId], { [what]: what === 'animal' && text === animalAtStart ? '' : text })
    return why && `\u201c${text}\u201d is not kept: ${why}.`
  }

  return {
    state, archived, isArchive,
    /** Those that the list shows as long as nobody looks for something */
    shown: computed(() => library.records.filter(({ isArchived = false }) => isArchived === isArchive.value)),
    /** How many are not put away */
    count: computed(() => library.records.length - archived.value),
    /** With what a person has said of it; null while it goes on */
    recordOf: (sessionId: string): SessionRecord | null => byId.value.get(sessionId) ?? null,
    recordsOf, titleOf, those, archive, discard, say,
    async undo(): Promise<void> {
      const { ids, isArchived } = state.news!.undo!
      await archive(ids, isArchived)
    }
  }
}
