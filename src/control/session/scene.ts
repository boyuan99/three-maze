// The maze of a session, or in v1 the experiment with its worlds, for its live view and its map: what the stimulus window was given when it
// opened (window.electron.shownScene()), and the shape of its page. The name in the status would not do: it is that of the maze which the experiment names, also when a pair runs in
// another one. The main process knows it only while that window is open, so it is kept with its session, for the summary.
import { defineStore } from 'pinia'
import { shallowReactive, shallowRef, watch } from 'vue'
import type { Design } from '../../console/design.ts'
import type { SeenSession } from '../../console/watch.ts'
import type { ShownScene } from '../../electron.d.ts'
import { useSessionStore } from '../../stores/session.js'

/** The experiment of v1 in a scene, as the live view and the maps take it: the same object as long as it is the same; null for a maze of v0.3 */
export const designOf = (scene: ShownScene | null): (NonNullable<ShownScene['design']> & Design) | null => scene?.design?.content ? scene.design as NonNullable<ShownScene['design']> & Design : null

/** As many as the sessions whose paths are kept (../course.ts) */
const MOST_KEPT = 20

export const useGivenScene = defineStore('given scene', () => {
  const store = useSessionStore()
  /** Of the window that is open, and since when that is known */
  const shown = shallowRef<{ scene: ShownScene, at: number } | null>(null)
  /** By the ids of their sessions */
  const kept = shallowReactive(new Map<string, ShownScene>())
  let last = 0
  async function ask(): Promise<void> {
    const own = ++last, given = await window.electron?.shownScene?.().catch(() => null) ?? null
    if (own !== last) return
    const scene = given?.config || designOf(given) ? given : null
    shown.value = scene && { scene, at: Date.now() }
    const { status, state } = store
    if (!scene || !status || (state !== 'starting' && state !== 'running') || status.experiment !== scene.experimentFile) return
    // Once: with another one, though it is the same, the live view would be built anew while the animal runs
    if (!kept.has(status.sessionId)) kept.set(status.sessionId, scene)
    if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!)
  }
  window.electron?.onSceneWindowsChanged?.(() => { void ask() })
  // Once more when the backend tells of the session: by then the window has its place and its size
  watch(() => store.status?.sessionId, ask, { immediate: true })

  return {
    /** Of a session of which the backend has told; null as long as nobody knows */
    keptOf: ({ status }: SeenSession): ShownScene | null => kept.get(status.sessionId) ?? null,
    /** From the opening of the window on */
    of({ status, askedAt, state }: SeenSession): ShownScene | null {
      const { scene, at } = shown.value ?? {}
      const isItsOwn = state === 'starting' && scene?.experimentFile === status.experiment && (askedAt === null || at! >= askedAt)
      return kept.get(status.sessionId) ?? (isItsOwn ? scene : null)
    },
  }
})
