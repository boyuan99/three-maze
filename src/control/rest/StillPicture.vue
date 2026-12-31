<script setup lang="ts">
// The still picture on the page of the control window: at rest that of the choice, and that of the session while it starts and when that has failed
// (session/SessionPlate.vue).
import { computed } from 'vue'
import type { SessionStatus } from '../../console/sessionLink.js'
import Picker from '../../ui/parts/Picker.vue'
import { useControl } from '../control.ts'
import PressButton from '../parts/PressButton.vue'
import MazePicture from './MazePicture.vue'
import { drawableOf, drawableOfWorld } from './pictures.ts'
import { useShelf } from './shelf.ts'

const props = withDefaults(defineProps<{
  /** By its name; null if there is none */
  maze: string | null
  /** With which it starts: they say where water is given */
  settings?: SessionStatus['settings']
}>(), { settings: () => [] })
const { view, session, entry, rest } = useControl(), { importMaze, openFolder } = useShelf()

/** Of a session the entry that was started: a status names the maze of the experiment, which is not that of a pair */
const id = computed(() => session.value ? entry.value : rest.entry.value?.id)
const its = computed(() => rest.mazeOf({ entry: id.value, name: props.maze })), design = computed(() => rest.drawingOf(id.value)), world = computed(() => design.value ? rest.worldOf(id.value) : '')
const worlds = computed(() => (rest.entry.value?.design?.worlds ?? []).map(name => ({ value: name, label: name, ...name === rest.entry.value!.design!.initialWorld && { hint: 'it starts here' } })))
/** The eye is as high as the rig file says: a picture that is drawn before that is known would be drawn twice */
const drawable = computed(() => design.value ? rest.rig.now.value === undefined ? null : drawableOfWorld(design.value, world.value, rest.rig.now.value?.picture?.eyeHeight) : its.value && drawableOf(its.value))

const missing = computed(() => {
  if (rest.entry.value?.design && !session.value) return rest.entry.value.design.content === null ? 'Its file cannot be read' : 'It cannot be shown before its file is mended'
  if (session.value) return props.maze ? `${props.maze} is not on the list any more` : 'Nobody knows how it looked'
  return props.maze ? `${props.maze}.json is not in public\\mazes` : 'Its file names no maze'
})
</script>

<template>
  <MazePicture :design="design" :world="world" :maze="its" :drawable="drawable" :pictures="rest.pictures" :settings="settings" :problems="session ? [] : rest.problems.value">
    <template #caption>
      <Picker v-if="design && !session && worlds.length > 1" :value="world" :options="worlds" label="World" data-key="world" data-keeps-focus @change="view.world = { entry: design!.id, name: $event }" />
    </template>
    <template #missing>
      <p>{{ missing }}</p>
      <span v-if="!session && !rest.entry.value?.design" class="acts">
        <PressButton label="Import a maze for it" kind="line" icon="arrow-square-in" data-key="import for it" @press="importMaze(rest.entry.value?.file)" />
        <PressButton label="Open the folder" kind="line" icon="folder-open" data-key="folder mazes" @press="openFolder('mazes')" />
      </span>
    </template>
  </MazePicture>
</template>

<style scoped>
.acts { display: flex; gap: 8px; }
</style>
