<script setup lang="ts">
// A small picture of what a material looks like: its texture's image, or its colour. Seen on paper,
// without the lights of the world.
import { computed } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { useDesigner } from '../context.ts'

const props = withDefaults(defineProps<{
  /** A material of the world being edited; null: the default one, which is drawn plain white. */
  material: Id | null
  size?: number
}>(), { size: 14 })

const ui = useDesigner()
const material = computed(() => props.material === null ? undefined : ui.world.value.materials?.[props.material])
const image = computed(() => {
  const name = material.value?.texture
  return name === undefined ? null : ui.world.value.textures?.[name]?.image ?? null
})
const url = computed(() => ui.imageUrl(image.value))
const isBroken = computed(() => {
  void ui.assetsVersion.value
  return image.value !== null && url.value === null && ui.model.assets.failures.has(image.value)
})
const style = computed(() => ({
  width: `${props.size}px`, height: `${props.size}px`,
  ...isBroken.value ? {} : { opacity: material.value?.opacity ?? 1, backgroundColor: material.value?.color ?? '#ffffff' },
  ...url.value ? { backgroundImage: `url("${url.value}")` } : {},
}))
</script>

<template>
  <span class="swatch" :class="{ 'is-broken': isBroken }" :style="style" />
</template>

<style scoped>
.swatch { display: inline-block; flex: none; border-radius: 2px; background-size: cover; background-position: center; background-blend-mode: multiply; box-shadow: 0 0 0 1px var(--swatch-edge); overflow: hidden; }
.swatch.is-broken { background: var(--red-wash); box-shadow: 0 0 0 1px var(--red); }
</style>
