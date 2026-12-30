<script setup lang="ts">
// What the program's own check says of the file of the maze, and what the backend cannot know of that of the experiment: each with its number in the
// plan from above, and its place in the file. Or what the checkers say of an experiment of v1, or of the rig file that is chosen for it.
import Button from '../../ui/parts/Button.vue'
import MarkTag from '../../ui/parts/MarkTag.vue'
import { useControl } from '../control.ts'
import TabTools from '../parts/TabTools.vue'
import { useShelf } from './shelf.ts'

const control = useControl(), { problems, maze, entry, rig } = control.rest, { edit, hasFile, showFile } = useShelf()
</script>

<template>
  <TabTools>
    <Button v-if="hasFile(maze)" icon="arrow-square-out" data-key="designer problems" @click="edit(maze)">Edit in the designer</Button>
    <Button v-else-if="entry?.design && !entry.problem" icon="folder-open" data-key="rig file" @click="showFile(rig.now.value!.path)">Show the rig file</Button>
    <Button v-else-if="entry?.design?.content" icon="arrow-square-out" data-key="designer problems" @click="control.openDesigner(entry.design.path)">Edit in the designer</Button>
  </TabTools>
  <ol class="problems scroll">
    <li v-for="({ message, pointer }, i) in problems" :key="i"><MarkTag :number="i + 1" :severity="maze ? 'warning' : 'error'" /><span class="message">{{ message }}</span><span class="mono">{{ pointer || 'the whole file' }}</span></li>
  </ol>
</template>

<style scoped>
.problems { flex: 1; min-height: 0; padding: 0 var(--edge); }
.problems li { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; align-items: baseline; gap: 4px 12px; padding: 8px 0; border-bottom: 1px solid var(--rule); color: var(--ink-2); line-height: 19px; }
.message { max-width: 96ch; text-wrap: pretty; }
.problems .mono { color: var(--ink-3); }
</style>
