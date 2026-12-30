<script setup lang="ts">
// After the end: where the data are, and what the operator did. A session of v1 is a folder, from which it can be run again.
import { computed } from 'vue'
import { handSteps } from '../../console/sums.ts'
import { fileOf, megabytes, plural } from '../../console/words.ts'
import Button from '../../ui/parts/Button.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import { useControl } from '../control.ts'
import FilePath from '../parts/FilePath.vue'
import RuledLine from '../parts/RuledLine.vue'
import { useFiles } from './files.ts'
import { useMaze } from './maze.ts'
import { designOf } from './scene.ts'

const { session } = useControl(), { show, copy } = useFiles()
const status = computed(() => session.value!.status), file = computed(() => status.value.dataFile ?? ''), folder = computed(() => file.value.slice(0, file.value.length - fileOf(file.value).length))
const steps = computed(() => handSteps(session.value!)?.length), isV1 = computed(() => status.value.isV1 === true)
/** Of a runtime that has gone in the middle nobody knows how far it had written */
const isWhole = computed(() => session.value!.endedBy !== 'unknown')
/** That of the order of its trials, where every session has one of its own. Of an earlier session only its folder knows it */
const { whole } = useMaze(), seed = computed(() => designOf(whole.value)?.seed)
const command = computed(() => isV1.value && file.value ? `npm run replay -- "${file.value}"` : '')
</script>

<template>
  <RuledLine kind="file" :label="isV1 ? 'Session folder' : 'Data file'" :title="isV1 ? 'Session folder' : 'Data file'">
    <template v-if="file">
      <p class="path"><FilePath :path="folder" /><b><FilePath :path="fileOf(file)" /></b></p>
      <span v-if="status.dataBytes !== undefined" class="size">{{ megabytes(status.dataBytes) }}</span>
      <span class="push" />
      <Button icon="folder-open" data-key="show-file" @click="show(file)">Show in the folder</Button><Button icon="copy" data-key="copy-path" @click="copy(file, 'Path')">Copy the path</Button>
    </template>
    <p v-else class="nothing">Nobody has told of one</p>
    <template v-if="command" #more>
      <span class="again">
        <template v-if="seed !== undefined">The order of its trials is that of the seed <b class="seed" data-key="seed">{{ seed }}</b>. </template>{{ isWhole ? 'It is closed, and can be copied now.' : 'Its last seconds may be missing.' }} To check it, run it once more in the folder of three-maze:
        <code data-key="replay"><FilePath :path="command" /></code>
        <IconButton icon="copy" label="Copy the command" :size="20" :icon-size="13" data-key="copy-replay" @click="copy(command, 'Command')" />
      </span>
    </template>
    <template v-else-if="status.operatorFile" #more>
      What you did{{ steps ? `, ${plural(steps, 'entry', 'entries')},` : '' }} is in <button type="button" class="link" data-key="steps-file" @click="show(status.operatorFile)">{{ fileOf(status.operatorFile) }}</button>
    </template>
  </RuledLine>
</template>

<style scoped>
.path { min-width: 0; font: var(--regular) var(--text-figure)/18px var(--mono); color: var(--ink-3); user-select: text; overflow-wrap: anywhere; }
.path b { color: var(--ink); }
.size { flex: none; font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-3); }
.nothing { color: var(--ink-3); }
.again code { font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-2); user-select: text; overflow-wrap: anywhere; }
.seed { font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-2); user-select: text; }
.again .icon-button { display: inline-flex; margin: -3px 0 -3px 4px; vertical-align: middle; }
</style>
