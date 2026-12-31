<script setup lang="ts">
// The names of the zones over the picture, where the zones are, hidden behind walls. They are moved with
// every frame that is drawn, past Vue: the picture must not wait for a list to be compared.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { parseInk } from '../../viewport/theme.ts'
import type { ShownFrame } from '../../walk/stage.ts'
import { useWalk } from './useWalk.ts'

const props = defineProps<{ width: number, height: number }>()
const { walk, frames } = useWalk()
const { stage, redraw } = walk.value!
const layer = ref<HTMLElement | null>(null)
const names = new Map<string, HTMLElement>()

function place({ outcome, world, colorShare }: ShownFrame): void {
  // While the task shows black or a colour there is nothing to name; under a fade the names go as the world does
  const isSeen = outcome === 'scene' && world !== null
  const labels = isSeen ? stage.zoneLabels(world, props.width, props.height, walk.value!.session!.bodies[world]!.sees) : []
  layer.value!.style.opacity = String(1 - colorShare)
  for (const { id, x, y } of labels) {
    let name = names.get(id)
    if (!name) {
      name = Object.assign(document.createElement('span'), { className: 'zone-name', textContent: id })
      names.set(id, name)
      layer.value!.append(name)
    }
    name.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`
  }
  for (const [id, name] of names) name.hidden = !labels.some(label => label.id === id)
}

onMounted(() => {
  stage.setZones(parseInk(getComputedStyle(layer.value!).getPropertyValue('--scene-zone')))
  frames.add(place)
  redraw()
})
onBeforeUnmount(() => {
  frames.delete(place)
  stage.setZones(null)
  redraw()
})
</script>

<template>
  <!-- Ink on paper, whatever is behind: the zones' green of the light theme is seen on black and on white -->
  <div ref="layer" class="zone-names" data-theme="light" aria-hidden="true" />
</template>

<style scoped>
.zone-names { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.zone-names :deep(.zone-name) {
  position: absolute; left: 0; top: 0; padding: 1px 6px; border-radius: var(--radius-s); background: var(--plate);
  color: var(--green); font: var(--medium) var(--text-label)/18px var(--sans); white-space: nowrap;
}
</style>
