<script setup lang="ts">
// After the end: where the data are, and what the operator did. A session of v1 is a folder, from which it can be run again. And the way to write a note
// of it, until there is one (NoteLine.vue).
import { computed } from 'vue'
import { handSteps } from '../../console/sums.ts'
import { capital, fileOf, megabytes, plural } from '../../console/words.ts'
import Button from '../../ui/parts/Button.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import FilePath from '../parts/FilePath.vue'
import RuledLine from '../parts/RuledLine.vue'
import { useFiles } from '../session/files.ts'
import { designOf, useShown } from '../session/shown.ts'

defineProps<{ /** Nobody has written a note yet */ asksNote: boolean }>()
const emit = defineEmits<{ write: [] }>()
const { session, scene, size } = useShown(), { show, copy } = useFiles()
const status = computed(() => session.value!.status), file = computed(() => status.value.dataFile ?? ''), folder = computed(() => file.value.slice(0, file.value.length - fileOf(file.value).length))
const steps = computed(() => handSteps(session.value!)?.length), isV1 = computed(() => status.value.isV1 === true)
/** What the file beside that of the data has. Of an earlier session nobody has counted the steps */
const recorded = computed(() => {
  const { animal } = status.value, did = `what you did${steps.value ? `, ${plural(steps.value, 'entry', 'entries')}` : ''}`
  return animal ? `What was said of the animal${steps.value === 0 ? '' : `, and ${did},`}` : `${capital(did)}${steps.value ? ',' : ''}`
})
/** In a narrow window the path has the room */
const noteTip = computed(() => size.value.width < 1200 ? 'Write a note' : null), isShort = computed(() => size.value.width < 900)
/** Of a runtime that has gone in the middle nobody knows how far it had written */
const isWhole = computed(() => session.value!.endedBy !== 'unknown')
/** That of the order of its trials, where every session has one of its own. Of an earlier session only its folder knows it */
const seed = computed(() => designOf(scene.value)?.seed)
const command = computed(() => isV1.value && file.value ? `npm run replay -- "${file.value}"` : '')
</script>

<template>
  <RuledLine kind="file" :label="isV1 ? 'Session folder' : 'Data file'" :title="isV1 ? 'Session folder' : 'Data file'">
    <template v-if="file">
      <p class="path"><FilePath :path="folder" /><b><FilePath :path="fileOf(file)" /></b></p>
      <span v-if="status.dataBytes !== undefined" class="size">{{ megabytes(status.dataBytes) }}</span>
      <span class="push" />
      <Button v-if="asksNote" icon="note" aria-label="Write a note" :tip="noteTip" data-key="write-note" @click="emit('write')">{{ noteTip ? 'Note' : 'Write a note' }}</Button>
      <Button icon="folder-open" aria-label="Show in the folder" :tip="isShort ? 'Show in the folder' : null" data-key="show-file" @click="show(file)">{{ isShort ? 'Show' : 'Show in the folder' }}</Button>
      <Button icon="copy" aria-label="Copy the path" :tip="isShort ? 'Copy the path' : null" data-key="copy-path" @click="copy(file, 'Path')">{{ isShort ? 'Copy' : 'Copy the path' }}</Button>
    </template>
    <template v-else>
      <p class="nothing">Nobody has told of one</p><span class="push" />
      <Button v-if="asksNote" icon="note" aria-label="Write a note" :tip="noteTip" data-key="write-note" @click="emit('write')">{{ noteTip ? 'Note' : 'Write a note' }}</Button>
    </template>
    <template v-if="command" #more>
      <span class="again">
        <template v-if="seed !== undefined">The order of its trials is that of the seed <b class="seed" data-key="seed">{{ seed }}</b>. </template>{{ isWhole ? 'It is closed, and can be copied now.' : 'Its last seconds may be missing.' }} To check it, run it once more in the folder of three-maze:
        <code data-key="replay"><FilePath :path="command" /></code>
        <IconButton icon="copy" label="Copy the command" :size="20" :icon-size="13" data-key="copy-replay" @click="copy(command, 'Command')" />
      </span>
    </template>
    <template v-else-if="status.operatorFile" #more>
      {{ recorded }} is in <button type="button" class="link" data-key="steps-file" @click="show(status.operatorFile)">{{ fileOf(status.operatorFile) }}</button>
    </template>
  </RuledLine>
</template>

<style scoped>
/* One that takes several lines keeps off what stands below it */
.path { min-width: 0; padding: 8px 0; font: var(--regular) var(--text-figure)/18px var(--mono); color: var(--ink-3); user-select: text; overflow-wrap: anywhere; }
.path b { color: var(--ink); }
.size { flex: none; font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-3); }
.nothing { color: var(--ink-3); }
.again code { font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-2); user-select: text; overflow-wrap: anywhere; }
.seed { font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-2); user-select: text; }
.again .icon-button { display: inline-flex; margin: -3px 0 -3px 4px; vertical-align: middle; }
</style>
