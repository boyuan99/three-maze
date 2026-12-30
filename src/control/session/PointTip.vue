<script setup lang="ts">
// Words at a mark of a drawing, which has no element of its own that could have a tooltip: they look as one, and come and go at once.
import { nextTick, ref, watch } from 'vue'
import { placePanel } from '../../ui/place.ts'

export interface At { left: number, top: number, width?: number, height?: number }
const props = defineProps<{ text: string, at: At }>()
const tip = ref<HTMLElement | null>(null), style = ref<Record<string, string>>({ visibility: 'hidden' })
watch(() => [props.text, props.at.left, props.at.top], async () => {
  await nextTick()
  if (!tip.value) return
  const { left: x, top: y, width = 0, height = 0 } = props.at // of a DOMRect, too, which cannot be spread
  const { left, top } = placePanel({ left: x, top: y, width, height }, { width: tip.value.offsetWidth, height: tip.value.offsetHeight }, { width: innerWidth, height: innerHeight }, { side: 'top', align: 'center', gap: 6 })
  style.value = { left: `${left}px`, top: `${top}px` }
}, { immediate: true })
</script>

<template>
  <Teleport to=".notebook"><div ref="tip" class="tip still" role="tooltip" :style="style">{{ text }}</div></Teleport>
</template>

<style scoped>
.still { animation: none; }
</style>
