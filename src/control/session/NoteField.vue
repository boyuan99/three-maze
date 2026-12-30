<script setup lang="ts">
// The note of the operator: Enter keeps it with the time. One that was not taken comes back into the field, which says so.
import { computed } from 'vue'
import { KEYS } from '../../console/keys.ts'
import Icon from '../../ui/parts/Icon.vue'
import { useControl } from '../control.ts'

defineProps<{
  disabled: boolean
  /** So many letters: the backend, or the rig runtime, takes no longer one */
  most: number
}>()
const { view, steps } = useControl(), news = computed(() => view.outcomes.note), isTrouble = computed(() => news.value !== undefined && news.value.tone !== 'good')
function keep(event: KeyboardEvent): void {
  if (event.isComposing) return // it ends a word of an input method
  // At once, not when the answer is there: the next letter is meant for the steps again
  ;(event.target as HTMLElement).blur()
  void steps.keepNote()
}
</script>

<template>
  <label class="note" :class="{ 'is-kept': news?.tone === 'good', 'is-bad': isTrouble, 'is-off': disabled }">
    <Icon name="note" :size="15" />
    <input v-model="view.note" class="note__field" data-key="note" :placeholder="news && !isTrouble ? news.text : 'Note'" aria-label="Note" :maxlength="most" spellcheck="false" autocomplete="off" :disabled="disabled" @keydown.enter="keep">
    <small v-if="isTrouble" role="alert">{{ news!.text }}</small><kbd v-else>{{ view.note ? 'Enter' : KEYS.note }}</kbd>
  </label>
</template>

<style scoped>
.note {
  display: flex; align-items: center; gap: 8px; flex: 1 10 150px; min-width: 120px; max-width: 480px; height: calc(var(--step) - 12px); padding: 0 7px 0 10px; border-radius: var(--radius-m);
  background: var(--wash); color: var(--ink-3); cursor: text;
}
.note:focus-within { background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); }
.note.is-bad { box-shadow: inset 0 0 0 1px var(--red); }
.note.is-off { background: none; box-shadow: inset 0 0 0 1px var(--rule); }
.note small { flex: none; font-size: var(--text-label); font-weight: var(--medium); color: var(--red); }
.note__field { flex: 1; min-width: 0; color: var(--ink); text-overflow: ellipsis; }
.note__field:focus-visible { outline: none; }
.note.is-kept .note__field::placeholder { color: var(--green); }
.note kbd { background: none; }
:global([data-deaf] .note kbd) { color: var(--tick); }
</style>
