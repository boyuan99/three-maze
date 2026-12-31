// The session from above, for its map and the sheet of its trials: a maze of v0.3 is one plan, and an experiment of v1 has one for each of its
// worlds. These take the compiler of the experiments, which is loaded only when there is one.
import { computed, shallowRef, watch } from 'vue'
import { placesOf, planWith } from '../../console/map.ts'
import type { MapPlan } from '../../console/map.ts'
import type { PositionRow } from '../../console/plan.ts'
import type { Trial } from '../../console/watch.ts'
import { designOf, useShown } from './shown.ts'

type DesignMap = typeof import('../../console/designMap.ts')
/** Once for the window; null until it is there */
const designMap = shallowRef<DesignMap | null>(null)
let loading: Promise<void> | null = null
const load = () => loading ??= import('../../console/designMap.ts').then((loaded) => { designMap.value = loaded }, (error: unknown) => {
  console.error('The map of an experiment cannot be drawn:', error)
  loading = null
})

export function usePlans() {
  const { session, scene } = useShown()
  const design = computed(() => designOf(scene.value))
  watch(design, (its) => { if (its) void load() }, { immediate: true })
  /** What went wrong with one is told once, and it has no map then */
  const broken = new WeakSet<object>()
  function designPlan(world?: string, settings: ReadonlyArray<{ name: string, value: number }> = []): ReturnType<DesignMap['planOf']> | null {
    const its = design.value
    if (!its || !designMap.value || broken.has(its) || (world !== undefined && !its.worlds.includes(world))) return null
    try {
      return designMap.value.planWith(its, world, settings)
    } catch (error) {
      console.error('The map of the experiment cannot be drawn:', error)
      broken.add(its)
      return null
    }
  }
  const worlds = computed(() => design.value?.worlds ?? [])
  return {
    /** The names of them, in the order of the file; none for a maze of v0.3, and one says nothing */
    worlds,
    hasWorlds: computed(() => worlds.value.length > 1),
    /** The one that the animal is in; before it is told that in which a session starts, and undefined for v0.3 */
    world: computed(() => session.value?.status.world ?? designPlan()?.world),
    /** The plan of a world, or of the maze, with the places where water is given now; null if nobody knows it, and until the compiler is loaded.
     *  The same object as long as it is the same */
    planOf(world?: string): MapPlan | null {
      if (!scene.value) return null
      return scene.value.config ? planWith(scene.value.config, session.value?.status.settings) : designPlan(world, session.value?.status.settings)
    },
    /** The lines at which trials will end once a change that waits counts; '' if nothing waits that moves one */
    nextEnds(world?: string): string {
      const waiting = session.value?.status.settings.flatMap(({ name, waiting }) => waiting === undefined ? [] : [{ name, value: waiting }]) ?? []
      if (!scene.value || !waiting.length) return ''
      if (scene.value.config) return planWith(scene.value.config, waiting).ends
      const { ends = '' } = designPlan(world, waiting) ?? {}
      return ends === designPlan(world, session.value!.status.settings)?.ends ? '' : ends
    },
    /** The same for what does not hang on the settings, and so not on each status */
    plainOf: (world?: string): MapPlan | null => scene.value?.config ? planWith(scene.value.config) : designPlan(world),
    /** It will be there in a moment */
    isComing: computed(() => design.value !== null && designMap.value === null),
    /** Where the animal stands at the start of a world, by default that in which a session starts; null for v0.3, whose status has it */
    startIn: (world?: string): PositionRow | null => designPlan(world)?.start ?? null,
    /** Where water was given in a trial, each place by itself: with the settings that it ran with, or in its world */
    placesIn(trial: Pick<Trial, 'number' | 'world'>): ReadonlyArray<{ d: string, holds(row: PositionRow): boolean }> {
      if (!session.value || !scene.value) return []
      const settings = session.value.settingsIn(trial.number)
      return scene.value.config ? placesOf(scene.value.config, settings) : designPlan(trial.world, settings)?.places.filter(({ isRewarded }) => isRewarded) ?? []
    },
  }
}
export type Plans = ReturnType<typeof usePlans>
