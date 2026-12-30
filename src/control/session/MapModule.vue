<script setup lang="ts">
// The map of a running session, in the room that its column has: as high as the settings below it leave it, or beside them as high as both. Of
// an experiment with several worlds it is that of the one in which the animal is, or in which the trial began that somebody has picked.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { layOut, rulerOf } from '../../console/map.ts'
import { trialWords } from '../../console/charts.ts'
import IconButton from '../../ui/parts/IconButton.vue'
import { vTip } from '../../ui/tip.ts'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import Module from '../parts/Module.vue'
import MapDrawing from './MapDrawing.vue'
import { usePicking } from './picking.ts'
import PlaceWords from './PlaceWords.vue'
import { usePlans } from './plans.ts'

const props = defineProps<{ isBeside: boolean }>()
const { session } = useControl(), { shown, picked, pick } = usePicking(), { planOf, world: here, hasWorlds, isComing } = usePlans()
const world = computed(() => shown.value?.world ?? here.value), plan = computed(() => planOf(world.value))

/** The settings beside it, with the gap; the least and the most that the map takes; what is above and below it */
const SETTINGS = 196, LEAST = 96, MOST = 340, MOST_BESIDE = 420, HEAD = 42, FOOT = 24, GAP = 12
const root = ref<InstanceType<typeof Module> | null>(null), room = shallowRef<{ width: number, height: number } | null>(null)
function measure(): void {
  const element = root.value?.$el as HTMLElement | undefined, column = element?.parentElement, all = column?.parentElement
  if (!element || !column?.clientWidth || !all) return
  const high = all.clientHeight - HEAD
  // What a setting says for a moment below its row makes no difference: the map keeps its size
  const others = [...column.children].filter(one => one !== element).reduce((sum, one) => sum + (one as HTMLElement).offsetHeight + GAP, 0)
    - [...column.querySelectorAll<HTMLElement>('[data-passing]')].reduce((sum, one) => sum + one.offsetHeight, 0)
  const [width, height] = props.isBeside ? [column.clientWidth - SETTINGS, Math.min(high, MOST_BESIDE)] : [column.clientWidth, Math.min(high - FOOT - others, MOST)]
  const wanted = { width, height: Math.max(LEAST, Math.round(height)) }
  if (wanted.width !== room.value?.width || wanted.height !== room.value.height) room.value = wanted
}
const whyNone = computed(() => isComing.value ? 'The map is being drawn' : session.value!.status.isV1 && session.value!.state === 'starting' ? 'It comes with the stimulus' : 'Which maze the stimulus shows is not known here')
const observer = new ResizeObserver(measure)
// The column keeps its size, also when it is known at last that the maze is not long
watch(() => props.isBeside, measure, { flush: 'post' })
onMounted(() => {
  measure()
  for (let element = (root.value!.$el as HTMLElement).parentElement, i = 0; element && i < 2; element = element.parentElement, i++) observer.observe(element)
})
onBeforeUnmount(() => observer.disconnect())

const laid = computed(() => plan.value && room.value && layOut(plan.value, room.value.width, room.value.height)), ruler = computed(() => {
  if (!laid.value) return null
  const its = rulerOf(laid.value, laid.value.width)
  // Beside the name of a world there may be no room for it
  return !hasWorlds.value || its.width + 6.5 * (world.value?.length ?? 0) + 92 < room.value!.width ? its : null
})
/** The highest world so far: what stands below the map does not move when the animal goes from one to another */
const high = ref(0)
watch([room, () => session.value?.status.sessionId], () => { high.value = 0 })
watch(laid, (its) => { if (its && hasWorlds.value) high.value = Math.max(high.value, Math.round(its.height)) }, { immediate: true })
</script>

<template>
  <Module ref="root" title="Map" :of="hasWorlds ? world : undefined" data-key="module map">
    <template #aside>
      <template v-if="shown">
        <span v-whole class="clip picked">{{ trialWords(shown) }}</span><IconButton v-if="picked === shown.number" icon="x" label="Only this trial again" :size="20" :icon-size="11" data-key="unpick" @click="pick(null)" />
      </template>
      <span v-else-if="ruler" class="ruler"><svg :width="ruler.width" height="8" aria-hidden="true"><path :d="ruler.d" /></svg>{{ ruler.cm }} cm</span>
    </template>
    <div v-if="plan && laid" :style="{ minHeight: `${high}px` }">
      <MapDrawing v-tip="{ text: 'Black is this trial, faint are those before it. Green is where water is given', side: 'top' }" :plan="plan" :laid="laid" :world="hasWorlds ? world : undefined" :picked="shown ?? undefined" />
    </div>
    <p v-else-if="!plan" class="nothing" :aria-busy="isComing || undefined">{{ whyNone }}</p>
    <PlaceWords v-if="!isBeside" class="foot" />
  </Module>
</template>

<style scoped>
.picked { color: var(--blue); }
.ruler { display: inline-flex; align-items: center; gap: 8px; font: var(--regular) var(--text-note)/14px var(--mono); }
.ruler svg { display: block; }
.ruler path { fill: none; stroke: var(--tick); }
.foot { height: 22px; margin-top: 2px; }
</style>
