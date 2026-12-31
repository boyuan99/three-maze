<script setup lang="ts">
// A drawing of a data sheet (./drawing.ts says what goes where), in ink on the page. A face shows the
// thing's material as it will look on it: its colour, and its image at the size it really has there.
import { computed, useId } from 'vue'
import { DEFAULTS } from '../../../compiler/compileExperiment.ts'
import type { Id } from '../../../experiment/types.ts'
import { useDesigner } from '../context.ts'
import type { Drawing } from './drawing.ts'

const props = withDefaults(defineProps<{
  drawing: Drawing
  /** The material on its faces; null: the default one. */
  material?: Id | null
}>(), { material: null })

const ui = useDesigner()
const id = useId()
const look = computed(() => {
  const { materials, textures } = ui.world.value
  const material = props.material === null ? undefined : materials?.[props.material]
  const texture = material?.texture === undefined ? undefined : textures?.[material.texture]
  return {
    color: material?.color ?? DEFAULTS.color, opacity: material?.opacity ?? DEFAULTS.opacity,
    image: texture?.image ?? null, period: texture?.period ?? null,
  }
})
const url = computed(() => ui.imageUrl(look.value.image))

/** One tile of the image for every face: it repeats from the face's lower left corner, or covers the face once. */
const tiles = computed(() => props.drawing.items.flatMap((item, i) => {
  if (item.kind !== 'face') return []
  const { x, y, height, scale, left, face, upright } = item, [w, h] = look.value.period ?? face
  // A floor drawn lying has its left side on top: a quarter turn puts the image on it as it is seen from above
  const place = upright ? `translate(${x - left} ${y}) rotate(90)` : `translate(${x - left} ${y + height})`
  return [{ id: `${id}-${i}`, width: w * scale, height: h * scale, place }]
}))
</script>

<template>
  <svg
    class="drawing" :width="drawing.width" :height="drawing.height" :viewBox="`0 0 ${drawing.width} ${drawing.height}`" role="img"
    :aria-label="drawing.title"
  >
    <defs v-if="url">
      <pattern
        v-for="tile in tiles" :id="tile.id" :key="tile.id" patternUnits="userSpaceOnUse" :width="tile.width" :height="tile.height"
        :patternTransform="tile.place"
      >
        <image :href="url" :width="tile.width" :height="tile.height" preserveAspectRatio="none" />
      </pattern>
    </defs>
    <template v-for="(item, i) in drawing.items" :key="i">
      <g v-if="item.kind === 'face'" class="face" :opacity="look.opacity">
        <rect
          :x="item.x" :y="item.y" :width="item.width" :height="item.height" :rx="item.round ? item.width / 2 : 0" :fill="look.color"
        />
        <rect
          v-if="url" :x="item.x" :y="item.y" :width="item.width" :height="item.height" :rx="item.round ? item.width / 2 : 0"
          :fill="`url(#${id}-${i})`" class="face__image"
        />
      </g>
      <rect
        v-else-if="item.kind === 'rect'" :x="item.x" :y="item.y" :width="item.width" :height="item.height" :class="`is-${item.look}`"
      />
      <circle v-else-if="item.kind === 'circle'" :cx="item.x" :cy="item.y" :r="item.r" :class="`is-${item.look}`" />
      <path v-else-if="item.kind === 'path'" :d="item.d" :class="`is-${item.look}`" />
      <line v-else-if="item.kind === 'line'" :x1="item.x1" :y1="item.y1" :x2="item.x2" :y2="item.y2" :class="`is-${item.look}`" />
      <text v-else :x="item.x" :y="item.y" :text-anchor="item.anchor" :class="`is-${item.look}`">{{ item.text }}</text>
    </template>
  </svg>
</template>

<style scoped>
.drawing { display: block; max-width: 100%; overflow: visible; }
.face { isolation: isolate; }
.face__image { mix-blend-mode: multiply; }
text { fill: var(--ink-2); font: var(--regular) var(--text-note) var(--mono); }
text.is-word { fill: var(--ink-3); font-family: var(--sans); }
.is-outline { fill: none; stroke: var(--ink); }
.is-body { fill: var(--plate); stroke: var(--ink); }
.is-spot { fill: var(--spawn-field); stroke: var(--yellow); }
.is-floor { fill: var(--wash); stroke: var(--tick); }
.is-zone { fill: var(--zone-field); stroke: var(--green); }
.is-panel { fill: none; stroke: var(--ink); stroke-width: 2; }
.is-break { stroke: var(--ink); stroke-linejoin: round; fill: var(--page); }
.is-dimension { stroke: var(--ink-3); }
.is-extension { stroke: var(--rule-firm); }
.is-tick { stroke: var(--ink); stroke-width: 1.25; }
.is-middle { stroke: var(--tick); }
</style>
