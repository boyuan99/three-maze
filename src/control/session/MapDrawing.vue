<script setup lang="ts">
// The maze from above: where water is given, the ways of the trials, the one of a trial that is picked in blue, and the animal with what it
// looks at.
//
// These are three drawings, one over the other, because the process that paints them also draws the stimulus, and hundreds of ways painted
// twenty times a second would cost it more than the live view does. The lowest is painted when a trial ends. The way of this trial grows four
// times a second. The animal is painted once and only moved, with every position. While the stimulus has late frames both do with less.
import { computed, ref } from 'vue'
import { animalAt, ARROW, fan, planWith, wayIn, waysOf } from '../../console/map.ts'
import type { Laid, MapPlan } from '../../console/map.ts'
import type { Trial } from '../../console/watch.ts'
import { useControl } from '../control.ts'
import MazeShapes from '../parts/MazeShapes.vue'
import { useDrawing } from './drawing.ts'
import { useMaze } from './maze.ts'
import { placeOf } from './place.ts'
import './plan.css'
import { usePlans } from './plans.ts'
import { isSparing } from './sparing.ts'

const props = defineProps<{
  plan: MapPlan
  laid: Laid
  /** Of an experiment with several, the one that this is: of each way what lies in it, and the animal as long as it is there */
  world?: string
  picked?: Trial
  /** Of a session that is over: without the animal */
  isSum?: boolean
}>()
const { session, store, now } = useControl(), { scene } = useMaze(), { startIn } = usePlans()

/** The room of the animal with what it sees, px */
const ANIMAL = 60
/** How often the way of this trial grows, ms, and how often the animal moves while the stimulus has late frames */
const GROWS_MS = 250, SPARING_MS = 190, STALE_MS = 1000
const size = computed(() => ({ width: Math.round(props.laid.width), height: Math.round(props.laid.height) }))
const trials = computed(() => session.value!.trials), ways = computed(() => waysOf(props.laid, trials.value, props.world))
/** Where trials will end once a change that waits counts */
const next = computed(() => scene.value?.config ? planWith(scene.value.config, session.value!.status.settings.flatMap(({ name, waiting }) => waiting === undefined ? [] : [{ name, value: waiting }])).ends : '')
const pickedWay = computed(() => props.picked ? wayIn(props.laid, props.picked.path, 0.5, props.world) : '')
const isLost = computed(() => session.value!.state === 'lost')
/** Nobody has told for a second where the animal is, or it has not begun; and it is in another world than this */
const isStill = ref(true), isAway = ref(false)

const way = ref<SVGPathElement | null>(null), animal = ref<SVGSVGElement | null>(null)
let grown: unknown[] = [], movedAt = 0
function draw(): void {
  const its = session.value
  if (!its || props.isSum || !way.value || !animal.value) return
  const at = Date.now(), sparing = isSparing(its, at), { trial, track: { position } } = its
  if (sparing && Math.abs(at - movedAt) < SPARING_MS) return
  movedAt = at
  isStill.value = its.state !== 'running' || !position || at - position[0] > STALE_MS
  const row = placeOf(its, startIn())
  isAway.value = props.world !== undefined && row[6] !== undefined && row[6] !== props.world
  animal.value.style.transform = animalAt(props.laid, row, ANIMAL)
  const wanted = [Math.floor(at / (sparing ? 4 * GROWS_MS : GROWS_MS)), props.laid, trial?.number, props.world]
  if (wanted.every((value, i) => value === grown[i])) return
  grown = wanted
  way.value.setAttribute('d', trial && trial.endedAt === null ? wayIn(props.laid, position?.[5] === trial.number ? [...trial.path, position] : trial.path, 0.4, props.world) : '')
}
useDrawing(draw, () => store.trackChanges, () => props.laid, () => session.value?.state, now)
</script>

<template>
  <div class="map" :class="{ 'is-lost': isLost }" :style="{ width: `${size.width}px`, height: `${size.height}px` }">
    <svg class="plan" v-bind="size" role="img" aria-label="The maze from above, with the paths of the trials">
      <g :transform="laid.transform">
        <MazeShapes :plan="plan" /><path class="map__next" :d="next" /><path class="map__older" :d="ways.older" /><path v-for="{ number, d } in ways.past" :key="number" class="plan__way map__past" :d="d" />
      </g>
    </svg>
    <svg class="plan map__moving" v-bind="size" aria-hidden="true"><g :transform="laid.transform"><path v-if="!isSum" ref="way" class="plan__way map__now" /><path class="plan__way map__picked" :d="pickedWay" /></g></svg>
    <svg v-if="!isSum" ref="animal" class="plan map__moving" :class="{ 'is-still': isStill, 'is-away': isAway }" :width="ANIMAL" :height="ANIMAL" :viewBox="`${-ANIMAL / 2} ${-ANIMAL / 2} ${ANIMAL} ${ANIMAL}`" aria-hidden="true">
      <path class="map__seen" :d="fan(26)" /><path class="map__animal" :d="ARROW" />
    </svg>
  </div>
</template>

<style scoped>
.map { position: relative; flex: none; }
.map .plan { will-change: transform; }
.map__moving { position: absolute; left: 0; top: 0; }
.map__next { fill: none; stroke: var(--green); stroke-width: 1.5px; stroke-dasharray: 4 3; }
.map__past { stroke: var(--ink-3); stroke-width: 0.8px; opacity: 0.32; }
/* All before the last fifty: one shape, and so one tint however many went there */
.map__older { fill: none; stroke: var(--ink-3); stroke-width: 1px; stroke-linejoin: round; opacity: 0.14; }
.map__picked { stroke: var(--blue); stroke-width: 2px; }
.map__animal { fill: var(--ink); stroke: var(--page); stroke-width: 2px; paint-order: stroke; }
.map__seen { fill: var(--ink); opacity: 0.09; }
.is-still .map__animal { fill: var(--page); stroke: var(--ink-3); stroke-width: 1.4px; stroke-dasharray: 2.4 2; }
.is-still .map__seen, .is-away { display: none; }
.is-lost .map__now { stroke: var(--ink-3); }
</style>
