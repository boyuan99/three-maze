<script setup lang="ts">
// A button with only an icon: its words are the tooltip and the accessible name.
import { computed } from 'vue'
import Icon from './Icon.vue'
import { vTip } from '../tip.ts'
import type { Side } from '../place.ts'

const props = withDefaults(defineProps<{
  icon: string
  label: string
  /** Its shortcut, shown in the tooltip. */
  keys?: string
  /** Switched on; undefined for a button that switches nothing. */
  on?: boolean
  disabled?: boolean
  size?: number
  iconSize?: number
  tipSide?: Side
}>(), { keys: '', on: undefined, size: 28, iconSize: 16, tipSide: 'bottom' })
const tip = computed(() => ({ text: props.label, keys: props.keys || undefined, side: props.tipSide }))
</script>

<template>
  <button
    v-tip="tip" type="button" class="icon-button" :class="{ 'is-on': on }" :style="{ width: `${size}px`, height: `${size}px` }"
    :aria-label="label" :aria-pressed="on" :disabled="disabled"
  >
    <Icon :name="icon" :size="iconSize" />
  </button>
</template>

<style scoped>
.icon-button { display: grid; place-items: center; flex: none; border-radius: var(--radius-m); color: var(--ink-2); transition: background-color var(--quick) var(--ease); }
.icon-button:hover { background: var(--wash); color: var(--ink); }
.icon-button:active { background: var(--press); }
.icon-button.is-on { background: var(--blue-wash); color: var(--blue); }
.icon-button:disabled { color: var(--tick); background: none; }
</style>
