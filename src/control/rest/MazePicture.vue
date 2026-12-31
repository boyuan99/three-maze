<script setup lang="ts">
// The still picture of a maze, or of a world of an experiment of v1: as the animal sees it at the start, or from above with its lengths. Which of the two a
// person chooses below it, and that holds for the next one, too.
import { computed } from 'vue'
import type { Maze } from '../../console/entries.ts'
import type { MazeProblem } from '../../console/mazes.ts'
import type { SessionStatus } from '../../console/sessionLink.js'
import Words from '../../ui/parts/Words.vue'
import Picture from '../parts/Picture.vue'
import { useShown } from '../session/shown.ts'
import MazePlan from './MazePlan.vue'
import { usePicture } from './pictures.ts'
import type { Drawable, Drawing, Pictures } from './pictures.ts'
import WorldPlan from './WorldPlan.vue'

const props = withDefaults(defineProps<{
  /** An experiment of v1 with one of its worlds, or a maze. If there is neither, the slot `missing` says why */
  design: Drawing | null
  world: string
  maze: Maze | null
  /** What draws it as the animal sees it; null as long as nobody can */
  drawable: Drawable | null
  pictures: Pictures
  /** With which it starts: they say where water is given */
  settings?: SessionStatus['settings']
  problems?: readonly MazeProblem[]
}>(), { settings: () => [], problems: () => [] })
defineSlots<{ caption?(): unknown, missing(): unknown }>()
const { view } = useShown()
const PICTURES = [{ value: 'view', label: 'What the animal sees', tip: 'At the start' }, { value: 'above', label: 'From above' }] as const

const { picture, isDrawing } = usePicture(props.pictures, () => props.drawable)
const name = computed(() => props.design ? props.world : props.maze?.name), isAbove = computed(() => view.picture === 'above' && !!(props.design || props.maze?.config))
</script>

<template>
  <Picture v-if="design || maze" :kind="isAbove ? 'plan' : 'picture'" :aria-busy="(!isAbove && isDrawing) || undefined">
    <WorldPlan v-if="isAbove && design" :design="design" :world="world" :settings="settings" />
    <MazePlan v-else-if="isAbove && maze" :maze="maze" :settings="settings" :problems="problems" />
    <img v-else-if="picture" :src="picture" :alt="`${name} as the animal sees it at the start`" draggable="false">
    <p v-else-if="picture === null" class="none-yet" data-theme="dark">There is no picture of it</p>
    <template #caption>
      <Words :value="view.picture" :options="PICTURES" label="The picture" @change="view.picture = $event" /><slot name="caption" />
    </template>
  </Picture>
  <Picture v-else kind="empty"><slot name="missing" /></Picture>
</template>

<style scoped>
.none-yet { display: grid; place-items: center; height: 100%; color: var(--ink-3); }
</style>
