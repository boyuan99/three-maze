<script setup lang="ts">
// The line below the list of the sessions, which so stays where it is: the question before rehearsals are deleted, and what has come of the last step until
// somebody closes it. The keyboard comes to the harmless answer.
import { computed } from 'vue'
import { vWhole } from '../../ui/whole.ts'
import Icon from '../../ui/parts/Icon.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import { useControl } from '../control.ts'
import PressButton from '../parts/PressButton.vue'

const emit = defineEmits<{ discard: [], keep: [], undo: [] }>()
const { rest: { sessions }, focus } = useControl(), { state } = sessions
const asked = computed(() => sessions.recordsOf(state.asked)), isOne = computed(() => asked.value.length === 1)
function onKey(event: KeyboardEvent): void {
  const to = { ArrowLeft: 'discard', ArrowRight: 'keep-rehearsals' }[event.key]
  if (to) void focus(to)
  else if (event.key === 'Escape') emit('keep')
  else return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <p v-if="state.isAtWork" class="foot" role="status" aria-busy="true"><Icon name="trash" :size="15" />The files go to the recycle bin ...</p>
  <div v-else-if="asked.length" class="foot is-asking" role="alertdialog" aria-label="Delete rehearsals" data-key="ask-discard" @keydown="onKey">
    <Icon name="trash" :size="15" /><p v-whole class="clamp"><b>Delete {{ sessions.those(asked) }}?</b> {{ isOne ? 'Its record goes' : 'Their records go' }} for good, and {{ isOne ? 'its' : 'their' }} files go to the recycle bin.</p>
    <span class="push" />
    <PressButton label="Delete" kind="danger" outlined weight="starts" data-key="discard" @press="emit('discard')" />
    <PressButton :label="isOne ? 'Keep it' : 'Keep them'" kind="line" keys="Escape" data-key="keep-rehearsals" @press="emit('keep')" />
  </div>
  <p v-else-if="state.news" class="foot" :class="{ 'is-warned': state.news.isWarned }" role="status" data-key="session-news">
    <Icon :name="state.news.isWarned ? 'warning' : 'check'" :size="15" /><span v-whole class="clamp">{{ state.news.words }}</span>
    <button v-if="state.news.undo" type="button" class="link" data-key="undo-sessions" @click="emit('undo')">Take it back</button>
    <IconButton icon="x" label="Close" :size="22" :icon-size="12" data-key="close-session-news" @click="state.news = null" />
  </p>
</template>

<style scoped>
/* In a low window, whose page scrolls, it is seen all the same */
.foot { position: sticky; bottom: 0; z-index: 3; display: flex; align-items: center; gap: 10px; flex: none; min-height: 38px; padding: 0 var(--edge); background: var(--wash); color: var(--ink); }
.foot.is-asking { background: var(--red-wash); }
.foot.is-warned { background: var(--yellow-wash); color: var(--yellow); }
.foot b { font-weight: var(--medium); }
.foot .link { margin-left: 4px; }
.foot .icon-button { margin-left: auto; color: inherit; }
</style>
