<script setup lang="ts" generic="T extends string | number | boolean">
// Words in a row, of which one holds: the switch of this interface. `value` null: the selected
// things differ, so none holds. Arrow keys go along the row, as in any group of radio buttons.
import { computed, ref } from 'vue'
import { vTip } from '../tip.ts'
import type { Tip } from '../tip.ts'

const props = defineProps<{
  value: T | null
  options: ReadonlyArray<{ value: T, label: string, tip?: Tip, disabled?: boolean }>
  /** What is chosen, for those who cannot see it. */
  label: string
  disabled?: boolean
}>()
const emit = defineEmits<{ change: [value: T] }>()
const buttons = ref<HTMLButtonElement[]>([])
/** The one Tab goes to: the chosen word, or the first that can be chosen while none is. */
const stop = computed(() => {
  const chosen = props.options.findIndex(option => option.value === props.value)
  return chosen >= 0 ? chosen : props.options.findIndex(option => !option.disabled)
})

function go(event: KeyboardEvent, index: number): void {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
  if (!step) return
  event.preventDefault()
  event.stopPropagation()
  const { options } = props
  for (let n = 1; n <= options.length; n++) {
    const at = (index + step * n + n * options.length) % options.length
    if (options[at]!.disabled) continue
    emit('change', options[at]!.value)
    buttons.value[at]?.focus()
    return
  }
}
</script>

<template>
  <div class="words" role="radiogroup" :aria-label="label">
    <button
      v-for="(option, index) in options" :key="String(option.value)" ref="buttons" v-tip="option.tip" type="button" role="radio" class="word"
      :class="{ 'is-on': option.value === value }" :aria-checked="option.value === value" :disabled="disabled || option.disabled"
      :tabindex="index === stop ? 0 : -1"
      @click="option.value !== value && emit('change', option.value)" @keydown="go($event, index)"
    >
      {{ option.label }}
    </button>
    <span v-if="value === null" class="words__mixed">mixed</span>
  </div>
</template>

<style scoped>
.words { display: flex; align-items: center; min-width: 0; }
.word { position: relative; height: 24px; padding: 0 8px; line-height: 24px; font-size: var(--text-label); color: var(--ink-3); border-radius: var(--radius-s); white-space: nowrap; }
.word:hover { color: var(--ink); background: var(--wash); }
.word.is-on { color: var(--ink); font-weight: var(--medium); background: none; }
.word.is-on::after { content: ''; position: absolute; left: 8px; right: 8px; bottom: 2px; height: 1px; background: currentColor; }
.word:disabled { color: var(--tick); background: none; }
.words__mixed { padding: 0 8px 0 4px; font-size: var(--text-label); font-style: italic; color: var(--ink-3); }
</style>
