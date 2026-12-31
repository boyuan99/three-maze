<script setup lang="ts">
// The field over a list that looks for something in it, with how much was found. `asked` brings the cursor
// here, also when it has just opened the list. Escape first takes the words away and then leaves the field;
// the arrow down and Enter go on to what was found.
import { computed, onMounted, ref, watch } from 'vue'
import { isShortcut } from '../focus.ts'
import Icon from './Icon.vue'

const props = defineProps<{
  modelValue: string
  label: string
  found: number
  /** True for a moment when the cursor should come here: Ctrl+F was pressed. */
  asked?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [text: string], 'go': [key: 'ArrowDown' | 'Enter'] }>()
const query = computed({ get: () => props.modelValue, set: text => emit('update:modelValue', text) })
const field = ref<HTMLInputElement | null>(null)

function find(): void {
  if (!props.asked) return
  field.value?.focus()
  field.value?.select()
}
watch(() => props.asked, find, { flush: 'post' })
onMounted(find)
function clear(): void {
  query.value = ''
  field.value?.focus()
}
function onKey(event: KeyboardEvent): void {
  if (!isShortcut(event)) event.stopPropagation()
  if (event.key === 'Escape') {
    if (query.value) query.value = ''
    else field.value?.blur()
  } else if (event.key === 'ArrowDown' || event.key === 'Enter') emit('go', event.key)
  else return
  event.preventDefault()
}
</script>

<template>
  <div class="find">
    <Icon name="magnifying-glass" :size="14" />
    <input
      ref="field" v-model="query" class="find__field" :placeholder="label" :aria-label="label" :disabled="disabled" spellcheck="false" autocomplete="off"
      @keydown="onKey"
    >
    <span v-if="query.trim()" class="find__count">{{ found }}</span>
    <button v-if="query" type="button" class="find__clear" aria-label="Clear" @click="clear"><Icon name="x" :size="11" /></button>
    <kbd v-else class="find__key">Ctrl F</kbd>
    <slot />
  </div>
</template>

<style scoped>
.find { display: flex; align-items: center; gap: 8px; flex: none; height: 40px; padding: 0 8px 0 var(--gutter); color: var(--ink-3); }
.find__field { flex: 1; height: 28px; line-height: 28px; color: var(--ink); outline: none; text-overflow: ellipsis; }
.find__field:focus { outline: none; border-radius: 0; box-shadow: inset 0 -1px var(--blue); }
.find:has(.find__field:focus) > .icon { color: var(--blue); }
.find__count { flex: none; font: var(--regular) var(--text-note)/20px var(--mono); }
.find__key { flex: none; }
.find__key:last-child { margin-right: 8px; }
.find__field:focus ~ .find__key { visibility: hidden; }
.find__clear { display: grid; place-items: center; flex: none; width: 20px; height: 20px; border-radius: var(--radius-s); }
.find__clear:hover { background: var(--wash); color: var(--ink); }
</style>
