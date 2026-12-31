<script setup lang="ts">
// The mazes one can build, as plans at one common scale, so that a glance compares their sizes; the
// long track lies across two columns. A press chooses one, the arrow keys go from plate to plate, and
// Enter is for making the one they are at.
import { computed, ref, watch } from 'vue'
import { usePlates } from './atlas.ts'
import { usePlateKeys } from './move.ts'
import { drawAtlas, isWide } from './plans.ts'
import type { Atlas } from './plans.ts'
import { useSize } from '../size.ts'
import { vWhole } from '../../../ui/whole.ts'

const props = defineProps<{
  chosen: string | null
  /** The highest a plan may be, px. */
  most: number
  /** What is chosen shows beside the plates: the arrow keys choose as they go. */
  follow?: boolean
}>()
const emit = defineEmits<{ choose: [id: string], make: [id: string], scale: [bar: Atlas['bar']] }>()

const plates = usePlates('maze')
const box = ref<HTMLElement | null>(null)
const size = useSize(box)
const width = computed(() => size.value.width)

/** Six, four or three columns: the long track takes two, so the eleven mazes fill whole rows. */
const columns = computed(() => width.value >= 960 ? 6 : width.value >= 520 ? 4 : 3)
const gap = computed(() => width.value >= 1100 ? 40 : 28)
const column = computed(() => (width.value - (columns.value - 1) * gap.value) / columns.value)
const atlas = computed(() =>
  width.value > 100 && plates.value.length ? drawAtlas(plates.value, column.value, gap.value, props.most) : null)
const measures = computed(() => ({
  '--columns': columns.value, '--gap': `${gap.value}px`,
  '--inset': `${atlas.value?.inset ?? 0}px`, '--plan': `${atlas.value?.height ?? 160}px`,
}))
watch(atlas, (now) => { if (now) emit('scale', now.bar) }, { immediate: true })

const { at, tabindex, onKey } = usePlateKeys(box, {
  ids: () => plates.value.map(({ id }) => id), chosen: () => props.chosen,
  choose: (id) => { if (props.follow) emit('choose', id) }, enter: id => emit('make', id),
})
</script>

<template>
  <div ref="box" class="mazes" :style="measures" role="group" aria-label="Mazes to build">
    <template v-if="atlas">
      <button
        v-for="plate in plates" :key="plate.id" type="button" :data-id="plate.id" :aria-pressed="plate.id === chosen"
        class="maze" :class="{ 'is-wide': isWide(plate), 'is-chosen': plate.id === chosen }" :tabindex="tabindex(plate.id)"
        @click="at = plate.id; emit('choose', plate.id)" @keydown="onKey($event, plate.id)"
      >
        <!-- Its name and size are read out from the text below: the picture was given more room than the maze has -->
        <!-- eslint-disable-next-line vue/no-v-html : planSvg() escapes the names in it -->
        <span class="maze__plan" aria-hidden="true" v-html="atlas.pictures[plate.id]" />
        <span class="maze__title">{{ plate.generator.title }}</span>
        <span v-whole class="maze__size clip">{{ plate.size }}</span>
      </button>
    </template>
  </div>
</template>

<style scoped>
.mazes {
  display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); gap: 28px var(--gap);
  min-height: calc(2 * var(--plan) + 120px); align-content: start; align-items: start;
}
.maze {
  position: relative; display: block; min-width: 0; border-radius: var(--radius-s); color: var(--ink-3);
  scroll-margin: 60px 0 16px; /* clear of the title that stays at the edge */
}
.maze:focus-visible { outline-offset: 8px; }
.maze.is-wide { grid-column: span 2; }
.maze__plan { position: relative; display: block; height: var(--plan); margin: 0 calc(-1 * var(--inset)); }
.maze__plan :deep(svg) { display: block; }
.maze__plan :deep(path), .maze__plan :deep(line) { transition: fill var(--quick) var(--ease), stroke var(--quick) var(--ease); }
.maze__title { display: block; margin-top: 10px; font-weight: var(--medium); line-height: 20px; color: var(--ink); }
.maze__size { display: block; font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-3); }
/* Under the pointer only the title is blue, as a link is; the plan of the chosen one is blue, too */
.maze:hover .maze__title { color: var(--blue); }
.maze.is-chosen { --ink-2: var(--blue); }
.maze.is-chosen .maze__title, .maze.is-chosen .maze__size { color: var(--blue); }
</style>
