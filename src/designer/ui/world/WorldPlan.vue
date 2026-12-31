<script setup lang="ts">
// The plan of the world on its data sheet, with the lengths of the floor between the walls: the same
// drawing as on the start screen and in an exported figure (src/designer/analysis/planSvg.ts), in the
// colours of the page. It takes a moment to find out where the animal can walk, so it follows when the
// hand rests.
import { nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { planDrawing, planSvg } from '../../analysis/index.ts'
import { useDesigner } from '../context.ts'
import { PLAN_INK } from '../start/plans.ts'

const REST_MS = 160
/** The margin planSvg() leaves on each side; the page has one already. */
const MARGIN = 22

const props = defineProps<{ width: number }>()
const ui = useDesigner()
const plan = shallowRef('')
const figure = ref<HTMLElement | null>(null)
let waiting: ReturnType<typeof setTimeout> | undefined

async function draw(): Promise<void> {
  const { ir } = ui.scene.value // none while the file cannot be compiled
  const drawing = ir && ui.world.value.objects.length ? planDrawing(ir) : null
  if (!drawing) {
    plan.value = ''
    return
  }
  const { x0, x1, z0, z1 } = drawing.bounds
  const ratio = (z1 - z0) / Math.max(x1 - x0, 1)
  // A long track is drawn lying
  const height = ratio > 2 || ratio < 0.5 ? 120 : Math.max(120, Math.min(200, props.width * ratio * 0.8))
  plan.value = planSvg(drawing, {
    style: 'preview', width: props.width + 2 * MARGIN, height: Math.round(height) + 2 * MARGIN, colors: PLAN_INK, scaleBar: false, labels: false,
  }).replace(/ (?:mm|cm|m)<\/text>/g, '</text>') // bare figures, as in every drawing of a sheet: the rows below name the unit
  await nextTick()
  // Only as large as what is drawn, from the left edge of the page
  const svg = figure.value?.querySelector('svg')
  const box = svg?.getBBox()
  if (!svg || !box?.width) return
  svg.setAttribute('viewBox', `${box.x - 1} ${box.y - 1} ${box.width + 2} ${box.height + 2}`)
  svg.setAttribute('width', String(box.width + 2))
  svg.setAttribute('height', String(box.height + 2))
}
watch(() => [ui.scene.value, props.width], () => {
  clearTimeout(waiting)
  if (plan.value) waiting = setTimeout(() => { void draw() }, REST_MS)
  else void draw()
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(waiting))
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html : drawn by planSvg() from the world itself -->
  <figure v-if="plan" ref="figure" class="plan" aria-label="Plan of the world" v-html="plan" />
</template>

<style scoped>
.plan { margin: 18px 0 0; }
.plan :deep(svg) { display: block; max-width: 100%; overflow: visible; }
.plan :deep(text) { font: var(--regular) var(--text-note) var(--mono); }
</style>
