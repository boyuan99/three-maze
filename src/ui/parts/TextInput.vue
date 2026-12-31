<script setup lang="ts">
// A line (or, with `rows`, a block) of text. It tells the finished text on Enter or when it is left,
// and puts the old one back on Escape. `check` says why a text cannot be taken, or null.
import { ref, watch } from 'vue'
import { isShortcut } from '../focus.ts'

const props = withDefaults(defineProps<{
  value: string
  label: string
  placeholder?: string
  mono?: boolean
  align?: 'left' | 'right'
  rows?: number
  disabled?: boolean
  autofocus?: boolean
  /** So many letters, and no more, can be typed */
  longest?: number
  check?: ((text: string) => string | null) | null
}>(), { placeholder: '', align: 'left', rows: 0, check: null })
const emit = defineEmits<{ change: [text: string], done: [kept: boolean] }>()

const text = ref(props.value)
const reason = ref('')
let left = false
watch(() => props.value, (value) => { text.value = value })

function finish(keep: boolean): boolean {
  if (keep && text.value !== props.value) {
    const problem = props.check?.(text.value) ?? null
    if (problem) {
      reason.value = problem
      return false
    }
    emit('change', text.value)
  }
  if (!keep) text.value = props.value
  reason.value = ''
  return true
}
function onKey(event: KeyboardEvent): void {
  if (!isShortcut(event)) event.stopPropagation()
  if (event.isComposing) return // it is the matter of an input method
  const enter = event.key === 'Enter' && (!props.rows || event.ctrlKey)
  if (!enter && event.key !== 'Escape') {
    reason.value = ''
    return
  }
  event.preventDefault()
  if (!finish(enter)) return
  left = true
  ;(event.target as HTMLElement).blur()
  emit('done', enter)
}
function onBlur(): void {
  if (!left && !finish(true)) {
    // Somewhere else already: what cannot be taken is dropped
    finish(false)
  }
  if (!left) emit('done', true)
  left = false
}
const focus = (el: unknown) => {
  if (props.autofocus && el instanceof HTMLElement && el !== document.activeElement) {
    el.focus()
    ;(el as HTMLInputElement).select()
  }
}
const vFocus = { mounted: focus }
</script>

<template>
  <span class="text-input" :class="{ 'is-mono': mono, 'is-right': align === 'right' }">
    <textarea
      v-if="rows" v-model="text" v-focus :rows="rows" :maxlength="longest" class="text-input__field scroll" :aria-label="label" :aria-invalid="!!reason" :placeholder="placeholder" :disabled="disabled"
      spellcheck="false" @keydown="onKey" @blur="onBlur"
    />
    <input
      v-else v-model="text" v-focus :maxlength="longest" class="text-input__field" :aria-label="label" :aria-invalid="!!reason" :placeholder="placeholder" :disabled="disabled"
      spellcheck="false" autocomplete="off" @keydown="onKey" @blur="onBlur"
    >
    <span v-if="reason" class="text-input__reason" role="alert">{{ reason }}</span>
  </span>
</template>

<style scoped>
.text-input { position: relative; display: flex; flex: 1; min-width: 0; }
.text-input__field { width: 100%; height: 23px; line-height: 26px; padding: 0 5px; border-radius: var(--radius-s); color: var(--ink); text-overflow: ellipsis; }
textarea.text-input__field { height: auto; padding: 4px 5px; line-height: 19px; resize: none; }
.text-input__field:hover { background: var(--wash); }
.text-input__field:disabled { background: none; color: var(--ink-3); cursor: default; }
.text-input__field:focus { background: var(--plate); outline: 1px solid var(--blue); outline-offset: -1px; }
.text-input__field[aria-invalid="true"] { outline: 1px solid var(--red); outline-offset: -1px; }
.is-mono .text-input__field { font: var(--regular) var(--text-figure)/26px var(--mono); }
.is-right .text-input__field { text-align: right; }
.text-input__reason {
  position: absolute; z-index: 5; left: 0; top: calc(100% + 3px); width: max-content; max-width: 260px; padding: 4px 8px; border-radius: var(--radius-s);
  font-size: var(--text-label); line-height: 16px; background: var(--red-wash); color: var(--red);
}
.is-right .text-input__reason { left: auto; right: 0; }
</style>
