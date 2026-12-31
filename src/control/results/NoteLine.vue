<script setup lang="ts">
// What somebody has written of a session that is over, below the way to its data: it stands in the list of the sessions, and can be written there, too.
// And which name the animal had at the start, if somebody has corrected it since: no file is changed for that. As long as there is none of it this line is
// not there, and the way to write a note stands beside the data (FileLine.vue).
import { ref } from 'vue'
import type { SessionRecord } from '../../console/records.ts'
import Button from '../../ui/parts/Button.vue'
import TextInput from '../../ui/parts/TextInput.vue'
import RuledLine from '../parts/RuledLine.vue'
import { LONGEST_NOTE } from '../rest/sessions.ts'
import { useShown } from '../session/shown.ts'

const props = defineProps<{ record: SessionRecord, /** With the field open: there is no note yet, and somebody wants to write one */ begins: boolean }>()
/** Nothing was written after all */
const emit = defineEmits<{ nothing: [] }>()
const { tell } = useShown(), isTyping = ref(props.begins), trouble = ref('')
/** Another session may be shown while somebody still types: what stands in the field is kept with this one */
const { sessionId } = props.record
/** What was typed last is on its way to the disk */
let typed = '', keeping = Promise.resolve('')
async function say(text: string): Promise<string> {
  const why = await window.electron?.sayInResults?.(sessionId, text)
  return why === false || why === undefined ? `\u201c${text}\u201d is not kept: the main window does not answer.` : why
}
function keep(text: string): void { [typed, keeping] = [text.trim(), say(text)] }
async function done(): Promise<void> {
  const why = await keeping
  keeping = Promise.resolve('')
  if (props.record.sessionId !== sessionId) return why ? tell(why) : undefined
  trouble.value = why
  isTyping.value = false
  if (!why && !typed && !props.record.note) emit('nothing')
}
function write(): void {
  trouble.value = ''
  isTyping.value = true
}
</script>

<template>
  <RuledLine kind="note" label="Note" title="Note">
    <TextInput v-if="isTyping" :value="record.note ?? ''" label="Note" placeholder="Enter keeps it, Escape leaves it as it was" :longest="LONGEST_NOTE" autofocus @change="keep" @done="done" />
    <template v-else>
      <p v-if="trouble" class="is-warned" role="alert">{{ trouble }}</p><p v-else-if="record.note" class="text" data-key="note-text">{{ record.note }}</p>
      <span class="push" /><Button icon="note" data-key="write-note" @click="write">{{ record.note ? 'Change it' : 'Write a note' }}</Button>
    </template>
    <template v-if="record.animalAtStart !== undefined" #more>
      {{ record.animalAtStart === null ? 'At the start nobody has said which animal it was' : `At the start the animal was called ${record.animalAtStart}` }}. The files of the session are as they were.
    </template>
  </RuledLine>
</template>

<style scoped>
/* All of it can be read here */
.text { min-width: 0; padding: 6px 0; color: var(--ink); user-select: text; overflow-wrap: anywhere; }
</style>
