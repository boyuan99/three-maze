<script setup lang="ts">
// The legend explains the drawing and switches its layers: press a line to hide or show what it names.
// On a small plate it would cover the drawing it explains: there only its signs stand at the edge, and
// the names come while the pointer or the keyboard is at them.
import { computed } from 'vue'
import type { Overlay } from '../../app/workbench.ts'
import { fromCm } from '../../../compiler/units.ts'
import { formatNumber } from '../../../ui/numbers.ts'
import { SMALL_PLATE } from '../../viewport/framing.ts'
import { useDesigner } from '../context.ts'
import { useOneStop } from '../../../ui/parts/oneStop.ts'
import { useSize } from '../size.ts'

const { bench, file, pitch } = useDesigner()
/** The scene has no scale bar: its strong lines say how large things are. */
const gridPitch = computed(() => {
  const { length: unit } = file.value.units
  return pitch.value ? `${formatNumber(fromCm(pitch.value, unit), 3)} ${unit}` : ''
})
const { box: legend, stop, onFocus, onKey } = useOneStop()
const plate = useSize(computed(() => legend.value?.parentElement ?? null))
/** What fills the plate stays clear of the legend: legendOn() there knows its size. */
const isSmall = computed(() => plate.value.width < SMALL_PLATE.width || plate.value.height < SMALL_PLATE.height)
/** Above it is the view cube: on a low plate its signs stand in two columns, also with their names. */
const isLow = computed(() => plate.value.height < SMALL_PLATE.low)
const LAYERS: Array<{ id: Overlay, name: string, glyph: string }> = [
  { id: 'grid', name: 'Grid', glyph: '<path d="M1 11 8 1M7 11 14 1M13 11 20 1M0 3.5h22M0 8.5h22" stroke="var(--tick)"/>' },
  { id: 'zones', name: 'Zones', glyph: '<rect x="1.5" y=".5" width="19" height="11" fill="var(--zone-field)" stroke="var(--green)"/>' },
  { id: 'spawns', name: 'Spawn points', glyph: '<path d="M2 6h14M12 2.5 18.5 6 12 9.5z" fill="var(--spawn-field)" stroke="var(--yellow)"/>' },
  { id: 'lights', name: 'Lights', glyph: '<circle cx="11" cy="6" r="2.5" stroke="var(--yellow)"/><path d="M11 .5v1.5M11 10v1.5M5 6h1.8M15.2 6H17M6.8 1.8l1.2 1.2M14 9l1.2 1.2M15.2 1.8 14 3M8 9l-1.2 1.2" stroke="var(--yellow)"/>' },
  { id: 'labels', name: 'Names', glyph: '<path d="M2 11 9 4" stroke="var(--tick)"/><path d="M10 4h10" stroke="var(--ink-2)" stroke-width="2"/>' },
  { id: 'dimensions', name: 'Lengths', glyph: '<path d="M1 6.5h20M4 3.5l-6 6M24 3.5l-6 6" stroke="var(--blue)"/>' },
  { id: 'colliders', name: 'Collisions', glyph: '<rect x="1.5" y=".5" width="19" height="11" stroke="var(--red)" stroke-dasharray="3 2.5"/>' },
  { id: 'walkable', name: 'Walkable area', glyph: '<rect x="1.5" y=".5" width="19" height="11" fill="var(--blue-wash)" stroke="var(--blue)" stroke-dasharray="3 2.5"/>' },
]
</script>

<template>
  <div ref="legend" class="legend" :class="{ 'is-small': isSmall, 'is-low': isLow }" role="toolbar" aria-orientation="vertical" aria-label="Layers" @focusin="onFocus" @keydown="onKey">
    <button v-for="(layer, i) in LAYERS" :key="layer.id" type="button" :tabindex="i === stop ? 0 : -1" class="layer" :class="{ 'is-off': !bench.overlays[layer.id] }" :aria-pressed="bench.overlays[layer.id]" @click="bench.overlays[layer.id] = !bench.overlays[layer.id]">
      <!-- eslint-disable-next-line vue/no-v-html : the glyphs above -->
      <svg viewBox="0 0 22 12" fill="none" aria-hidden="true" v-html="layer.glyph" /><span class="layer__name">{{ layer.name }}<b v-if="layer.id === 'grid' && bench.overlays.grid">{{ gridPitch }}</b></span>
    </button>
  </div>
</template>

<style scoped>
.legend { position: absolute; right: 12px; bottom: 8px; padding: 4px; background: var(--plate); border-radius: var(--radius-m); }
.layer { display: flex; align-items: center; gap: 10px; width: 100%; height: 21px; padding: 0 8px; border-radius: var(--radius-s); font-size: var(--text-label); color: var(--ink-2); white-space: nowrap; }
.layer:hover { background: var(--wash); }
.layer b { margin-left: 6px; font: var(--regular) var(--text-note)/20px var(--mono); }
.layer svg { width: 22px; height: 12px; flex: none; overflow: visible; }
.layer.is-off { color: var(--ink-3); }
.layer.is-off svg { opacity: 0.7; filter: grayscale(1); }
.is-small:not(:hover, :focus-within) .layer__name { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.is-low { display: grid; grid-template-columns: auto auto; }
</style>
