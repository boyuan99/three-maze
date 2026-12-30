<script setup lang="ts">
// A button with words. `primary` once per view at most: the one thing to do next.
import Icon from './Icon.vue'
import { vTip } from '../tip.ts'
import type { Tip } from '../tip.ts'

withDefaults(defineProps<{
  kind?: 'plain' | 'line' | 'primary' | 'danger'
  icon?: string
  disabled?: boolean
  /** At work: it cannot be pressed again, but keeps the focus. */
  busy?: boolean
  tip?: Tip
}>(), { kind: 'plain', icon: '', tip: null })
</script>

<template>
  <button
    v-tip="tip" type="button" class="button" :class="[`is-${kind}`, { 'has-icon': icon, 'is-busy': busy }]" :disabled="disabled" :aria-disabled="busy || undefined"
    :aria-busy="busy || undefined" @click.capture="busy && $event.stopImmediatePropagation()"
  >
    <Icon v-if="icon" :name="icon" />
    <slot />
  </button>
</template>

<style scoped>
.button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none; height: 28px; padding: 0 12px; border-radius: var(--radius-m);
  font-weight: var(--medium); color: var(--ink); white-space: nowrap; transition: transform var(--quick) var(--ease), background-color var(--quick) var(--ease);
}
.button.has-icon { padding-left: 9px; }
.button:hover { background: var(--wash); }
.button:active { transform: scale(0.98); }
.button.is-line { box-shadow: inset 0 0 0 1px var(--rule-firm); }
.button.is-primary { background: var(--primary); color: var(--primary-text); }
.button.is-primary:hover { background: var(--primary-hover); }
.button.is-danger { color: var(--red); }
.button.is-danger:hover { background: var(--red-wash); }
.button:disabled { color: var(--tick); background: none; transform: none; }
.button.is-primary:disabled { background: var(--wash); }
.button.is-busy { opacity: 0.6; transform: none; cursor: progress; animation: busy 1200ms var(--ease) infinite alternate; }
@keyframes busy { from { opacity: 1; } to { opacity: 0.45; } }
</style>
