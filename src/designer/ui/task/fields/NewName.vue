<script setup lang="ts">
// The foot of a list of names: a field that makes another one. What is typed is taken as a name of the file,
// which has no spaces: 'too late' is taken as tooLate.
import { computed, ref } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { isId, toId } from '../../../core/tree.ts'
import Icon from '../../../../ui/parts/Icon.vue'

defineProps<{
  /** What a new one is called: 'New outcome'. */
  add: string
}>()
const emit = defineEmits<{ take: [name: Id] }>()
const typed = ref('')
const name = computed(() => {
  const text = typed.value.trim()
  return !text || isId(text) ? text : toId(text)
})
function take(): void {
  if (!name.value) return
  const chosen = name.value
  typed.value = ''
  emit('take', chosen)
}
</script>

<template>
  <form class="new" @submit.prevent="take">
    <Icon name="plus" :size="13" />
    <input
      v-model="typed" class="new__field" :placeholder="add" :aria-label="add" spellcheck="false" autocomplete="off"
      @keydown.enter.prevent.stop="take"
    >
    <button v-if="name" type="submit" class="new__take link">{{ name === typed.trim() ? 'Add' : `Add ${name}` }}</button>
  </form>
</template>

<style scoped>
.new {
  display: flex; align-items: center; gap: 8px; height: 32px; margin-top: 4px; padding: 0 8px; border-top: 1px solid var(--rule);
  color: var(--ink-3);
}
.new__field {
  flex: 1; min-width: 80px; height: 28px; font: var(--regular) var(--text-figure)/28px var(--mono); color: var(--ink); outline: none;
}
.new__field::placeholder { font: var(--regular) var(--text-body)/28px var(--sans); }
.new__take { flex: none; font-size: var(--text-label); }
</style>
