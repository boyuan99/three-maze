<script setup lang="ts">
// Up to which distance an animal resolves a pattern: its cycles per degree at the nearest point, then
// against the distance ahead, in ink as far as the animal's acuity goes and in grey beyond, and the
// same in a sentence whose species and place can be changed (./animal.ts). The numbers are ./seen.ts's.
import { computed, useTemplateRef } from 'vue'
import type { PatternSpec } from '../../generators/index.ts'
import { contrastOf } from '../../generators/index.ts'
import Figure from '../../../ui/parts/Figure.vue'
import Row from '../../../ui/parts/Row.vue'
import { vTip } from '../../../ui/tip.ts'
import { useSize } from '../size.ts'
import { useAnimal } from './animal.ts'
import InlineChoice from './InlineChoice.vue'
import { axisFor, distance, finenessOf, frequencyAt, placeById, PLACES, resolvedUpTo, SPECIES, speciesById } from './seen.ts'
import type { Place } from './seen.ts'

const props = defineProps<{
  /** Not of the kind 'plain', which has nothing to resolve. */
  spec: PatternSpec
  /** Where the things that wear it are met, unless the person says otherwise. */
  usual: Place['id']
}>()

const animal = useAnimal()
const size = useSize(useTemplateRef<HTMLElement>('box'))
const width = computed(() => Math.max(200, size.value.width))

const species = computed(() => speciesById(animal.species))
const place = computed(() => placeById(animal.place ?? props.usual))
const fine = computed(() => finenessOf(props.spec)!)
const limit = computed(() => resolvedUpTo(fine.value, place.value, species.value.acuity))
/** Where the frequency is written out: beside the eye, or 20 cm in front of it. */
const nearest = computed(() => frequencyAt(fine.value, place.value, place.value.id === 'front' ? 20 : 0))
const nearestTip = computed(() => place.value.id === 'front' ? 'Seen from 20 cm away, head-on.'
  : `At the nearest point, ${place.value.near} cm from the eye. Further ahead it is higher: the pattern is seen at a slant.`)
const speciesOptions = SPECIES.map(s => ({ value: s.id, name: s.name, hint: `${s.acuity} cycles/\u00b0` }))
const placeOptions = PLACES.map(p => ({ value: p.id, name: p.name }))

const TOP = 6, BOTTOM = 58.5, HEIGHT = 76
const plot = computed(() => {
  const far = axisFor(limit.value), { acuity } = species.value, most = 3 * acuity
  const right = width.value - 30.5
  const x = (cm: number) => 0.5 + (right - 0.5) * cm / far
  const y = (f: number) => BOTTOM - (BOTTOM - TOP) * f / most
  const at = (cm: number) => frequencyAt(fine.value, place.value, cm)
  const curve = (from: number, to: number) => {
    const points: string[] = []
    for (let i = 0; i <= 80; i++) {
      const cm = from + (to - from) * i / 80, f = at(cm)
      if (f > most) break // it leaves the drawing upwards
      points.push(`${x(cm).toFixed(1)} ${y(f).toFixed(1)}`)
    }
    return points.length > 1 ? `M${points.join('L')}` : ''
  }
  const unit = far >= 100 ? 100 : 1
  const figure = (cm: number) => String(Number((cm / unit).toFixed(cm / unit < 10 ? 1 : 0)))
  const end = limit.value ?? 0
  return {
    right, unit: unit === 100 ? 'm' : 'cm', far: figure(far), limitAt: limit.value === null ? null : x(end), limit: figure(end),
    line: Math.round(y(acuity)) + 0.5, resolved: end > 0 ? curve(0, end) : '', lost: curve(end, far),
    ticks: [0, 1, 2, 3, 4].map(i => Math.round(x(far * i / 4)) + 0.5),
  }
})
/** The end of the sentence; acuity is measured with full contrast, and weaker bars are lost earlier. */
const reach = computed(() => {
  if (limit.value === null) return ''
  const words = `up to ${distance(limit.value)} ${place.value.id === 'front' ? 'away' : 'ahead'}`
  return contrastOf(props.spec) < 0.9 ? `${words}, at full contrast` : words
})
</script>

<template>
  <Row label="Spatial frequency" :tip="nearestTip" open>
    <Figure :value="nearest.toFixed(3)" unit="cycles/&deg;" />
  </Row>
  <figure ref="box" class="curve">
    <svg :width="width" :height="HEIGHT" role="img" :aria-label="`Resolved up to ${limit === null ? 'nowhere' : distance(limit)}`">
      <path :d="`M0.5 ${BOTTOM}H${plot.right}${plot.ticks.map(t => `M${t} ${BOTTOM}v4`).join('')}`" class="axis" />
      <path :d="`M0.5 ${plot.line}H${plot.right}`" class="limit" />
      <text x="0" :y="plot.line - 6" class="word">{{ species.name }} acuity</text>
      <text :x="width" :y="plot.line + 4" text-anchor="end">{{ species.acuity }}</text>
      <path :d="plot.resolved" class="line" />
      <path :d="plot.lost" class="line is-lost" />
      <template v-if="plot.limitAt !== null">
        <path :d="`M${plot.limitAt} ${plot.line + 5}V${BOTTOM}`" class="drop" />
        <circle :cx="plot.limitAt" :cy="plot.line" r="2.5" class="point" />
        <text :x="Math.max(8, plot.limitAt)" :y="BOTTOM + 16" text-anchor="middle" class="strong">{{ plot.limit }}</text>
      </template>
      <text v-if="plot.limitAt === null || plot.limitAt > 24" x="0" :y="BOTTOM + 16">0</text>
      <text :x="plot.right" :y="BOTTOM + 16" text-anchor="end">{{ plot.far }}</text>
      <text :x="plot.right + 5" :y="BOTTOM + 16" class="word">{{ plot.unit }}</text>
      <rect v-tip="species.source" x="0" :y="plot.line - 18" :width="width" height="24" fill="transparent" />
    </svg>
    <figcaption>
      A <InlineChoice
        :value="species.id" :options="speciesOptions" label="Species" :tip="species.source" @change="id => { animal.species = id }"
      />
      {{ limit === null ? `cannot resolve the ${fine.what}` : `resolves the ${fine.what}` }}
      <InlineChoice
        :value="place.id" :options="placeOptions" label="Where it is seen" :tip="place.hint" @change="id => { animal.place = id }"
      />
      {{ reach }}
    </figcaption>
  </figure>
</template>

<style scoped>
.curve { padding: 2px 0 10px; }
.curve svg { display: block; overflow: visible; }
text { font: var(--regular) var(--text-note)/1 var(--mono); fill: var(--ink-2); }
.word { font-family: var(--sans); fill: var(--ink-3); }
.strong { font-weight: var(--medium); fill: var(--ink); }
path { fill: none; }
.axis { stroke: var(--ink-3); }
.limit { stroke: var(--tick); stroke-dasharray: 1 3; }
.drop { stroke: var(--rule-firm); }
.line { stroke: var(--ink); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.line.is-lost { stroke: var(--tick); }
.point { fill: var(--page); stroke: var(--ink); stroke-width: 1.5; }
figcaption { margin-top: 4px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
</style>
