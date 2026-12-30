<script setup lang="ts">
// A piece of a surface seen from the front, at a true scale: `perCm` pixels to a cm, its lower left
// corner that of a face, as on a wall. Patterns are drawn from their recipe (./tiles.ts), so that the
// light is right at any size and the picture follows a field that is being dragged; photographs are
// shown by the browser. A tile without a period fills the picture once, as it fills a face.
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watchPostEffect } from 'vue'
import type { Color } from '../../../experiment/types.ts'
import { lightOf } from '../../generators/color.ts'
import { useDesigner } from '../context.ts'
import Icon from '../../../ui/parts/Icon.vue'
import { usePixelRatio } from '../size.ts'
import { isChanging } from './patternEdit.ts'
import type { Look } from './patternEdit.ts'
import { flatView, showOn, tileFor } from './tiles.ts'
import type { Tile } from './tiles.ts'

const props = withDefaults(defineProps<{
  look: Look
  /** The material's own colour, which multiplies. */
  tint?: Color
  opacity?: number
  width: number
  height: number
  perCm: number
  /** Draw only once it comes into view: for long rows of pictures. */
  lazy?: boolean
  /** A field is being dragged: draw fast. By default as long as its own pattern is being changed. */
  quick?: boolean
}>(), { tint: '#ffffff', opacity: 1, quick: undefined })

const ui = useDesigner()
const box = useTemplateRef<HTMLElement>('box')
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const ratio = usePixelRatio()
const inView = ref(!props.lazy)

watchPostEffect(() => {
  const { value: el } = canvas, { look } = props
  if (!el || look.kind !== 'pattern' || !inView.value) return
  const w = Math.round(props.width * ratio.value), h = Math.round(props.height * ratio.value), perCm = props.perCm * ratio.value
  const tile = tileFor(look.spec, perCm, props.quick ?? isChanging(look))
  // What the texture says counts: a tile that fills the face, or a stretched one
  const period: Tile['period'] = look.once ? [w / perCm, h / perCm] : look.stretched ?? tile.period
  showOn(el, flatView({ ...tile, period }, w, h, perCm, lightOf(props.tint)), w, h)
})

const style = computed(() => {
  const { look, perCm, tint } = props
  if (look.kind !== 'image') return look.kind === 'plain' ? { background: look.spec.color } : {}
  const url = ui.imageUrl(look.image)
  if (!url) return {}
  const size = look.period ? look.period.map(cm => `${cm * perCm}px`).join(' ') : '100% 100%'
  return { backgroundColor: tint, backgroundImage: `url("${url}")`, backgroundSize: size }
})

let observer: IntersectionObserver | null = null
onMounted(() => {
  if (!props.lazy) return
  observer = new IntersectionObserver((entries) => {
    if (!entries.some(entry => entry.isIntersecting)) return
    inView.value = true
    observer?.disconnect()
  }, { rootMargin: '120px' })
  observer.observe(box.value!)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <span ref="box" class="surface" :class="`is-${look.kind}`" :style="{ width: `${width}px`, height: `${height}px` }">
    <canvas v-if="look.kind === 'pattern'" ref="canvas" class="surface__fill" :style="{ opacity }" aria-hidden="true" />
    <span v-else-if="look.kind !== 'missing'" class="surface__fill" :style="{ ...style, opacity }" />
    <Icon v-else name="image-broken" :size="Math.min(24, height / 2)" />
  </span>
</template>

<style scoped>
.surface {
  position: relative; display: block; flex: none; overflow: hidden; background: var(--wash); box-shadow: 0 0 0 1px var(--swatch-edge);
}
.surface__fill {
  position: absolute; inset: 0; width: 100%; height: 100%; background-position: left bottom; background-blend-mode: multiply;
}
.surface.is-missing {
  display: grid; place-items: center; background: var(--red-wash); color: var(--red); box-shadow: 0 0 0 1px var(--red);
}
</style>
