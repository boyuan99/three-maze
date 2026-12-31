<script setup lang="ts">
// The world from above, with the animal, where it looks and the way it came in this trial. A press sends
// the walker to a place; with Alt the animal is put there at once.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { sceneWith } from '../../../compiler/ir.ts'
import type { CompiledWorld } from '../../../compiler/ir.ts'
import { planDrawing } from '../../analysis/index.ts'
import type { PlanDrawing } from '../../analysis/index.ts'
import { insetOf, trailPath } from '../../walk/planInset.ts'
import type { ShownFrame } from '../../walk/stage.ts'
import { useDesigner } from '../context.ts'
import { vTip } from '../../../ui/tip.ts'
import { useWalk } from './useWalk.ts'

const props = defineProps<{ width: number, height: number }>()
const TIP = { text: 'Press: the walker goes there. Alt: puts the animal there at once', side: 'top' } as const
const { worlds } = useDesigner().model.result
const { walk, state, reading, frames } = useWalk()
const svg = ref<SVGSVGElement | null>(null)
const animal = ref<SVGGElement | null>(null)

/** The world of the picture: during a fade the animal is in the next one already. */
const shown = ref(state.world)
/** With its zones where the settings have them by now: the same object as long as none has moved. */
const world = computed(() => {
  void reading.value
  return walk.value!.session?.bodies[shown.value]?.world ?? worlds[shown.value]!.ir!.world
})
/** Drawn once for each world: a change of world must not hold up a frame twice. */
const drawings = new WeakMap<CompiledWorld, PlanDrawing>()
const inset = computed(() => {
  let drawing = drawings.get(world.value)
  if (!drawing) drawings.set(world.value, drawing = planDrawing(sceneWith(worlds[shown.value]!.ir!, world.value), { dimensions: false }))
  return insetOf(drawing, props)
})
const inside = computed(() => new Set(reading.value!.zones))

/** The way in this trial; during a fade it stays as it is, since the animal is in the next world. */
const way = computed<string | undefined>((last) => {
  void reading.value
  const { world, trail } = walk.value!.session!
  return world === shown.value ? trailPath(inset.value, trail) : last
})
/** The ways before this one, in this world: together they show where the animal goes. */
const before = computed(() => {
  void reading.value
  const here = walk.value!.session!.trails.filter(({ world }) => world === shown.value)
  return here.map(({ points }) => trailPath(inset.value, points)).join('')
})

/** The animal moves with every frame that is drawn, past Vue: the picture must not wait for the plan. */
function place({ pose, world }: ShownFrame): void {
  shown.value = world!
  const { x, z, yaw } = pose!, [across, down] = inset.value.at(x, z)
  animal.value!.setAttribute(
    'transform', `translate(${across.toFixed(2)} ${down.toFixed(2)}) rotate(${inset.value.angle(yaw).toFixed(1)})`,
  )
}
const redraw = () => { walk.value!.redraw() }
watch(inset, redraw, { flush: 'post' })
onMounted(() => {
  frames.add(place)
  redraw()
})
onBeforeUnmount(() => frames.delete(place))

function press(event: MouseEvent): void {
  const now = walk.value!, { world, yaw } = now.session!.place
  const box = svg.value!.getBoundingClientRect()
  const at = inset.value.from(event.clientX - box.left, event.clientY - box.top)
  if (!event.altKey) return now.send({ kind: 'go', to: at })
  const spot = now.waysOf(world).nearest(at.x, at.z)
  if (spot) now.put({ world, ...spot, yaw })
}
</script>

<template>
  <button v-tip="TIP" type="button" class="plan" tabindex="-1" aria-label="Plan of the world" @click="press">
    <svg ref="svg" :width="inset.width" :height="inset.height" :viewBox="`0 0 ${inset.width} ${inset.height}`" aria-hidden="true">
      <path :d="inset.floor" class="plan__floor" />
      <path
        v-for="zone in inset.zones" :key="zone.id" :d="zone.d" class="plan__zone"
        :class="{ 'is-in': inside.has(zone.id), 'is-next': zone.id === state.next?.zone }"
      />
      <path :d="inset.low" class="plan__low" />
      <path :d="inset.walls" class="plan__wall" />
      <path v-if="inset.cues" :d="inset.cues" class="plan__cue" />
      <path v-if="before" :d="before" class="plan__trail is-past" />
      <path :d="way" class="plan__trail" />
      <g ref="animal"><path d="M0-6 3.8 4.2 0 2-3.8 4.2Z" class="plan__animal" /></g>
    </svg>
  </button>
</template>

<style scoped>
.plan { display: grid; place-items: center; border-radius: var(--radius-s); }
.plan svg { display: block; overflow: visible; }
.plan__floor { fill: var(--wash); }
.plan__zone { fill: var(--zone-field); }
.plan__zone.is-next { stroke: var(--green); stroke-width: 1; }
.plan__zone.is-in { fill: var(--green); }
.plan__low { fill: var(--rule-firm); }
.plan__wall { fill: var(--tick); stroke: var(--tick); stroke-width: 0.6; stroke-linejoin: round; }
.plan__cue { fill: none; stroke: var(--ink-3); }
.plan__trail { fill: none; stroke: var(--ink-2); stroke-linejoin: round; }
.plan__trail.is-past { stroke: var(--ink-3); stroke-width: 0.75; opacity: 0.35; }
.plan__animal { fill: var(--ink); stroke: var(--page); stroke-width: 1.5; paint-order: stroke; }
</style>
