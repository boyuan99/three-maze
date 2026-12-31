<script setup lang="ts">
// The picture of a session that is over: all ways of the animal, that of a trial which is picked in blue, over how long the trials took; of a
// maze that is not long the two stand side by side. Of an experiment with several worlds it has one, which a person can choose.
import { computed, ref } from 'vue'
import { isLong, layOut } from '../../console/map.ts'
import { plural } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import MapDrawing from '../session/MapDrawing.vue'
import { usePicking } from '../session/picking.ts'
import { usePlans } from '../session/plans.ts'
import { useShown } from '../session/shown.ts'
import { useSize } from '../session/size.ts'
import TimesChart from '../session/TimesChart.vue'

const { session } = useShown(), { shown, trials } = usePicking(), { planOf, worlds, hasWorlds, isComing } = usePlans()
const figure = ref<HTMLElement | null>(null), size = useSize(figure)
/** So many trials there were in each, for the choice and for what stands there first */
const counts = computed(() => new Map(worlds.value.map(world => [world, trials.value.reduce((sum, trial) => sum + (trial.world === world ? 1 : 0), 0)])))
const chosen = ref<string | null>(null), most = computed(() => worlds.value.reduce<string | undefined>((best, world) => best === undefined || counts.value.get(world)! > counts.value.get(best)! ? world : best, undefined))
const world = computed(() => hasWorlds.value ? shown.value?.world ?? chosen.value ?? most.value : undefined)
const plan = computed(() => planOf(world.value)), isBeside = computed(() => { const first = planOf(); return first !== null && !isLong(first) })
const laid = computed(() => {
  const { width } = size.value
  return width && plan.value ? isBeside.value ? layOut(plan.value, Math.round(0.45 * width), Math.round(width * 9 / 16)) : layOut(plan.value, width, Math.round(Math.min(150, 0.3 * width))) : null
})
const isCounted = computed(() => session.value!.status.trials !== null)
const choice = computed(() => worlds.value.map(one => ({ label: `${one}, ${plural(counts.value.get(one)!, 'trial')}`, on: one === world.value, run: () => { chosen.value = one } })))
</script>

<template>
  <figure ref="figure" class="sum" :class="{ 'is-beside': isBeside }" :aria-busy="isComing || undefined">
    <MapDrawing v-if="plan && laid" :plan="plan" :laid="laid" :world="world" :picked="shown ?? undefined" is-sum />
    <div v-if="isCounted" class="sum__times"><TimesChart /></div>
    <figcaption>
      <template v-if="hasWorlds">Paths in <MenuButton :items="choice" label="The world of the map" words data-key="sum-world">{{ world }}<Icon name="caret-down" :size="10" /></MenuButton>{{ isCounted ? ', and how long each trial took' : '' }}</template>
      <template v-else>{{ isCounted ? 'All paths, and how long each trial took' : 'The maze it ran in' }}</template>
    </figcaption>
  </figure>
</template>

<style scoped>
.sum { display: flex; flex-direction: column; min-width: 0; height: 100%; }
.sum__times { display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 90px; margin-top: 8px; }
.sum figcaption { height: 24px; font-size: var(--text-note); line-height: 24px; color: var(--ink-3); }
.sum.is-beside { display: grid; grid-template: minmax(0, 1fr) 24px / auto minmax(0, 1fr); column-gap: 20px; }
.sum.is-beside .sum__times { margin-top: 0; }
.sum.is-beside figcaption { grid-column: 1 / -1; }
</style>
