<script setup lang="ts">
// A pattern on the walls of a corridor, 100 cm long, 10 cm wide and high, as the animal in its middle
// sees it (./corridor.ts), sharp or as far as the animal's eye resolves it, as wide as there is room.
// Under the picture a ruler says how far ahead what one sees there is; on its left side it marks how far
// the pattern is resolved.
import { computed, ref, useTemplateRef, watchPostEffect } from 'vue'
import type { Color } from '../../../experiment/types.ts'
import { lightOf } from '../../generators/color.ts'
import type { PatternSpec } from '../../generators/index.ts'
import { DEFAULT_RIG } from '../../analysis/index.ts'
import Words from '../../../ui/parts/Words.vue'
import { usePixelRatio, useSize } from '../size.ts'
import { useAnimal } from './animal.ts'
import { columnOf, drawCorridor } from './corridor.ts'
import { distance, finenessOf, placeById, resolvedUpTo, SPECIES, speciesById } from './seen.ts'
import type { Species } from './seen.ts'
import { showOn, tileFor } from './tiles.ts'
import type { Tile } from './tiles.ts'

const props = withDefaults(defineProps<{
  /** What is on the walls: a pattern, or any tile of a picture. */
  spec?: PatternSpec | null
  tile?: Tile | null
  /** What is seen over the walls, and the floor. */
  sky?: Color
  floor?: Color
  /** A field is being dragged. */
  quick?: boolean
}>(), { spec: null, tile: null, sky: '#000000', floor: '#6f6f6f' })

/** cm */
const [LENGTH, HALF, HIGH] = [100, 5, 10]
const animal = useAnimal()
const species = computed(() => speciesById(animal.species))
const limit = computed(() => {
  const fine = props.spec && finenessOf(props.spec)
  return fine && resolvedUpTo(fine, placeById('side'), species.value.acuity)
})
const seen = ref(false)
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const size = useSize(useTemplateRef<HTMLElement>('box')), ratio = usePixelRatio()
const width = computed(() => size.value.width), height = computed(() => Math.round(0.324 * width.value))

watchPostEffect(() => {
  // For the first time as soon as it is known how much room there is
  if (!canvas.value || !width.value) return
  // A blurred picture has no fine detail to lose, and one that is being changed must keep up
  const scale = seen.value ? 0.5 : props.quick ? 1 : ratio.value
  const w = Math.round(width.value * scale), h = Math.round(height.value * scale)
  const tile = props.tile ?? tileFor(props.spec!, seen.value || props.quick ? 12 : 40, props.quick)
  showOn(canvas.value, drawCorridor({
    tile, width: w, height: h, halfWidth: HALF, wallHeight: HIGH, length: LENGTH, eye: DEFAULT_RIG.eyeHeight,
    floor: lightOf(props.floor), sky: lightOf(props.sky), acuity: seen.value ? species.value.acuity : 0,
  }), w, h)
})

const LOOKS = [
  { value: 'sharp', label: 'Sharp', tip: 'As the display shows it' },
  ...SPECIES.map(s => ({
    value: s.id, label: `As a ${s.name} resolves it`,
    tip: `Blurred until bars at the limit of its acuity, ${s.acuity} cycles per degree, are gone. Colours stay as they are.`,
  })),
]
function setLook(look: string): void {
  seen.value = look !== 'sharp'
  if (seen.value) animal.species = look as Species['id']
}

const middle = computed(() => width.value / 2)
const at = (cm: number) => columnOf(cm, width.value, HALF)
const ticks = computed(() => [5, 10, 20, 50].filter(cm => at(cm) < middle.value - 6)
  .map(cm => ({ cm, x: Math.round(middle.value + at(cm)) + 0.5 })))
/** From the left edge to where the pattern melts into grey. */
const reach = computed(() => {
  if (limit.value === null) return null
  const x = Math.round(middle.value - at(Math.max(4, limit.value))) + 0.5
  const far = limit.value > LENGTH ? 'over the whole length' : `up to ${distance(limit.value)} ahead`
  return { x, words: `A ${species.value.name} resolves it ${far}` }
})
const unresolved = computed(() => props.spec?.kind === 'plain' ? 'Nothing to resolve: one colour'
  : `Too fine for a ${species.value.name}, even beside it`)
</script>

<template>
  <figure ref="box" class="corridor">
    <figcaption class="corridor__head">
      <span class="quiet clip">In a corridor 10 cm wide and high</span>
      <Words :value="seen ? species.id : 'sharp'" :options="LOOKS" label="How it is drawn" @change="setLook" />
    </figcaption>
    <canvas
      ref="canvas" class="corridor__picture" :style="{ width: `${width}px`, height: `${height}px` }" role="img"
      aria-label="The pattern on the walls of a corridor"
    />
    <svg :width="width" height="26" aria-hidden="true">
      <template v-if="reach">
        <path :d="`M0.5 4.5H${reach.x}M${reach.x} 0.5v8`" class="reach" />
        <text x="0" y="22" class="word">{{ reach.words }}</text>
      </template>
      <text v-else-if="spec" x="0" y="22" class="word">{{ unresolved }}</text>
      <path :d="`M${middle + at(LENGTH)} 0.5H${width}${ticks.map(t => `M${t.x} 0.5v5`).join('')}`" class="ruler" />
      <text v-for="t in ticks" :key="t.cm" :x="t.x" y="17" text-anchor="middle">{{ t.cm }}</text>
      <text :x="width" y="17" text-anchor="end" class="word is-quiet">cm ahead</text>
    </svg>
  </figure>
</template>

<style scoped>
.corridor__head {
  display: flex; align-items: center; justify-content: space-between; gap: 16px; height: 26px; margin-bottom: 4px;
  font-size: var(--text-label); white-space: nowrap;
}
.corridor__head > :last-child { margin-right: -8px; }
.corridor__picture { display: block; box-shadow: 0 0 0 1px var(--swatch-edge); }
svg { display: block; margin-top: 3px; overflow: visible; }
path { fill: none; }
.ruler { stroke: var(--tick); }
.reach { stroke: var(--ink); stroke-width: 1.5; }
text { font: var(--regular) var(--text-note)/1 var(--mono); fill: var(--ink-3); }
.word { font-family: var(--sans); font-size: var(--text-label); fill: var(--ink-2); }
.word.is-quiet { fill: var(--ink-3); }
</style>
