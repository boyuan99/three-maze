<script setup lang="ts">
// A field of the Valve test: a number with its unit, or the name of an output. What cannot be is marked as long as it stands there, but not while somebody
// is typing, and why is said below the first such field of a line. Enter ends the typing and does nothing else: no key in a field opens a valve.
import { ref } from 'vue'

defineProps<{
  text: string
  label: string
  unit?: string
  why: string
  /** One before it says already what is to be put right first */
  isSaidLater?: boolean
  /** Letters that it has room for */
  wide?: number
  isName?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ type: [text: string], leave: [], enter: [] }>()
const isTyping = ref(false)
function onType(event: Event): void {
  isTyping.value = true
  emit('type', (event.target as HTMLInputElement).value)
}
function leave(): void {
  isTyping.value = false
  emit('leave')
}
function onEnter(event: KeyboardEvent): void {
  if (event.isComposing) return // it ends a word of an input method
  event.preventDefault()
  leave()
  emit('enter')
}
</script>

<template>
  <label class="field" :class="{ 'is-bad': why && !isTyping && !disabled }">
    <span>{{ label }}</span>
    <input
      class="field__input" :value="text" :size="wide ?? 5" :aria-label="unit ? `${label}, ${unit}` : label" :aria-invalid="!!why" :inputmode="isName ? undefined : 'decimal'" :disabled="disabled" maxlength="60"
      spellcheck="false" autocomplete="off" @input="onType" @keydown.enter="onEnter" @blur="leave"
    >
    <span v-if="unit">{{ unit }}</span>
    <span v-if="why && !isTyping && !disabled && !isSaidLater" class="field__why" role="alert">{{ why }}</span>
  </label>
</template>

<style scoped>
.field { position: relative; display: inline-flex; align-items: center; gap: 6px; flex: none; color: var(--ink-3); white-space: nowrap; }
.field__input { box-sizing: content-box; min-width: 0; height: 25px; padding: 0 7px; border-radius: var(--radius-s); background: var(--wash); font: var(--regular) var(--text-figure)/25px var(--mono); color: var(--ink); }
.field__input:hover:not(:disabled) { background: var(--press); }
.field__input:focus { background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); outline: none; }
.field__input:disabled { background: none; }
.field.is-bad .field__input { box-shadow: inset 0 0 0 1px var(--red); }
.field__why { position: absolute; z-index: 5; left: 0; top: calc(100% + 4px); width: max-content; max-width: 330px; padding: 4px 8px; border-radius: var(--radius-s); font-size: var(--text-label); line-height: 16px; white-space: normal; background: var(--red-wash); color: var(--red); }
</style>
