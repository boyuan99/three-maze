// The results of a session or a rehearsal that is over, on their way into a window of their own (electron/resultsWindow.cjs, ResultsWindow.vue). They come
// by themselves when one has ended, and by a press on its line in the list of sessions: with all that this window has seen of it, or, of one that
// ended before, with what its record has. What is written there comes back here, for the records are changed by this window alone.
import { onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { pack } from '../../console/results.ts'
import type { Told } from '../../console/results.ts'
import type { SeenSession } from '../../console/watch.ts'
import type { createCourse } from '../course.ts'
import type { Rest } from '../rest/rest.ts'
import { useGivenScene } from '../session/scene.ts'
import type { View } from '../view.ts'
import type { Results, Still } from './given.ts'

interface Parts {
  course: ReturnType<typeof createCourse>
  /** What was started of the one that has just ended, by its id in the list; null if nobody knows */
  lastEntry: Readonly<Ref<string | null>>
  rest: Rest
  view: View
  tell(text: string): void
}

/** An image in a maze is not needed for its plan, and can be larger than all the rest */
const withoutImages = (_: string, value: unknown): unknown => typeof value === 'string' && value.startsWith('data:') ? '' : value

export function createResults({ course: { seenOf, last, isOn }, lastEntry, rest, view, tell }: Parts) {
  const scenes = useGivenScene(), { sessions } = rest
  /** The session that the window shows; '' if there is none */
  const shownId = ref('')
  const toldOf = (sessionId: string): Told => ({ record: sessions.recordOf(sessionId), waterShutAt: view.waterShutAt })

  /** The still picture of the maze, or of the world in which it starts, where nothing better is there */
  const stillOf = (entry: string, name: string | null): Still =>
    ({ maze: rest.mazeOf({ entry, name }), design: rest.drawingOf(entry), world: rest.worldOf(entry), eyeHeight: rest.rig.now.value?.picture?.eyeHeight })
  /** The maze is that of the entry which ran, not the one that the experiment names */
  const mazeOf = ({ status }: SeenSession, entry: string): string | null => (entry && rest.startOf(entry, status.rehearsal === true)?.maze) || status.maze

  function givenOf(sessionId: string): string | null {
    const seen = seenOf(sessionId), record = sessions.recordOf(sessionId)
    if (seen) {
      const entry = (sessionId === last.value?.status.sessionId && lastEntry.value) || record?.entry || '', maze = mazeOf(seen, entry), scene = scenes.keptOf(seen)
      return JSON.stringify({
        name: rest.nameOf({ entry, experiment: seen.status.experiment }), maze, seen: pack(seen), scene: scene && JSON.stringify(scene, withoutImages), still: scene ? null : stillOf(entry, maze)
      } satisfies Results)
    }
    return record && JSON.stringify({ name: rest.nameOf(record), maze: record.maze, seen: null, scene: null, still: stillOf(record.entry, record.maze) } satisfies Results)
  }

  /** `isAsked`: somebody has pressed something for it, and goes on there. One that comes by itself leaves the keyboard where it is */
  async function open(sessionId: string, isAsked = true): Promise<void> {
    const given = givenOf(sessionId)
    if (!given) return
    shownId.value = sessionId
    const isThere = await window.electron?.openResults?.(given, toldOf(sessionId), isAsked)
    if (!isThere && shownId.value === sessionId) shownId.value = ''
  }

  // ---- as long as it is there ----

  /** Of a session that has just ended something can still come, such as the file with the steps */
  watch(() => [last.value?.status, last.value?.events], () => {
    const { sessionId } = last.value?.status ?? {}
    if (sessionId && sessionId === shownId.value) window.electron?.tellResults?.(toldOf(sessionId), givenOf(sessionId)!)
  })
  // Whatever somebody says of it in the list is the same there. With its record its results go, too
  watch(() => shownId.value ? toldOf(shownId.value) : null, (now, before) => {
    if (!now || !before) return
    if (before.record && !now.record) window.electron?.closeResults?.()
    else window.electron?.tellResults?.(now)
  })
  // The main process closes it when a session or a rehearsal begins
  watch(isOn, (is) => { if (is) shownId.value = '' })
  const ends = [
    window.electron?.onResultsClosed?.(() => { shownId.value = '' }),
    window.electron?.onSaidInResults?.(async (sessionId, note) => {
      const why = await sessions.say(sessionId, 'note', note)
      // Whoever has written it may have closed the window
      if (why && shownId.value !== sessionId) tell(why)
      return why
    })
  ]
  onScopeDispose(() => { for (const end of ends) end?.() })

  return { shownId, open }
}
