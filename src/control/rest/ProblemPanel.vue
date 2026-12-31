<script setup lang="ts">
// What is wrong with what is chosen, in a panel at the words that say so (openProblems() of ../control.ts): what the program's own check says of the file of the maze, and
// what the backend cannot know of that of the experiment, each with its number in the plan from above, and its place in the file. Or what the checkers say of an
// experiment of v1, or of the rig file that is chosen for it.
import Button from '../../ui/parts/Button.vue'
import MarkTag from '../../ui/parts/MarkTag.vue'
import Popover from '../../ui/parts/Popover.vue'
import { useControl } from '../control.ts'
import { useShelf } from './shelf.ts'

const control = useControl(), { problemsAt } = control, { problems, maze, entry, rig } = control.rest, { edit, hasFile, showFile } = useShelf()
</script>

<template>
  <Popover v-if="problemsAt && problems.length" :anchor="problemsAt" label="Problems" @close="problemsAt = null">
    <div class="problems" data-key="problems">
      <ol>
        <li v-for="({ message, pointer }, i) in problems" :key="i"><MarkTag :number="i + 1" :severity="maze ? 'warning' : 'error'" /><span>{{ message }}</span><span class="mono">{{ pointer || 'the whole file' }}</span></li>
      </ol>
      <Button v-if="hasFile(maze)" icon="arrow-square-out" data-key="designer problems" @click="edit(maze)">Edit in the designer</Button>
      <Button v-else-if="entry?.design && !entry.problem" icon="folder-open" data-key="rig file" @click="showFile(rig.now.value!.path)">Show the rig file</Button>
      <Button v-else-if="entry?.design?.content" icon="arrow-square-out" data-key="designer problems" @click="control.openDesigner(entry.design.path)">Edit in the designer</Button>
    </div>
  </Popover>
</template>

<style scoped>
.problems { width: min(620px, calc(100vw - 48px)); padding: 2px 10px 4px; }
.problems li { display: grid; grid-template-columns: 18px minmax(0, 1fr); align-items: baseline; gap: 0 10px; padding: 8px 0; border-bottom: 1px solid var(--rule); color: var(--ink-2); line-height: 19px; text-wrap: pretty; }
.problems li:last-child { border-bottom: 0; }
.problems .mono { grid-column: 2; color: var(--ink-3); overflow-wrap: anywhere; }
.problems .button { margin-left: -9px; }
</style>
