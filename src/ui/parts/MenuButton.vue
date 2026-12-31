<script setup lang="ts">
// Something that opens a menu: the default slot shows it, by default an icon. The button and its menu are two
// roots: a class given to it is on the button, and a rule for it in another component needs :deep().
import { ref } from 'vue'
import Icon from './Icon.vue'
import Menu from './Menu.vue'
import type { MenuItem } from './menu.ts'
import type { Align } from '../place.ts'
import { vTip } from '../tip.ts'

defineOptions({ inheritAttrs: false })
withDefaults(defineProps<{
  items: readonly MenuItem[]
  label: string
  icon?: string
  align?: Align
  disabled?: boolean
  /** Shows words, not only an icon: no tooltip then. */
  words?: boolean
}>(), { icon: 'dots-three', align: 'end' })
const button = ref<HTMLElement | null>(null)
const open = ref(false)
const byKey = ref(false)
function toggle(event: MouseEvent): void {
  byKey.value = event.detail === 0 // Enter and Space make a click without a press
  open.value = !open.value
}
function openByKey(): void {
  byKey.value = true
  open.value = true
}
</script>

<template>
  <button
    ref="button" v-tip="words || open ? null : label" type="button" v-bind="$attrs" class="menu-button" :class="{ 'is-open': open, 'is-words': words }" :aria-label="label" aria-haspopup="menu"
    :aria-expanded="open" :disabled="disabled" @click="toggle" @keydown.down.prevent.stop="openByKey"
  >
    <slot><Icon :name="icon" /></slot>
  </button>
  <Menu v-if="open" :items="items" :anchor="button" :label="label" :align="align" :by-key="byKey" @close="open = false" />
</template>

<style scoped>
.menu-button { display: inline-grid; place-items: center; flex: none; min-width: 28px; height: 28px; border-radius: var(--radius-m); color: var(--ink-2); }
.menu-button.is-words { display: inline-flex; align-items: center; gap: 6px; padding: 0 8px; }
.menu-button:hover, .menu-button.is-open { background: var(--wash); color: var(--ink); }
.menu-button:disabled { color: var(--tick); background: none; }
</style>
