<script setup lang="ts">
// The name on a data sheet, in the serif. A press makes it a field in the same place and the same
// letters; Enter keeps the new name, Escape the old one.
import { computed, nextTick, ref } from 'vue'
import { isShortcut } from '../focus.ts'
import { vTip } from '../tip.ts'

const props = defineProps<{
  name: string
  /** Why a typed name cannot be taken, or null. */
  check: (text: string) => string | null
  /** Why this name never changes ('' if that needs no words); then it is only text. */
  fixed?: string | null
}>()
const emit = defineEmits<{ change: [text: string] }>()

const typing = ref(false)
const text = ref('')
const reason = ref('')
const input = ref<HTMLInputElement | null>(null)
const label = ref<HTMLElement | null>(null)
const clipped = ref(false)
const isFixed = computed(() => typeof props.fixed === 'string')
const tip = computed(() => {
  const words = props.fixed ?? 'Press to rename'
  return clipped.value ? [props.name, words].filter(Boolean).join('. ') : words
})

function measure(): void {
  clipped.value = !!label.value && label.value.scrollWidth > label.value.clientWidth
}
async function open(): Promise<void> {
  if (isFixed.value) return
  text.value = props.name
  reason.value = ''
  typing.value = true
  await nextTick()
  input.value?.focus()
  input.value?.select()
}
function finish(keep: boolean, entered = false): void {
  if (!typing.value) return
  if (keep && text.value !== props.name) {
    const problem = props.check(text.value)
    if (problem) {
      // Enter says why; leaving the field gives up
      if (entered) { reason.value = problem; return }
    } else emit('change', text.value)
  }
  typing.value = false
  if (entered) void nextTick(() => label.value?.focus())
}
function onKey(event: KeyboardEvent): void {
  if (!isShortcut(event)) event.stopPropagation()
  if (event.key !== 'Enter' && event.key !== 'Escape') {
    reason.value = ''
    return
  }
  // The name has the focus next, and what is left of this press must not open it again
  event.preventDefault()
  finish(event.key === 'Enter', true)
}
</script>

<template>
  <div class="name">
    <input
      v-if="typing" ref="input" v-model="text" class="name__text name__input" aria-label="Name" :aria-invalid="!!reason" spellcheck="false"
      autocomplete="off" @keydown="onKey" @blur="finish(true)"
    >
    <component
      :is="isFixed ? 'h2' : 'button'" v-else ref="label" v-tip="tip" :type="isFixed ? undefined : 'button'" class="name__text"
      :aria-label="isFixed ? undefined : `${name}: rename`" @click="open" @pointerenter="measure"
    >
      {{ name }}
    </component>
    <span v-if="reason" class="name__reason" role="alert">{{ reason }}</span>
  </div>
</template>

<style scoped>
.name { position: relative; min-width: 0; margin: 0 0 0 -5px; }
.name__text {
  display: block; width: 100%; padding: 0 5px; border-radius: var(--radius-m);
  font: 400 var(--text-name)/38px var(--serif); letter-spacing: -0.012em;
  color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left;
}
button.name__text { width: auto; max-width: 100%; cursor: text; }
button.name__text:hover { background: var(--wash); }
.name__input { background: var(--plate); outline: 1px solid var(--blue); outline-offset: -1px; }
.name__input[aria-invalid="true"] { outline-color: var(--red); }
.name__reason {
  position: absolute; z-index: 5; left: 5px; top: 42px; padding: 4px 8px; border-radius: var(--radius-s);
  font-size: var(--text-label); line-height: 16px;
  background: var(--red-wash); color: var(--red);
}
</style>
