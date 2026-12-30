<script setup lang="ts">
// The ready-made designs as plates: a large picture, the title, one sentence, and how many worlds it
// has. Pictures are loaded when they come near the window. A press chooses one, Enter opens it, the
// arrow keys go from plate to plate.
import { ref } from 'vue'
import type { GalleryEntry } from '../../gallery/index.ts'
import { useDesigner } from '../context.ts'
import { LOOKS, sizeText, worldsText } from './designs.ts'
import type { DesignLook } from './designs.ts'
import { usePlateKeys } from './move.ts'
import { vWhole } from '../../../ui/whole.ts'

const props = defineProps<{
  designs: readonly GalleryEntry[]
  chosen: string | null
  look: DesignLook
}>()
const emit = defineEmits<{ choose: [id: string], open: [id: string] }>()

const { theme } = useDesigner()
const box = ref<HTMLElement | null>(null)
const { at, tabindex, onKey } = usePlateKeys(box, {
  ids: () => props.designs.map(({ id }) => id), chosen: () => props.chosen,
  choose: id => emit('choose', id), enter: id => emit('open', id),
})
const there = ref(new Set<string>())
const broken = ref(new Set<string>())
</script>

<template>
  <div ref="box" class="designs" :class="{ 'is-dark': theme === 'dark' }" role="group" aria-label="Ready-made designs">
    <button
      v-for="design in designs" :key="design.id" type="button" :data-id="design.id" :aria-pressed="design.id === chosen"
      class="design" :class="{ 'is-chosen': design.id === chosen }" :tabindex="tabindex(design.id)"
      @click="at = design.id; emit('choose', design.id)" @keydown="onKey($event, design.id)"
    >
      <span class="design__frame">
        <!-- Without a picture the plan stands in for it -->
        <img v-if="broken.has(design[look]) && design.plan" :src="design.plan" alt="" draggable="false" class="design__plan">
        <img
          v-for="{ value: kind } in LOOKS" v-show="!broken.has(design[kind])" :key="kind"
          :src="design[kind]" alt="" loading="lazy" decoding="async" draggable="false"
          class="design__picture" :class="{ 'is-shown': kind === look && there.has(design[kind]) }"
          @load="there.add(design[kind])" @error="broken.add(design[kind])"
        >
      </span>
      <span v-whole class="design__title clip">{{ design.title }}</span>
      <span v-whole class="design__lead">{{ design.lead }}</span>
      <span class="design__facts">
        <span class="design__size">{{ sizeText(design.size) }}</span>
        <span v-if="design.worlds > 1" class="design__worlds">{{ worldsText(design) }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
/* Pictures, titles, sentences and facts each stand on one line across a row of plates */
.designs {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--plate-width, 280px)), 1fr)); gap: 0 32px;
}
.design {
  display: grid; grid-row: span 4; grid-template: subgrid / minmax(0, 1fr); align-content: start; min-width: 0;
  padding-bottom: 36px; scroll-margin: 60px 0 16px; /* clear of the titles that stay at the edges */
}
.design:focus-visible { outline: none; }
.design:focus-visible .design__frame { outline: 2px solid var(--blue); outline-offset: 4px; }
.design.is-chosen:focus-visible .design__frame { outline: none; }
.design__frame {
  position: relative; display: block; overflow: hidden; aspect-ratio: 16 / 10; border-radius: var(--radius-s);
  background: var(--wash); box-shadow: 0 0 0 1px var(--rule); transition: box-shadow var(--quick) var(--ease);
}
.design:hover .design__frame { box-shadow: 0 0 0 1px var(--tick); }
.design.is-chosen .design__frame { box-shadow: 0 0 0 2px var(--plate), 0 0 0 4px var(--blue); }
.design__picture {
  position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0;
  transition: opacity var(--slow) var(--ease);
}
.design__picture.is-shown { opacity: 1; }
.design__plan { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
/* The plan is a sheet of white paper */
.is-dark .design__plan { filter: invert(1) hue-rotate(180deg); }
.design__title {
  display: block; margin-top: 12px; font-size: var(--text-lead); font-weight: var(--medium); line-height: 22px;
  letter-spacing: -0.005em; color: var(--ink);
}
.design.is-chosen .design__title { color: var(--blue); }
.design__lead {
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; line-height: 19px; text-wrap: pretty;
  color: var(--ink-3);
}
/* The rule between the two is cut off with the edge where the second one begins a line of its own */
.design__facts {
  display: flex; flex-wrap: wrap; margin: 4px 0 0 -9px; clip-path: inset(0 0 0 9px); font-size: var(--text-label);
  line-height: 18px; color: var(--ink-3);
}
.design__size, .design__worlds { position: relative; padding: 0 8px 0 9px; }
.design__size { font: var(--regular) var(--text-note)/18px var(--mono); }
.design__worlds::before { content: ''; position: absolute; left: 0; top: 5px; width: 1px; height: 9px; background: var(--rule-firm); }
</style>
