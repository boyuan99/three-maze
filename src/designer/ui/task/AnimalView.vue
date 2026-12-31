<script setup lang="ts">
// What the animal sees in a situation of the task, twice as wide as high (./views.ts draws it), or the middle of
// it in a lower field. Until the picture is there, and where there is none, a quiet field stands in its place.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Situation } from '../../task/situation.ts'
import { useDesigner } from '../context.ts'
import { useViews } from './useViews.ts'
import { PICTURE } from './views.ts'

const props = defineProps<{ situation: Situation | null }>()
const ui = useDesigner()
const views = useViews()
const canvas = ref<HTMLCanvasElement | null>(null)
const state = ref<'waiting' | 'there' | 'none'>('waiting')
let stop: (() => void) | null = null

function draw(): void {
  stop?.()
  stop = null
  if (!props.situation) {
    state.value = 'none'
    return
  }
  stop = views.draw(props.situation, (picture) => {
    const pen = canvas.value?.getContext('2d')
    if (picture && pen) pen.drawImage(picture, 0, 0, PICTURE.width, PICTURE.height)
    state.value = picture ? 'there' : 'none'
  })
}
onMounted(draw)
// The world as an object: it is a new one with every change of it, and the same one after any other change
watch(() => {
  const { situation } = props, { worlds } = ui.file.value
  return [JSON.stringify(situation), situation && [situation.world, situation.placeIn].map(id => id && worlds[id]), ui.assetsVersion.value]
}, () => { if (!ui.live.value) draw() })
watch(ui.live, (live) => { if (!live) draw() })
onBeforeUnmount(() => stop?.())
</script>

<template>
  <span class="view" :class="`is-${state}`">
    <canvas ref="canvas" class="view__canvas" :width="PICTURE.width" :height="PICTURE.height" aria-hidden="true" />
  </span>
</template>

<style scoped>
.view { display: block; position: relative; aspect-ratio: 2; overflow: hidden; background: var(--wash); }
.view__canvas { display: block; width: 100%; height: 100%; object-fit: cover; transition: opacity var(--slow) var(--ease); }
.is-waiting .view__canvas, .is-none .view__canvas { opacity: 0; }
</style>
