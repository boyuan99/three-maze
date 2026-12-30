<script setup lang="ts">
// The still picture of a maze, or of a world of an experiment of v1: as the animal sees it at the start, or from above with its lengths. At rest it
// is that of the choice, and that of the session while it starts, when that has failed, and in the summary of one of which only the record is left
// (session/SessionPlate.vue).
import { computed } from 'vue'
import type { SessionStatus } from '../../console/sessionLink.js'
import Picker from '../../ui/parts/Picker.vue'
import Words from '../../ui/parts/Words.vue'
import { useControl } from '../control.ts'
import Picture from '../parts/Picture.vue'
import PressButton from '../parts/PressButton.vue'
import MazePlan from './MazePlan.vue'
import { drawableOf, drawableOfWorld, usePicture } from './pictures.ts'
import { useShelf } from './shelf.ts'
import WorldPlan from './WorldPlan.vue'

const props = withDefaults(defineProps<{
  /** By its name; null if there is none */
  maze: string | null
  /** With which it starts: they say where water is given */
  settings?: SessionStatus['settings']
}>(), { settings: () => [] })
const { view, session, entry, rest } = useControl(), { importMaze, openFolder } = useShelf()
const PICTURES = [{ value: 'view', label: 'What the animal sees', tip: 'At the start' }, { value: 'above', label: 'From above' }] as const

/** Of a session the entry that was started: a status names the maze of the experiment, which is not that of a pair */
const id = computed(() => session.value ? entry.value : rest.entry.value?.id)
const its = computed(() => rest.mazeOf({ entry: id.value, name: props.maze })), design = computed(() => rest.drawingOf(id.value)), world = computed(() => rest.worldOf(id.value))
const worlds = computed(() => (rest.entry.value?.design?.worlds ?? []).map(name => ({ value: name, label: name, ...name === rest.entry.value!.design!.initialWorld && { hint: 'it starts here' } })))
/** The eye is as high as the rig file says: a picture that is drawn before that is known would be drawn twice */
const { picture, isDrawing } = usePicture(rest.pictures, () => design.value ? rest.rig.now.value === undefined ? null : drawableOfWorld(design.value, world.value, rest.rig.now.value?.picture?.eyeHeight)
  : its.value && drawableOf(its.value))
const name = computed(() => design.value ? world.value : its.value?.name)
const isAbove = computed(() => view.picture === 'above' && !!(design.value || its.value?.config))

const missing = computed(() => {
  if (rest.entry.value?.design && !session.value) return rest.entry.value.design.content === null ? 'Its file cannot be read' : 'It cannot be shown before its file is mended'
  if (session.value) return props.maze ? `${props.maze} is not on the list any more` : 'Nobody knows how it looked'
  return props.maze ? `${props.maze}.json is not in public\\mazes` : 'Its file names no maze'
})
</script>

<template>
  <Picture v-if="design || its" :kind="isAbove ? 'plan' : 'picture'" :aria-busy="(!isAbove && isDrawing) || undefined">
    <WorldPlan v-if="isAbove && design" :design="design" :world="world" />
    <MazePlan v-else-if="isAbove && its" :maze="its" :settings="settings" :problems="session ? [] : rest.problems.value" />
    <img v-else-if="picture" :src="picture" :alt="`${name} as the animal sees it at the start`" draggable="false">
    <p v-else-if="picture === null" class="none-yet" data-theme="dark">There is no picture of it</p>
    <template #caption>
      <Words :value="view.picture" :options="PICTURES" label="The picture" @change="view.picture = $event" />
      <Picker v-if="design && !session && worlds.length > 1" :value="world" :options="worlds" label="World" data-key="world" data-keeps-focus @change="view.world = { entry: design!.id, name: $event }" />
    </template>
  </Picture>
  <Picture v-else kind="empty">
    <p>{{ missing }}</p>
    <span v-if="!session && !rest.entry.value?.design" class="acts">
      <PressButton label="Import a maze for it" kind="line" icon="arrow-square-in" data-key="import for it" @press="importMaze(rest.entry.value?.file)" />
      <PressButton label="Open the folder" kind="line" icon="folder-open" data-key="folder mazes" @press="openFolder('mazes')" />
    </span>
  </Picture>
</template>

<style scoped>
.acts { display: flex; gap: 8px; }
.none-yet { display: grid; place-items: center; height: 100%; color: var(--ink-3); }
</style>
