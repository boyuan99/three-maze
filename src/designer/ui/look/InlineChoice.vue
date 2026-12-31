<script setup lang="ts" generic="T extends string">
// A word of a sentence that can be exchanged: 'A [mouse] resolves the bars'. It stands in the line
// like the words around it, with a dotted rule under it, and opens a small menu.
import { computed, ref } from 'vue'
import { capital } from '../../../experiment/words.ts'
import Menu from '../../../ui/parts/Menu.vue'
import { vTip } from '../../../ui/tip.ts'

const props = defineProps<{
  value: T
  options: ReadonlyArray<{ value: T, name: string, hint?: string }>
  label: string
  tip?: string
}>()
const emit = defineEmits<{ change: [value: T] }>()
const button = ref<HTMLElement | null>(null)
const open = ref(false)
const chosen = computed(() => props.options.find(o => o.value === props.value)?.name ?? '')
const items = computed(() => props.options.map(({ value, name, hint }) => ({
  label: capital(name), hint, on: value === props.value, run: () => emit('change', value),
})))
</script>

<template>
  <button
    ref="button" v-tip="open ? null : tip" type="button" class="choice" :aria-label="`${label}: ${chosen}`" aria-haspopup="menu"
    :aria-expanded="open" @click="open = !open" @keydown.down.prevent.stop="open = true"
  >{{ chosen }}</button>
  <Menu v-if="open" :items="items" :anchor="button" :label="label" @close="open = false" />
</template>

<style scoped>
.choice { color: var(--ink); text-decoration: underline dotted var(--tick); text-underline-offset: 3px; border-radius: 2px; }
.choice:hover, .choice[aria-expanded="true"] { background: var(--wash); text-decoration-style: solid; }
</style>
