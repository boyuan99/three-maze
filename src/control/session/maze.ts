// The maze of the session on the page: its file as the stimulus window was given it (scene.ts), and its name in the list. Both can be of another
// maze than that which the experiment names.
import { computed } from 'vue'
import { useControl } from '../control.ts'
import { useGivenScene } from './scene.ts'

export function useMaze() {
  const { session, entry, rest, isRehearsal } = useControl(), given = useGivenScene()
  return {
    /** null as long as nobody knows it, and if the window has gone before this one came */
    scene: computed(() => session.value && given.of(session.value)),
    /** Once the backend has told of the session: then the window has its size, too */
    whole: computed(() => session.value && given.keptOf(session.value)),
    /** Of an earlier session it is that of its record: its entry in the list can have another one by now */
    name: computed(() => (entry.value && !session.value?.isRecord ? rest.startOf(entry.value, isRehearsal.value)?.maze : null) ?? session.value?.status.maze ?? null),
  }
}
