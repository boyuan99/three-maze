<script setup lang="ts">
// A ruled row of a data sheet: what it is on the left, its value on the right. `stack` puts the value
// under the label, for what needs the whole width.
import { vTip } from '../tip.ts'

defineProps<{ label?: string, tip?: string, stack?: boolean, /** no rule below */ open?: boolean }>()
</script>

<template>
  <div class="row" :class="{ 'is-stacked': stack, 'is-open': open }">
    <span v-if="label || $slots.label" v-tip="tip" class="row__label" :class="{ 'has-tip': tip }"><slot name="label">{{ label }}</slot></span>
    <div class="row__value"><slot /></div>
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; min-height: var(--rule-row); border-bottom: 1px solid var(--rule); }
.row.is-open { border-bottom: 0; }
.row__label { flex: none; width: 104px; font-size: var(--text-label); line-height: 26px; color: var(--ink-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row__label.has-tip { text-decoration: underline dotted var(--ink-4); text-underline-offset: 4px; }
.row__value { flex: 1; display: flex; align-items: center; justify-content: flex-end; min-width: 0; color: var(--ink); }
.row.is-stacked { display: block; padding-bottom: 8px; }
.row.is-stacked .row__label { display: block; width: auto; }
.row.is-stacked .row__value { justify-content: stretch; }
</style>
